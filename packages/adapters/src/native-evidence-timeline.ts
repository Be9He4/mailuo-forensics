import type { NativeReply as Reply } from '@domain/native-result';
import { z } from 'zod';
import type { EvidenceRecord, FileRecord, TimelineRequest } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import {
  toSynthesisNativePage,
  nativeTimelineBuild,
  nativeTimelineExport,
  timelineQuery,
  readTimelineStatistics,
  toTimelinePage,
  toTimelineStatus,
  toUsnPage,
} from './native-timeline';
import { partitions } from './native-bitlocker';
import { modifiedTime } from './native-timezone';
import { nodeSchema, checked } from './native-evidence-state';
import type { NativeEvidenceAdapter } from './native-evidence';
type TimelinePort = ReturnType<NativeEvidenceAdapter['timelinePort']>;
export async function synthesisTimeline(
  port: TimelinePort,
  evidence: EvidenceRecord,
  maxRows: number,
  signal?: AbortSignal,
): Promise<import('@contracts').SynthesisNativeTimeline> {
  if (signal)
    return port.workflowRead(evidence, signal, () => port.synthesisTimeline(evidence, maxRows));
  const state = await port.state(evidence);
  if (!state.caseReady) {
    return { status: { state: 'buildRequired' as const, count: '0', volumes: [] }, events: [] };
  }
  const view = await port.currentView(evidence);
  const { status, stamp } = await port.synthesisStatus(evidence, view);
  if (status.state !== 'ready') return { status, events: [] };
  const count = BigInt(status.count);
  invariant(
    count <= BigInt(maxRows),
    'SYNTHESIS_LIMIT',
    '原生时间线超过快照行数上限；未读取截断结果',
  );
  const events = [];
  for (let skip = 0; skip < Number(count); skip += 500) {
    const page = toSynthesisNativePage(
      await port.request(
        evidence,
        state,
        'timeline events list',
        {
          query: { ...timelineQuery({}, []), data_types: [1, 2, 3] },
          skip,
          limit: 500,
          order: 'asc',
        },
        undefined,
        true,
        view,
      ),
      evidence.id,
    );
    invariant(
      BigInt(page.total) === count && page.items.length === Math.min(500, Number(count) - skip),
      'SYNTHESIS_SOURCE_CHANGED',
      '原生时间线分页时发生变化或含不受支持的类型',
    );
    events.push(...page.items);
  }
  const after = await port.synthesisStatus(evidence, view);
  invariant(
    after.status.state === 'ready' && after.status.count === status.count && after.stamp === stamp,
    'SYNTHESIS_SOURCE_CHANGED',
    '原生时间线读取期间发生变化，请重新读取',
  );
  return { status, events, stamp: JSON.stringify([state.imageId, stamp]) };
}
export async function locateSynthesisEvent(
  port: TimelinePort,
  evidence: EvidenceRecord,
  eventId: string,
  epochSeconds: number,
  kind: import('@contracts').SynthesisNativeEvent['kind'],
  expectedStamp: string,
) {
  await port.state(evidence);
  const view = await port.currentView(evidence);
  invariant(view.state.caseReady, 'CASE_NOT_OPEN', '请先打开此检材的原生案件');
  const verify = async () => {
    const { status, stamp } = await port.synthesisStatus(evidence, view);
    invariant(
      status.state === 'ready' && JSON.stringify([view.state.imageId, stamp]) === expectedStamp,
      'INVESTIGATION_SOURCE_CHANGED',
      '原生时间线已重建或视图已改变，请从当前来源重新读取',
    );
  };
  await verify();
  const query = {
    ...timelineQuery({ start: epochSeconds, end: epochSeconds }, []),
    data_types: [{ file: 1, plugin: 2, usn: 3 }[kind]],
  };
  for (let skip = 0; ; skip += 500) {
    const page = toSynthesisNativePage(
      await port.request(
        evidence,
        view.state,
        'timeline events list',
        { query, skip, limit: 500, order: 'asc' },
        undefined,
        true,
        view,
      ),
      evidence.id,
    );
    view.assertCurrent();
    const event = page.items.find((row) => row.id === eventId && row.kind === kind);
    if (event) {
      await verify();
      return event;
    }
    if (!page.items.length || BigInt(skip + page.items.length) >= BigInt(page.total)) break;
  }
  throw new AppError('TIMELINE_REFERENCE_MISSING', '未找到快照引用的原生时间线事件');
}
export async function timeline(
  port: TimelinePort,
  evidence: EvidenceRecord,
  req: TimelineRequest,
  signal?: AbortSignal,
  workflow = false,
) {
  const statistics =
    req.operation === 'timeline.types' ||
    req.operation === 'timeline.range' ||
    req.operation === 'timeline.buckets'
      ? req
      : undefined;
  const view = statistics ? await port.currentView(evidence) : undefined;
  const state = view?.state ?? (await port.state(evidence));
  const volumes = partitions(state)
    .filter((p) => p.kind.toLowerCase() === 'ntfs')
    .map((p) => `part:${p.id}`);
  invariant(volumes.length, 'TIMELINE_UNSUPPORTED', '首版时间线仅支持已识别的 NTFS 卷');
  const query = async (command: string, args: Record<string, unknown> = {}, timeout?: number) => {
    const raw = await port.request(evidence, state, command, args, timeout, true, view);
    view?.assertCurrent();
    return raw;
  };
  switch (req.operation) {
    case 'timeline.types':
    case 'timeline.range':
    case 'timeline.buckets':
      invariant(state.caseReady, 'CASE_NOT_OPEN', '请先打开此检材的原生案件');
      return readTimelineStatistics(query, req, volumes) satisfies Reply<typeof req.operation>;
    case 'timeline.status':
      return (
        state.caseReady
          ? toTimelineStatus(await query('timeline get'), volumes)
          : { state: 'buildRequired', volumes, count: '0' }
      ) satisfies Reply<typeof req.operation>;
    case 'timeline.build': {
      if (!state.caseReady) await port.openCase(evidence);
      for (const volume of volumes)
        await port.searchAdapter.ensureIndexes(
          evidence,
          state,
          signal ?? new AbortController().signal,
          () => {},
          volume,
        );
      const build = () => query('timeline build', {}, 30 * 60_000);
      const built = nativeTimelineBuild.parse(
        await (workflow && signal
          ? port.cancellableRequest(evidence.id, state, signal, build)
          : build()),
      );
      invariant(built.status === 'success', 'TASK_CANCELLED', '构建已取消，时间线可能不完整');
      return built satisfies Reply<typeof req.operation>;
    }
    case 'timeline.page':
    case 'timeline.export': {
      invariant(state.caseReady, 'TIMELINE_REQUIRED', '请先建立时间线');
      const status = toTimelineStatus(await query('timeline get'), volumes);
      invariant(
        status.state === 'ready',
        'TIMELINE_NOT_READY',
        status.detail ?? '请建立或更新此检材的时间线',
      );
      const filter = timelineQuery(req.filter, volumes);
      return (
        req.operation === 'timeline.page'
          ? toTimelinePage(
              await query('timeline events list', {
                query: filter,
                skip: req.page * req.pageSize,
                limit: req.pageSize,
                order: 'asc',
              }),
              evidence.id,
            )
          : nativeTimelineExport.parse(
              await query(
                'timeline events export',
                {
                  query: filter,
                  destination: req.destination,
                },
                30 * 60_000,
              ),
            )
      ) satisfies Reply<typeof req.operation>;
    }
    case 'timeline.usn':
      invariant(volumes.includes(req.volume), 'TIMELINE_VOLUME', '不是当前检材的 NTFS 卷');
      return toUsnPage(
        await query('files usn-journal records list', {
          nodeId: req.volume,
          pageSize: 50,
          ...(req.cursor ? { cursor: req.cursor } : {}),
        }),
      ) satisfies Reply<typeof req.operation>;
    case 'timeline.locate': {
      const volume = req.nodeId.split(':').slice(1, 3).join(':');
      invariant(volumes.includes(volume), 'TIMELINE_VOLUME', '不是当前检材的 NTFS 卷');
      const raw = await query('files get', { nodeId: req.nodeId });
      const node = checked(nodeSchema, raw);
      invariant(
        node.id === req.nodeId && (node.kind === 'file' || node.kind === 'dir'),
        'TIMELINE_SOURCE',
        '此事件没有可打开的文件或目录',
      );
      state.nodes.set(node.id, node, checked(z.object({ path: z.string() }), raw).path);
      if (node.kind === 'dir') {
        return {
          node: {
            name: node.name,
            path: node.id,
            kind: 'directory',
            size: node.size,
            ...modifiedTime(node, port.nodeDisplays.get(node) ?? node.timestampDisplay),
            deleted: node.deleted,
            readable: true,
            native: port.source(evidence, state, node.id),
            raw: node,
          } satisfies FileRecord,
        } satisfies Reply<typeof req.operation>;
      }
      const found = await port.context(evidence, node.id);
      const preview = await port.preview(evidence, node.id, '0', 512);
      return { node: found.node, preview } satisfies Reply<typeof req.operation>;
    }
  }
}
