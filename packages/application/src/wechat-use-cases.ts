import { createHash } from 'node:crypto';
import type {
  EvidenceRecord,
  InvestigationCapture,
  InvestigationLanding,
  WechatKey,
  WechatRowTarget,
  WechatScan,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { fingerprintKey } from '@domain/source-fingerprint';
import type { NativeEvidencePort } from '@domain/ports';
import type { EvidenceService } from '@modules/evidence/src/service';
import { WechatService } from '@modules/applications/src/wechat';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import type { WechatCopyAdapter } from '@adapters/wechat-copy';

export function wechatUseCases(
  evidence: EvidenceService,
  native: NativeEvidencePort,
  copies: WechatCopyAdapter,
  id: () => string,
) {
  const scans = new Map<
    string,
    { scan: WechatScan; view: string; identities: Map<string, string> }
  >();
  function owns(evidenceId: string, caseId?: string) {
    const record = evidence.require(evidenceId);
    invariant(
      (caseId === undefined || caseId === record.caseId) && !record.detachedAt,
      'WECHAT_SOURCE',
      '请使用本案已登记的检材',
    );
    return record;
  }
  async function view(record: EvidenceRecord) {
    if (record.kind === 'directory') return 'directory';
    await native.open(record);
    return native.sessionToken(record.id, { bindView: true });
  }
  async function identity(evidenceId: string, node: string) {
    const record = await evidence.prepared(evidenceId);
    const found = await evidence.investigationFile(evidenceId, node);
    invariant(
      found.identity && found.node.readable && !found.node.deleted,
      'WECHAT_SOURCE',
      '不能核对只读数据库源',
    );
    return JSON.stringify([
      record.sourceFingerprint ? fingerprintKey(record.sourceFingerprint) : record.sourcePath,
      found.identity,
      found.node.size,
      found.node.modifiedAt,
    ]);
  }
  const service = new WechatService(
    {
      list: evidence.list.bind(evidence),
      preview: evidence.preview.bind(evidence),
      identity,
    },
    copies,
    id,
  );
  const withRead = <T>(record: EvidenceRecord, signal: AbortSignal, run: () => Promise<T>) =>
    record.kind === 'native' && native instanceof NativeEvidenceAdapter
      ? native.workflowRead(record, signal, run)
      : run();

  async function scan(evidenceId: string, signal: AbortSignal) {
    const record = await evidence.prepared(owns(evidenceId).id);
    return withRead(record, signal, async () => {
      const before = await view(record);
      const found = await service.scan(evidenceId, signal);
      const identities = new Map<string, string>();
      for (const candidate of found.candidates) {
        signal.throwIfAborted();
        identities.set(candidate.nodeId, await identity(evidenceId, candidate.nodeId));
      }
      invariant((await view(record)) === before, 'WECHAT_STALE', '扫描期间检材视图已变化，请重扫');
      scans.set(evidenceId, { scan: found, view: before, identities });
      if (scans.size > 32) scans.delete(scans.keys().next().value!);
      return found;
    });
  }
  async function prepare(
    evidenceId: string,
    scanId: string,
    node: string,
    key: WechatKey | undefined,
    signal: AbortSignal,
  ) {
    const record = await evidence.prepared(owns(evidenceId).id);
    const snapshot = scans.get(evidenceId);
    const candidate = snapshot?.scan.candidates.find((c) => c.nodeId === node);
    invariant(
      snapshot?.scan.id === scanId && candidate,
      'WECHAT_STALE',
      '请选择当前扫描列出的数据库',
    );
    return withRead(record, signal, async () => {
      invariant(
        (await view(record)) === snapshot.view &&
          (await identity(evidenceId, node)) === snapshot.identities.get(node),
        'WECHAT_STALE',
        '数据库或检材视图已变化，请重新扫描',
      );
      return service.prepare(evidenceId, candidate, key, signal);
    });
  }
  async function exact(
    evidenceId: string,
    runId: string,
    table: WechatRowTarget['table'],
    sourceTable: string,
    rowId: string,
  ) {
    const result = await copies.page(evidenceId, runId, table, {}, 0, {
      table: sourceTable,
      rowId,
    });
    invariant(result.rows.length === 1, 'WECHAT_ROW', '找不到与原表及 rowid 匹配的记录');
    return { row: result.rows[0]!, run: result.run };
  }
  async function resolve(
    caseId: string,
    target: WechatRowTarget,
  ): Promise<{ capture: InvestigationCapture; landing: InvestigationLanding }> {
    const record = owns(target.evidenceId, caseId);
    const { row, run } = await exact(
      record.id,
      target.runId,
      target.table,
      target.sourceTable,
      target.rowId,
    );
    return {
      capture: {
        evidenceId: record.id,
        evidenceLabel: record.name,
        volumeId: row.sourceRef.volumeKey ?? null,
        volumeLabel: row.sourceRef.volumeKey ?? null,
        ref: row.sourceRef,
        size: null,
        title: (row.sender || row.session || row.sourceRef.table || '微信记录').slice(0, 4096),
        summary: (row.text || row.attachment || '无文本内容').slice(0, 16384),
        times: row.time
          ? [
              {
                role: '源记录时间',
                original: row.time.original,
                display: null,
                basis: '微信 DB 源字段',
                unit:
                  row.time.unit === 'seconds'
                    ? 'unix-seconds'
                    : row.time.unit === 'milliseconds'
                      ? 'unix-milliseconds'
                      : 'source-text',
              },
            ]
          : [],
        sourceDigest: createHash('sha256').update(JSON.stringify(row)).digest('hex'),
      },
      landing: { kind: 'wechat-record', evidenceId: record.id, target, row, run },
    };
  }

  async function attachment(evidenceId: string, runId: string, table: string, rowId: string) {
    const { row, run } = await exact(evidenceId, runId, 'messages', table, rowId);
    const ref = row.attachment;
    invariant(ref, 'WECHAT_ATTACHMENT', '该消息没有明文附件路径引用');
    const relative = ref.replaceAll('\\', '/').split('/');
    invariant(
      !relative.some((part) => part === '' || part === '.' || part === '..' || /[:\0]/.test(part)),
      'WECHAT_ATTACHMENT_PATH',
      '附件不是可解析的检材内相对路径',
    );
    const owner = owns(evidenceId);
    const before = await view(await evidence.prepared(owner.id));
    const accounts = run.database.account === '检材根目录' ? [] : run.database.account.split('/');
    const expected = run.database.source.volumeKey;
    const parts = [...accounts, ...relative];
    let parent = '';
    for (const [i, part] of parts.entries()) {
      let cursor: string | undefined;
      const matches = [];
      for (let page = 0; ; page++) {
        const result = await evidence.list(evidenceId, parent, page, 200, cursor);
        matches.push(
          ...result.items.filter((item) => item.name === part && item.readable && !item.deleted),
        );
        const next = result.nextCursor;
        if (next) {
          invariant(next !== cursor, 'WECHAT_ATTACHMENT_PATH', '附件目录游标未前进');
          cursor = next;
        } else if (
          next !== undefined ||
          result.total === null ||
          (page + 1) * 200 >= result.total
        ) {
          invariant(!result.truncated, 'WECHAT_ATTACHMENT_PATH', '附件目录枚举被截断');
          break;
        }
      }
      const found = matches[0];
      invariant(
        matches.length === 1 && found,
        'WECHAT_ATTACHMENT_MISSING',
        '没有在账号目录内定位唯一附件',
      );
      if (i < parts.length - 1) {
        invariant(found.kind === 'directory', 'WECHAT_ATTACHMENT_PATH', '路径不是目录');
        parent = found.path;
        continue;
      }
      invariant(found.kind === 'file', 'WECHAT_ATTACHMENT_PATH', '附件不是普通文件');
      const volume =
        found.native?.view?.partition?.volumeKey ??
        /(?:^|:)(part:\d+)(?::|$)/.exec(found.path)?.[1] ??
        (found.native ? 'native-root' : 'directory');
      invariant(
        expected === volume &&
          run.database.source.viewId === found.native?.view?.id &&
          (await view(await evidence.prepared(evidenceId))) === before,
        'WECHAT_ATTACHMENT_PATH',
        '附件与数据库不属于同一卷视图',
      );
      const size = BigInt(found.size);
      let image: string | undefined;
      if (size > 0n && size <= 512n * 1024n) {
        const bytes = await evidence.preview(evidenceId, found.path, '0', Number(size));
        const mime = bytes.hex.startsWith('89504e470d0a1a0a')
          ? 'image/png'
          : bytes.hex.startsWith('ffd8ff')
            ? 'image/jpeg'
            : bytes.hex.startsWith('47494638')
              ? 'image/gif'
              : undefined;
        if (mime) image = `data:${mime};base64,${Buffer.from(bytes.hex, 'hex').toString('base64')}`;
      }
      return {
        size: found.size,
        image,
        sourceRef: {
          basis: 'logical-only' as const,
          evidenceId,
          volumeKey: volume,
          viewId: found.native?.view?.id,
          nodeId: found.path,
          displayPath: parts.join('/'),
          limitation: '原始附件路径；不推定磁盘范围',
        },
      };
    }
    throw new AppError('WECHAT_ATTACHMENT_MISSING', '附件路径为空');
  }
  return {
    owns,
    scan,
    prepare,
    resolve,
    attachment,
    clear: (ids: string[]) => ids.forEach((id) => scans.delete(id)),
  };
}
