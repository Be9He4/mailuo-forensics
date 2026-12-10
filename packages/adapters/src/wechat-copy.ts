import { spawn } from 'node:child_process';
import { lstat, mkdir, open, rm } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { z } from 'zod';
import { checkedOutputPath } from './output-path';
import {
  ordinaryFile,
  privateDirectory,
  publishDerived,
  readDerived,
  uuids,
} from './workflow-files';
import { detectTables, queryWechat, wechatStatistics } from './wechat-query';
import { AppError, invariant } from '@domain/errors';
import {
  sourceRefSchema,
  wechatTable,
  type EvidenceRecord,
  type WechatCandidate,
  type WechatFilter,
  type WechatKey,
  type WechatRun,
  type WechatTable,
} from '@contracts';

const manifest = z.strictObject({
  id: z.uuid(),
  evidenceId: z.uuid(),
  createdAt: z.iso.datetime(),
  tables: z.array(wechatTable).min(1),
  cipher: z.enum(['plaintext', 'sqlcipher-3', 'sqlcipher-4']),
  database: z.strictObject({
    nodeId: z.string(),
    parent: z.string(),
    path: z.string(),
    name: z.string(),
    account: z.string(),
    size: z.string().regex(/^\d+$/),
    cipher: z.enum(['plaintext', 'unknown']),
    sidecars: z.array(z.string()),
    source: sourceRefSchema,
  }),
});
async function decrypt(
  helper: string,
  input: string,
  output: string,
  key: WechatKey,
  signal: AbortSignal,
) {
  invariant(isAbsolute(helper), 'WECHAT_HELPER', '副本解密工具必须使用已配置的绝对路径');
  const file = await open(output, 'wx', 0o600);
  try {
    signal.throwIfAborted();
    const child = spawn(helper, [input, String(key.preset)], {
      windowsHide: true,
      stdio: ['pipe', file.fd, 'ignore'],
    });
    // Wait for close (not just AbortError/exit), before removing files.
    const done = new Promise<number | null>((resolve) => {
      child.on('error', () => {});
      child.once('close', resolve);
    });
    const abort = () => {
      child.kill();
    };
    signal.addEventListener('abort', abort, { once: true });
    child.stdin!.on('error', () => {});
    const secret = Buffer.from((key.kind === 'raw' ? 'r' : 'p') + key.value);
    child.stdin!.end(secret, () => secret.fill(0));
    let code: number | null;
    try {
      code = await done;
    } finally {
      secret.fill(0);
      signal.removeEventListener('abort', abort);
    }
    signal.throwIfAborted();
    if (code === 2) throw new AppError('WECHAT_INPUT', '密钥格式或兼容预设无效');
    if (code === 4) throw new AppError('WECHAT_PAGE_CORRUPT', '数据库页结构或完整性校验失败');
    if (code === 5) throw new AppError('WECHAT_COPY_IO', '副本读取或写入失败');
    if (code === 6) throw new AppError('WECHAT_SIZE', '数据库页数超出 SQLCipher 可寻址范围');
    if (code === 3)
      throw new AppError('WECHAT_KEY_REJECTED', 'SQLCipher 未能验证密钥或兼容参数；未发布明文副本');
    invariant(code === 0, 'WECHAT_HELPER', '副本解密工具未能运行或读取副本，请检查安装与权限');
    await file.sync();
  } finally {
    await file.close();
  }
}

export class WechatCopyAdapter {
  constructor(
    private root: string,
    private helper: string,
    private sources: () => EvidenceRecord[],
    private id: () => string,
    private now: () => string,
  ) {}
  private async directory() {
    await checkedOutputPath(join(this.root, 'derived'), this.sources());
    return privateDirectory(this.root, 'derived', 'wechat');
  }
  async prepare(
    candidate: WechatCandidate,
    key: WechatKey | undefined,
    bytes: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
  ) {
    const id = this.id(),
      dir = join(await this.directory(), id);
    const path = await checkedOutputPath(dir, this.sources());
    signal.throwIfAborted();
    await mkdir(path, { mode: 0o700 });
    const plain = join(path, 'database.sqlite'),
      input = key ? join(path, 'staged.db') : plain;
    try {
      const file = await open(input, 'wx', 0o600);
      try {
        for await (const part of bytes) {
          signal.throwIfAborted();
          for (let offset = 0; offset < part.length; ) {
            const written = await file.write(part, offset, part.length - offset);
            invariant(written.bytesWritten > 0, 'WECHAT_WRITE', '数据库副本写入中断');
            offset += written.bytesWritten;
          }
        }
        await file.sync();
      } finally {
        await file.close();
      }
      if (key) {
        await decrypt(this.helper, input, plain, key, signal);
        await rm(input);
      }
      signal.throwIfAborted();
      const tables = detectTables(plain);
      const result: WechatRun = manifest.parse({
        id,
        evidenceId: candidate.source.evidenceId,
        createdAt: this.now(),
        database: candidate,
        tables,
        cipher: key ? 'sqlcipher-' + key.preset : 'plaintext',
      });
      await publishDerived(path, 'run.json', result);
      return result;
    } catch (error) {
      await rm(path, { recursive: true, force: true });
      throw error;
    }
  }
  private async read(dir: string, id: string) {
    const folder = join(dir, id);
    const stat = await lstat(folder);
    invariant(stat.isDirectory() && !stat.isSymbolicLink(), 'WECHAT_PATH', '微信副本目录无效');
    const run = manifest.parse(await readDerived(join(folder, 'run.json')));
    invariant(
      run.id === id &&
        run.database.source.evidenceId === run.evidenceId &&
        run.database.source.nodeId === run.database.nodeId &&
        run.database.source.displayPath === run.database.path,
      'WECHAT_SOURCE',
      '微信副本来源标识不一致',
    );
    return run;
  }
  async runs(evidenceId: string) {
    const dir = await this.directory();
    const result = await Promise.all(
      (await uuids(dir)).map((id) =>
        this.read(dir, id).catch((error: NodeJS.ErrnoException) => {
          // Only published runs are visible. An interrupted staging folder has no manifest.
          if (error.code !== 'ENOENT') throw error;
          return null;
        }),
      ),
    );
    return result
      .filter((run) => run?.evidenceId === evidenceId)
      .sort((a, b) => b!.createdAt.localeCompare(a!.createdAt)) as WechatRun[];
  }
  private async openCopy(evidenceId: string, runId: string) {
    invariant(z.uuid().safeParse(runId).success, 'WECHAT_RUN', '无效副本编号');
    const dir = await this.directory();
    const run = await this.read(dir, runId);
    invariant(run.evidenceId === evidenceId, 'WECHAT_RUN', '副本不属于此检材');
    const db = join(dir, runId, 'database.sqlite');
    await ordinaryFile(db);
    return { run, db };
  }
  async statistics(evidenceId: string, runId: string, signal: AbortSignal) {
    const { run, db } = await this.openCopy(evidenceId, runId);
    return wechatStatistics(db, run.tables, signal);
  }
  async page(
    evidenceId: string,
    runId: string,
    kind: WechatTable,
    filter?: WechatFilter,
    page = 0,
    exact?: { table: string; rowId: string },
  ) {
    const { run, db } = await this.openCopy(evidenceId, runId);
    invariant(run.tables.includes(kind), 'WECHAT_RUN', '此副本没有对应的表');
    return { run, ...queryWechat(db, run, kind, filter, page, exact) };
  }
  async export(
    evidenceId: string,
    runId: string,
    table: WechatTable,
    filter: WechatFilter | undefined,
    format: 'csv' | 'json',
  ) {
    const { run, db } = await this.openCopy(evidenceId, runId);
    invariant(run.tables.includes(table), 'WECHAT_RUN', '此副本没有对应的表');
    const path = await checkedOutputPath(
      join(this.root, 'derived', 'wechat', run.id, 'export-' + this.id() + '.' + format),
      this.sources(),
    );
    const csv = (object: Record<string, unknown>) =>
      Object.values(object)
        .map((value) => {
          const str =
            typeof value === 'string' ? value : value === null ? '' : JSON.stringify(value);
          return '"' + (/^[\s]*[=+\-@]/.test(str) ? "'" : '') + str.replaceAll('"', '""') + '"';
        })
        .join(',');
    const file = await open(path, 'wx', 0o600);
    let count = 0;
    try {
      await file.writeFile(
        format === 'json'
          ? '['
          : '\uFEFFrowId,localId,msgSvrId,session,sender,outgoing,text,textStatus,time,attachment,sourceRef\r\n',
      );
      for (let page = 0; ; page++) {
        const result = queryWechat(db, run, table, filter, page);
        for (const row of result.rows) {
          await file.writeFile(
            format === 'json' ? (count ? ',' : '') + JSON.stringify(row) : csv(row) + '\r\n',
          );
          count++;
        }
        if (!result.hasNext) break;
      }
      if (format === 'json') await file.writeFile(']\n');
      await file.sync();
    } catch (error) {
      await file.close();
      await rm(path, { force: true });
      throw error;
    }
    await file.close();
    return { path, count };
  }
}
