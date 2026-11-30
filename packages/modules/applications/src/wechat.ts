import type {
  FilePage,
  FileRecord,
  WechatCandidate,
  WechatKey,
  WechatRun,
  WechatScan,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';

const roots = /^(wechat files|xwechat_files)$/i;
const dbName = /^(MicroMsg|MultiSearchChatMsg|MSG(?:[_-]?\d+)?|contact|session|message_\d+)\.db$/i;
const sqliteHeader = '53514c69746520666f726d6174203300';
const inactive = (file: FileRecord) => !file.readable || file.deleted;
type EvidenceBytes = {
  list(
    evidenceId: string,
    node: string,
    page: number,
    size: number,
    cursor?: string,
  ): Promise<FilePage>;
  preview(
    evidenceId: string,
    node: string,
    offset: string,
    count: number,
  ): Promise<{ hex: string; size: string }>;
  identity(evidenceId: string, node: string): Promise<string>;
};
type Copies = {
  prepare(
    candidate: WechatCandidate,
    key: WechatKey | undefined,
    bytes: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
  ): Promise<WechatRun>;
};
export class WechatService {
  constructor(
    private readonly evidence: EvidenceBytes,
    private readonly copies: Copies,
    private readonly id: () => string,
  ) {}

  private async *children(evidenceId: string, parent: string, signal: AbortSignal) {
    let cursor: string | undefined;
    for (let page = 0; ; page++) {
      signal.throwIfAborted();
      const result = await this.evidence.list(evidenceId, parent, page, 200, cursor);
      signal.throwIfAborted();
      yield* result.items;
      if (result.nextCursor) {
        invariant(cursor !== result.nextCursor, 'WECHAT_SCAN', '检材目录分页游标未前进');
        cursor = result.nextCursor;
      } else if (
        result.nextCursor !== undefined ||
        result.total === null ||
        (page + 1) * 200 >= result.total
      ) {
        invariant(!result.truncated, 'WECHAT_SCAN_LIMIT', '检材目录枚举被截断');
        break;
      }
    }
  }

  async scan(evidenceId: string, signal: AbortSignal): Promise<WechatScan> {
    const candidates: WechatCandidate[] = [],
      limitations: string[] = [];
    const queue = [{ node: '', parts: [] as string[] }];
    const seen = new Set(['']);
    let visited = 0;
    const scanId = this.id();
    walk: for (const { node, parts } of queue) {
      const root = parts.findIndex((part) => roots.test(part));
      const files: FileRecord[] = [],
        sidecars: string[] = [];
      for await (const item of this.children(evidenceId, node, signal)) {
        if (++visited > 50_000) {
          limitations.push('扫描到达 50,000 个节点上限；候选列表不完整。');
          break walk;
        }
        if (inactive(item)) continue;
        if (item.kind === 'directory' && !seen.has(item.path)) {
          if (parts.length >= 20) {
            if (!limitations.length)
              limitations.push('扫描到达 20 层目录上限；候选列表可能不完整。');
            continue;
          }
          seen.add(item.path);
          queue.push({ node: item.path, parts: [...parts, item.name] });
        } else if (item.kind === 'file') {
          // Feature root + immediate account name, or an isolated DB capture identified by filename.
          if (
            dbName.test(item.name) &&
            (root >= 0 || /^(MicroMsg|MSG(?:[_-]?\d+)?)\.db$/i.test(item.name))
          )
            files.push(item);
          else if (BigInt(item.size) > 0n && /-(wal|journal)$/i.test(item.name))
            sidecars.push(item.name);
        }
      }
      for (const file of files) {
        signal.throwIfAborted();
        const path = [...parts, file.name].join('/');
        const volumeKey =
          file.native?.view?.partition?.volumeKey ??
          /(?:^|:)(part:\d+)(?::|$)/.exec(file.path)?.[1] ??
          (file.native ? 'native-root' : 'directory');
        const { hex } = await this.evidence.preview(evidenceId, file.path, '0', 16);
        if (candidates.length >= 256) {
          limitations.push('数据库候选达到 256 份上限；候选列表不完整。');
          break walk;
        }
        candidates.push({
          nodeId: file.path,
          parent: node,
          path,
          name: file.name,
          account:
            root >= 0 && parts[root + 1]
              ? parts.slice(0, root + 2).join('/')
              : parts.join('/') || '检材根目录',
          size: file.size,
          cipher: hex === sqliteHeader ? 'plaintext' : 'unknown',
          sidecars: sidecars.filter((name) =>
            name.toLowerCase().startsWith(file.name.toLowerCase() + '-'),
          ),
          source: {
            basis: 'logical-only',
            evidenceId,
            nodeId: file.path,
            volumeKey,
            viewId: file.native?.view?.id,
            partitionId: /^part:(\d+)$/.exec(volumeKey)?.[1],
            displayPath: path,
            database: file.name,
            limitation: '原始数据库逻辑路径；无物理偏移',
          },
        });
      }
    }
    return { id: scanId, candidates, limitations };
  }

  async prepare(
    evidenceId: string,
    candidate: WechatCandidate,
    key: WechatKey | undefined,
    signal: AbortSignal,
  ) {
    invariant(candidate.source.evidenceId === evidenceId, 'WECHAT_SOURCE', '数据库不属于当前检材');
    invariant(
      candidate.cipher === 'plaintext' || key,
      'WECHAT_KEY',
      '未知文件头；若已确认是 SQLCipher，请提供密钥及兼容预设',
    );
    invariant(
      BigInt(candidate.size) > 0n && BigInt(candidate.size) <= 256n * 1024n * 1024n,
      'WECHAT_SIZE',
      '首期仅处理不超过 256 MiB 的独立数据库',
    );
    const read = this.evidence;
    const verifySidecars = async () => {
      for await (const file of this.children(evidenceId, candidate.parent, signal))
        if (
          !inactive(file) &&
          file.kind === 'file' &&
          BigInt(file.size) > 0n &&
          ['-wal', '-journal'].some(
            (suffix) => file.name.toLowerCase() === candidate.name.toLowerCase() + suffix,
          )
        )
          throw new AppError(
            'WECHAT_SIDECAR',
            '数据库旁有非空 WAL 或回滚日志；首期不解析未合并的旁车快照',
          );
    };
    const initial = await read.identity(evidenceId, candidate.nodeId);
    await verifySidecars();
    async function* bytes() {
      const size = BigInt(candidate.size);
      for (let offset = 0n; offset < size; ) {
        signal.throwIfAborted();
        const length = Number(size - offset < 262144n ? size - offset : 262144n);
        const part = await read.preview(evidenceId, candidate.nodeId, String(offset), length);
        const data = Buffer.from(part.hex, 'hex');
        invariant(
          part.size === candidate.size && data.length === length,
          'SOURCE_CHANGED',
          '数据库大小或读取长度变化',
        );
        yield data;
        offset += BigInt(data.length);
      }
      await verifySidecars();
      invariant(
        (await read.identity(evidenceId, candidate.nodeId)) === initial,
        'SOURCE_CHANGED',
        '复制期间数据库或检材视图发生变化',
      );
    }
    return this.copies.prepare(
      candidate,
      candidate.cipher === 'plaintext' ? undefined : key,
      bytes(),
      signal,
    );
  }
}
