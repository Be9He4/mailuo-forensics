import { createHash } from 'node:crypto';
import { lstat, mkdir, open, rmdir, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { idSchema, type EvidenceRecord } from '@contracts';
import { invariant } from '@domain/errors';
import type { ReportArtifact, ReportOutputPort } from '@domain/ports';
import { checkedOutputDirectory } from './output-path';
import { checkedWorkerDirectory, sameWorkerFile } from './wininspect-worker-artifacts';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';

export class ReportOutputAdapter implements ReportOutputPort {
  constructor(
    private readonly sources: () => EvidenceRecord[],
    private readonly protectedPaths: () => string[],
  ) {}

  write(destination: string, reportId: string, files: readonly ReportArtifact[]) {
    return this.publish(destination, reportId, files, 'report', [
      'report.html',
      'report.md',
      'report.json',
    ]);
  }

  writeSynthesis(
    destination: string,
    id: string,
    artifact: {
      name: 'timeline.csv' | 'timeline.json' | 'correlation.json';
      content: Iterable<string>;
    },
  ) {
    return this.publish(destination, id, [artifact], 'synthesis', [
      'timeline.csv',
      'timeline.json',
      'correlation.json',
    ]);
  }

  writeMemory(
    destination: string,
    id: string,
    artifact: { name: 'memory.csv' | 'memory.json'; content: string },
  ) {
    return this.publish(destination, id, [artifact], 'memory', ['memory.csv', 'memory.json']);
  }

  private async publish<N extends string>(
    destination: string,
    reportId: string,
    files: readonly { name: N; content: string | Iterable<string> }[],
    prefix: 'report' | 'synthesis' | 'memory',
    allowed: readonly N[],
  ) {
    invariant(
      isAbsolute(destination) && idSchema.safeParse(reportId).success,
      'REPORT_OUTPUT_PATH',
      '请选择绝对路径的报告导出目录',
    );
    const check = process.platform === 'win32' ? checkWin32ReparsePoints : undefined;
    const protectedSources = () => [
      ...this.sources(),
      ...this.protectedPaths().map(
        (sourcePath): EvidenceRecord => ({
          id: reportId,
          caseId: reportId,
          sourcePath,
          name: '受保护路径',
          kind: 'directory',
          createdAt: '',
        }),
      ),
    ];
    const parent = await checkedOutputDirectory(destination, protectedSources());
    const parentIdentity = await checkedWorkerDirectory(parent, check);
    const directory = join(parent, 'mailuo-' + prefix + '-' + reportId);
    await mkdir(directory, { mode: 0o700 }); // Exclusive: never adopt or overwrite an existing destination.
    const identity = await checkedWorkerDirectory(directory, check);
    const created: string[] = [];
    const assertPath = async () => {
      invariant(
        sameWorkerFile(parentIdentity, await checkedWorkerDirectory(parent, check)) &&
          sameWorkerFile(identity, await checkedWorkerDirectory(directory, check)),
        'REPORT_OUTPUT_PATH',
        '导出目录已被替换',
      );
      await checkedOutputDirectory(directory, protectedSources());
    };
    async function writeFile<F extends N | 'manifest_sha256.txt'>(
      name: F,
      content: string | Iterable<string>,
    ) {
      await assertPath();
      invariant(
        name === 'manifest_sha256.txt' || allowed.some((value) => value === name),
        'REPORT_OUTPUT_PATH',
        '无效的报告文件名',
      );
      const path = join(directory, name);
      const handle = await open(path, prefix === 'synthesis' ? 'wx+' : 'wx', 0o600);
      created.push(name);
      const hash = createHash('sha256');
      let bytes = 0n;
      try {
        let batch = '';
        const flush = async () => {
          const data = Buffer.from(batch);
          await handle.writeFile(data);
          hash.update(data);
          bytes += BigInt(data.length);
          batch = '';
        };
        for (const part of typeof content === 'string' ? [content] : content) {
          batch += part;
          if (batch.length >= 64 * 1024) await flush();
        }
        if (batch) await flush();
        await handle.sync();
        const sha256 = hash.digest('hex');
        if (prefix === 'synthesis') {
          const readback = createHash('sha256');
          const written = await handle.stat({ bigint: true });
          const block = Buffer.allocUnsafe(64 * 1024);
          let at = 0;
          for (;;) {
            const { bytesRead } = await handle.read(block, 0, block.length, at);
            if (!bytesRead) break;
            readback.update(block.subarray(0, bytesRead));
            at += bytesRead;
          }
          const published = await lstat(path, { bigint: true });
          invariant(
            published.isFile() &&
              sameWorkerFile(written, published) &&
              published.size === bytes &&
              BigInt(at) === bytes &&
              readback.digest('hex') === sha256,
            'REPORT_OUTPUT_VERIFY',
            '导出文件回读校验失败',
          );
        }
        return { name, bytes: String(bytes), sha256 };
      } finally {
        await handle.close();
      }
    }
    try {
      const artifacts = [];
      for (const { name, content } of files) artifacts.push(await writeFile(name, content));
      const manifest = await writeFile(
        'manifest_sha256.txt',
        artifacts.map(({ sha256, name }) => `${sha256}  ${name}\n`).join(''),
      );
      await assertPath();
      return { directory, files: artifacts, manifest };
    } catch (error) {
      const current = await checkedWorkerDirectory(directory, check).catch(() => undefined);
      if (current && sameWorkerFile(identity, current)) {
        for (const name of created.reverse()) await unlink(join(directory, name)).catch(() => {});
        await rmdir(directory).catch(() => {});
      }
      throw error;
    }
  }
}
