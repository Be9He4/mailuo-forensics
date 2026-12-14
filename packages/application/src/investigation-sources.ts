import { createHash } from 'node:crypto';
import { sourceU64 } from '@contracts';
import type {
  FileRecord,
  InvestigationCapture,
  InvestigationLanding,
  InvestigationSource,
  SourceRef,
  TimelineEvent,
  TimelinePage,
} from '@contracts';
import { invariant } from '@domain/errors';
import { fingerprintKey } from '@domain/source-fingerprint';
import type { NativeEvidencePort, WorkspaceRepository } from '@domain/ports';
import type { EvidenceService } from '@modules/evidence/src/service';
import type { SearchService } from '@modules/search/src/service';
import type { BookmarkService } from '@modules/cases/src/bookmarks';
import type { AcquisitionReader } from '@modules/acquisition/src/reader';

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const partition = (v: string) => /(?:^|:)part:(\d+)(?::|$)/.exec(v)?.[1];
const clip = (value: string, limit = 4096) =>
  value.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '');

function fileTimes(node: FileRecord): InvestigationCapture['times'] {
  const roles = {
    modified: '修改',
    accessed: '访问',
    created: '创建',
    mftChanged: 'MFT 变更',
    birth: '生成',
  } as const;
  const tz = node.timestampDisplay?.timeZone;
  return (Object.keys(roles) as (keyof typeof roles)[]).flatMap((key) => {
    const value = node.timestampsOriginal?.[key] ?? (key === 'modified' ? node.modifiedAt : null);
    if (!value) return [];
    return [
      {
        role: roles[key],
        original: value,
        display:
          key === 'modified' && !node.timestampDisplay?.unconvertedFields.includes(key)
            ? node.displayModifiedAt || null
            : null,
        basis:
          key === 'modified'
            ? [
                node.modifiedAtSource ?? node.timestampsOriginal?.modifiedSource,
                tz?.zone,
                tz?.source,
              ]
                .filter(Boolean)
                .join(' · ') || '源文件元数据'
            : '源文件元数据',
        unit: 'source-text',
      },
    ];
  });
}

export function investigationSources(
  repository: WorkspaceRepository,
  evidence: EvidenceService,
  native: NativeEvidencePort,
  searches: SearchService,
  bookmarks: BookmarkService,
  wi: AcquisitionReader,
) {
  return async (
    caseId: string,
    target: InvestigationSource,
    preview: boolean,
  ): Promise<{ capture: InvestigationCapture; landing: InvestigationLanding }> => {
    invariant(target.kind !== 'synthesis', 'INVALID_REQUEST', '请从综合研判页加入固定快照');
    invariant(target.kind !== 'wechat-record', 'INVALID_REQUEST', '微信记录需从微信副本定位');
    invariant(target.kind !== 'memory-artifact', 'INVALID_REQUEST', '内存记录需从离线镜像分析定位');
    if (target.kind === 'wi-record') {
      const { record } = wi.raw(caseId, target.reportId);
      const { row, raw, labels } = wi.row(caseId, target.reportId, target.section, target.index);
      invariant(
        !row.issues.some((issue) => issue.field === '$row'),
        'REPORT_ROW_NOT_FOUND',
        '无法引用结构异常的报告记录',
      );
      const object = ['object', 'name', 'title', 'path', 'query', 'account', 'message', 'id']
        .map((k) => row.fields[k]?.value)
        .find((v) => typeof v === 'string' && v.length);
      const reportedSize = sourceU64.safeParse(
        target.section === 'files' ? row.fields.size?.value : undefined,
      );
      const details = Object.entries(row.fields).flatMap(([k, f]) =>
        f.state === 'value' && f.kind !== 'time'
          ? [`${labels[k] ?? k}：${Array.isArray(f.value) ? f.value.join(' · ') : String(f.value)}`]
          : [],
      );
      return {
        capture: {
          evidenceId: null,
          evidenceLabel: clip(record.sourceName || record.hostname || record.id),
          volumeId: null,
          volumeLabel: null,
          size: reportedSize.success ? reportedSize.data : null,
          ref: {
            basis: 'logical-only',
            origin: target.reportId,
            table: target.section,
            rowIndex: String(target.index),
            limitation: '原报告 SHA-256 与原始数组行号；不推定底层记录偏移',
          },
          sourceDigest: digest([record.sha256, target.reportId, target.section, target.index, raw]),
          reportSha256: record.sha256,
          title: clip(String(object || target.section + ' #' + (target.index + 1))),
          summary:
            clip(details.join('\n'), 16384) || `${target.section} · 原始行号 ${target.index + 1}`,
          times: [
            ...Object.entries(row.fields).flatMap(([k, f]) =>
              f.kind === 'time' && typeof f.value === 'string' && f.value
                ? [
                    {
                      role: clip(labels[k] ?? k, 128),
                      original: clip(f.value, 8192),
                      display: null,
                      basis: 'WI 原报告记录',
                    },
                  ]
                : [],
            ),
            {
              role: '采集开始',
              original: record.started || null,
              display: null,
              basis: 'WI 采集窗口',
            },
            {
              role: '采集结束',
              original: record.finished || null,
              display: null,
              basis: 'WI 采集窗口',
            },
          ],
        },
        landing: {
          kind: 'wi-record',
          reportId: target.reportId,
          section: target.section,
          index: target.index,
        },
      };
    }

    const saved = evidence.require(target.evidenceId);
    invariant(saved.caseId === caseId, 'CASE_EVIDENCE', '引用检材不属于此案件');
    invariant(!saved.detachedAt, 'EVIDENCE_DETACHED', '检材已移除登记，请先恢复原登记');
    const record = await evidence.prepared(saved.id);
    invariant(record.sourceFingerprint, 'EVIDENCE_IDENTITY_UNKNOWN', '缺少检材身份指纹');
    const identity = fingerprintKey(record.sourceFingerprint);
    const evidenceLabel = clip(record.name || record.id);
    const evidenceId = record.id;

    if (target.kind === 'timeline-event') {
      invariant(typeof native.timeline === 'function', 'TIMELINE_UNSUPPORTED', '引擎不支持时间线');
      // A saved projection ID identifies the event, including USN events without a file node.
      if (preview && native.openCase) await native.openCase(record);
      let event: TimelineEvent | undefined;
      for (let page = 0; page < 10; page++) {
        const data = (await native.timeline(record, {
          operation: 'timeline.page',
          evidenceId,
          filter: { start: target.epochSeconds, end: target.epochSeconds, kind: target.eventKind },
          page,
          pageSize: 100,
        })) as TimelinePage;
        event = data.items.find(
          (x) =>
            x.id === target.eventId &&
            x.epochSeconds === target.epochSeconds &&
            x.kind === target.eventKind,
        );
        if (event || BigInt(data.total) <= BigInt((page + 1) * 100)) break;
        invariant(page < 9, 'TIMELINE_REFERENCE_LIMIT', '该秒事件超过 1000 条，无法确认精确引用');
      }
      invariant(event, 'TIMELINE_REFERENCE_MISSING', '时间线中没有相同事件；投影可能已变动');
      const part = partition(event.source);
      return {
        capture: {
          evidenceId,
          evidenceLabel,
          volumeId: part ? 'part:' + part : null,
          volumeLabel: clip(event.source, 512) || null,
          size: null,
          title: clip(event.content || event.action || event.id),
          summary: clip(
            [event.source, event.action, event.sourceId, event.content].join(' · '),
            16384,
          ),
          sourceDigest: digest([identity, event]),
          ref: {
            basis: 'logical-only',
            evidenceId,
            nodeId: event.nodeId,
            partitionId: part,
            origin: event.source,
            rowIndex: event.id,
            limitation: '已保存时间线投影；未推定字节偏移',
          },
          times: [
            {
              role: event.kind === 'usn' ? 'USN 事件' : '文件时间线事件',
              original: event.originalTime || String(event.epochSeconds),
              display: new Date(event.epochSeconds * 1000).toISOString(),
              basis:
                event.modifiedAtSource ??
                (event.originalTime ? '源事件时间与 UTC 投影' : '投影仅保留 Unix 秒'),
              unit: event.originalTime ? 'source-text' : 'unix-seconds',
            },
          ],
        },
        landing: { kind: 'timeline-event', evidenceId, event },
      };
    }

    let landing: InvestigationLanding;
    let node: FileRecord;
    let displayPath: string;
    let localIdentity: unknown;
    let volumeId: string | undefined, volumeLabel: string | undefined;
    let match: Pick<InvestigationCapture, 'matchOffset' | 'matchLength'> = {};
    if (target.kind === 'search-hit') {
      const run = repository.getSearch(target.searchId);
      invariant(
        run?.caseId === caseId && run.evidenceId === evidenceId,
        'SEARCH_NOT_FOUND',
        '搜索命中不属于此案件检材',
      );
      const hit =
        preview && native.locateInvestigationSearch
          ? await native.locateInvestigationSearch(record, run, target.hit)
          : await searches.locate(run.id, target.hit);
      node = hit.node;
      displayPath = hit.displayPath;
      volumeId = hit.volumeKey;
      match = { matchOffset: hit.matchOffset, matchLength: hit.matchLength };
      localIdentity = [
        run.mode,
        run.query,
        run.indexKey,
        hit.encoding,
        hit.preview.offset,
        hit.preview.hex,
      ];
      landing = { kind: 'search-hit', evidenceId, hit };
    } else if (target.kind === 'bookmark') {
      const item = repository.getBookmark(caseId, target.bookmarkId);
      invariant(item?.evidenceId === evidenceId, 'BOOKMARK_NOT_FOUND', '书签不属于此案件检材');
      const hit = await bookmarks.locate(caseId, evidenceId, item.id);
      node = hit.node;
      displayPath = item.file.displayPath;
      localIdentity = item.file;
      landing = { kind: 'file', evidenceId, node, preview: hit.preview };
    } else {
      const found = await evidence.investigationFile(evidenceId, target.nodeId);
      node = found.node;
      displayPath = found.displayPath ?? node.path;
      volumeLabel = found.volumeLabel;
      localIdentity = found.identity;
      const read = preview ? await evidence.preview(evidenceId, node.path, '0', 16384) : undefined;
      if (read) {
        const current = await evidence.investigationFile(evidenceId, target.nodeId);
        invariant(
          read.size === node.size &&
            current.identity === found.identity &&
            current.node.modifiedAt === node.modifiedAt &&
            current.node.size === node.size &&
            JSON.stringify(current.node.native?.view) === JSON.stringify(node.native?.view),
          'INVESTIGATION_SOURCE_CHANGED',
          '读取时源文件已变化',
        );
      }
      landing = { kind: 'file', evidenceId, node, preview: read };
    }
    const part = partition(node.path) ?? (volumeId ? partition(volumeId) : undefined);
    volumeId ??= part ? 'part:' + part : undefined;
    const ref: SourceRef = {
      basis: 'logical-only',
      evidenceId,
      nodeId: node.path,
      displayPath,
      partitionId: part,
      origin: node.native?.view?.kind ?? 'logical-directory',
      limitation:
        target.kind === 'search-hit'
          ? '命中偏移及长度相对于文件内字节；非检材物理地址'
          : '文件逻辑节点；未推定物理区间',
    };
    return {
      capture: {
        evidenceId,
        evidenceLabel,
        volumeId: volumeId ?? null,
        volumeLabel: volumeLabel || null,
        title: clip(node.name || displayPath),
        summary: clip(displayPath, 16384),
        ref,
        times: fileTimes(node),
        size: node.size,
        ...match,
        sourceDigest: digest([
          identity,
          localIdentity,
          node.native?.view,
          node.path,
          node.size,
          node.modifiedAt,
          node.deleted,
          displayPath,
          match,
        ]),
      },
      landing,
    };
  };
}
