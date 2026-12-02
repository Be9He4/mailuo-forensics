import type { CorrelationResult, SynthesisEvent, SynthesisLink } from '@contracts';
import { invariant } from '@domain/errors';
import { compareEvents, compareText } from '../../timeline/src/projection';

export type CorrelationObject = SynthesisLink & {
  path?: string;
  name?: string;
  hashes?: { sha256?: string; md5?: string };
  /** Algorithm-prefixed strings observed in content, never computed file digests. */
  hashMentions?: string[];
  accounts?: string[];
  sids?: string[];
  network?: string[];
  pid?: string;
  commandLine?: string;
};
const owner = (s: SynthesisLink) => s.evidenceId ?? s.reportId ?? s.memoryImageId ?? 'human';
const cross = (sources: readonly SynthesisLink[]) => new Set(sources.map(owner)).size >= 2;
const normalize = (v: string) => v.trim().toLowerCase();
const pathKey = (v: string) =>
  v
    .trim()
    .replaceAll('\\', '/')
    .replace(/([^/])\/{2,}/g, '$1/')
    .toLowerCase();
const hashKey = (value: string | undefined, length: number) =>
  value && value.length === length && /^[a-f\d]+$/i.test(value) ? value.toLowerCase() : undefined;
const accountKey = (value: string) => normalize(value).replaceAll('/', '\\');
const sidKey = (value: string) =>
  /^S-\d+(?:-\d+)+$/i.test(value.trim()) ? value.trim().toUpperCase() : undefined;
const hashAlgorithms = { sha256: 64, md5: 32 } as const;

export function networkKey(kind: 'ip' | 'domain' | 'port', raw: string) {
  if (kind === 'ip') {
    const ip = raw.trim().replace(/^\[|\]$/g, '');
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
      if (ip.split('.').some((group) => +group > 255 || (group.length > 1 && group[0] === '0')))
        return;
      return 'ip:' + ip;
    }
    if (!ip.includes(':') || !/^[a-f\d:.]+$/i.test(ip)) return;
    try {
      return 'ip:' + new URL('http://[' + ip + ']/').hostname.slice(1, -1);
    } catch {
      return;
    }
  }
  if (kind === 'domain') {
    const name = normalize(raw).replace(/\.$/, '');
    if (
      name.length <= 253 &&
      /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z](?:[a-z\d-]{0,61}[a-z\d])?$/.test(name)
    )
      return 'domain:' + name;
    return;
  }
  if (/^\d{1,5}$/.test(raw.trim()) && +raw >= 1 && +raw <= 65535) return 'port:' + Number(raw);
}

export function textIndicators(text: string) {
  const from = (regex: RegExp) => Array.from(text.matchAll(regex), (m) => m[1]);
  const domains = from(/\b(?:domain\s*[:=]\s*|https?:\/\/)([a-z\d.-]+)/gi);
  const ips = from(/(?<![\w.])(\d{1,3}(?:\.\d{1,3}){3})(?![\w.])/g).concat(
    from(/(?<![\w:])([a-f\d]*:[a-f\d:.]*:[a-f\d:.]*)(?![\w:])/gi),
  );
  const network = [
    ...domains.map((v) => networkKey('domain', v)),
    ...ips.map((v) => networkKey('ip', v)),
    ...from(/\b(?:port\s*[:=]\s*|(?:\d{1,3}\.){3}\d{1,3}:|\[[a-f\d:.]+\]:)(\d{1,5})(?!\d)/gi).map(
      (v) => networkKey('port', v),
    ),
  ].filter((v): v is string => !!v);
  return {
    network: [...new Set(network)],
    accounts: from(/\b(?:user|account)\s*[:=]\s*([\p{L}\p{N}_.@\\-]+)/giu),
    sids: from(/\b(S-\d+(?:-\d+)+)\b/gi),
  };
}

function link(row: SynthesisLink): SynthesisLink {
  const {
    ref,
    label,
    original,
    evidenceId,
    reportId,
    reportSha256,
    artifactSha256,
    memoryImageId,
    noteId,
    human,
    target,
    nativeLocator,
  } = row;
  const candidate = row as CorrelationObject;
  const time = 'sortEpochNs' in row ? (row as SynthesisEvent) : undefined;
  const observed = {
    源时间: time?.rawTimestamp == null ? undefined : String(time.rawTimestamp),
    时间角色: time?.timeRole,
    'UTC 排序键（ns）': time?.sortEpochNs ?? undefined,
    原始路径: candidate.path,
    原始文件名: candidate.name,
    'SHA-256': candidate.hashes?.sha256,
    MD5: candidate.hashes?.md5,
    账户: candidate.accounts?.join('、'),
    SID: candidate.sids?.join('、'),
    PID: candidate.pid,
    命令行: candidate.commandLine,
    归一化网络指标: candidate.network?.join('、'),
  };
  const fields = Object.entries(observed).filter((x): x is [string, string] => Boolean(x[1]));
  return {
    ref,
    label,
    original,
    evidenceId,
    reportId,
    reportSha256,
    artifactSha256,
    memoryImageId,
    noteId,
    human,
    target,
    nativeLocator,
    observations: fields.length
      ? { ...row.observations, ...Object.fromEntries(fields) }
      : row.observations,
  };
}

function conflicts(rows: readonly CorrelationObject[]) {
  const flags: string[] = [];
  for (const algorithm of ['sha256', 'md5'] as const) {
    const values = new Set(
      rows.map((r) => hashKey(r.hashes?.[algorithm], hashAlgorithms[algorithm])).filter(Boolean),
    );
    if (values.size > 1)
      flags.push(`同路径／名称出现不同 ${algorithm === 'sha256' ? 'SHA-256' : 'MD5'}；对象未合并`);
  }
  return flags;
}

export function correlate(
  objects: readonly CorrelationObject[],
  events: readonly SynthesisEvent[],
  seconds: number,
) {
  const buckets = new Map<
    string,
    { dimension: CorrelationResult['dimension']; key: string; rows: CorrelationObject[] }
  >();
  const mentions = new Map<string, CorrelationObject[]>();
  const add = (
    dimension: CorrelationResult['dimension'],
    key: string | undefined,
    row: CorrelationObject,
  ) => {
    if (!key) return;
    const id = dimension + ':' + key;
    let bucket = buckets.get(id);
    if (!bucket) buckets.set(id, (bucket = { dimension, key, rows: [] }));
    if (bucket.rows.at(-1) !== row) bucket.rows.push(row);
  };
  for (const row of objects) {
    for (const key of row.hashMentions ?? []) {
      let hits = mentions.get(key);
      if (!hits) mentions.set(key, (hits = []));
      hits.push(row);
    }
    for (const algorithm of ['sha256', 'md5'] as const) {
      const hash = hashKey(row.hashes?.[algorithm], hashAlgorithms[algorithm]);
      if (hash) add('hash', algorithm + ':' + hash, row);
    }
    const path = row.path && pathKey(row.path);
    const name = row.name || path?.split('/').at(-1);
    if (path?.includes('/')) add('path', 'path:' + path, row);
    if (name?.trim()) add('path', 'name:' + normalize(name), row);
    for (const account of row.accounts ?? []) {
      const full = accountKey(account);
      if (!full) continue;
      add('account', 'account:' + full, row);
      const local = full.split('\\').at(-1)!.split('@')[0];
      if (local) add('account', 'account-name:' + local, row);
    }
    for (const sid of row.sids ?? []) {
      const normalized = sidKey(sid);
      if (normalized) add('account', 'sid:' + normalized, row);
    }
    for (const indicator of row.network ?? []) add('network', indicator, row);
    if (row.pid && /^[0-9]{1,20}$/.test(row.pid)) add('process', 'pid:' + BigInt(row.pid), row);
    if (row.commandLine?.trim()) add('process', 'cmdline:' + row.commandLine.trim(), row);
  }
  const results: CorrelationResult[] = [];
  let references = 0;
  const publish = (
    result: Omit<CorrelationResult, 'id' | 'sources'>,
    rows: readonly SynthesisLink[],
  ) => {
    references += rows.length;
    invariant(
      references <= 500_000,
      'SYNTHESIS_LIMIT',
      '关联命中来源超过 50 万条；未生成不完整结果',
    );
    results.push({ ...result, id: String(results.length + 1), sources: rows.map(link) });
  };
  for (const { dimension, key, rows } of [...buckets.values()].sort(
    (a, b) => compareText(a.dimension, b.dimension) || compareText(a.key, b.key),
  )) {
    if (!cross(rows) || (dimension === 'process' && !rows.some((r) => r.memoryImageId))) continue;
    const hashes = dimension === 'path' ? conflicts(rows) : [];
    const sids = new Set(rows.flatMap((r) => (r.sids ?? []).map(sidKey).filter(Boolean)));
    const byName = key.startsWith('account-name:');
    if (byName) {
      const names = new Set(
        rows
          .flatMap((r) => (r.accounts ?? []).map(accountKey))
          .filter((value) => value.split('\\').at(-1)!.split('@')[0] === key.slice(13)),
      );
      if (names.size <= 1) continue; // The exact-name bucket already captures these hits.
    }
    const sidConflict = (key.startsWith('account:') || byName) && sids.size > 1;
    const flags = [...hashes];
    if (sidConflict) flags.push('同名账户存在不同 SID；身份未合并');
    if (dimension === 'path')
      flags.push('路径分隔符与大小写已归一；保留原值，不能仅凭路径认定同一文件');
    if (key.startsWith('md5:')) flags.push('MD5 存在碰撞风险；须独立核验');
    const shaConflict =
      key.startsWith('md5:') &&
      new Set(rows.map((r) => hashKey(r.hashes?.sha256, 64)).filter(Boolean)).size > 1;
    if (shaConflict) flags.push('MD5 相同但 SHA-256 不同；对象未合并');
    if (key.startsWith('account:')) flags.push('账户名称可能重复或属于不同主机或域');
    if (byName) flags.push('只匹配未限定的账户名；没有用它来合并账户或域');
    const localSid = key.startsWith('sid:') && !key.startsWith('sid:S-1-5-21-');
    if (localSid) flags.push('内建或非账户域 SID 可能跨主机重复');
    if (dimension === 'process')
      flags.push(key.startsWith('pid:') ? 'PID 可复用或跨主机重复；需核对镜像名、时间与主机。'
        : '相同命令行是候选线索；不证明同一进程。');
    if (dimension === 'network') flags.push('共享指标仅是线索；不证明同一主机或通信行为');
    const conflict = hashes.length > 0 || sidConflict || shaConflict;
    const ambiguous = flags.length > 0;
    const strong =
      !conflict && (key.startsWith('sha256:') || (key.startsWith('sid:') && !localSid));
    const moderate =
      !conflict &&
      (key.startsWith('md5:') ||
        key.startsWith('path:') ||
        key.startsWith('ip:') ||
        key.startsWith('domain:'));
    const basis = (
      {
        hash: '匹配已保存的同算法文件摘要',
        path: '匹配归一化完整路径或文件名',
        account: '匹配完整 SID 或归一化账户名称（保留域限定）',
        network: '匹配 IP、域名或端口指标',
        process: key.startsWith('pid:') ? '匹配离线镜像与其他来源中的 PID' : '匹配保留大小写的命令行',
      } as const
    )[dimension as Exclude<typeof dimension, 'time'>];
    publish(
      {
        dimension,
        key,
        basis,
        confidence: strong ? 'strong' : moderate ? 'moderate' : 'weak',
        ambiguous,
        conflict,
        flags,
        nodeKind:
          dimension === 'network'
            ? (key.split(':')[0] as 'ip' | 'domain' | 'port')
            : dimension === 'path'
              ? 'file'
              : (dimension as 'hash' | 'account'),
      },
      rows,
    );
  }

  for (const [key, texts] of mentions) {
    const digests = buckets.get('hash:' + key)?.rows;
    if (!digests) continue;
    const rows = [...texts, ...digests];
    if (!cross(rows)) continue;
    publish(
      {
        dimension: 'hash',
        key: 'text:' + key,
        nodeKind: 'hash',
        basis: '镜像文本中的十六进制串匹配其他来源保存的摘要',
        confidence: 'weak',
        ambiguous: true,
        conflict: false,
        flags: ['文本命中不是对内存中文件的哈希计算，须回到原字节核对。'],
      },
      rows,
    );
  }

  const timed = events.filter((e) => e.convertible && e.sortEpochNs !== null).sort(compareEvents);
  const ns = timed.map((e) => BigInt(e.sortEpochNs!));
  const limit = BigInt(seconds) * 1_000_000_000n;
  // Enumerate maximal inclusive windows, allowing boundary overlap but no nested repeats.
  const counts = new Map<string, number>();
  let end = 0,
    publishedEnd = 0;
  for (let start = 0; start < timed.length; ) {
    while (end < ns.length && ns[end] - ns[start] <= limit) {
      const id = owner(timed[end++]);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    if (counts.size >= 2 && end > publishedEnd) {
      publish(
        {
          dimension: 'time',
          key: ns[start] + '…' + ns[end - 1],
          basis: `不同来源的可换算事件位于 ${seconds} 秒内（UTC 纳秒，含边界）`,
          confidence: 'weak',
          ambiguous: true,
          conflict: false,
          flags: ['时间邻近不代表因果关系；未归并时间未参与'],
          nodeKind: 'event',
        },
        timed.slice(start, end),
      );
      publishedEnd = end;
    }
    const time = ns[start];
    do {
      const id = owner(timed[start++]);
      const count = counts.get(id)! - 1;
      if (count) counts.set(id, count);
      else counts.delete(id);
    } while (start < timed.length && ns[start] === time);
  }
  const strength = { strong: 0, moderate: 1, weak: 2 };
  results.sort(
    (a, b) =>
      Number(b.conflict) - Number(a.conflict) ||
      strength[a.confidence] - strength[b.confidence] ||
      compareText(a.dimension, b.dimension) ||
      (a.dimension === 'time' ? Number(a.id) - Number(b.id) : compareText(a.key, b.key)),
  );
  return results;
}
