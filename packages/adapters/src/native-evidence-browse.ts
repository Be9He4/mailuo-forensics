import { locateFilePage } from './native-locate-page';
import { runBrowseTools } from './native-browse-tools';
import { flatPage, locateResult, type BrowseToolsRequest } from '@contracts';
import { z } from 'zod';
import type { EvidenceRecord, FilePage, FileRecord } from '@contracts';
import { invariant } from '@domain/errors';
import { sourceView } from './native-ios';
import { partitions } from './native-bitlocker';
import { modifiedTime, pageNodeDisplay } from './native-timezone';
import { nodeSchema, pageSchema, checked } from './native-evidence-state';
import type { NativeEvidenceAdapter } from './native-evidence';
type BrowsePort = ReturnType<NativeEvidenceAdapter['browsePort']>;
export async function browseTools(
  port: BrowsePort,
  evidence: EvidenceRecord,
  request: BrowseToolsRequest,
) {
  const { state, assertCurrent } = await port.currentView(evidence);
  const roots = new Set(['root', ...partitions(state).map(({ id }) => `part:${id}`)]);
  const inView = (id: string) => port.assertNodeInView(state, id);
  const directory = (id: string) => {
    invariant(
      roots.has(id) || state.nodes.isDirectory(id),
      'NODE_CONTEXT',
      '请先在当前会话中选择目录或卷',
    );
    inView(id);
  };
  const send = async (command: string, args: Record<string, unknown>, timeout?: number) => {
    const raw = await port.request(evidence, state, command, args, timeout, true, {
      assertCurrent,
    });
    assertCurrent();
    return raw;
  };
  const ids =
    'parentIds' in request
      ? request.parentIds
      : 'nodeId' in request
        ? [request.nodeId]
        : 'parentId' in request
          ? [request.parentId]
          : 'rootId' in request
            ? [request.rootId]
            : [];
  for (const id of ids) if (id) await port.ensureResident(evidence, state, id, assertCurrent);
  switch (request.operation) {
    case 'files.flatList':
    case 'files.extCounts':
      request = { ...request, parentId: request.parentId || state.selectedVolume || 'root' };
      directory(request.parentId);
      break;
    case 'files.childCounts':
    case 'files.emptyDirs':
      request.parentIds.forEach(directory);
      break;
    case 'files.lookup':
      invariant(
        roots.has(request.rootId) ||
          (/^(?:lvm:|host-docker:)/.test(request.rootId) &&
            state.nodes.get(request.rootId)?.kind === 'dir'),
        'NODE_CONTEXT',
        '请选择当前检材的卷或根目录',
      );
      inView(request.rootId);
      break;
    case 'files.identify':
    case 'files.strings':
      invariant(
        state.nodes.get(request.nodeId)?.kind === 'file',
        'NODE_CONTEXT',
        '请先选择当前会话中的普通文件',
      );
      inView(request.nodeId);
      break;
    case 'files.ancestors':
      invariant(
        state.nodes.has(request.nodeId) ||
          state.nodes.isDirectory(request.nodeId) ||
          roots.has(request.nodeId),
        'NODE_CONTEXT',
        '请先选择当前会话中的节点',
      );
      inView(request.nodeId);
      invariant(state.caseReady, 'CASE_NOT_OPEN', '定位节点需要先打开原生案件并建立索引');
      break;
    case 'files.mactimeExport': {
      const nodeId = request.nodeId || state.selectedVolume || '';
      if (nodeId) directory(nodeId);
      request = { ...request, nodeId };
      break;
    }
  }

  const result = await runBrowseTools(send, request);
  if (request.operation === 'files.flatList') {
    const items = flatPage.parse(result).items;
    for (const { node } of items) {
      inView(node.id);
      if (!state.nodes.has(node.id)) state.nodes.set(node.id, checked(nodeSchema, node));
    }
  } else if (request.operation === 'files.lookup' || request.operation === 'files.ancestors') {
    const location = locateResult.parse(result);
    const dirs = location.frames.filter(({ kind, id }) => kind === 'dir' && id !== 'root');
    const target = location.fileId;
    let entry: z.infer<typeof nodeSchema> | undefined;
    let path: string | undefined;
    if (target && !state.nodes.has(target)) {
      inView(target);
      const raw = await send('files get', { nodeId: target });
      entry = checked(nodeSchema, raw);
      invariant(entry.id === target, 'ENGINE_SCHEMA', '定位节点与原生属性回执不符');
      path = checked(z.object({ path: z.string() }), raw).path;
    }
    for (const [i, dir] of dirs.entries()) {
      inView(dir.id);
      state.nodes.directory(dir.id, dirs[i - 1]?.id);
    }
    if (entry) state.nodes.set(entry.id, entry, path);
    if (request.operation === 'files.ancestors' && request.withPage) {
      invariant(
        target === request.nodeId && location.nodeId === target,
        'HIT_CHANGED',
        '定位回执与命中不一致',
      );
      const file = await port.fileNode(evidence, state, target, assertCurrent);
      const parent = dirs.filter((dir) => dir.id !== state.selectedVolume).at(-1)?.id ?? '';
      const context = await locateFilePage(
        { path: target, name: file.name },
        async (index, cursor) => {
          assertCurrent();
          const page = await port.list(evidence, parent, index, 100, cursor);
          assertCurrent();
          return page;
        },
      );
      return { ...location, ...context };
    }
  }
  assertCurrent();
  return result;
}
export async function investigationFile(
  port: BrowsePort,
  evidence: EvidenceRecord,
  nodeId: string,
) {
  const view = await port.currentView(evidence);
  const { state, assertCurrent } = view;
  port.assertNodeInView(state, nodeId);
  const raw = await port.request(evidence, state, 'files get', { nodeId }, undefined, true, view);
  assertCurrent();
  const entry = checked(nodeSchema, raw);
  const location = checked(z.object({ path: z.string(), indexOnly: z.boolean() }), raw);
  invariant(
    entry.id === nodeId && entry.kind === 'file' && !location.indexOnly,
    'FILE_REFERENCE_UNAVAILABLE',
    '不是可确认的普通文件',
  );
  const host =
    sourceView(state).kind === 'original'
      ? await port.bookmarkHostFile(evidence, nodeId)
      : undefined;
  assertCurrent();
  state.nodes.set(nodeId, entry, location.path);
  const { node } = await port.context(evidence, nodeId, view);
  const part = /(?:^|:)part:(\d+)(?::|$)/.exec(nodeId)?.[1];
  return {
    node,
    displayPath: location.path,
    volumeLabel: partitions(state).find(({ id }) => String(id) === part)?.label ?? undefined,
    identity: JSON.stringify([entry.inode, host]),
  };
}
export async function fileMetadata(port: BrowsePort, evidence: EvidenceRecord, nodeId: string) {
  const view = await port.currentView(evidence);
  const result = await port.context(evidence, nodeId, view);
  view.assertCurrent();
  return result.node;
}
export async function list(
  port: BrowsePort,
  evidence: EvidenceRecord,
  nodeId: string,
  page: number,
  pageSize: number,
  cursor?: string | null,
): Promise<FilePage> {
  await port.state(evidence);
  const { state, assertCurrent } = await port.currentView(evidence);
  if (nodeId) await port.ensureResident(evidence, state, nodeId, assertCurrent);
  invariant(
    nodeId === '' || state.nodes.isDirectory(nodeId),
    'NODE_CONTEXT',
    '请从检材根目录重新浏览，节点不属于当前会话',
  );
  const parent = nodeId || state.selectedVolume || '';
  if (parent) port.assertNodeInView(state, parent);
  const partId = /(?:^|:)part:(\d+)(?::|$)/.exec(parent)?.[1];
  const partition = partitions(state).find((p) => String(p.id) === partId);
  if (partition?.kind.toLowerCase() === 'bitlocker') {
    invariant(
      state.selectedVolume === `part:${partition.id}` &&
        state.bde?.get(partition.id)?.locked === false,
      'BITLOCKER_VIEW_REQUIRED',
      '请先选择并解锁该分区，再浏览文件',
    );
  }
  const raw = await port.request(
    evidence,
    state,
    'files list',
    {
      parentId: parent,
      pageSize,
      ...(cursor ? { cursor } : {}),
    },
    undefined,
    true,
    { assertCurrent },
  );
  assertCurrent();
  const result = checked(pageSchema, raw);
  state.nodes.pin(nodeId);
  const projected = result.items.map((node) => ({
    node,
    display: pageNodeDisplay(node, result.timestampDisplay),
  }));
  const items: FileRecord[] = projected.map(({ node, display }) => {
    state.nodes.set(node.id, node, undefined, parent);
    if (display) port.nodeDisplays.set(node, display);
    return {
      name: node.name,
      path: node.id,
      kind: node.kind === 'dir' ? 'directory' : node.kind === 'unallocated' ? 'other' : node.kind,
      size: node.size,
      ...modifiedTime(node, display),
      readable: node.kind === 'dir' || node.kind === 'file',
      deleted: node.deleted,
      native: port.source(evidence, state, node.id),
      raw: node,
    };
  });
  return {
    items,
    ...(result.timestampDisplay ? { timestampDisplay: result.timestampDisplay } : {}),
    total: result.total ?? null,
    page,
    pageSize,
    path: nodeId,
    nextCursor: result.nextCursor,
    truncated: result.truncated,
    raw,
    engine: { descriptor: state.descriptor, opened: state.opened },
  };
}
