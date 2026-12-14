import { createHash } from 'node:crypto';
import { memoryDigestInput, memoryTimes } from '@modules/memory/src/service';
import { storedDigests } from '@contracts';
import type {
  EvidenceRecord,
  InvestigationDocument,
  MemoryImageSummary,
  MemoryResult,
  ReportSection,
  SynthesisEvent,
  SynthesisLink,
  SynthesisSource,
  SynthesisNativeEvent,
  SynthesisNativeTimeline,
  WiMarksDocument,
} from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { fingerprintKey } from '@domain/source-fingerprint';
import type { NativeEvidencePort, WorkspaceRepository } from '@domain/ports';
import type { AcquisitionReader } from '@modules/acquisition/src/reader';
import {
  type CorrelationObject,
  textIndicators,
  networkKey,
} from '@modules/investigation/src/correlation';
import { compareEvents, compareText, projectTime } from '@modules/timeline/src/projection';
import type { SearchService } from '@modules/search/src/service';
import { savedWiTimelines } from '@adapters/saved-wi-timeline';

const MAX_ROWS = 250_000;
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const string = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
const field = (row: Record<string, unknown>, ...keys: string[]) =>
  keys.map((key) => string(row[key])).find(Boolean);
const networkField = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const bounded = (s: string) => s.slice(0, 16384);
const logical = '逻辑行或字段；未推定检材物理偏移';
const part = (s: string) => /(?:^|[:· ]+)part:(\d+)(?::|$)/.exec(s)?.[1];
const fromUserDir = (path: string) =>
  /(?:^|[\\/])(?:Users|Documents and Settings|home)[\\/]([^\\/]+)/i.exec(path)?.[1];
const list = (...items: (string | undefined)[]) => items.filter((v): v is string => !!v);

function nativeLink(
  record: EvidenceRecord,
  event: SynthesisNativeEvent,
  stamp: string,
): SynthesisLink {
  return {
    label: record.name,
    original: event.content || event.action || event.sourceId,
    evidenceId: record.id,
    nativeLocator: { eventId: event.id, kind: event.kind, epochSeconds: event.epochSeconds, stamp },
    observations:
      event.kind !== 'plugin'
        ? undefined
        : {
            ...(event.runId ? { 插件运行: event.runId } : {}),
            ...(event.recordId ? { '插件记录 ID': event.recordId } : {}),
            ...(event.recordType ? { 插件记录类型: event.recordType } : {}),
          },
    ref: {
      basis: 'logical-only',
      evidenceId: record.id,
      partitionId: part(event.source),
      nodeId: event.nodeId,
      origin: event.source,
      link: event.sourceId,
      displayPath: event.kind === 'file' ? event.content : undefined,
      table: 'timeline',
      rowIndex: event.id,
      column: event.field ?? 'timestamp',
      limitation:
        event.kind === 'plugin' ? '插件原生投影；当前接口仅提供 Unix 秒。' + logical : logical,
    },
  };
}

function wiObject(
  link: SynthesisLink,
  section: ReportSection,
  r: Record<string, unknown>,
): CorrelationObject {
  const path = ['processes', 'files'].includes(section) ? field(r, 'path') : undefined;
  const name = ['processes', 'files'].includes(section) ? field(r, 'name') : undefined;
  const accounts = list(
    field(r, 'user'),
    section === 'accounts' ? field(r, 'name') : undefined,
    section === 'group_members' ? field(r, 'member') : undefined,
  );
  const sids = list(field(r, 'sid', 'user_sid', 'account_sid'));
  const network = [
    ...['local_addr', 'remote_addr', 'client_ip', 'source_ip', 'ip'].map((key) =>
      networkKey('ip', networkField(r[key])),
    ),
    ...['local_port', 'remote_port'].map((key) => networkKey('port', networkField(r[key]))),
    ...(section === 'dns_cache'
      ? [
          networkKey('domain', networkField(r.name)),
          networkKey('ip', networkField(r.data)),
          /^(?:CNAME|PTR|NS)$/i.test(networkField(r.rtype))
            ? networkKey('domain', networkField(r.data))
            : undefined,
        ]
      : []),
  ].filter((v): v is string => !!v);
  const hashes = ['processes', 'files'].includes(section)
    ? { sha256: field(r, 'sha256'), md5: field(r, 'md5') }
    : undefined;
  return {
    ...link,
    path,
    name,
    accounts,
    sids,
    hashes,
    network,
    pid: ['processes', 'connections'].includes(section) ? pid(r.pid ?? r.process_id) : undefined,
    commandLine:
      section === 'processes' ? field(r, 'command_line', 'cmdline', 'commandLine') : undefined,
  };
}

const pid = (value: unknown) => {
  const text =
    typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : string(value);
  return text && /^[0-9]{1,20}$/.test(text) && BigInt(text) > 0n ? text : undefined;
};

export async function synthesisInput(
  doc: InvestigationDocument,
  repository: WorkspaceRepository,
  wi: AcquisitionReader,
  native: NativeEvidencePort,
  searches: SearchService,
  dataRoot: string,
  assertIdle: (id: string) => void,
  reportMarks: (caseId: string, reportId: string) => Promise<WiMarksDocument>,
  signal?: AbortSignal,
  memory?: AsyncIterable<{ image: MemoryImageSummary; result: MemoryResult }>,
) {
  const { caseId } = doc;
  const events: SynthesisEvent[] = [],
    sources: SynthesisSource[] = [],
    objects: CorrelationObject[] = [];
  const checkLimit = (extra = 0) =>
    invariant(
      events.length + objects.length + extra <= MAX_ROWS,
      'SYNTHESIS_LIMIT',
      '固定输入超过 25 万条；未建立截断快照',
    );
  const addEvent = (
    s: SynthesisSource,
    link: SynthesisLink,
    eventType: string,
    timeRole: string,
    raw: unknown,
    unixSeconds?: number,
  ) => {
    checkLimit(1);
    events.push({
      ...link,
      id: String(events.length + 1),
      sourceKey: s.key,
      sourceKind: s.kind,
      eventType,
      timeRole,
      ...projectTime(raw, unixSeconds),
    });
  };

  const records = repository
    .listEvidence()
    .filter((r) => r.caseId === caseId && !r.detachedAt)
    .sort((a, b) => compareText(a.id, b.id));
  const allReports = repository.listAcquisitions();
  const reports = allReports
    .filter((r) => r.caseId === caseId)
    .sort((a, b) => compareText(a.id, b.id));
  const addObject = (row: CorrelationObject) => {
    checkLimit(1);
    objects.push(row);
  };
  for (const record of records) {
    signal?.throwIfAborted();
    assertIdle(record.id);
    const source: SynthesisSource = {
      key: 'native:' + record.id,
      kind: 'native',
      label: record.name,
      count: null,
    };
    const knownFiles = new Map<string, SynthesisLink>();
    if (record.kind === 'native') {
      sources.push(source);
      let snapshot: SynthesisNativeTimeline | undefined;
      try {
        snapshot = await native.synthesisTimeline?.(
          record,
          MAX_ROWS - events.length - objects.length,
          signal,
        );
      } catch (error) {
        if (!(error instanceof AppError && error.code === 'SYNTHESIS_NATIVE_VERSION')) throw error;
        source.detail = error.message;
      }
      if (snapshot?.status.state === 'ready') {
        invariant(snapshot.stamp, 'SYNTHESIS_SOURCE_CHANGED', '原生时间线缺少固定投影标识');
        for (const event of snapshot.events) {
          const link = nativeLink(record, event, snapshot.stamp);
          const role =
            event.kind === 'plugin'
              ? event.action || 'Plugin Event'
              : event.kind === 'usn'
                ? 'USN Event'
                : event.modifiedAtSource === 'ntfs-mft-file-name'
                  ? 'MFT $FILE_NAME Modified'
                  : event.modifiedAtSource === 'ntfs-directory-index'
                    ? 'NTFS Directory Index Modified'
                    : 'NTFS File Modified';
          const eventType = { file: 'NTFS 文件时间', usn: 'NTFS USN', plugin: '原生插件时间线' }[
            event.kind
          ];
          addEvent(source, link, eventType, role, event.originalTime, event.epochSeconds);
          if (event.kind === 'file') {
            const path = event.content;
            if (event.nodeId && !knownFiles.has(event.nodeId)) knownFiles.set(event.nodeId, link);
            addObject({ ...link, path, accounts: list(fromUserDir(path)) });
          }
        }
        source.count = snapshot.events.length;
      } else {
        source.detail ??= snapshot
          ? '原生时间线未就绪：' + (snapshot.status.detail ?? snapshot.status.state)
          : '此引擎不提供统一时间线查询';
      }
    }
    if (record.kind === 'native' && native.caseFacts) {
      try {
        const digests = storedDigests.parse(
          await native.caseFacts(record, {
            operation: 'evidence.digestsList',
            evidenceId: record.id,
          }),
        );
        for (const [nodeId, hashes] of Object.entries(digests).sort(([a], [b]) =>
          compareText(a, b),
        )) {
          if (!hashes.sha256 && !hashes.md5) continue;
          const path = knownFiles.get(nodeId)?.original;
          addObject({
            evidenceId: record.id,
            label: record.name,
            original: path ?? nodeId,
            path,
            hashes: { sha256: hashes.sha256, md5: hashes.md5 },
            accounts: path ? list(fromUserDir(path)) : undefined,
            target: { kind: 'file', evidenceId: record.id, nodeId },
            ref: {
              basis: 'logical-only',
              evidenceId: record.id,
              nodeId,
              displayPath: path,
              table: 'native.file_digests',
              limitation: '原生案件保存的文件摘要；' + logical,
            },
          });
        }
      } catch (error) {
        if (
          !(
            error instanceof AppError &&
            ['CASE_NOT_OPEN', 'ENGINE_SESSION_CLOSED', 'CASE_LOCKED'].includes(error.code)
          )
        )
          throw error;
        source.detail = [source.detail, '原生文件摘要：' + error.message]
          .filter(Boolean)
          .join('；');
      }
    }
    for (let page = 0; ; page++) {
      const reply = repository.listFileOperations(caseId, record.id, page, 100);
      for (const op of reply.items) {
        const result = op.result;
        if (
          op.caseId !== caseId ||
          op.evidenceId !== record.id ||
          op.state !== 'succeeded' ||
          !result ||
          !record.sourceFingerprint ||
          !op.sourceFingerprint ||
          fingerprintKey(record.sourceFingerprint) !== fingerprintKey(op.sourceFingerprint)
        )
          continue;
        const path = op.displayPath;
        addObject({
          evidenceId: record.id,
          label: record.name,
          original: path,
          path,
          name: result.node.name,
          hashes: { sha256: result.sha256 },
          accounts: list(fromUserDir(path)),
          target: { kind: 'file', evidenceId: record.id, nodeId: op.nodeId },
          ref: {
            basis: 'logical-only',
            evidenceId: record.id,
            nodeId: op.nodeId,
            displayPath: path,
            origin: op.id,
            table: 'file_operations',
            column: 'sha256',
            limitation: '已保存的文件操作摘要；' + logical,
          },
        });
      }
      if ((page + 1) * 100 >= reply.total) break;
    }
    for (const run of repository.listSearches(record.id)) {
      if (
        run.caseId !== caseId ||
        run.evidenceId !== record.id ||
        run.state !== 'succeeded' ||
        run.mode !== 'content'
      )
        continue;
      let cursor: string | null = null;

      try {
        do {
          const rows = await searches.page(run.id, cursor, 100);
          if ((rows.expired || rows.partial) && !source.detail?.includes('存在过期或部分内容命中'))
            source.detail = [source.detail, '存在过期或部分内容命中'].filter(Boolean).join('；');
          for (const hit of rows.items) {
            const path = hit.path;
            const sample = hit.context || run.query;
            const indicators = textIndicators(sample);
            if (
              !indicators.network.length &&
              !indicators.accounts.length &&
              !indicators.sids.length
            )
              continue;
            addObject({
              evidenceId: record.id,
              label: record.name,
              original: sample,
              ...indicators,
              target: { kind: 'search-hit', evidenceId: record.id, searchId: run.id, hit: hit.id },
              ref: {
                basis: 'logical-only',
                evidenceId: record.id,
                nodeId: hit.nodeId,
                displayPath: path,
                origin: run.id,
                link: hit.id,
                limitation: `已保存的内容命中，文件内字节范围 ${hit.offset} + ${hit.length}；${logical}`,
              },
            });
          }
          invariant(
            !rows.nextCursor || rows.nextCursor !== cursor,
            'SYNTHESIS_SOURCE_CHANGED',
            '内容命中游标没有推进',
          );
          cursor = rows.nextCursor;
        } while (cursor);
      } catch (err) {
        if (
          !(
            err instanceof AppError &&
            ['SEARCH_REFERENCE_MISSING', 'SEARCH_EXPIRED', 'SEARCH_STALE'].includes(err.code)
          )
        )
          throw err;
        source.detail = [source.detail, errorMessage(err)].filter(Boolean).join('；');
      }
    }
  }

  signal?.throwIfAborted();
  const saved = await savedWiTimelines(dataRoot, caseId, allReports);
  const notes: SynthesisSource = {
    key: 'note:' + caseId,
    label: '调查笔记与本案标注',
    kind: 'note',
    count: 0,
  };
  sources.push(notes);
  for (const report of reports) {
    signal?.throwIfAborted();
    const label = report.sourceName || report.hostname || report.id;
    const source: SynthesisSource = {
      key: 'wi-original:' + report.id,
      label,
      kind: 'wi-original',
      count: null,
    };
    const { info, rows } = wi.snapshotSection(caseId, report.id, 'timeline');
    sources.push(source);
    const wiLink = (section: ReportSection, i: number, original: string): SynthesisLink => ({
      reportId: report.id,
      reportSha256: report.sha256,
      label,
      original,
      ref: {
        basis: 'logical-only',
        origin: report.id,
        table: section,
        rowIndex: String(i),
        column: section === 'timeline' ? 'time' : undefined,
        limitation: logical,
      },
      target: { kind: 'wi-record', reportId: report.id, section, index: i },
    });
    source.count = info.total;
    source.detail = info.message;
    rows.forEach((value, i) => {
      const row = object(value);
      const original = row
        ? list(field(row, 'title'), field(row, 'detail')).join(' · ')
        : JSON.stringify(value);
      const link = wiLink('timeline', i, original || '原报告行 #' + (i + 1));
      if (!row) delete link.target;
      addEvent(source, link, 'WI 报告时间线', 'WI Event', row?.time);
    });
    for (const section of [
      'files',
      'processes',
      'accounts',
      'group_members',
      'sessions',
      'connections',
      'dns_cache',
      'events',
      'neighbors',
    ] as const) {
      const { info, rows } = wi.snapshotSection(caseId, report.id, section);
      if (info.state === 'invalid')
        source.detail = [source.detail, info.label + '：' + info.message]
          .filter(Boolean)
          .join('；');
      rows.forEach((value, i) => {
        const row = object(value);
        if (!row) return;
        const info = list(
          field(row, 'path', 'name', 'title', 'member', 'process'),
          field(row, 'user', 'sid'),
          field(row, 'remote_addr', 'client_ip', 'source_ip', 'ip'),
          field(row, 'remote_port', 'local_port'),
        ).join(' · ');
        const infoText = info || section + ' #' + (i + 1);
        const input = wiObject(wiLink(section, i, infoText), section, row);
        if (
          input.path ||
          input.name ||
          input.accounts?.length ||
          input.sids?.length ||
          input.network?.length ||
          input.hashes?.sha256 ||
          input.hashes?.md5
        )
          addObject(input);
      });
    }
    const markDoc = await reportMarks(caseId, report.id);
    for (const mark of [...markDoc.marks].sort((a, b) => compareText(a.key, b.key))) {
      const [, section, index] = mark.key.split(':');
      const link: SynthesisLink = {
        label,
        original: list(mark.object, mark.tag ?? undefined, mark.note).join(' · '),
        reportId: report.id,
        reportSha256: report.sha256,
        human: true,
        target: {
          kind: 'wi-record',
          reportId: report.id,
          section: section as ReportSection,
          index: Number(index),
        },
        ref: {
          basis: 'logical-only',
          origin: report.id,
          table: 'wi_case_marks',
          link: mark.key,
          column: 'time',
          limitation: '本案人工标注，不是原报告；回跳其标注对象',
        },
      };
      addEvent(notes, link, 'WI 本案标注', 'Analysis Annotation', mark.time);
      notes.count!++;
      const indicators = textIndicators(mark.note);
      if (indicators.network.length || indicators.accounts.length || indicators.sids.length)
        addObject({ ...link, ...indicators });
    }
    const seen = new Set<string>();
    for (const run of saved.runs.filter((r) => r.reportId === report.id)) {
      if (seen.has(run.sha256)) continue;
      seen.add(run.sha256);
      const derived: SynthesisSource = {
        key: 'wi-derived:' + report.id + ':' + run.sha256,
        label,
        kind: 'wi-derived',
        count: run.analysis.timeline.length,
        detail: '离线研判参考时钟：' + run.analysis.referenceTime,
      };
      sources.push(derived);
      run.analysis.timeline.forEach((row, i) =>
        addEvent(
          derived,
          {
            reportId: report.id,
            reportSha256: report.sha256,
            artifactSha256: run.sha256,
            label,
            original: [row.title, row.detail].filter(Boolean).join(' · '),
            ref: {
              basis: 'logical-only',
              origin: report.id,
              table: 'derived-analysis.json/timeline',
              rowIndex: String(i),
              column: 'time',
              link: run.name,
              limitation: 'W3 派生运行，非原报告条目；' + logical,
            },
          },
          'WI W3 派生时间线',
          'WI Derived Event',
          row.time,
        ),
      );
    }
  }
  for await (const { image, result } of memory ?? []) {
    signal?.throwIfAborted();
    const { run, rows } = result;
    const source: SynthesisSource = {
      key: 'memory-artifact:' + run.id,
      kind: 'memory-artifact',
      label: '离线内存镜像 · ' + image.name,
      count: rows.length,
      detail: [
        run.input.plugin +
          ' · ' +
          (run.engine === 'builtin' ? '内置检视 ' : 'Volatility ') +
          (run.engineVersion ?? '版本未知'),
        ...(run.state === 'partial' ? ['部分完成'] : []),
        ...run.warnings,
      ].join('；'),
    };
    sources.push(source);
    for (const artifact of rows) {
      const r = artifact.fields;
      const sourceLink = (original: string): SynthesisLink => ({
        label: source.label,
        original: bounded(original),
        memoryImageId: image.id,
        artifactSha256: createHash('sha256')
          .update(memoryDigestInput(image, run, artifact))
          .digest('hex'),
        target: artifact.target,
        ref: artifact.ref,
        observations: {
          来源: '离线内存镜像',
          '镜像 SHA-256': image.sha256,
          插件: run.input.plugin,
        },
      });
      if (run.input.plugin === 'ioc-scan') {
        // Bytes can mention a digest or host without being the hashed file or a socket.
        const candidates = Array.isArray(r.iocs)
          ? r.iocs.filter((v): v is string => typeof v === 'string')
          : [];
        const network = new Set<string>();
        const hashMentions = new Set<string>();
        for (const candidate of candidates) {
          if (/^(?:[a-f\d]{64}|[a-f\d]{32})$/i.test(candidate)) {
            hashMentions.add(
              (candidate.length === 64 ? 'sha256:' : 'md5:') + candidate.toLowerCase(),
            );
          } else {
            let host = candidate;
            if (/^https?:\/\//i.test(candidate)) {
              try {
                host = new URL(candidate).hostname;
              } catch {
                continue;
              }
            }
            const key = networkKey('ip', host) ?? networkKey('domain', host);
            if (key) network.add(key);
          }
        }
        if (network.size || hashMentions.size) {
          const link = sourceLink(field(r, 'text') ?? artifact.title);
          addObject({
            ...link,
            observations: { ...link.observations, 依据: '镜像可打印文本中的 IOC 候选' },
            network: [...network],
            hashMentions: [...hashMentions],
          });
        }
        continue;
      }
      const path = field(r, 'FileFullPath', 'FullPath', 'Path');
      const name = field(r, 'ImageFileName', 'Process', 'Owner', 'Name', 'BaseDllName');
      const commandLine = field(r, 'Args', 'CommandLine', 'Command line');
      const processId = pid(r.PID ?? r.Pid);
      const network = ['LocalAddr', 'ForeignAddr', 'RemoteAddr'].flatMap((k) => {
        const key = networkKey('ip', networkField(r[k]));
        return key ? [key] : [];
      });
      const hashes = {
        sha256: field(r, 'SHA256', 'SHA-256', 'sha256'),
        md5: field(r, 'MD5', 'md5'),
      };
      const times = memoryTimes(artifact);
      if (
        !path &&
        !name &&
        !commandLine &&
        !processId &&
        !network.length &&
        !hashes.sha256 &&
        !hashes.md5 &&
        !times.length
      )
        continue;
      const link = sourceLink(list(name ?? artifact.title, commandLine, ...network).join(' · '));
      if (path || name || commandLine || processId || network.length || hashes.sha256 || hashes.md5)
        addObject({ ...link, path, name, commandLine, pid: processId, network, hashes });
      for (const [role, time] of times)
        addEvent(
          source,
          { ...link, ref: { ...link.ref, column: role } },
          '离线内存 · ' + run.input.plugin,
          role,
          time,
        );
    }
  }
  for (const note of [...doc.notes].sort((a, b) => compareText(a.id, b.id))) {
    const noteLink = (column: string, original: string): SynthesisLink => ({
      label: note.title,
      original,
      noteId: note.id,
      human: true,
      ref: {
        basis: 'logical-only',
        origin: caseId,
        table: 'investigation.notes',
        nodeId: note.id,
        column,
        limitation: '人工记录；不作为原始证据时间',
      },
    });
    addEvent(notes, noteLink('createdAt', note.title), '笔记创建', 'Analysis Note', note.createdAt);
    notes.count!++;
    note.history.forEach((revision, i) => {
      const link = noteLink('history.at', note.title);
      link.ref.rowIndex = String(i);
      addEvent(notes, link, '笔记更新', 'Analysis Note', revision.at);
      notes.count!++;
    });
    const indicators = textIndicators(note.title + '\n' + note.markdown);
    if (indicators.network.length || indicators.accounts.length || indicators.sids.length)
      addObject({ ...noteLink('markdown', bounded(note.markdown || note.title)), ...indicators });
  }
  return {
    sources,
    events: events.sort(compareEvents),
    objects,
    warnings: [
      ...(saved.unreadable ? [`${saved.unreadable} 份已保存的离线研判结果不可读取或验证。`] : []),
      ...(saved.ambiguous
        ? [
            `${saved.ambiguous} 份旧版离线研判结果匹配多个报告登记，无法确定所属；请从本案报告重算。`,
          ]
        : []),
    ],
  };
}
