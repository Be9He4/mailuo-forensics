<script setup lang="ts">
import { flatNonFileLabels } from './e2-browse-view';
import { computed, onMounted, ref, watch } from 'vue';
import type { BrowseLocation, ExtensionCounts, FilePage, FileRecord, FlatPage } from '@contracts';
import { invoke } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import UiCallout from '../../ui/UiCallout.vue';
import UiDataTable, { type DataTableColumn } from '../../ui/UiDataTable.vue';
import MactimeExportButton from './MactimeExportButton.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{
  evidenceId: string;
  caseId: string;
  parentId: string;
  directoryLabel: string;
  directories: FileRecord[];
  selectedVolume?: string;
  selectedFile?: FileRecord | null;
  busy: boolean;
}>();
const emit = defineEmits<{
  select: [file: FileRecord];
  locate: [result: BrowseLocation, frame?: string, target?: FileRecord];
  caseOpened: [];
}>();
const { pending, error, isActive, act } = useScopedAction();
const store = useWorkspace();
const pageSize = 50;
const columns: DataTableColumn[] = [
  { key: 'path', label: '子树相对路径' },
  { key: 'size', label: '字节数', width: '120px', mono: true },
];
const directories = computed(() => props.directories.filter((row) => row.kind === 'directory'));
const page = ref<FlatPage>();
const pageIndex = ref(0);
const keyword = ref('');
const extension = ref<string | null>(null);
let query: { keyword?: string; extension: string | null } = { extension: null };
const counts = ref<ExtensionCounts>();
const children = ref<Record<string, string>>();
const empty = ref<Record<string, boolean>>();
const initialRoots = ref<FileRecord[]>([]);
const relativePath = ref('');
const location = ref<BrowseLocation>();
const lookupError = ref('');
const volumeFromPath = computed(() => /(?:^|:)(part:\d+)(?::|$)/.exec(props.parentId)?.[1]);
const availableRoots = computed(() => {
  const rows = [...initialRoots.value, ...directories.value];
  return [
    ...new Map(
      rows
        .filter((row) => /^part:\d+$/.test(row.path))
        .map((row) => [row.path, { id: row.path, name: row.name }] as const),
    ).values(),
  ];
});
const rootId = ref(
  props.selectedVolume || volumeFromPath.value || availableRoots.value[0]?.id || 'root',
);
const lookupRoots = computed(() =>
  props.selectedVolume
    ? [{ id: props.selectedVolume, name: props.selectedVolume }]
    : [...availableRoots.value, { id: 'root', name: '检材根' }],
);
const extensions = computed(() =>
  Object.entries(counts.value?.counts ?? {})
    .filter(([name]) => name !== '')
    .sort(([a], [b]) => a.localeCompare(b)),
);

async function list(index: number, refresh = false, next = query) {
  const result = await invoke<FlatPage>({
    operation: 'files.flatList',
    evidenceId: props.evidenceId,
    parentId: props.parentId,
    allowAllFiles: true,
    sort: 'path',
    skip: index * pageSize,
    limit: pageSize,
    keyword: next.keyword,
    filter: next.extension === null ? undefined : { extensions: [next.extension] },
    refresh,
  });
  if (!isActive()) return;
  query = next;
  page.value = result;
  pageIndex.value = index;
}
function applyFilter() {
  return act(() =>
    list(0, false, { keyword: keyword.value.trim() || undefined, extension: extension.value }),
  );
}
function refresh() {
  return act(async () => {
    await list(0, true);
    if (!isActive()) return;
    const response = await invoke<ExtensionCounts>({
      operation: 'files.extCounts',
      evidenceId: props.evidenceId,
      parentId: props.parentId,
    });
    if (isActive()) counts.value = response;
  });
}
async function loadRoots() {
  try {
    const root = await invoke<FilePage>({
      operation: 'files.list',
      evidenceId: props.evidenceId,
      path: '',
      page: 0,
      pageSize: 100,
    });
    if (!isActive()) return;
    initialRoots.value = root.items;
    if (!props.selectedVolume && !volumeFromPath.value)
      rootId.value = availableRoots.value[0]?.id ?? 'root';
  } catch (reason) {
    if (isActive()) lookupError.value = reason instanceof Error ? reason.message : String(reason);
  }
}
function directoryDetails() {
  return act(async () => {
    const parentIds = directories.value.slice(0, 500).map((row) => row.path);
    if (!parentIds.length) return;
    const [child, emptiness] = await Promise.all([
      invoke<Record<string, string>>({
        operation: 'files.childCounts',
        evidenceId: props.evidenceId,
        parentIds,
      }),
      invoke<Record<string, boolean>>({
        operation: 'files.emptyDirs',
        evidenceId: props.evidenceId,
        parentIds,
      }),
    ]);
    if (isActive()) {
      children.value = child;
      empty.value = emptiness;
    }
  });
}
function select(nodeId: string) {
  return act(async () => {
    const previous = locationEpoch;
    const file = await invoke<FileRecord>({
      operation: 'files.get',
      evidenceId: props.evidenceId,
      path: nodeId,
    });
    if (isActive() && previous === locationEpoch) emit('select', file);
  });
}
let locationEpoch = 0;
watch(
  () => [props.selectedFile?.path, rootId.value],
  () => {
    locationEpoch++;
    location.value = undefined;
  },
  { flush: 'sync' },
);
function locate(nodeId?: string) {
  return act(async () => {
    const epoch = ++locationEpoch;
    location.value = undefined;
    const evidenceId = props.evidenceId;
    try {
      const response = await invoke<BrowseLocation>(
        nodeId
          ? { operation: 'files.ancestors', evidenceId, nodeId }
          : {
              operation: 'files.lookup',
              evidenceId,
              rootId: rootId.value,
              path: relativePath.value,
            },
      );
      if (!isActive() || epoch !== locationEpoch) return;
      location.value = response;
    } catch (cause) {
      if (isActive() && epoch === locationEpoch) throw cause;
    }
  });
}
function navigateTarget() {
  return act(async () => {
    const result = location.value;
    if (!result) return;
    const target = result.fileId
      ? await invoke<FileRecord>({
          operation: 'files.get',
          evidenceId: props.evidenceId,
          path: result.fileId,
        })
      : undefined;
    if (isActive() && location.value === result) emit('locate', result, undefined, target);
  });
}
function openCase() {
  return act(async () => {
    const runtime = await store.run({
      operation: 'cases.nativeOpen',
      caseId: props.caseId,
      evidenceId: props.evidenceId,
    });
    if (!runtime) throw new Error(store.error);
    if (isActive()) emit('caseOpened');
  });
}
onMounted(() => {
  void refresh();
  if (!props.selectedVolume) void loadRoots();
});
</script>

<template>
  <section class="flat-panel" aria-label="递归平铺浏览">
    <header>
      <strong>递归平铺</strong><span class="mono muted">{{ directoryLabel }}</span>
      <MactimeExportButton :evidence-id="evidenceId" :node-id="parentId" :busy="busy || pending" />
    </header>
    <div class="flat-layout">
      <div class="flat-results">
        <form @submit.prevent="applyFilter">
          <label
            >关键词
            <input v-model="keyword" class="input" maxlength="1024" placeholder="名称或子树路径"
          /></label>
          <label
            >扩展名
            <select
              v-model="extension"
              class="input"
              :disabled="pending || busy"
              @change="applyFilter"
            >
              <option :value="null">全部{{ counts ? ' · ' + counts.total : '' }}</option>
              <option v-for="[name, count] in extensions" :key="name" :value="name">
                {{ '.' + name }} · {{ count }}
              </option>
            </select></label
          >
          <button class="button small primary" :disabled="pending || busy">筛选</button>
          <button class="button small" type="button" :disabled="pending || busy" @click="refresh">
            刷新平铺
          </button>
        </form>
        <small v-if="counts?.counts['']" class="muted">无扩展名 · {{ counts.counts[''] }}</small>
        <UiCallout v-if="page?.truncated" tone="warn">原生遍历已截断；仅显示已遍历子集。</UiCallout>
        <div v-if="page" class="flat-pagination">
          <span class="muted">第 {{ pageIndex + 1 }} 页 · {{ page.total }} 条</span>
          <button
            v-if="BigInt(page.total) > BigInt(pageSize) || pageIndex > 0"
            class="button small"
            :disabled="pending || busy || pageIndex === 0"
            @click="act(() => list(pageIndex - 1))"
          >
            上一页
          </button>
          <button
            v-if="BigInt(page.total) > BigInt(pageSize) || pageIndex > 0"
            class="button small"
            :disabled="
              pending ||
              busy ||
              BigInt((pageIndex + 1) * pageSize) >= BigInt(page.total) ||
              (pageIndex + 1) * pageSize > 5000000
            "
            @click="act(() => list(pageIndex + 1))"
          >
            下一页
          </button>
        </div>
        <UiDataTable v-if="page?.items.length" :columns="columns" wrap-class="flat-table">
          <template #body>
            <tr v-for="{ node, path } in page.items" :key="node.id">
              <td>
                <button
                  v-if="node.kind === 'file'"
                  class="flat-path mono"
                  :disabled="pending || busy"
                  @click="select(node.id)"
                >
                  {{ path.replace(/^\//, '') }}
                </button>
                <span v-else class="mono"
                  >{{ path.replace(/^\//, '') }} · {{ flatNonFileLabels[node.kind] }}</span
                >
                <span v-if="node.deleted" class="badge error">已删除</span>
              </td>
              <td class="mono">{{ node.size }}</td>
            </tr>
          </template>
        </UiDataTable>
        <p v-else-if="page && !pending" role="status">当前筛选无匹配文件。</p>
      </div>
      <aside class="flat-navigation">
        <strong>路径与目录</strong>
        <form @submit.prevent="locate()">
          <label
            >定位根
            <select v-model="rootId" class="input" :disabled="pending || busy">
              <option v-for="root in lookupRoots" :key="root.id" :value="root.id">
                {{ root.name }}
              </option>
            </select></label
          >
          <label class="relative-path"
            >相对路径
            <input
              v-model="relativePath"
              class="input mono"
              placeholder="目录/文件名"
              maxlength="8192"
              required
          /></label>
          <button class="button small" :disabled="pending || busy">定位路径</button>
        </form>
        <p v-if="lookupError" class="inline-error" role="alert">{{ lookupError }}</p>
        <div class="flat-actions">
          <button
            class="button small"
            :disabled="pending || busy || !selectedFile"
            @click="locate(selectedFile?.path)"
          >
            所选节点祖先链
          </button>
          <button
            v-if="error.startsWith('CASE_NOT_OPEN')"
            class="button small"
            :disabled="pending || busy"
            @click="openCase"
          >
            打开原生案件
          </button>
        </div>
        <nav v-if="location" aria-label="定位祖先链" class="flat-actions">
          <template v-for="frame in location.frames" :key="frame.id">
            <button
              v-if="frame.kind === 'dir' || frame.id === 'root'"
              class="button small"
              @click="emit('locate', location!, frame.id)"
            >
              {{ frame.name || '/' }}
            </button>
          </template>
          <button class="button small primary" :disabled="pending || busy" @click="navigateTarget">
            跳转到节点
          </button>
        </nav>
        <button
          class="button small"
          :disabled="pending || busy || !directories.length"
          @click="directoryDetails"
        >
          目录子项与空目录
        </button>
        <ul v-if="children && empty" class="directory-metrics">
          <li v-for="dir in directories" :key="dir.path">
            <span>{{ dir.name }}</span>
            <span class="muted mono">{{
              children[dir.path] === undefined ? '子项未知' : children[dir.path] + ' 个子项'
            }}</span>
            <span v-if="empty[dir.path] === true" class="badge">无文件</span>
            <span v-else-if="empty[dir.path] === false" class="muted">含文件</span>
            <span v-else class="muted">子树未索引</span>
          </li>
        </ul>
      </aside>
    </div>
    <p v-if="pending" role="status">正在读取原生目录…</p>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.flat-panel {
  display: grid;
  gap: 12px;
  padding: 12px;
}
.flat-panel header,
.flat-panel form,
.flat-actions,
.flat-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px;
}
.flat-panel header {
  align-items: baseline;
}
.flat-panel header > :last-child {
  margin-left: auto;
}
.flat-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 16px;
}
.flat-results,
.flat-navigation {
  min-width: 0;
  display: grid;
  gap: 8px;
  align-content: start;
}
.flat-navigation {
  border-inline-start: 1px solid var(--border);
  padding-inline-start: 12px;
}
.flat-panel label {
  display: grid;
  gap: 4px;
}
.relative-path {
  flex: 1 1 9em;
}
.flat-panel input {
  width: 100%;
  min-width: 7em;
}
.flat-path {
  text-align: left;
  color: var(--accent);
  overflow-wrap: anywhere;
}
.flat-navigation > button {
  justify-self: start;
}
.directory-metrics {
  margin: 0;
  padding: 0;
  list-style: none;
}
.directory-metrics li {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 0;
}
.flat-panel :deep(.flat-table) {
  max-height: 15rem;
  overflow: auto;
}
@media (max-width: 960px) {
  .flat-layout {
    grid-template-columns: 1fr;
  }
  .flat-navigation {
    border-inline-start: 0;
    padding-inline-start: 0;
  }
}
</style>
