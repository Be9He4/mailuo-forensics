import { win32 } from 'node:path';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { EvidenceRecord, NativeFileResult, FileProgress } from '@contracts';
import type { NativeEvidencePort } from '@domain/ports';
import { AppError, EvidenceHashError, invariant } from '@domain/errors';
import { modifiedTime } from './native-timezone';
import { u64, nodeSchema, SessionState, OutputParent, checked } from './native-evidence-state';
import type { NativeEvidenceAdapter } from './native-evidence';
type FileJobPort = ReturnType<NativeEvidenceAdapter['fileJobPort']>;
export async function hashLogical(
  port: FileJobPort,
  evidence: EvidenceRecord,
  signal: AbortSignal,
  progress: FileProgress,
): ReturnType<NativeEvidencePort['hashLogical']> {
  invariant(
    evidence.sourceFingerprint?.kind === 'file',
    'HASH_SCOPE',
    '逻辑磁盘哈希仅用于 RAW／VHDX 普通文件',
  );
  const state = await port.state(evidence);
  const root = checked(
    z.object({ sourceFormat: z.string(), sizeBytes: u64 }).passthrough(),
    state.rootOpened,
  );
  invariant(
    ['raw', 'vhdx'].includes(root.sourceFormat.toLowerCase()),
    'HASH_SCOPE',
    '本轮逻辑磁盘哈希仅接入 RAW／无父链 VHDX',
  );
  invariant(
    root.sourceFormat.toLowerCase() !== 'raw' || root.sizeBytes === evidence.sourceFingerprint.size,
    'HASH_SCOPE',
    '本轮逻辑磁盘哈希不接入分段 RAW 集',
  );
  invariant(
    port.sessions.get(evidence.id)?.generation === state.generation,
    'ENGINE_SESSION_CLOSED',
    '会话正在释放',
  );
  invariant(!port.jobs.has(evidence.id), 'FILE_TASK_BUSY', '此检材已有原生文件或磁盘任务');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const job = {
    generation: state.generation,
    controller,
    done: runLogicalHash(
      port,
      evidence,
      state.baseContext ? { ...state, session: state.baseContext.session } : state,
      root.sizeBytes,
      controller.signal,
      progress,
    ),
  };
  port.jobs.set(evidence.id, job);
  let failed = false;
  try {
    return await job.done;
  } catch (error) {
    failed =
      !(error instanceof AppError) ||
      error.code === 'SOURCE_CHANGED' ||
      error.code.startsWith('ENGINE_') ||
      error.code === 'INCOMPLETE_RESULT';
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    if (port.jobs.get(evidence.id) === job) port.jobs.delete(evidence.id);
    if (failed) await port.releaseGeneration(evidence.id, state.generation);
  }
}
async function runLogicalHash(
  port: FileJobPort,
  evidence: EvidenceRecord,
  state: SessionState,
  total: string,
  signal: AbortSignal,
  progress: FileProgress,
) {
  invariant((await port.identity(evidence)) === state.identity, 'SOURCE_CHANGED', '检材源已变化');
  invariant(!signal.aborted, 'TASK_CANCELLED', '逻辑磁盘哈希已取消');
  const taskId = randomUUID();
  const created = checked(
    z.object({ taskId: z.string(), logicalBytes: u64 }),
    await state.session.request('images hash-jobs create', {
      imageId: state.rootImageId,
      taskId,
    }),
  );
  invariant(
    created.taskId === taskId && created.logicalBytes === total,
    'INCOMPLETE_RESULT',
    '原生逻辑磁盘大小与原始会话不符',
  );
  const schema = z
    .object({
      status: z.string(),
      error: z.string().nullable().optional(),
      progress: z.object({ done: u64, total: u64.nullable() }).nullable().optional(),
      view: z
        .object({
          imageHashResult: z.unknown().optional(),
          imageHashError: z
            .object({ code: z.string(), message: z.string() })
            .passthrough()
            .optional(),
          imageHashFaults: z.unknown().optional(),
        })
        .passthrough(),
    })
    .passthrough();
  let sent = false;
  for (;;) {
    if (signal.aborted && !sent) {
      await state.session.request('tasks cancel', { taskId });
      sent = true;
    }
    const snapshot = checked(schema, await state.session.request('tasks get', { taskId }));
    if (snapshot.progress)
      progress(snapshot.progress.done, snapshot.progress.total ?? total, '读取整个原始逻辑磁盘');
    const engine = {
      command: 'images hash-jobs create',
      readFaultPolicy: 'strict',
      hashView: 'original-logical-disk',
      descriptor: state.descriptor,
      opened: state.rootOpened,
      imageId: state.rootImageId,
      taskId,
      nativeError: snapshot.view.imageHashError,
    };
    if (snapshot.status === 'success') {
      const result = checked(
        z.object({
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
          bytes: u64,
          readFaults: z.object({
            read_faults_detected: z.boolean(),
            synthetic_bytes: u64,
            bad_regions: z.array(z.object({ offset: u64, len: u64 })),
          }),
        }),
        snapshot.view.imageHashResult,
      );
      invariant(
        result.bytes === total &&
          !result.readFaults.read_faults_detected &&
          result.readFaults.synthetic_bytes === '0' &&
          result.readFaults.bad_regions.length === 0,
        'INCOMPLETE_RESULT',
        '逻辑磁盘哈希未覆盖完整无故障字节流',
      );
      invariant(
        (await port.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '计算期间源检材发生变化',
      );
      return { ...result, total, engine };
    }
    if (['cancel', 'failed', 'offline'].includes(snapshot.status)) {
      // Source identity remains authoritative even when the native task reports a generic I/O failure.
      invariant(
        (await port.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '计算期间源检材发生变化',
      );
      const native = snapshot.view.imageHashError;
      const code =
        snapshot.status === 'cancel' || native?.code === 'cancelled'
          ? 'TASK_CANCELLED'
          : native?.code === 'sourceChanged'
            ? 'SOURCE_CHANGED'
            : native?.code === 'corruptData'
              ? 'INCOMPLETE_RESULT'
              : snapshot.status === 'offline'
                ? 'ENGINE_TASK_FAILED'
                : 'NATIVE_HASH_FAILED';
      throw new EvidenceHashError(
        code,
        native?.message ?? snapshot.error ?? '原生逻辑磁盘哈希失败',
        snapshot.view.imageHashFaults,
        engine,
      );
    }
    invariant(
      ['queued', 'running'].includes(snapshot.status),
      'ENGINE_SCHEMA',
      '未知逻辑磁盘任务状态',
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
  }
}
export async function fileJob(
  port: FileJobPort,
  evidence: EvidenceRecord,
  nodeId: string,
  destination: string | undefined,
  signal: AbortSignal,
  progress: FileProgress,
  expectedParent?: OutputParent,
): Promise<NativeFileResult> {
  await port.state(evidence);
  const { state, assertCurrent } = await port.currentView(evidence);
  await port.assertDerivedSources(state);
  assertCurrent();
  port.assertNodeInView(state, nodeId);
  const node = await port.fileNode(evidence, state, nodeId);
  assertCurrent();
  invariant(
    port.sessions.get(evidence.id)?.generation === state.generation,
    'ENGINE_SESSION_CLOSED',
    '会话正在释放',
  );
  invariant(
    !port.jobs.has(evidence.id),
    'FILE_TASK_BUSY',
    '此检材已有文件任务，请完成或取消后再操作',
  );
  const displayPath = port.displayPath(state, nodeId);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const job = {
    generation: state.generation,
    controller,
    done: runFileJob(
      port,
      evidence,
      state,
      nodeId,
      node,
      displayPath,
      assertCurrent,
      destination,
      controller.signal,
      progress,
      expectedParent,
    ),
  };
  port.jobs.set(evidence.id, job);
  let failed = false;
  try {
    return await job.done;
  } catch (error) {
    failed =
      !(error instanceof AppError) ||
      error.code.startsWith('ENGINE_') ||
      error.code === 'SOURCE_CHANGED' ||
      error.code === 'INCOMPLETE_RESULT';
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    if (port.jobs.get(evidence.id) === job) port.jobs.delete(evidence.id);
    if (failed) await port.releaseGeneration(evidence.id, state.generation);
  }
}
async function runFileJob(
  port: FileJobPort,
  evidence: EvidenceRecord,
  state: SessionState,
  nodeId: string,
  node: z.infer<typeof nodeSchema>,
  displayPath: string,
  assertCurrent: () => void,
  destination: string | undefined,
  signal: AbortSignal,
  progress: FileProgress,
  expectedParent?: OutputParent,
): Promise<NativeFileResult> {
  invariant((await port.identity(evidence)) === state.identity, 'SOURCE_CHANGED', '检材源已变化');
  if (signal.aborted) throw new AppError('TASK_CANCELLED', '任务已取消');
  assertCurrent();
  const taskId = randomUUID();
  // The native atomic publisher uses Win32 move semantics, which require an
  // extended-length path beyond MAX_PATH even when ordinary file opens work.
  const cliDestination =
    destination && process.platform === 'win32' && destination.length >= 260
      ? win32.toNamespacedPath(destination)
      : destination;
  await state.session.request(
    'files jobs create',
    {
      taskId,
      imageId: state.imageId,
      nodeId,
      expectedSize: node.size,
      mode: destination ? 'export' : 'hash',
      ...(cliDestination ? { destination: cliDestination, expectedParent } : {}),
    },
    undefined,
    { assertCurrent },
  );
  let cancellationSent = false;
  const snapshotSchema = z
    .object({
      status: z.string(),
      error: z.string().nullable().optional(),
      progress: z.object({ done: u64, total: u64.nullable() }).nullable().optional(),
      view: z
        .object({ fileStage: z.string().optional(), fileResult: z.unknown().optional() })
        .passthrough(),
    })
    .passthrough();
  for (;;) {
    if (signal.aborted && !cancellationSent) {
      await state.session.request('tasks cancel', { taskId });
      cancellationSent = true;
    }
    const snapshot = checked(snapshotSchema, await state.session.request('tasks get', { taskId }));
    if (snapshot.progress)
      progress(
        snapshot.progress.done,
        snapshot.progress.total ?? node.size,
        snapshot.view.fileStage,
      );
    if (snapshot.status === 'success') {
      const result = checked(
        z.object({
          sha256: z.string().regex(/^[0-9a-f]{64}$/),
          bytes: u64,
          outputVerified: z.boolean(),
          destination: z.string().optional(),
          readFaults: z.unknown(),
        }),
        snapshot.view.fileResult,
      );
      invariant(
        result.bytes === node.size &&
          (!destination || (result.outputVerified && result.destination === cliDestination)),
        'INCOMPLETE_RESULT',
        '文件任务结果不完整',
      );
      try {
        await port.assertDerivedSources(state);
        invariant(
          (await port.identity(evidence)) === state.identity,
          'SOURCE_CHANGED',
          '任务期间源检材发生变化',
        );
      } catch (error) {
        if (result.destination)
          throw new AppError(
            'SOURCE_CHANGED',
            `目标文件已生成：${destination}；源检材发生变化，未记录完整成功`,
          );
        throw error;
      }
      return {
        ...result,
        ...(destination ? { destination } : {}),
        displayPath,
        source: port.source(evidence, state, nodeId),
        node: {
          name: node.name,
          path: nodeId,
          kind: 'file',
          size: node.size,
          ...modifiedTime(node, port.nodeDisplays.get(node) ?? node.timestampDisplay),
          deleted: node.deleted,
          readable: true,
          native: port.source(evidence, state, nodeId),
          raw: node,
        },
        engine: { descriptor: state.descriptor, opened: state.opened },
      };
    }
    if (snapshot.status === 'cancel') throw new AppError('TASK_CANCELLED', '任务已取消');
    if (snapshot.status === 'failed' || snapshot.status === 'offline')
      throw new AppError('FILE_TASK_FAILED', snapshot.error ?? '原生任务失败或中断');
    invariant(
      snapshot.status === 'queued' || snapshot.status === 'running',
      'ENGINE_SCHEMA',
      '未知文件任务状态',
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
  }
}
