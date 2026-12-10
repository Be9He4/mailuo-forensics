import { z } from 'zod';
import type {
  EvidenceRecord,
  FileProgress,
  SearchRun,
  SearchPage,
  SearchLocation,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { sourceView } from './native-ios';
import { hasBitlocker, partitions, partitionView, bitlockerStatus } from './native-bitlocker';
import { nodeSchema, sourcePathKey, openedIdentitySchema, checked } from './native-evidence-state';
import type { NativeEvidenceAdapter } from './native-evidence';
type SearchPort = ReturnType<NativeEvidenceAdapter['searchPort']>;
export async function search(
  port: SearchPort,
  evidence: EvidenceRecord,
  run: SearchRun,
  signal: AbortSignal,
  progress: FileProgress,
  publish: (run: SearchRun) => void = () => {},
): Promise<SearchRun> {
  const state = await port.state(evidence);
  invariant(
    !state.activeDerived,
    'DERIVED_VIEW_READ_ONLY',
    '派生视图支持直接浏览、读取及导出；索引搜索请切回原始检材',
  );
  invariant(
    port.sessions.get(evidence.id)?.generation === state.generation,
    'ENGINE_SESSION_CLOSED',
    '会话正在释放',
  );
  invariant(!port.jobs.has(evidence.id), 'FILE_TASK_BUSY', '此检材已有长任务');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const done = (async () => {
    if (hasBitlocker(state)) {
      invariant(
        state.selectedVolume && (!run.volumeKey || run.volumeKey === state.selectedVolume),
        'PARTITION_REQUIRED',
        '请先选择搜索分区',
      );
      const selected = partitions(state).find((p) => `part:${p.id}` === state.selectedVolume)!;
      if (selected.kind.toLowerCase() === 'bitlocker') {
        await bitlockerStatus(state);
        invariant(
          state.bde?.get(selected.id)?.locked === false,
          'BITLOCKER_VIEW_REQUIRED',
          '请先解锁当前分区',
        );
      }
      run = { ...run, volumeKey: state.selectedVolume };
    }
    run = { ...run, view: partitionView(state, evidence.id) ?? sourceView(state) };
    publish(run);
    invariant((await port.identity(evidence)) === state.identity, 'SOURCE_CHANGED', '检材源已变化');
    const result = await port.searchAdapter.run(
      evidence,
      run,
      state,
      controller.signal,
      progress,
      async () => {
        state.refreshing = true;
        state.viewEpoch = (state.viewEpoch ?? 0) + 1;
        await port.mountSessions.get(state.session)?.close();
        port.mountSessions.delete(state.session);
        await state.session.request('images close', { imageId: state.imageId });
        state.nodes.refresh((node) => port.refreshedFolderNodes.add(node));
        const opened = checked(
          z.object({ id: z.string() }).passthrough(),
          await state.session.request('searches sources open', {
            path: evidence.sourcePath,
            expectedIdentity: {
              path: evidence.sourceFingerprint!.path,
              device: evidence.sourceFingerprint!.device,
              fileId: evidence.sourceFingerprint!.fileId,
            },
          }),
        );
        const expected = evidence.sourceFingerprint!;
        const actual = checked(openedIdentitySchema, opened.sourceIdentity);
        invariant(
          sourcePathKey(actual.path) === sourcePathKey(expected.path) &&
            actual.device === expected.device &&
            actual.fileId === expected.fileId,
          'SOURCE_CHANGED',
          '搜索重新打开的目录与登记身份不符',
        );
        state.imageId = opened.id;
        state.rootImageId = opened.id;
        state.rootOpened = opened;
        state.opened = opened;
        state.refreshing = false;
      },
      publish,
    );
    invariant(
      (await port.identity(evidence)) === state.identity,
      'SOURCE_CHANGED',
      '搜索期间源检材变化',
    );
    return result;
  })();
  const job = { generation: state.generation, controller, done };
  port.jobs.set(evidence.id, job);
  let failed = false;
  try {
    return await done;
  } catch (error) {
    failed =
      state.refreshing ||
      !(error instanceof AppError) ||
      error.code.startsWith('ENGINE_') ||
      error.code === 'SOURCE_CHANGED';
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    if (port.jobs.get(evidence.id) === job) port.jobs.delete(evidence.id);
    if (failed) await port.releaseGeneration(evidence.id, state.generation);
  }
}
export async function searchPage(
  port: SearchPort,
  evidence: EvidenceRecord,
  run: SearchRun,
  cursor: string | null,
  size: number,
): Promise<SearchPage> {
  if (run.mode === 'content') {
    const entry = port.sessions.get(evidence.id);
    const job = port.jobs.get(evidence.id);
    invariant(
      !job || job.generation === entry?.generation,
      'ENGINE_SESSION_CLOSED',
      '会话正在收束搜索，请稍后查看历史',
    );
    const live = entry ? await entry.ready : undefined;
    return port.searchAdapter.page(evidence, run, cursor, size, live?.caseReady ? live : undefined);
  }
  await port.state(evidence);
  const { state, assertCurrent } = await port.currentView(evidence);
  port.requireView(state, run);
  invariant((await port.identity(evidence)) === state.identity, 'SOURCE_CHANGED', '检材源已变化');
  assertCurrent();
  const page = await port.searchAdapter.page(evidence, run, cursor, size, state);
  assertCurrent();
  return page;
}
export async function locateInvestigationSearch(
  port: SearchPort,
  evidence: EvidenceRecord,
  run: SearchRun,
  id: string,
) {
  // EX03 has an independently saved source digest. Reuse only the same index,
  // not a newly built index or an unrestricted rerun of the old query.
  if (run.mode === 'name' && !(await port.state(evidence)).caseReady) await port.openCase(evidence);
  return port.locateSearchRecord(evidence, run, id, true);
}
export async function locateSearchRecord(
  port: SearchPort,
  evidence: EvidenceRecord,
  run: SearchRun,
  id: string,
  retainedReference: boolean,
): Promise<SearchLocation> {
  await port.state(evidence);
  const view = await port.currentView(evidence);
  const { state, assertCurrent } = view;
  port.requireView(state, run);
  invariant(
    !port.jobs.has(evidence.id) || port.jobs.get(evidence.id)?.generation === state.generation,
    'ENGINE_SESSION_CLOSED',
    '旧搜索正在收束，请稍后定位',
  );
  const hit = await port.searchAdapter.find(evidence, run, id, state, retainedReference);
  assertCurrent();
  port.assertNodeInView(state, hit.nodeId);
  const info = await port.request(
    evidence,
    state,
    'files get',
    { nodeId: hit.nodeId },
    undefined,
    true,
    { assertCurrent },
  );
  assertCurrent();
  const raw = { node: checked(nodeSchema, info) };
  const location = checked(z.object({ path: z.string() }).passthrough(), info);
  invariant(
    raw.node.kind === 'file' && raw.node.id === hit.nodeId && raw.node.size === hit.size,
    'HIT_CHANGED',
    '命中文件元数据已变化，请重新搜索',
  );
  state.nodes.set(raw.node.id, raw.node, location.path);
  const offset = BigInt(hit.offset);
  const start = offset > 64n ? offset - 64n : 0n;
  const window = BigInt(hit.length) + 128n;
  const length = Number(window > 65536n ? 65536n : window < 512n ? 512n : window);
  const preview = await port.preview(evidence, hit.nodeId, start.toString(), length, view);
  if (run.mode === 'content') {
    const expected = Buffer.from(run.query, run.encoding === 'UTF-16LE' ? 'utf16le' : 'utf8');
    const actual = Buffer.from(preview.hex, 'hex').subarray(
      Number(offset - start),
      Number(offset - start) + expected.length,
    );
    invariant(
      hit.length === String(expected.length) && actual.equals(expected),
      'HIT_CHANGED',
      '当前字节与历史命中不符，请重新搜索',
    );
  }
  const context = await port.context(evidence, hit.nodeId, view);
  assertCurrent();
  return {
    volumeKey: hit.volumeKey,
    node: context.node,
    displayPath: location.path,
    preview,
    matchOffset: hit.offset,
    matchLength: hit.length,
    ...(run.mode === 'content' ? { encoding: run.encoding } : {}),
  };
}
