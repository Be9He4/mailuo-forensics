import { recognitionBuild, recognitionInputMaxBytes } from '@contracts';
import { runInspectTools, type InspectSend } from './native-inspect-tools';
import { runCaseFacts } from './native-case-facts';
import { z } from 'zod';
import {
  caseFactsWrites,
  imageRelativePath,
  nativeSignedAddress,
  nativeVolumeSnapshots,
  type EvidenceInspectRequest,
  type CaseFactsRequest,
  pluginCaseWrites,
} from '@contracts';
import type { EvidenceRecord, PluginAnalysisRequest } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { needsPluginCase, runPluginAnalysis } from './native-plugins-analysis';
import { partitions } from './native-bitlocker';
import {
  filesystemForensicsCommands,
  readDirStats,
  readExt4Journal,
  readExt4JournalBlocks,
  readStreamExportBytes,
  readStreamPreview,
  readStreams,
} from './native-filesystem-forensics';
import type { FilesystemForensicsRequest } from '@contracts';
import { nodeSchema, checked } from './native-evidence-state';
import type { NativeEvidenceAdapter } from './native-evidence';
type InspectionPort = ReturnType<NativeEvidenceAdapter['inspectionPort']>;
export async function caseFacts(
  port: InspectionPort,
  evidence: EvidenceRecord,
  request: CaseFactsRequest,
) {
  const operation = request.operation;
  const write = caseFactsWrites.some((entry) => entry === operation);
  if (operation !== 'files.multiHash' && !port.sessions.has(evidence.id))
    await port.assertNativeCase(evidence, () => {}, write);
  const { state, assertCurrent } = await port.currentView(evidence);
  if (operation !== 'files.multiHash') await port.assertNativeCase(evidence, assertCurrent, write);
  const send: Parameters<typeof runCaseFacts>[0] = async (command, args, options) => {
    assertCurrent();
    const raw = await port.request(
      evidence,
      state,
      command,
      args,
      options?.timeout,
      options?.includeImage !== false,
      { assertCurrent, force: options?.force },
    );
    assertCurrent();
    return raw;
  };
  if (operation === 'files.multiHash') {
    await port.ensureResident(evidence, state, request.nodeId, assertCurrent);
    invariant(
      state.nodes.get(request.nodeId)?.kind === 'file',
      'NODE_CONTEXT',
      '请先选择当前会话中的普通文件',
    );
    port.assertNodeInView(state, request.nodeId);
  } else if (operation !== 'cases.nativeOptionsSave' && operation !== 'cases.nativeOptionsList') {
    // Several fixed commands silently report empty/false for an unregistered
    // image even with an active case. Check the current image's case binding.
    const refs = checked(
      z.array(z.object({ imageId: z.string() })),
      await send('cases evidence list', {}, { includeImage: false }),
    );
    invariant(
      refs.some((item) => item.imageId === state.imageId),
      'CASE_NOT_OPEN',
      '当前原生视图未登记到此案件',
    );
    const checkIds =
      'nodeIds' in request
        ? request.nodeIds
        : 'deleteNodeIds' in request
          ? request.deleteNodeIds
          : [];
    for (const id of new Set(checkIds)) port.assertNodeInView(state, id);
    const writes =
      'upserts' in request ? request.upserts : 'entries' in request ? request.entries : {};
    for (const id of Object.keys(writes)) {
      port.assertNodeInView(state, id);
      if (!state.nodes.has(id)) {
        const node = checked(nodeSchema, await send('files get', { nodeId: id }));
        invariant(node.id === id, 'NODE_CONTEXT', '节点不属于当前会话');
      }
    }
  }
  return runCaseFacts(send, request);
}
export async function inspectTools(
  port: InspectionPort,
  evidence: EvidenceRecord,
  request: EvidenceInspectRequest,
) {
  const { operation } = request;
  if (operation === 'files.nativeMediaRelease')
    return port.mediaLeases.release(evidence.id, request.leaseId);
  const caseRequired = operation === 'indexes.lookupMeta' || operation === 'indexes.delete';
  if (caseRequired && !port.sessions.has(evidence.id))
    await port.assertNativeCase(evidence, () => {}, operation === 'indexes.delete');
  const { state, assertCurrent } = await port.currentView(evidence);
  if (
    caseRequired ||
    (state.caseReady &&
      (operation === 'evidence.dockerBuild' || operation === 'evidence.driveLetters'))
  )
    await port.assertNativeCase(evidence, assertCurrent, operation !== 'indexes.lookupMeta');
  const send: InspectSend = async (command, args = {}, opts) => {
    assertCurrent();
    const raw = await port.request(
      evidence,
      state,
      command,
      args,
      opts?.timeout,
      opts?.includeImage !== false,
      { assertCurrent, force: opts?.force },
    );
    assertCurrent();
    return raw;
  };
  if ('nodeId' in request && typeof request.nodeId === 'string')
    await port.ensureResident(evidence, state, request.nodeId, assertCurrent);
  if ('rootId' in request)
    await port.ensureResident(evidence, state, request.rootId, assertCurrent);
  if (operation === 'files.tree' && request.parentId)
    await port.ensureResident(evidence, state, request.parentId, assertCurrent);
  if (operation === 'files.recognitionBuild') return checked(recognitionBuild, state.descriptor);
  if (operation === 'files.nativeMediaCreate') {
    const node = state.nodes.get(request.nodeId);
    invariant(node?.kind === 'file', 'NODE_CONTEXT', '请先选择当前会话中的普通文件');
    port.assertNodeInView(state, request.nodeId);
    try {
      return await port.mediaLeases.create(
        evidence.id,
        state.session,
        node.size,
        (taskId) =>
          port.request(
            evidence,
            state,
            'files media create',
            { nodeId: request.nodeId, taskId, ...(request.ext ? { ext: request.ext } : {}) },
            300_000,
            true,
            { assertCurrent },
          ),
        assertCurrent,
      );
    } catch (error) {
      // An untrusted/malformed path cannot be unlinked individually. Retire
      // its owning process and private scratch instead.
      if (
        error instanceof AppError &&
        ['MEDIA_CLEANUP', 'MEDIA_SCRATCH_PATH', 'ENGINE_SCHEMA'].includes(error.code)
      )
        await port.releaseGeneration(evidence.id, state.generation);
      throw error;
    }
  }
  const context: Parameters<typeof runInspectTools>[2] = { imageId: state.imageId };
  switch (operation) {
    case 'files.qrScan':
    case 'files.ocrScan':
    case 'files.textPreview':
    case 'files.contentStat': {
      const node = state.nodes.get(request.nodeId);
      invariant(node?.kind === 'file', 'NODE_CONTEXT', '请先选择当前会话的普通文件');
      port.assertNodeInView(state, request.nodeId);
      if (operation === 'files.qrScan' || operation === 'files.ocrScan')
        invariant(
          BigInt(node.size) <= BigInt(recognitionInputMaxBytes),
          'RECOGNITION_SIZE',
          '识别需一次读取整个文件，请选择不超过 64 MiB 的图片',
        );
      context.fileSize = node.size;
      break;
    }
    case 'files.tree': {
      const base = request.parentId ?? state.selectedVolume ?? 'root';
      const partitionRoot = partitions(state).some((p) => base === `part:${p.id}`);
      invariant(
        base === 'root' || partitionRoot || state.nodes.isDirectory(base),
        'NODE_CONTEXT',
        '请先从当前检材选择目录或卷',
      );
      port.assertNodeInView(state, base);
      if (!request.path) {
        // Literal index or validated node ID; never use the CLI's saved cwd.
        context.treeTarget =
          base === 'root' || partitionRoot
            ? { path: base === 'root' ? '/' : `/${base}` }
            : { nodeId: base };
        break;
      }
      invariant(
        !/^(?:lvm:|host-docker:)/.test(base),
        'NODE_CONTEXT',
        '虚拟卷根不支持相对子路径，请直接选择目标目录',
      );
      const names: string[] = [];
      let id = base;
      while (id !== 'root' && !partitions(state).some((p) => id === `part:${p.id}`)) {
        const node = state.nodes.get(id);
        const knownPath = state.nodes.path(id);
        if (knownPath !== undefined || (!node && state.nodes.isDirectory(id))) {
          const located =
            knownPath === undefined
              ? checked(
                  z.object({ id: z.string(), kind: z.literal('dir'), path: z.string() }),
                  await send('files get', { nodeId: id }),
                )
              : { id, path: knownPath };
          const relativePath = located.path.replace(/^\//, '');
          invariant(
            located.id === id &&
              located.path.startsWith('/') &&
              relativePath.length > 0 &&
              imageRelativePath.safeParse(relativePath).success &&
              !relativePath.split('/').some((segment) => !segment || segment === '.') &&
              !/^(?:lvm:|host-docker:)/.test(relativePath),
            'NODE_CONTEXT',
            '原生目录没有可拼接的卷内路径，请直接选择目标目录',
          );
          const match = /(?:^|:)part:(\d+)(?::|$)/.exec(id);
          const [head, ...tail] = relativePath.split('/');
          if (match) {
            const key = `part:${match[1]}`;
            invariant(
              head === key ||
                head === `分区${match[1]}` ||
                head === partitions(state).find((p) => `part:${p.id}` === key)?.label,
              'NODE_CONTEXT',
              '原生目录的路径根与当前卷不一致，请直接选择目标目录',
            );
            names.unshift([key, ...tail].join('/'));
          } else names.unshift(relativePath);
          id = 'root';
          break;
        }
        invariant(
          node?.kind === 'dir' &&
            !/[\/\\\0]/.test(node.name) &&
            node.name !== '..' &&
            node.name !== '.' &&
            names.length < 128,
          'NODE_CONTEXT',
          '无法从已浏览目录确定相对路径，请先浏览目标目录',
        );
        names.unshift(node.name);
        id = node.parentId ?? 'root';
      }
      if (id !== 'root') names.unshift(id);
      invariant(
        imageRelativePath.safeParse(request.path).success,
        'NODE_CONTEXT',
        '检材子路径无效',
      );
      context.treeTarget = { path: '/' + [...names, request.path].join('/') };
      break;
    }
    case 'indexes.lookupMeta':
      if (state.selectedVolume) {
        const volumes = checked(
          z.array(z.object({ volId: nativeSignedAddress, volumeKey: z.string() })),
          await send('indexes volumes list'),
        );
        const volume = volumes.find((v) => v.volId === request.query.volId);
        invariant(volume, 'NODE_CONTEXT', '索引卷 ID 不属于当前检材');
        port.assertNodeInView(state, volume.volumeKey);
      }
      break;
    case 'indexes.delete': {
      port.assertNodeInView(state, request.volumeKey);
      const jobs = checked(
        z.array(z.object({ id: z.string(), status: z.string() })),
        await send('tasks list', {}, { includeImage: false }),
      );
      invariant(
        !jobs.some(
          (job) =>
            job.id === `snapshot:${state.imageId}:${request.volumeKey}` &&
            ['running', 'queued', 'cancelling'].includes(job.status),
        ),
        'CASE_BUSY',
        '目标卷的原生索引正在构建，请等待任务结束后再删除',
      );
      const rows = checked(
        nativeVolumeSnapshots,
        await send('indexes list', {}, { includeImage: false }),
      );
      invariant(
        rows.some((r) => r.imageId === state.imageId && r.volumeKey === request.volumeKey),
        'INDEX_NOT_FOUND',
        '当前检材没有此卷索引，请刷新清单',
      );
      break;
    }
    case 'evidence.dockerStatus':
    case 'evidence.dockerBuild':
      invariant(
        request.rootId === 'root' || state.nodes.get(request.rootId)?.kind === 'dir',
        'NODE_CONTEXT',
        '请从当前会话选择 Docker 容器根',
      );
      port.assertNodeInView(state, request.rootId);
      break;
  }
  const result = await runInspectTools(request, send, context);
  if (operation === 'indexes.lookupMeta' && typeof result === 'string')
    port.assertNodeInView(state, result);
  if (operation === 'indexes.delete') {
    const rows = checked(
      nativeVolumeSnapshots,
      await send('indexes list', {}, { includeImage: false }),
    );
    invariant(
      !rows.some((r) => r.imageId === state.imageId && r.volumeKey === request.volumeKey),
      'INDEX_DELETE_VERIFY',
      '原生索引仍在清单中，请先确认没有索引任务正在发布',
    );
  }
  return result;
}
export async function pluginAnalysis(
  port: InspectionPort,
  evidence: EvidenceRecord,
  action: PluginAnalysisRequest,
) {
  invariant(evidence.kind === 'native', 'NOT_NATIVE', '插件分析需要原生检材');
  const { state, assertCurrent } = await port.currentView(evidence);
  const requiresCase = needsPluginCase(action.operation);
  const writesCase = pluginCaseWrites.has(action.operation);
  if (requiresCase || (writesCase && state.caseReady)) {
    const runtime = await port.caseRuntime(evidence);
    assertCurrent();
    invariant(runtime.state !== 'error', 'CASE_IDENTITY', runtime.error ?? '无法核对原生案件');
    invariant(runtime.state === 'loaded', 'CASE_NOT_OPEN', '请先打开此检材的原生案件');
    if (writesCase) invariant(runtime.locked === false, 'CASE_LOCKED', '请先解锁原生案件');
  }
  const send: Parameters<typeof runPluginAnalysis>[0] = async (
    command,
    args = {},
    includeImage = true,
    flags,
  ) => {
    const raw = await port.request(evidence, state, command, args, undefined, includeImage, {
      ...flags,
      assertCurrent,
    });
    assertCurrent();
    return raw;
  };
  if (action.operation === 'plugins.taskCreate' && action.nodeId) {
    const target = await port.fileNode(evidence, state, action.nodeId, assertCurrent);
    action = { ...action, fileName: target.name };
  }
  const result = await runPluginAnalysis(send, action, port.dataRoot, state.imageId);
  assertCurrent();
  return result;
}
export async function filesystemForensics(
  port: InspectionPort,
  evidence: EvidenceRecord,
  request: FilesystemForensicsRequest,
) {
  const view = await port.currentView(evidence);
  const { state, assertCurrent } = view;
  const operation = request.operation;
  const journal = operation === 'files.ext4Journal' || operation === 'files.ext4JournalBlocks';
  const volumes = journal && !request.path && !state.selectedVolume ? partitions(state) : [];
  if (journal && volumes.length > 1) throw new AppError('NODE_CONTEXT', '请先进入要读取日志的卷');
  const fallbackVolume = volumes.length === 1 ? `part:${volumes[0].id}` : undefined;
  const nodeId = request.path || state.selectedVolume || fallbackVolume || '';
  const stream =
    operation === 'files.streams' ||
    operation === 'files.streamPreview' ||
    operation === 'files.streamExport';
  if (nodeId) await port.ensureResident(evidence, state, nodeId, assertCurrent);
  if (stream) {
    invariant(
      state.nodes.get(nodeId)?.kind === 'file',
      'NODE_CONTEXT',
      '请先选择当前原生视图中的普通文件',
    );
    invariant(
      /^ntfs:(?:part:\d+|lvm:\d+:\d+):\d+$/.test(nodeId),
      'ADS_UNSUPPORTED',
      '命名数据流仅支持当前原生 NTFS 文件',
    );
  }
  const location = stream ? await port.context(evidence, nodeId, view) : undefined;
  if (!stream) {
    invariant(
      !nodeId ||
        state.nodes.get(nodeId)?.kind === 'dir' ||
        nodeId === state.selectedVolume ||
        nodeId === fallbackVolume,
      'NODE_CONTEXT',
      '请先选择当前原生视图中的目录或卷',
    );
  }
  let args: Record<string, unknown> = { nodeId };
  switch (operation) {
    case 'files.streamPreview':
      args = { ...args, streamName: request.streamName, maxBytes: request.maxBytes };
      break;
    case 'files.streamExport':
      args = { ...args, streamName: request.streamName, destination: request.destination };
      break;
    case 'files.dirStats':
      args.pathHint = port.displayPath(state, nodeId);
      break;
    case 'files.ext4JournalBlocks':
      args = {
        ...args,
        ...(request.cursor ? { cursor: request.cursor } : {}),
        pageSize: request.pageSize,
      };
      break;
  }
  const raw = await port.request(
    evidence,
    state,
    filesystemForensicsCommands[operation],
    args,
    operation === 'files.streamExport' ? 300_000 : undefined,
    true,
    { assertCurrent },
  );
  assertCurrent();
  switch (operation) {
    case 'files.streams':
      return readStreams(raw);
    case 'files.streamPreview':
      return readStreamPreview(raw, request.maxBytes, {
        basis: 'logical-only',
        evidenceId: evidence.id,
        nodeId,
        displayPath: location?.displayPath,
        streamName: request.streamName,
        limitation: '节点指向宿主文件；命名数据流仅作逻辑定位，不提供宿主物理偏移。',
      });
    case 'files.streamExport':
      return readStreamExportBytes(raw);
    case 'files.dirStats':
      return readDirStats(raw);
    case 'files.ext4Journal':
      return readExt4Journal(raw);
    case 'files.ext4JournalBlocks':
      return readExt4JournalBlocks(raw);
  }
}
