<script setup lang="ts">
import { historyScanView, recoveryPreviewTooLarge, type ScanView } from './recovery-scan-view';
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import type {
  RecoveryExport,
  RecoveryHistoryRow,
  RecoveryItem,
  RecoveryMode,
  RecoveryOptions,
  RecoveryPage,
  RecoveryPreview,
  RecoveryScan,
  TaskRecord,
} from '@contracts';
import { bridge, invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import SourceRefDetails from './SourceRefDetails.vue';
import UiCallout from '../ui/UiCallout.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiDataTable, { type DataTableColumn } from '../ui/UiDataTable.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';

const recoveryColumns: DataTableColumn[] = [
  { key: 'candidate', label: '候选与来源' },
  { key: 'size', label: '字节', width: '120px', align: 'right', mono: true },
  { key: 'actions', label: '操作', width: '185px' },
];

const props = defineProps<{ evidenceId: string }>();
const store = useWorkspace();
const mode = ref<RecoveryMode>('ntfs');
const options = ref<RecoveryOptions>();
const partition = ref<number | ''>('');
const formats = ref<string[]>([]);
const scan = ref<ScanView>();
const results = ref<RecoveryPage>();
const cursors = ref<(string | undefined)[]>([undefined]);
const preview = ref<{ item: RecoveryItem; result: RecoveryPreview }>();
const sourceItem = ref<RecoveryItem>();
watch(results, () => {
  sourceItem.value = undefined;
});
const exported = ref<RecoveryExport>();
const error = ref('');
const pending = ref(false);
const taskId = ref('');
const task = computed(() => store.workspace?.tasks.find((t) => t.id === taskId.value));
const running = computed(() => !!taskId.value);
const busy = computed(() => pending.value || running.value);
const volumes = computed(() =>
  (options.value?.volumes ?? []).filter(
    (v) => mode.value === 'signature' || v.kind.toLowerCase() === 'ntfs',
  ),
);
const ready = computed(
  () =>
    !busy.value &&
    options.value &&
    (mode.value === 'ntfs' ? partition.value !== '' : formats.value.length > 0),
);

const deleteTarget = ref<RecoveryHistoryRow>();
watch(
  () => props.evidenceId,
  () => (deleteTarget.value = undefined),
);
const scanHistory = ref<RecoveryHistoryRow[]>();
const control = ref(false);
const recoveryStatus: Record<RecoveryHistoryRow['status'], string> = {
  queued: '排队中',
  running: '扫描中',
  paused: '已暂停',
  completed: '已完成',
  cancelled: '已取消',
  failed: '失败',
};
const scanCache = new Map<string, ScanView>();
let current = true;
onScopeDispose(() => {
  current = false;
});

function listScans() {
  return act(async () => {
    const rows = await invoke<RecoveryHistoryRow[]>({
      operation: 'recovery.history',
      evidenceId: props.evidenceId,
    });
    if (current) scanHistory.value = rows;
  });
}
function viewScan(row: RecoveryHistoryRow) {
  return act(async () => {
    const cached =
      scanCache.get(row.scanId) ??
      Object.values(options.value?.latest ?? {}).find((value) => value?.scanId === row.scanId);
    scan.value = historyScanView(row, cached);
    if (cached) scanCache.set(row.scanId, cached);
    results.value = undefined;
    preview.value = undefined;
    exported.value = undefined;
    await loadPage([undefined]);
  });
}
async function deleteScan() {
  const row = deleteTarget.value;
  if (!row || busy.value) return;
  await act(async () => {
    await invoke({
      operation: 'recovery.delete',
      evidenceId: props.evidenceId,
      scanId: row.scanId,
      confirmed: true,
    });
    if (!current) return;
    scanCache.delete(row.scanId);
    scanHistory.value = scanHistory.value?.filter((r) => r.scanId !== row.scanId);
    if (scan.value?.scanId === row.scanId) {
      scan.value = undefined;
      results.value = undefined;
      preview.value = undefined;
      exported.value = undefined;
    }
    if (options.value) {
      for (const key of ['ntfs', 'signature'] as const)
        if (options.value.latest[key]?.scanId === row.scanId) delete options.value.latest[key];
    }
  });
  if (deleteTarget.value === row) deleteTarget.value = undefined;
}
async function controlScan(action: 'pause' | 'resume') {
  const id = task.value?.recoveryProgress?.scanId;
  if (!id) return;
  control.value = true;
  error.value = '';
  try {
    await invoke({
      operation: action === 'pause' ? 'recovery.pause' : 'recovery.resume',
      evidenceId: props.evidenceId,
      scanId: id,
    });
    if (current) await store.refresh();
  } catch (cause) {
    if (current) error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (current) control.value = false;
  }
}

async function act(work: () => Promise<void>) {
  error.value = '';
  pending.value = true;
  try {
    await work();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    pending.value = false;
  }
}

async function loadPage(history: (string | undefined)[]) {
  if (!scan.value) return;
  results.value = await invoke<RecoveryPage>({
    operation: 'recovery.page',
    evidenceId: props.evidenceId,
    scanId: scan.value.scanId,
    cursor: history.at(-1),
  });
  cursors.value = history;
}

async function selectMode(value: RecoveryMode) {
  mode.value = value;
  scan.value = options.value?.latest[value];
  if (scan.value) scanCache.set(scan.value.scanId, scan.value);
  partition.value = scan.value?.partition ?? volumes.value[0]?.id ?? '';
  if (
    value === 'signature' &&
    !formats.value.length &&
    options.value?.formats.some((f) => f.id === 'png')
  )
    formats.value = ['png'];
  preview.value = undefined;
  exported.value = undefined;
  results.value = undefined;
  await loadPage([undefined]);
}

function refresh() {
  return act(async () => {
    options.value = await invoke<RecoveryOptions>({
      operation: 'recovery.options',
      evidenceId: props.evidenceId,
    });
    await selectMode(mode.value);
  });
}
onMounted(refresh);

function switchMode(value: RecoveryMode) {
  return act(async () => {
    options.value = await invoke<RecoveryOptions>({
      operation: 'recovery.options',
      evidenceId: props.evidenceId,
    });
    await selectMode(value);
  });
}

async function startScan() {
  await act(async () => {
    const result = await store.run<TaskRecord>({
      operation: 'recovery.scan',
      evidenceId: props.evidenceId,
      mode: mode.value,
      partition: partition.value === '' ? undefined : partition.value,
      formats: mode.value === 'signature' ? [...formats.value] : [],
    });
    if (!result) throw new Error(store.error);
    if (options.value) delete options.value.latest[mode.value];
    scan.value = undefined;
    results.value = undefined;
    preview.value = undefined;
    exported.value = undefined;
    taskId.value = result.id;
  });
}

async function showPreview(item: RecoveryItem) {
  await act(async () => {
    if (!scan.value) return;
    preview.value = undefined;
    const result = await invoke<RecoveryPreview>({
      operation: 'recovery.preview',
      evidenceId: props.evidenceId,
      scanId: scan.value.scanId,
      candidateId: item.id,
    });
    preview.value = { item, result };
  });
}

async function exportItem(item: RecoveryItem) {
  await act(async () => {
    if (!scan.value) return;
    const destination = await bridge.chooseDirectory();
    if (!destination) return;
    exported.value = undefined;
    const result = await store.run<TaskRecord>({
      operation: 'recovery.export',
      evidenceId: props.evidenceId,
      scanId: scan.value.scanId,
      candidateId: item.id,
      destination,
    });
    if (!result) throw new Error(store.error);
    taskId.value = result.id;
  });
}

watch(
  () => task.value?.state,
  async (state) => {
    if (!state || state === 'running' || state === 'cancelling') return;
    const completed = task.value;
    if (scanHistory.value) scanHistory.value = undefined;
    taskId.value = '';
    await act(async () => {
      if (!completed?.result)
        throw new Error(completed?.error ?? (state === 'cancelled' ? '扫描已取消' : '任务未完成'));
      const result = JSON.parse(completed.result) as RecoveryScan | RecoveryExport;
      if ('recovered' in result) {
        exported.value = result;
      } else {
        scanCache.set(result.scanId, result);
        scan.value = result;
        if (options.value) options.value.latest[result.mode] = result;
        await loadPage([undefined]);
      }
    });
  },
);

// Targeted task polling keeps pause/resume responsive without refreshing the whole workspace.
watch(taskId, (id, _, onCleanup) => {
  if (!id) return;
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  onCleanup(() => {
    stopped = true;
    clearTimeout(timer);
  });
  async function poll() {
    try {
      const row = await invoke<TaskRecord>({ operation: 'tasks.get', taskId: id });
      if (stopped) return;
      store.observeTask(row);
      if (['running', 'cancelling'].includes(row.state)) timer = setTimeout(poll, 100);
    } catch (cause) {
      if (!stopped) error.value = cause instanceof Error ? cause.message : String(cause);
    }
  }
  void poll();
});
const hexLines = computed(
  () =>
    preview.value?.result.hex
      .match(/.{1,32}/g)
      ?.map((line) => line.match(/../g)?.join(' '))
      .join('\n') ?? '',
);
</script>

<template>
  <section class="recovery-panel" aria-label="文件恢复">
    <header class="recovery-heading">
      <strong>文件恢复</strong>
      <div class="segmented" aria-label="恢复方式">
        <button :class="{ active: mode === 'ntfs' }" :disabled="busy" @click="switchMode('ntfs')">
          NTFS 删除文件
        </button>
        <button
          :class="{ active: mode === 'signature' }"
          :disabled="busy"
          @click="switchMode('signature')"
        >
          签名雕刻
        </button>
      </div>
      <div v-if="options" class="recovery-controls">
        <label for="recovery-partition" class="muted">扫描范围</label>
        <select id="recovery-partition" v-model="partition" class="input" :disabled="busy">
          <option v-if="mode === 'signature'" value="">整个镜像</option>
          <option v-else-if="!volumes.length" value="">未识别到 NTFS 卷</option>
          <option v-for="v in volumes" :key="v.id" :value="v.id">
            分区 {{ v.id }} · {{ v.label || v.kind.toUpperCase() }}
          </option>
        </select>
        <button class="button small primary" :disabled="!ready" @click="startScan">
          {{ mode === 'ntfs' ? '扫描删除文件' : '开始签名雕刻' }}
        </button>
        <button
          v-if="running && task?.cancellable"
          class="button small"
          :disabled="task.state === 'cancelling'"
          @click="store.run({ operation: 'tasks.cancel', taskId })"
        >
          取消扫描
        </button>
        <template v-if="running && mode === 'signature' && task?.state === 'running'">
          <button
            v-if="task.recoveryProgress?.status === 'running'"
            class="button small"
            :disabled="control"
            @click="controlScan('pause')"
          >
            暂停扫描
          </button>
          <button
            v-if="task.recoveryProgress?.status === 'paused'"
            class="button small"
            :disabled="control"
            @click="controlScan('resume')"
          >
            继续扫描
          </button>
          <span v-if="task.recoveryProgress" role="status">{{
            recoveryStatus[task.recoveryProgress.status]
          }}</span>
        </template>
      </div>
      <button class="button small" style="margin-left: auto" :disabled="busy" @click="refresh">
        刷新状态
      </button>
    </header>

    <p class="muted">
      {{
        mode === 'ntfs'
          ? '按已删除的 MFT 记录查找候选；即使能读取，数据也可能已被覆盖。'
          : '仅在 512 字节块边界按内容签名查找；不提供原文件名或目录，也可能包含未删除内容。'
      }}
    </p>

    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <p v-if="pending && !running" class="muted" role="status">正在读取…</p>

    <UiDisclosure title="扫描历史">
      <button class="button small" :disabled="pending" @click="listScans">读取扫描历史</button>
      <p v-if="scanHistory?.length === 0">当前会话没有扫描记录。</p>
      <ul v-if="scanHistory?.length">
        <li v-for="row in scanHistory" :key="row.scanId">
          {{ row.signatures ? '签名雕刻' : '文件系统' }} · {{ row.scopeLabel }} ·
          {{ recoveryStatus[row.status] }}
          <template v-if="row.signatures">
            · {{ row.bytesScanned }} / {{ row.bytesTotal }} 字节 ·
            {{ row.artifactsFound }} 项雕刻候选
          </template>
          <template v-else-if="row.filesystem">
            · 已处理 {{ row.filesystem.done }} / {{ row.filesystem.total ?? '未知' }} 条 ·
            {{ row.filesystem.files }} 个文件记录，{{ row.filesystem.directories }} 个目录记录
          </template>
          <button
            class="button small"
            :disabled="busy || row.status !== 'completed'"
            @click="viewScan(row)"
          >
            查看扫描结果
          </button>
          <button
            class="button small"
            :disabled="busy || ['queued', 'running', 'paused'].includes(row.status)"
            @click="deleteTarget = row"
          >
            删除扫描
          </button>
        </li>
      </ul>
    </UiDisclosure>

    <UiDisclosure
      v-if="options && mode === 'signature'"
      :title="`文件格式（已选 ${formats.length} 种）`"
      class="recovery-formats"
    >
      <div class="recovery-format-list">
        <label v-for="format in options.formats" :key="format.id">
          <input v-model="formats" type="checkbox" :value="format.id" :disabled="busy" />
          {{ format.name }}
        </label>
      </div>
    </UiDisclosure>

    <UiCallout v-if="running" tone="info" role="status">
      {{
        task?.recoveryProgress?.status === 'paused'
          ? '已保留扫描进度，继续后会从当前位置扫描。'
          : (task?.title || '恢复任务') + '运行中，可在任务中心查看。'
      }}
    </UiCallout>

    <template v-if="scan && results">
      <p class="recovery-count" role="status">
        {{ scan.mode === 'ntfs' ? '删除记录候选' : '签名候选' }}：{{ results.total }}
        <span v-if="results.total" class="muted">· 第 {{ cursors.length }} 页</span>
      </p>
      <UiCallout v-if="scan.warnings.length" tone="warn">
        <ul class="recovery-warn-list">
          <li v-for="warning in scan.warnings" :key="warning">{{ warning }}</li>
        </ul>
      </UiCallout>

      <UiDataTable
        v-if="results.items.length"
        :columns="recoveryColumns"
        wrap-class="recovery-scroll"
      >
        <template #body>
          <tr v-for="item in results.items" :key="item.id">
            <td>
              <strong>{{ item.name }}</strong>
              <small class="mono muted">{{ item.source }}</small>
              <small v-if="item.warning" class="recovery-warning">{{ item.warning }}</small>
            </td>
            <td class="num">{{ item.size }}</td>
            <td>
              <div class="recovery-actions">
                <button
                  v-if="item.sourceRef"
                  class="button small"
                  :aria-pressed="sourceItem?.id === item.id"
                  @click="sourceItem = sourceItem?.id === item.id ? undefined : item"
                >
                  定位
                </button>
                <button
                  v-if="item.readable"
                  class="button small"
                  :disabled="busy || recoveryPreviewTooLarge(scan, item.size)"
                  :title="
                    recoveryPreviewTooLarge(scan, item.size)
                      ? '超过 1 MiB，请导出后查看'
                      : undefined
                  "
                  @click="showPreview(item)"
                >
                  预览
                </button>
                <button
                  v-if="item.readable"
                  class="button small"
                  :disabled="busy"
                  @click="exportItem(item)"
                >
                  导出
                </button>
              </div>
              <small v-if="!item.readable" class="muted">无可读数据映射</small>
            </td>
          </tr>
        </template>
      </UiDataTable>
      <p v-else class="muted">当前扫描范围内没有返回候选。</p>

      <div v-if="results.nextCursor || cursors.length > 1" class="recovery-pager">
        <button
          class="button small"
          :disabled="busy || cursors.length === 1"
          @click="act(() => loadPage(cursors.slice(0, -1)))"
        >
          上一页
        </button>
        <button
          class="button small"
          :disabled="busy || !results.nextCursor"
          @click="act(() => loadPage([...cursors, results?.nextCursor ?? undefined]))"
        >
          下一页
        </button>
      </div>
    </template>

    <SourceRefDetails v-if="sourceItem?.sourceRef" :source="sourceItem.sourceRef" />

    <div v-if="preview" class="recovery-detail">
      <div class="recovery-detail-head">
        <strong>
          {{ preview.item.name }} · 十六进制预览（前 {{ preview.result.hex.length / 2 }} 字节）
        </strong>
        <button class="button small" @click="preview = undefined">关闭预览</button>
      </div>
      <p v-if="preview.result.warning" class="recovery-warning">{{ preview.result.warning }}</p>
      <pre v-if="hexLines" class="mono">{{ hexLines }}</pre>
      <p v-else class="muted">零字节文件</p>
    </div>

    <div v-if="exported" class="recovery-detail" role="status">
      <strong>
        {{
          exported.recovered === 0
            ? '导出失败'
            : exported.warnings.length
              ? '导出有警告'
              : '已导出候选字节'
        }}
      </strong>
      <p class="muted">{{ exported.bytesWritten }} 字节 · {{ exported.failed }} 项失败</p>
      <ul v-if="exported.warnings.length" class="recovery-warning">
        <li v-for="warning in exported.warnings" :key="warning">{{ warning }}</li>
      </ul>
      <p v-if="exported.reportPath" class="muted">
        {{ exported.recovered ? '来源与 SHA-256 报告' : '恢复诊断报告' }}：
        <span class="mono">{{ exported.reportPath }}</span>
      </p>
    </div>
    <UiDialog
      v-if="deleteTarget"
      title="删除扫描"
      confirm-label="确认删除"
      danger
      :busy="pending"
      @confirm="deleteScan"
      @dismiss="deleteTarget = undefined"
    >
      <template #description>删除此扫描与内存中的候选结果？已导出的文件不会删除。</template>
    </UiDialog>
  </section>
</template>

<style scoped>
.recovery-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.recovery-heading,
.recovery-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.recovery-heading > strong {
  font-size: var(--fs-sm);
  font-weight: 600;
}
.recovery-controls select {
  width: auto;
  height: 26px;
  font-size: var(--fs-sm);
}
.recovery-format-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  font-size: var(--fs-sm);
}
.recovery-format-list label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.recovery-count {
  font-size: var(--fs-sm);
  font-weight: 600;
}
.recovery-warn-list {
  margin: 0;
  padding-left: 16px;
}
.recovery-scroll {
  max-height: 240px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--pane);
}
.recovery-scroll small {
  display: block;
  overflow-wrap: anywhere;
}
.recovery-actions {
  display: flex;
  gap: 6px;
}
.recovery-pager {
  display: flex;
  gap: 6px;
}
.recovery-detail {
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--pane);
  padding: 10px 12px;
  overflow-wrap: anywhere;
}
.recovery-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.recovery-detail pre {
  max-height: 180px;
  overflow: auto;
  background: var(--bg);
  padding: 8px;
  border-radius: var(--radius-sm);
}
.recovery-warning {
  color: var(--warn);
}
</style>
