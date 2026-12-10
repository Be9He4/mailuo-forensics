import { type NativeMountRequest } from '@contracts';
import { appendFile, lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { EvidenceRecord } from '@contracts';
import type { MountPathPolicy } from '@domain/ports';
import { NativeMountSession, requireWindowsMounts, runMountDisk } from './native-mount-disks';
import { invariant } from '@domain/errors';
import { nativeCasePath } from './native-search';
import type { NativeEvidenceAdapter } from './native-evidence';
type StoragePort = ReturnType<NativeEvidenceAdapter['storagePort']>;
export async function physicalDisks(port: StoragePort) {
  requireWindowsMounts();
  invariant(!port.isClosed(), 'ENGINE_SESSION_CLOSED', '原生适配器已关闭');
  // Enumeration probes device geometry. Never promote its returned paths to image sources.
  const session = port.sessionFactory(port.executable, port.dataRoot);
  try {
    const disks = await runMountDisk(session, 'disks.list');
    invariant(
      disks.length,
      'DISK_ENUMERATION_INCONCLUSIVE',
      '原生引擎未返回可见磁盘，且会略过无法打开的设备；请检查设备和当前权限。',
    );
    return disks;
  } finally {
    await session.close().catch((error) => console.error('物理磁盘枚举会话清理失败', error));
  }
}
export async function mounts(
  port: StoragePort,
  evidence: EvidenceRecord,
  request: NativeMountRequest,
  paths: MountPathPolicy,
) {
  requireWindowsMounts();
  const { state, assertCurrent } = await port.currentView(evidence);
  const { session, imageId } = state;
  const current = () => {
    assertCurrent();
    invariant(
      !port.isClosed() && state.session === session,
      'NATIVE_VIEW_CHANGED',
      '原生挂载会话已切换',
    );
  };
  if (request.operation === 'mounts.create') {
    port.assertNodeInView(state, request.nodeId);
    await port.assertDerivedSources(state);
    invariant(
      (await port.identity(evidence)) === state.identity,
      'SOURCE_CHANGED',
      '检材已变化，请释放会话后重新打开',
    );
  }
  current();
  const mounts =
    port.mountSessions.get(session) ??
    new NativeMountSession(session, async (message) => {
      console.error(message);
      try {
        await appendFile(
          join(port.dataRoot, 'mount-cleanup.jsonl'),
          JSON.stringify({ at: new Date().toISOString(), evidenceId: evidence.id, message }) + '\n',
        );
      } catch (error) {
        console.error('无法写入挂载清理日志', error);
      }
    });
  port.mountSessions.set(session, mounts);
  return mounts.invoke(request, imageId, current, paths);
}
export async function caseRuntime(
  port: StoragePort,
  evidence: EvidenceRecord,
): Promise<import('@contracts').NativeCaseRuntime> {
  const directory = nativeCasePath(port.dataRoot, evidence),
    base = {
      ...port.caseMetadata.get(evidence.id),
      caseId: evidence.caseId,
      evidenceId: evidence.id,
      directory,
      locked: null,
    };
  try {
    const entry = port.sessions.get(evidence.id);
    if (!entry) {
      try {
        await lstat(join(directory, 'case.db'));
        return { ...base, state: 'unloaded' };
      } catch (error) {
        if ((error as { code?: string }).code === 'ENOENT')
          return { ...base, state: 'not-created' };
        throw error;
      }
    }
    const state = await entry.ready;
    const primary = state.baseContext ?? state;
    if (!primary.caseReady) return { ...base, state: 'not-created', generation: state.generation };
    const record = z
      .object({
        id: z.string(),
        dir: z.string(),
        locked: z.boolean(),
        createdAt: z.string(),
        updatedAt: z.string(),
      })
      .passthrough()
      .parse(await primary.session.request('cases get'));
    invariant(
      (await realpath(record.dir)).toLowerCase() === (await realpath(directory)).toLowerCase(),
      'CASE_IDENTITY',
      '原生案件目录与登记映射不一致',
    );
    invariant(
      !base.nativeCaseId || base.nativeCaseId === record.id,
      'CASE_IDENTITY',
      '原生案件身份与本次运行已读取的案件不一致',
    );
    port.caseMetadata.set(evidence.id, {
      nativeCaseId: record.id,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
    return {
      ...base,
      state: 'loaded',
      generation: state.generation,
      nativeCaseId: record.id,
      locked: record.locked,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      record,
    };
  } catch (error) {
    return {
      ...base,
      state: 'error',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
export async function openCase(port: StoragePort, evidence: EvidenceRecord) {
  const state = await port.state(evidence);
  invariant(!state.activeDerived, 'DERIVED_VIEW_READ_ONLY', '请切回原始检材后打开原生案件');
  if (!state.caseReady) {
    await port.searchAdapter.openCase(state.session, evidence);
    state.caseReady = true;
    state.nodes.clear();

    state.generation = port.nextGeneration();
    const entry = port.sessions.get(evidence.id);
    if (entry) entry.generation = state.generation;
  }
  const result = await port.caseRuntime(evidence);
  invariant(result.state === 'loaded', 'CASE_OPEN_FAILED', result.error ?? '原生案件未加载');
  return result;
}
export async function lockCase(port: StoragePort, evidence: EvidenceRecord, locked: boolean) {
  const entry = port.sessions.get(evidence.id);
  invariant(entry, 'CASE_NOT_OPEN', '请先打开原生派生案件');
  const state = await entry.ready;
  invariant(state.caseReady, 'CASE_NOT_OPEN', '请先打开原生派生案件');
  const jobs = z
    .array(z.object({ status: z.string() }).passthrough())
    .parse(await state.session.request('tasks list'));
  invariant(
    !jobs.some((j) => ['running', 'queued', 'cancelling'].includes(j.status)),
    'CASE_BUSY',
    '原生任务尚未结束，请稍后锁定／解锁',
  );
  const before = await port.caseRuntime(evidence);
  invariant(before.state === 'loaded', 'CASE_IDENTITY', before.error ?? '原生案件身份未知');
  await state.session.request(locked ? 'cases lock' : 'cases unlock');
  const result = await port.caseRuntime(evidence);
  invariant(
    result.state === 'loaded' &&
      result.nativeCaseId === before.nativeCaseId &&
      result.locked === locked,
    'CASE_LOCK_VERIFY',
    '原生案件锁回读不一致',
  );
  return result;
}
export async function closeCase(port: StoragePort, evidence: EvidenceRecord) {
  const dependents = [...port.sessions.entries()].filter(([id]) => id !== evidence.id);
  for (const [id, candidate] of dependents) {
    const state = await candidate.ready.catch(() => undefined);
    if (
      [...(state?.derived?.values() ?? [])].some((bundle) =>
        bundle.sources.some((r) => r.id === evidence.id),
      )
    )
      await port.releaseGeneration(id, candidate.generation);
  }
  const entry = port.sessions.get(evidence.id);
  if (!entry) {
    await port.retiring.get(evidence.id);
    return;
  }
  let error: unknown;
  try {
    const state = await entry.ready;
    const primary = state.baseContext ?? state;
    if (primary.caseReady) {
      // Native case close may unload the image before we can report share cleanup failures.
      await port.mountSessions.get(primary.session)?.close();
      await primary.session.request('cases close');
      primary.caseReady = false;
    }
  } catch (e) {
    error = e;
  } finally {
    await port.release(evidence.id);
  }
  if (error) throw error;
}
