import { mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import type { BundlePort, BundleSession, BundleFile, NativeEvidencePort } from '@domain/ports';
import type { EvidenceRecord } from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { ReportFileAdapter } from './report-file';
/** Temporary source, real native handle checks and verified streaming export; no user evidence row. */
export class NativeBundleAdapter implements BundlePort {
  constructor(
    private dataRoot: string,
    private native: NativeEvidencePort,
    private sources: () => EvidenceRecord[],
  ) {}
  async open(caseId: string, id: string, path: string): Promise<BundleSession> {
    const registered = await this.native.register(path);
    invariant(
      registered.sourceFingerprint.kind === 'directory',
      'BUNDLE_DIRECTORY',
      '请选择原生目录包',
    );
    const source: EvidenceRecord = {
      id,
      caseId,
      name: registered.name,
      sourcePath: registered.root,
      kind: 'native',
      createdAt: new Date().toISOString(),
      sourceFingerprint: registered.sourceFingerprint,
    };
    const destination = join(this.dataRoot, 'cases', caseId, 'packages', id);
    await mkdir(destination, { recursive: true });
    const native = this.native,
      issues: string[] = [];
    let closed = false;
    return {
      destination,
      issues,
      enumerate: async (signal) => {
        const rootPage = await native.list(source, '', 0, 500);
        invariant(
          rootPage.items.length === 1 &&
            rootPage.items[0].path === 'folder:' &&
            rootPage.items[0].kind === 'directory',
          'BUNDLE_DIRECTORY',
          '原生包必须是普通目录视图',
        );
        const files: BundleFile[] = [],
          pending = [{ node: rootPage.items[0].path, prefix: '' }],
          seen = new Set<string>();
        while (pending.length) {
          if (signal.aborted) throw new AppError('TASK_CANCELLED', '导入已取消');
          const dir = pending.pop()!;
          if (seen.has(dir.node)) throw new AppError('BUNDLE_ENUMERATION', '目录节点重复');
          seen.add(dir.node);
          let page = 0,
            cursor: string | null | undefined;
          try {
            for (;;) {
              const result = await native.list(source, dir.node, page, 500, cursor);
              for (const file of result.items) {
                const relativePath = dir.prefix + file.name;
                if (file.kind === 'directory')
                  pending.push({ node: file.path, prefix: relativePath + '/' });
                else
                  files.push({
                    relativePath,
                    nodeId: file.path,
                    size: file.size,
                    readable: file.kind === 'file' && file.readable,
                  });
              }
              invariant(!result.truncated, 'BUNDLE_ENUMERATION', '目录枚举不完整');
              if (!result.nextCursor) break;
              cursor = result.nextCursor;
              page++;
            }
          } catch (e) {
            if (signal.aborted) throw e;
            issues.push(`${dir.prefix || '根目录'}：${errorMessage(e)}`);
          }
        }
        return files;
      },
      copy: async (file, signal, progress) => {
        // The service validates the relative name. Only paths enumerated by this native session are used as node IDs.
        const target = join(destination, ...file.relativePath.replaceAll('\\', '/').split('/'));
        await mkdir(dirname(target), { recursive: true });
        const result = await native.export(
          source,
          file.nodeId,
          target,
          [...this.sources(), source],
          signal,
          progress,
        );
        invariant(
          result.outputVerified && result.destination === target,
          'BUNDLE_COPY',
          '附件副本核验未完成',
        );
        return { destination: target, sha256: result.sha256, bytes: result.bytes };
      },
      text: async (path) => (await new ReportFileAdapter().read(path)).raw,
      close: async () => {
        if (!closed) {
          closed = true;
          await native.release(source.id);
        }
      },
    };
  }
}
