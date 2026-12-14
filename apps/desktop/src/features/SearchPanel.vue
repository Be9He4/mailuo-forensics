<script setup lang="ts">
import {
  sameSearchView,
  searchScopeLabel,
  searchStateLabel,
  type QuickSearch,
  type SearchHitAction,
  type SearchView,
} from '../lib/search-state';
import { computed, ref, shallowRef, watch, onBeforeUnmount } from 'vue';
import { Search, RefreshCw, X } from '@lucide/vue';
import type {
  NativeSearchHistoryRow,
  SearchRun,
  SearchPage,
  SearchLocation,
  TaskRecord,
} from '@contracts';
import NativeExportResult from './evidence/NativeExportResult.vue';
import { bridge, invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import { formatDisplayTime } from '../lib/format';
import InvestigationAdd from './InvestigationAdd.vue';
import BookmarkButton from './BookmarkButton.vue';
import UiCallout from '../ui/UiCallout.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiDataTable, { type DataTableColumn } from '../ui/UiDataTable.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';
import UiKeyValue from '../ui/UiKeyValue.vue';

const searchColumns: DataTableColumn[] = [
  { key: 'path', label: '文件／来源路径' },
  { key: 'offset', label: '字节偏移', width: '96px', align: 'right', mono: true },
  { key: 'context', label: '上下文' },
  { key: 'actions', label: '操作', width: '270px' },
];

const props = defineProps<{
  evidenceId: string;
  evidenceName: string;
  viewRevision: number;
  released: boolean;
  busy: boolean;
  nativeActive: boolean;
  volumeKey?: string;
  browsedVolume?: string;
  selectedNodeIds: ReadonlySet<string>;
  selectionEpoch: number;
  batchAvailable: boolean;
  quickQuery?: QuickSearch;
}>();
const emit = defineEmits<{
  viewHit: [SearchLocation];
  directoryHit: [SearchLocation];
  addToBatch: [location: SearchLocation, epoch: number];
}>();

const store = useWorkspace();
const mode = ref<'name' | 'content'>('name');
const query = ref('');
const encoding = ref<'UTF-8' | 'UTF-16LE'>('UTF-8');
const historyPageSize = 10;
const runs = shallowRef<SearchRun[]>([]);
const historyIndex = ref(0);
const historyTotal = ref(0);
const historyBusy = ref(false);
const activeNativeSearchId = ref<string>();
let historyRequest = 0;
const active = ref('');
const result = ref<SearchPage | null>(null);
const error = ref('');
const loading = ref(false);
const cursors = ref<(string | null)[]>([null]);
const page = ref(0);
let generation = 0;
onBeforeUnmount(() => {
  generation++;
});
let lastLoaded = '';
const scope = computed<SearchView>(() => ({
  evidenceId: props.evidenceId,
  volumeKey: props.volumeKey,
  browseVolume: props.browsedVolume,
  revision: props.viewRevision,
  released: props.released,
}));
function ticket() {
  const epoch = ++generation;
  const view = scope.value;
  const caseId = store.activeCaseId;
  return () =>
    epoch === generation && caseId === store.activeCaseId && sameSearchView(view, scope.value);
}

const activeTask = computed(() =>
  store.workspace?.tasks.find(
    (t) =>
      t.evidenceId === props.evidenceId && ['queued', 'running', 'cancelling'].includes(t.state),
  ),
);
const running = computed(() => Boolean(activeTask.value));
const searching = computed(
  () =>
    store.workspace?.tasks.some(
      (t) =>
        t.evidenceId === props.evidenceId &&
        t.searchId &&
        ['queued', 'running', 'cancelling'].includes(t.state),
    ) ?? false,
);
const unlocking = computed(
  () =>
    store.workspace?.tasks.some(
      (t) =>
        t.evidenceId === props.evidenceId &&
        t.unlock &&
        ['queued', 'running', 'cancelling'].includes(t.state),
    ) ?? false,
);

const deleteTarget = ref<string>();
const nativeRows = ref<NativeSearchHistoryRow[]>();
const nativeError = ref('');
const nativePending = ref(false);
const keyword = ref('');
const distinct = ref<'none' | 'file' | 'sha256'>('none');
const csvTaskId = ref('');
const csvTask = computed(() => store.workspace?.tasks.find((t) => t.id === csvTaskId.value));
const activeNativeId = computed(() => {
  return result.value?.expired ? undefined : activeNativeSearchId.value;
});
let nativeEpoch = 0;
onBeforeUnmount(() => {
  nativeEpoch++;
});
watch(scope, () => {
  csvTaskId.value = '';
});
watch(
  () => [scope.value, props.nativeActive],
  () => {
    deleteTarget.value = undefined;
    nativeEpoch++;
    nativePending.value = false;
    nativeError.value = '';
    nativeRows.value = undefined;
  },
);

async function nativeAction(work: (current: () => boolean) => Promise<void>) {
  const epoch = ++nativeEpoch;
  const current = () => epoch === nativeEpoch && props.nativeActive;
  nativePending.value = true;
  nativeError.value = '';
  try {
    await work(current);
  } catch (reason) {
    if (current()) nativeError.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    if (current()) nativePending.value = false;
  }
}

function nativeHistory() {
  return nativeAction(async (current) => {
    nativeRows.value = undefined;
    const rows = await invoke({
      operation: 'searches.nativeHistory',
      evidenceId: props.evidenceId,
    });
    if (current()) nativeRows.value = rows;
  });
}

function exportCsv(searchId: string) {
  return nativeAction(async (current) => {
    const destination = await bridge.chooseExportFile('search.csv');
    if (!destination || !current()) return;
    const task = await store.run({
      operation: 'searches.export',
      evidenceId: props.evidenceId,
      searchId,
      destination,
      keyword: keyword.value || undefined,
      distinct: distinct.value,
    });
    if (!task) throw new Error(store.error);
    if (current()) csvTaskId.value = task.id;
  });
}

async function deleteSearch() {
  const searchId = deleteTarget.value;
  if (!searchId || !props.nativeActive || nativePending.value || running.value || props.busy)
    return;
  await nativeAction(async (current) => {
    await invoke({
      operation: 'searches.delete',
      evidenceId: props.evidenceId,
      searchId,
      confirmed: true,
    });
    if (!current()) return;
    if (nativeRows.value)
      nativeRows.value = nativeRows.value.filter((row) => row.searchId !== searchId);
    if (activeNativeId.value === searchId) await loadPage();
  });
  if (deleteTarget.value === searchId) deleteTarget.value = undefined;
}

function rememberNativeSearch(record?: SearchRun) {
  const id = record?.mode === 'content' ? record.summary?.searchId : undefined;
  activeNativeSearchId.value = typeof id === 'string' ? id : undefined;
}

async function history(current: () => boolean, index = 0) {
  const request = ++historyRequest;
  historyBusy.value = true;
  try {
    const records = await invoke({
      operation: 'searches.historyPage',
      evidenceId: props.evidenceId,
      page: index,
      pageSize: historyPageSize,
    });
    if (!current() || request !== historyRequest) return;
    const selected = records.items.find(({ id }) => id === active.value);
    if (selected) rememberNativeSearch(selected);
    runs.value = records.items;
    historyTotal.value = records.total;
    historyIndex.value = index;
  } finally {
    if (request === historyRequest) historyBusy.value = false;
  }
}

async function changeHistoryPage(index: number) {
  const epoch = generation;
  const applies = () => epoch === generation;
  error.value = '';
  try {
    await history(applies, index);
  } catch (reason) {
    if (applies()) error.value = String(reason);
  }
}

async function loadPage() {
  const applies = ticket();
  const id = active.value;
  if (!id || !applies()) return;
  loading.value = true;
  error.value = '';
  try {
    const value = await invoke({
      operation: 'searches.page',
      pageSize: 50,
      searchId: id,
      cursor: cursors.value[page.value] ?? null,
    });
    if (applies()) {
      result.value = value;
      cursors.value[page.value + 1] = value.nextCursor;
    }
  } catch (reason) {
    if (applies()) error.value = String(reason);
  } finally {
    if (applies()) loading.value = false;
  }
}

async function loadFinished(task: TaskRecord, applies: () => boolean) {
  if (
    !applies() ||
    ['queued', 'running', 'cancelling'].includes(task.state) ||
    lastLoaded === task.id
  )
    return;
  lastLoaded = task.id;
  await history(applies);
  if (applies()) await loadPage();
}

async function start(record?: SearchRun) {
  if (props.released || props.busy || loading.value || running.value) return;
  const applies = ticket();
  const searchMode = record?.mode ?? mode.value;
  error.value = '';
  result.value = null;
  active.value = '';
  rememberNativeSearch();
  loading.value = true;
  try {
    const task = await invoke({
      operation: 'searches.start',
      volumeKey: props.volumeKey,
      evidenceId: props.evidenceId,
      mode: searchMode,
      query: record?.query ?? query.value,
      encoding: record?.encoding ?? encoding.value,
    });
    if (!applies()) return;
    store.observeTask(task);
    active.value = task.id;
    cursors.value = [null];
    page.value = 0;
    await store.refreshTasks();
    if (!applies()) return;
    await history(applies);
    const updated = store.workspace?.tasks.find((item) => item.id === task.id);
    if (updated) await loadFinished(updated, applies);
  } catch (reason) {
    if (applies()) error.value = String(reason);
  } finally {
    if (applies()) loading.value = false;
  }
}

async function view(record: SearchRun) {
  if (record.mode === 'name') {
    await start(record);
    return;
  }
  active.value = record.id;
  rememberNativeSearch(record);
  page.value = 0;
  cursors.value = [null];
  await loadPage();
}

async function locate(hit: string, action: SearchHitAction) {
  const current = ticket();
  const epoch = props.selectionEpoch;
  const applies = () => current() && (action !== 'batch' || epoch === props.selectionEpoch);
  loading.value = true;
  error.value = '';
  try {
    const value = await invoke({
      operation: 'searches.locate',
      searchId: active.value,
      hit,
    });
    if (!applies() || value.node.native?.evidenceId !== props.evidenceId) return;
    if (action === 'batch') {
      if (value.node.kind !== 'file' || !value.node.readable)
        throw new Error('此命中不是可读取的普通文件，无法加入批量清单。');
      emit('addToBatch', value, epoch);
    } else if (action === 'directory') emit('directoryHit', value);
    else emit('viewHit', value);
  } catch (reason) {
    if (applies()) error.value = String(reason);
  } finally {
    if (current()) loading.value = false;
  }
}

watch(
  [scope, () => store.activeCaseId],
  () => {
    const applies = ticket();
    runs.value = [];
    historyIndex.value = 0;
    historyTotal.value = 0;
    active.value = '';
    rememberNativeSearch();
    result.value = null;
    error.value = '';
    loading.value = false;
    if (applies())
      void history(applies).catch((reason) => {
        if (applies()) error.value = String(reason);
      });
  },
  { immediate: true, flush: 'sync' },
);

watch(
  [() => props.quickQuery, () => props.nativeActive],
  ([request, visible]) => {
    if (
      !visible ||
      !request ||
      request.caseId !== store.activeCaseId ||
      request.evidenceId !== props.evidenceId ||
      request.volumeKey !== props.volumeKey ||
      request.browseVolume !== props.browsedVolume
    )
      return;
    store.quickSearch = undefined;
    mode.value = 'name';
    query.value = request.query;
    if (running.value || loading.value || props.busy) {
      error.value = '当前检材正在处理其他请求；等待完成后可重试搜索。';
      return;
    }
    void start();
  },
  { immediate: true, flush: 'post' },
);

watch(
  () => store.workspace?.tasks.find((t) => t.id === active.value)?.state,
  async () => {
    const task = store.workspace?.tasks.find((t) => t.id === active.value);
    if (!task || ['queued', 'running', 'cancelling'].includes(task.state) || lastLoaded === task.id)
      return;
    const applies = ticket();
    try {
      await loadFinished(task, applies);
    } catch (reason) {
      if (applies()) {
        error.value = String(reason);
        loading.value = false;
      }
    }
  },
);
</script>

<template>
  <section class="search-panel" aria-label="原生检材搜索">
    <form class="search-bar" @submit.prevent="start()">
      <strong class="search-title">检材搜索</strong>
      <select v-model="mode" class="input" aria-label="搜索类型">
        <option value="name">文件名包含</option>
        <option value="content">内容关键词</option>
      </select>
      <input
        v-model="query"
        class="input search-query-input"
        aria-label="搜索关键词"
        required
        maxlength="256"
        placeholder="搜索当前原生检材"
      />
      <select v-if="mode === 'content'" v-model="encoding" class="input" aria-label="搜索编码">
        <option>UTF-8</option>
        <option>UTF-16LE</option>
      </select>
      <button
        class="button small primary"
        :disabled="released || store.loading || running || loading || props.busy || !query.trim()"
      >
        <Search :size="13" />搜索
      </button>
      <button
        v-if="activeTask?.state === 'running' && activeTask.cancellable !== false"
        type="button"
        class="button small"
        @click="store.run({ operation: 'tasks.cancel', taskId: activeTask.id })"
      >
        <X :size="13" />取消任务
      </button>
      <button
        v-if="active"
        type="button"
        class="button small"
        :disabled="loading"
        @click="loadPage"
      >
        <RefreshCw :size="13" />刷新命中
      </button>
      <span class="muted search-scope">
        范围：{{ searchScopeLabel(evidenceName, volumeKey) }} · 内容区分大小写
      </span>
    </form>

    <p v-if="error" class="inline-error">{{ error }}</p>
    <UiCallout v-if="searching" tone="info">正在准备索引或搜索…可刷新已保存的部分命中。</UiCallout>
    <UiCallout v-else-if="unlocking" tone="warn">正在解锁检材，搜索暂不可用。</UiCallout>
    <UiCallout v-else-if="running" tone="warn">此检材的文件任务运行中，搜索暂不可用。</UiCallout>

    <p v-if="result?.expired" class="inline-error">
      原命中已过期或未保存；查询摘要保留，请重新搜索。
    </p>
    <p v-else-if="result?.partial" class="inline-error">
      搜索进行中、已取消或读取不完整；当前结果不能表示完整未发现。
    </p>

    <UiDisclosure v-if="nativeActive" title="原生搜索历史与 CSV">
      <div class="search-bar">
        <button class="button small" :disabled="nativePending || props.busy" @click="nativeHistory">
          读取原生搜索历史
        </button>
        <label>筛选关键词 <input v-model="keyword" class="input" maxlength="4096" /></label>
        <label
          >去重
          <select v-model="distinct" class="input">
            <option value="none">不去重</option>
            <option value="file">按文件</option>
            <option value="sha256">按 SHA-256</option>
          </select></label
        >
        <button
          v-if="activeNativeId"
          class="button small"
          :disabled="nativePending || running || props.busy"
          @click="exportCsv(activeNativeId)"
        >
          导出当前结果 CSV
        </button>
      </div>
      <p v-if="nativeError" class="inline-error" role="alert">{{ nativeError }}</p>
      <p v-if="nativeRows?.length === 0" class="muted">当前检材没有原生搜索记录。</p>
      <ul v-if="nativeRows?.length">
        <li v-for="row in nativeRows" :key="row.searchId">
          {{ [...row.keywords, ...row.regexes].join('、') }} · {{ row.status }} ·
          {{ row.recordCount }} 条
          <button
            class="button small"
            :disabled="nativePending || running || props.busy"
            @click="exportCsv(row.searchId)"
          >
            导出 CSV
          </button>
          <button
            class="button small"
            :disabled="nativePending || running || props.busy"
            @click="deleteTarget = row.searchId"
          >
            删除搜索
          </button>
        </li>
      </ul>
      <NativeExportResult :task="csvTask" />
    </UiDisclosure>

    <UiDataTable v-if="result" :columns="searchColumns" wrap-class="search-table-wrap">
      <template #body>
        <tr v-for="hit in result.items" :key="hit.id">
          <td class="mono">
            {{ hit.path }}
            <span v-if="hit.deleted" class="badge error" style="margin-left: 4px">已删除</span>
            <span v-else-if="hit.deleted === undefined" class="muted">（状态待定位核对）</span>
          </td>
          <td class="num">{{ hit.offset }}</td>
          <td>{{ hit.context }}</td>
          <td>
            <div class="hit-actions">
              <button
                class="button small"
                :disabled="running || loading || props.busy"
                type="button"
                @click="locate(hit.id, 'view')"
              >
                查看命中
              </button>
              <button
                type="button"
                class="button small"
                :disabled="running || loading || props.busy"
                @click="locate(hit.id, 'directory')"
              >
                在目录中定位
              </button>
              <button
                type="button"
                class="button small"
                :disabled="
                  !props.batchAvailable ||
                  running ||
                  loading ||
                  props.busy ||
                  props.selectedNodeIds.has(hit.nodeId)
                "
                :aria-label="props.selectedNodeIds.has(hit.nodeId) ? '已加入' : '加入批量清单'"
                @click="locate(hit.id, 'batch')"
              >
                {{ props.selectedNodeIds.has(hit.nodeId) ? '已加入' : '加批量' }}
              </button>
              <InvestigationAdd
                :target="{
                  kind: 'search-hit',
                  evidenceId: props.evidenceId,
                  searchId: active,
                  hit: hit.id,
                }"
                compact
                :disabled="running || loading || props.busy"
              />
              <BookmarkButton
                :key="active + ':' + hit.id"
                :evidence-id="props.evidenceId"
                :target="{ kind: 'searchHit', searchId: active, hit: hit.id }"
                compact
                :disabled="!props.batchAvailable || running || loading || props.busy"
              />
            </div>
          </td>
        </tr>
      </template>
    </UiDataTable>

    <p v-if="result && !result.items.length && !result.partial && !result.expired" class="muted">
      {{ page ? '当前页没有更多命中。' : '没有命中。' }}
    </p>

    <div v-if="result" class="search-footer">
      <span class="muted mono">总数 {{ result.total ?? '未知' }} · 第 {{ page + 1 }} 页</span>
      <div class="search-footer-actions">
        <button
          class="button small"
          :disabled="!page || loading"
          @click="
            page--;
            loadPage();
          "
        >
          上一页命中
        </button>
        <button
          class="button small"
          :disabled="!result.nextCursor || loading"
          @click="
            page++;
            loadPage();
          "
        >
          下一页命中
        </button>
      </div>
    </div>

    <UiDisclosure title="搜索历史">
      <template #meta>
        <span class="muted mono">({{ historyTotal }})</span>
      </template>
      <p v-if="!runs.length && !historyBusy" class="muted">
        暂无历史搜索记录（内容命中保留最近 20 次）。
      </p>
      <div v-for="run in runs" :key="run.id" class="history-item">
        <div class="history-item-head">
          <strong>
            {{ run.mode === 'name' ? '文件名查询' : '内容搜索' }} · {{ run.query }}
            {{ run.volumeKey ? ' · 分区 ' + run.volumeKey : '' }}
          </strong>
          <span class="badge" :title="run.state">{{ searchStateLabel(run) }}</span>
          <span class="muted">
            {{
              run.view?.kind === 'ios-unlocked'
                ? 'iOS 解锁逻辑视图'
                : run.view?.kind === 'bitlocker-unlocked'
                  ? 'BitLocker 解锁分区'
                  : '原始检材视图'
            }}
          </span>
          <button
            class="button small"
            style="margin-left: auto"
            :disabled="running || loading"
            @click="view(run)"
          >
            {{ run.mode === 'name' ? '再次查询' : '查看命中列表' }}
          </button>
        </div>
        <p class="muted mono" :title="run.startedAt">
          {{ formatDisplayTime(run.startedAt) }} {{ run.error ?? '' }}
        </p>
        <UiKeyValue :rows="[]" :raw="run" raw-label="来源与摘要" />
      </div>
      <div v-if="historyTotal > historyPageSize" class="search-pager">
        <button
          class="button small"
          :disabled="historyBusy || loading || running || historyIndex === 0"
          @click="changeHistoryPage(historyIndex - 1)"
        >
          上一页搜索历史
        </button>
        <span class="muted mono"
          >第 {{ historyIndex + 1 }} / {{ Math.ceil(historyTotal / historyPageSize) }} 页</span
        >
        <button
          class="button small"
          :disabled="
            historyBusy ||
            loading ||
            running ||
            (historyIndex + 1) * historyPageSize >= historyTotal
          "
          @click="changeHistoryPage(historyIndex + 1)"
        >
          下一页搜索历史
        </button>
      </div>
    </UiDisclosure>
    <UiDialog
      v-if="deleteTarget"
      title="删除搜索"
      confirm-label="确认删除"
      danger
      :busy="nativePending"
      @confirm="deleteSearch"
      @dismiss="deleteTarget = undefined"
    >
      <template #description>删除这次原生搜索及其全部命中？工作区仍会保留查询摘要。</template>
    </UiDialog>
  </section>
</template>

<style scoped>
.search-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.search-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.search-title {
  font-size: var(--fs-sm);
  font-weight: 600;
  margin-right: 4px;
}
.search-bar select {
  width: auto;
  height: 26px;
  font-size: var(--fs-sm);
}
.search-query-input {
  width: 240px;
  max-width: 100%;
  height: 26px;
}
.search-scope {
  margin-left: auto;
  font-size: var(--fs-sm);
}
.search-table-wrap {
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  overflow: auto;
  max-height: 260px;
  background: var(--pane);
}
.hit-actions {
  display: flex;
  align-items: flex-start;
  gap: 4px;
}
.hit-actions > button {
  flex: none;
  white-space: nowrap;
}
.search-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.search-footer-actions {
  display: flex;
  gap: 6px;
}
.search-pager {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 8px;
}
.history-item {
  border-top: 1px solid var(--line-soft);
  padding: 8px 0 4px;
}
.history-item-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
