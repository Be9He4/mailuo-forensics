<script setup lang="ts">
import UiOperationError from '../ui/UiOperationError.vue';
import { ArrowLeft, Cpu, FilePlus2, ScanLine } from '@lucide/vue';
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import {
  memoryMaxScanBytes,
  memoryPlugins,
  type BitlockerState,
  type EvidenceRecord,
  type InvestigationLanding,
  type MemoryArtifact,
  type MemoryEngineDescriptor,
  type MemoryIndex,
  type MemoryPlugin,
  type MemoryRunInput,
  type MemoryRunRecord,
} from '@contracts';
import UiDialog from '../ui/UiDialog.vue';
import { bridge, invoke } from '../lib/bridge';
import { formatBytesDisplay, formatDisplayTime } from '../lib/format';

const props = defineProps<{
  caseId: string;
  disks: EvidenceRecord[];
  landing?: Extract<InvestigationLanding, { kind: 'memory-artifact' }>;
}>();
const emit = defineEmits<{ back: [] }>();
const engines = shallowRef<MemoryEngineDescriptor[]>([]);
const index = shallowRef<MemoryIndex>();
const imageId = ref('');
const runId = ref('');
const plugin = ref<MemoryPlugin>('ioc-scan');
const raw = ref(false);
const scanMiB = ref(16);
const terms = ref('');
const diskId = ref('');
const partition = ref<number>();
const partitions = shallowRef<BitlockerState['partitions']>([]);
const page = ref(0);
const pageSize = 25;
const rows = shallowRef<MemoryArtifact[]>([]);
const selected = shallowRef<MemoryArtifact>();
const added = ref(new Set<string>());
const busy = ref(false);
const error = ref<unknown>('');
const notice = ref('');
const cancelling = ref(''),
  confirmCancel = ref('');
const exportFormat = ref<'json' | 'csv'>('json');
const detail = ref<HTMLElement>();
const image = computed(() => index.value?.images.find((i) => i.id === imageId.value));
const runs = computed(() => index.value?.runs.filter((r) => r.imageId === imageId.value) ?? []);
const run = computed(() => runs.value.find((r) => r.id === runId.value));
const active = computed(() => index.value?.runs.find((r) => isActive(r)));
const canExport = computed(
  () => run.value?.state === 'succeeded' || run.value?.state === 'partial',
);
const choices = computed(
  () => new Set<MemoryPlugin>(['ioc-scan', ...engines.value.flatMap((e) => e.plugins)]),
);
const isActive = (r: MemoryRunRecord) => r.state === 'queued' || r.state === 'running';
const states = {
  queued: '已排队',
  running: '运行中',
  succeeded: '已完成',
  partial: '部分完成',
  failed: '失败',
  cancelled: '已取消',
};
const labels = {
  builtin: '内置只读检视',
  volatility3: 'Volatility 3',
  'lovelycarve-lc107': 'LovelyCarve · 磁盘解锁线索',
};
const pluginLabels: Record<MemoryPlugin, string> = {
  'ioc-scan': '字符串与 IOC 候选',
  'vmk-scan': 'BitLocker VMK 候选',
  pslist: '活动进程',
  psscan: '进程池扫描',
  pstree: '进程树',
  netscan: '网络端点',
  cmdline: '进程命令行',
  dlllist: '加载模块',
  malfind: '可疑内存区域',
  hivelist: '注册表 Hive',
};
const date = formatDisplayTime;
let alive = true;
let timer: ReturnType<typeof setTimeout> | undefined;
let rowRequest = 0;
const fail = (e: unknown) => {
  if (alive) error.value = e;
};
async function perform(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = notice.value = '';
  try {
    await action();
  } catch (e) {
    fail(e);
  } finally {
    busy.value = false;
  }
}
async function refresh() {
  const snapshot = await invoke({ operation: 'memory.list', caseId: props.caseId });
  if (alive) index.value = snapshot;
}
async function probe() {
  const result = await invoke({ operation: 'memory.engines' });
  if (alive) engines.value = result;
}
function schedule() {
  clearTimeout(timer);
  if (alive && active.value && !busy.value)
    timer = setTimeout(async () => {
      const before = run.value;
      try {
        await refresh();
        if (before && before.id === run.value?.id && isActive(before) && !isActive(run.value))
          await loadPage();
      } catch (e) {
        fail(e);
        return;
      }
      schedule();
    }, 400);
}
watch([active, busy], schedule);
watch(active, (current) => {
  if (!cancelling.value || current?.id === cancelling.value) return;
  const finished = index.value?.runs.find((r) => r.id === cancelling.value);
  if (finished) notice.value = '分析' + states[finished.state] + '。';
  cancelling.value = '';
});
async function loadPage() {
  const token = ++rowRequest;
  rows.value = [];
  if (!runId.value) return;
  const data = await invoke({
    operation: 'memory.page',
    caseId: props.caseId,
    runId: runId.value,
    page: page.value,
    pageSize,
  });
  if (alive && token === rowRequest) rows.value = data.items;
}
async function selectRun(id: string, startPage = 0) {
  runId.value = id;
  page.value = startPage;
  selected.value = undefined;
  await loadPage();
}
async function selectImage(id: string) {
  imageId.value = id;
  await selectRun(runs.value[0]?.id ?? '');
}
async function locate(landing: NonNullable<typeof props.landing>) {
  imageId.value = landing.target.imageId;
  await selectRun(landing.target.runId, Math.floor(Number(landing.target.rowIndex) / pageSize));
  if (alive) await show(landing.artifact);
}
async function show(artifact: MemoryArtifact) {
  selected.value = artifact;
  await nextTick();
  detail.value?.focus();
}
onMounted(async () => {
  void probe().catch(fail);
  try {
    await refresh();
    if (!alive) return;
    if (props.landing) await locate(props.landing);
    else if (index.value?.images[0]) await selectImage(index.value.images[0].id);
    schedule();
  } catch (e) {
    fail(e);
  }
});
watch(
  () => props.landing,
  (landing) => {
    if (landing && index.value) void locate(landing).catch(fail);
  },
);
onUnmounted(() => {
  alive = false;
  clearTimeout(timer);
});
const switchImage = (event: Event) =>
  void selectImage((event.target as HTMLSelectElement).value).catch(fail);
const switchRun = (event: Event) =>
  void selectRun((event.target as HTMLSelectElement).value).catch(fail);
function turn(delta: number) {
  page.value += delta;
  selected.value = undefined;
  void loadPage().catch(fail);
}
function register() {
  return perform(async () => {
    const path = await bridge.chooseEvidenceFile();
    if (!path || !alive) return;
    const item = await invoke({
      operation: 'memory.register',
      caseId: props.caseId,
      path,
      raw: raw.value,
    });
    if (!alive) return;
    await refresh();
    await selectImage(item.id);
    notice.value = '已登记并计算镜像 SHA-256。';
  });
}
async function chooseDisk(event: Event) {
  diskId.value = (event.target as HTMLSelectElement).value;
  partition.value = undefined;
  partitions.value = [];
  if (!diskId.value) return;
  const id = diskId.value;
  await perform(async () => {
    const state = await invoke({ operation: 'bitlocker.status', evidenceId: id });
    if (!alive || diskId.value !== id) return;
    partitions.value = state.partitions.filter((p) => p.encrypted);
    partition.value = partitions.value[0]?.id;
    if (partition.value === undefined) notice.value = '未识别到 BitLocker 分区。';
  });
}
function start() {
  return perform(async () => {
    if (!imageId.value) return;
    const input: MemoryRunInput =
      plugin.value === 'ioc-scan'
        ? {
            plugin: 'ioc-scan',
            scan: {
              maxBytes: scanMiB.value * 1024 * 1024,
              terms: terms.value
                .split(/\r?\n/)
                .map((v) => v.trim())
                .filter(Boolean),
            },
          }
        : plugin.value === 'vmk-scan'
          ? {
              plugin: 'vmk-scan',
              target: { diskEvidenceId: diskId.value, partitionId: partition.value! },
            }
          : { plugin: plugin.value };
    const saved = await invoke({
      operation: 'memory.start',
      caseId: props.caseId,
      imageId: imageId.value,
      input,
    });
    if (!alive) return;
    await refresh();
    await selectRun(saved.id);
  });
}
function cancel() {
  const id = active.value?.id;
  if (!id) return;
  return perform(async () => {
    await invoke({ operation: 'memory.cancel', caseId: props.caseId, runId: id });
    cancelling.value = id;
    notice.value = '已请求取消，正在等待分析终止。';
    await refresh();
  });
}
const key = (row: MemoryArtifact) => row.target.runId + ':' + row.target.rowIndex;
function add(row: MemoryArtifact) {
  return perform(async () => {
    await invoke({
      operation: 'investigation.change',
      caseId: props.caseId,
      change: { kind: 'add', target: row.target },
    });
    added.value = new Set([...added.value, key(row)]);
    notice.value = '记录已加入调查篮，可回到此行。';
  });
}
function exportRows() {
  return perform(async () => {
    const id = runId.value;
    const destination = await bridge.chooseDirectory();
    if (!destination || !alive) return;
    const receipt = await invoke({
      operation: 'memory.export',
      caseId: props.caseId,
      runId: id,
      destination,
      format: exportFormat.value,
    });
    notice.value = '已导出至 ' + receipt.directory;
  });
}
</script>

<template>
  <section class="memory-workspace" aria-label="内存分析工作台">
    <header class="memory-header">
      <div>
        <button class="button small" @click="emit('back')">
          <ArrowLeft :size="15" /> 返回检材分析
        </button>
        <p class="memory-eyebrow">取证工作台 / 离线镜像</p>
        <h2>内存分析</h2>
        <p class="muted">仅登记已有的离线内存镜像。源文件只读；现场进程快照不用于此工作台。</p>
      </div>
      <div class="memory-register">
        <button class="button primary" :disabled="busy" @click="register">
          <FilePlus2 :size="16" /> 登记内存镜像
        </button>
        <label
          ><input v-model="raw" type="checkbox" :disabled="busy" /> 未识别头部时，声明为 RAW</label
        >
      </div>
    </header>

    <UiOperationError v-if="error" :cause="error" />
    <p v-if="notice" class="memory-notice" role="status">{{ notice }}</p>

    <div class="memory-body">
      <aside class="memory-side">
        <section class="panel memory-panel">
          <h3>已登记镜像</h3>
          <label v-if="index?.images.length">
            <span class="sr-only">已登记镜像</span>
            <select class="input" :value="imageId" :disabled="busy" @change="switchImage">
              <option v-for="item in index.images" :key="item.id" :value="item.id">
                {{ item.name }}
              </option>
            </select>
          </label>
          <p v-else class="muted">尚未登记。登记时会流式计算整份镜像的 SHA-256。</p>
          <template v-if="image">
            <div class="memory-format">
              <strong>{{ image.format === 'raw' ? 'RAW' : image.format }}</strong
              ><span>{{ formatBytesDisplay(image.size) }}</span>
            </div>
            <dl class="memory-data">
              <dt>精确大小</dt>
              <dd>{{ image.size }} 字节</dd>
              <dt>SHA-256</dt>
              <dd>
                <code>{{ image.sha256 }}</code>
              </dd>
              <dt>来源</dt>
              <dd>{{ image.path }}</dd>
              <dt>登记时间</dt>
              <dd>{{ date(image.registeredAt) }}</dd>
            </dl>
            <details v-if="Object.keys(image.header).length || image.segments.length">
              <summary>头部与地址段（{{ image.segments.length }}）</summary>
              <pre>{{ JSON.stringify(image.header, null, 2) }}</pre>
              <ul v-if="image.segments.length" class="memory-segments">
                <li v-for="(segment, n) in image.segments" :key="n">
                  文件 {{ segment.fileOffset }} + {{ segment.fileSize }} B
                  <span v-if="segment.physicalAddress"> · 物理 {{ segment.physicalAddress }}</span>
                  <span v-if="segment.virtualAddress"> · 虚拟 {{ segment.virtualAddress }}</span>
                  · 映射 {{ segment.memorySize }} B
                </li>
              </ul>
            </details>
            <ul v-if="image.warnings.length" class="memory-warnings">
              <li v-for="w in image.warnings" :key="w">{{ w }}</li>
            </ul>
          </template>
        </section>
        <section class="panel memory-panel" aria-label="引擎状态">
          <div class="memory-actions memory-spread">
            <h3><Cpu :size="16" /> 引擎状态</h3>
            <button class="button small" :disabled="busy" @click="perform(probe)">重新探测</button>
          </div>
          <p v-if="!engines.length" class="muted">尚无可核验的探测结果。</p>
          <div v-for="engine in engines" :key="engine.id" class="memory-engine">
            <div>
              <strong>{{ labels[engine.id] }}</strong
              ><span :class="{ unavailable: engine.state === 'unavailable' }">{{
                engine.state === 'available' ? '可用' : '未就绪'
              }}</span>
            </div>
            <template v-if="engine.state === 'unavailable'">
              <p>
                {{
                  engine.id === 'volatility3'
                    ? '未检测到可用的 Volatility 3。若尚未安装，请安装后重新探测。'
                    : '当前引擎不可用，请检查安装与所需组件后重新探测。'
                }}
              </p>
              <details>
                <summary>查看探测诊断</summary>
                <pre>{{ engine.detail }}</pre>
              </details>
            </template>
            <p v-else class="muted">{{ engine.detail }}</p>
            <small v-if="engine.version">版本 {{ engine.version }}</small>
          </div>
        </section>
      </aside>

      <div v-if="image" class="memory-main">
        <section class="panel memory-panel">
          <h3><ScanLine :size="17" /> 新建离线分析</h3>
          <form class="memory-form" @submit.prevent="start">
            <label
              >分析项
              <select v-model="plugin" class="input" :disabled="busy">
                <option
                  v-for="type in memoryPlugins"
                  :key="type"
                  :value="type"
                  :disabled="!choices.has(type)"
                >
                  {{ pluginLabels[type] }}
                </option>
              </select>
            </label>
            <template v-if="plugin === 'ioc-scan'">
              <label
                >读取上限（MiB）
                <input
                  v-model.number="scanMiB"
                  class="input"
                  type="number"
                  min="1"
                  :max="memoryMaxScanBytes / 1024 / 1024"
                  step="1"
                  required
              /></label>
              <label class="memory-wide"
                >自定义 IOC（每行一项，可留空）
                <textarea
                  v-model="terms"
                  class="input"
                  rows="2"
                  placeholder="可填写域名、文件名或其他文本线索"
                />
              </label>
            </template>
            <template v-else-if="plugin === 'vmk-scan'">
              <label
                >目标磁盘
                <select class="input" :value="diskId" :disabled="busy" @change="chooseDisk">
                  <option value="">选择本案已登记磁盘</option>
                  <option v-for="disk in disks" :key="disk.id" :value="disk.id">
                    {{ disk.name }}
                  </option>
                </select>
              </label>
              <label
                >BitLocker 分区
                <select v-model="partition" class="input" :disabled="!partitions.length || busy">
                  <option v-for="item in partitions" :key="item.id" :value="item.id">
                    分区 {{ item.id }}
                  </option>
                </select>
              </label>
              <p class="memory-wide muted">只保存候选位置与类型，不保存密钥或解锁卷。</p>
            </template>
            <p v-else class="memory-wide muted">
              Windows 插件；在本机核查镜像匹配的内核符号，不联网下载。
            </p>
            <div class="memory-wide memory-actions">
              <button
                class="button primary"
                type="submit"
                :disabled="
                  busy ||
                  !!active ||
                  !choices.has(plugin) ||
                  (plugin === 'vmk-scan' && partition === undefined)
                "
              >
                运行分析
              </button>
              <button
                v-if="active"
                class="button"
                type="button"
                :disabled="busy || !!cancelling"
                @click="confirmCancel = active.id"
              >
                取消分析
              </button>
              <span v-if="active" class="muted" aria-live="polite"
                >{{ states[active.state] }} · {{ pluginLabels[active.input.plugin] }}</span
              >
            </div>
          </form>
        </section>

        <section class="panel memory-panel">
          <h3>分析结果</h3>
          <p v-if="!runs.length" class="muted">此镜像还没有分析运行。</p>
          <template v-else>
            <label class="memory-run-label"
              >分析运行
              <select class="input" :value="runId" :disabled="busy" @change="switchRun">
                <option v-for="item in runs" :key="item.id" :value="item.id">
                  {{ pluginLabels[item.input.plugin] }} · {{ states[item.state] }} ·
                  {{ date(item.queuedAt) }}
                </option>
              </select>
            </label>
            <template v-if="run">
              <p class="memory-status" aria-live="polite">
                <strong>{{ states[run.state] }}</strong> · {{ run.count }} 条
                <span v-if="run.engineVersion"> · 引擎 {{ run.engineVersion }}</span>
                <span v-if="run.pluginVersion"> · 插件 {{ run.pluginVersion }}</span>
              </p>
              <p v-if="run.error" class="memory-error" role="alert">{{ run.error.message }}</p>
              <ul v-else-if="run.warnings.length" class="memory-warnings">
                <li v-for="w in run.warnings" :key="w">{{ w }}</li>
              </ul>
              <div v-if="canExport" class="memory-actions">
                <label
                  >格式
                  <select v-model="exportFormat" class="input">
                    <option value="json">JSON</option>
                    <option value="csv">CSV</option>
                  </select>
                </label>
                <button class="button small" :disabled="busy" @click="exportRows">
                  导出分析结果
                </button>
              </div>
              <template v-if="rows.length">
                <table class="memory-table">
                  <thead>
                    <tr>
                      <th scope="col">记录</th>
                      <th scope="col">定位</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="row in rows"
                      :key="key(row)"
                      :class="{ 'memory-current': selected && key(row) === key(selected) }"
                    >
                      <td>
                        <button class="memory-row" @click="show(row)">{{ row.title }}</button>
                      </td>
                      <td>
                        <span v-if="row.fileOffset !== undefined">文件 +{{ row.fileOffset }}</span>
                        <span v-else-if="row.virtualAddress">虚拟 {{ row.virtualAddress }}</span>
                        <span v-else-if="row.physicalAddress">物理 {{ row.physicalAddress }}</span>
                        <span v-else-if="row.engineOffset">引擎偏移 {{ row.engineOffset }}</span>
                        <span v-else>逻辑行 #{{ row.target.rowIndex }}</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div class="memory-actions">
                  <button class="button small" :disabled="page === 0" @click="turn(-1)">
                    上一页
                  </button>
                  <span>第 {{ page + 1 }} 页 / {{ Math.ceil(run.count / pageSize) }}</span>
                  <button
                    class="button small"
                    :disabled="(page + 1) * pageSize >= run.count"
                    @click="turn(1)"
                  >
                    下一页
                  </button>
                </div>
              </template>
              <p v-else-if="canExport && run.count === 0" class="muted">本次分析未返回记录。</p>
            </template>
          </template>
        </section>

        <section
          v-if="selected"
          ref="detail"
          tabindex="-1"
          class="panel memory-panel"
          aria-label="内存记录详情"
        >
          <div class="memory-actions memory-spread">
            <h3>记录详情 · #{{ selected.target.rowIndex }}</h3>
            <button
              class="button small"
              :disabled="busy || added.has(key(selected))"
              @click="add(selected)"
            >
              {{ added.has(key(selected)) ? '已加入调查篮' : '加入调查篮' }}
            </button>
          </div>
          <strong>{{ selected.title }}</strong>
          <dl class="memory-data">
            <dt>镜像</dt>
            <dd>{{ image.name }}</dd>
            <dt v-if="selected.fileOffset !== undefined">文件字节范围</dt>
            <dd v-if="selected.fileOffset !== undefined">
              {{ selected.fileOffset }} + {{ selected.byteLength }} B
            </dd>
            <dt v-if="selected.virtualAddress">虚拟地址</dt>
            <dd v-if="selected.virtualAddress">{{ selected.virtualAddress }}</dd>
            <dt v-if="selected.engineOffset">引擎偏移</dt>
            <dd v-if="selected.engineOffset">{{ selected.engineOffset }}（地址空间未声明）</dd>
            <dt v-if="selected.physicalAddress">物理地址</dt>
            <dd v-if="selected.physicalAddress">{{ selected.physicalAddress }}</dd>
          </dl>
          <details open>
            <summary>原始字段</summary>
            <pre>{{ JSON.stringify(selected.fields, null, 2) }}</pre>
          </details>
          <details>
            <summary>来源引用 · SourceRef</summary>
            <pre>{{ JSON.stringify(selected.ref, null, 2) }}</pre>
          </details>
        </section>
      </div>
      <section v-else class="panel memory-panel memory-empty">
        <ScanLine :size="28" :stroke-width="1.4" />
        <h3>从离线镜像开始</h3>
        <p class="muted">登记后可查看格式与地址段。无需 Volatility，即可从有界字符串扫描开始。</p>
      </section>
    </div>
    <UiDialog
      v-if="confirmCancel && confirmCancel === active?.id"
      title="停止本次分析？"
      danger
      confirm-label="确认取消"
      @dismiss="confirmCancel = ''"
      @confirm="
        confirmCancel = '';
        cancel();
      "
    >
      <template #description>保留本次运行记录。要取得完整结果，需要重新运行分析。</template>
    </UiDialog>
  </section>
</template>

<style scoped>
.memory-workspace {
  min-width: 0;
  width: 100%;
  padding: clamp(12px, 2.2vw, 28px);
  overflow: auto;
  overflow-wrap: anywhere;
}
.memory-workspace h2,
.memory-workspace h3,
.memory-workspace p {
  margin: 0;
}
.memory-header {
  display: flex;
  justify-content: space-between;
  align-items: end;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 1.25rem;
}
.memory-header > div:first-child {
  display: grid;
  justify-items: start;
  gap: 0.45rem;
}
.memory-eyebrow {
  margin-top: 0.45rem !important;
  color: var(--text-2);
  font-size: 0.81rem;
}
.memory-header h2 {
  font-size: clamp(1.65rem, 3vw, 2.15rem);
}
.memory-register {
  display: grid;
  gap: 0.5rem;
  justify-items: start;
}
.memory-register label {
  font-size: 0.88rem;
}
.memory-body {
  display: grid;
  grid-template-columns: minmax(235px, 290px) minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}
.memory-side,
.memory-main {
  display: grid;
  gap: 1rem;
  min-width: 0;
}
.memory-panel {
  min-width: 0;
  padding: 1rem;
  display: grid;
  gap: 0.8rem;
}
.memory-panel h3 {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}
.memory-empty {
  justify-items: start;
  min-height: 180px;
  align-content: center;
}
.memory-format,
.memory-engine > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.memory-format {
  padding-block: 0.55rem;
  border-block: 1px solid var(--border);
}
.memory-engine {
  border-top: 1px solid var(--border);
  padding-top: 0.55rem;
  display: grid;
  gap: 0.34rem;
}
.memory-engine > div span {
  color: var(--accent);
  font-size: 0.86rem;
}
.memory-engine > div .unavailable {
  color: var(--text-2);
}
.memory-actions,
.memory-actions label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.55rem;
}
.memory-spread {
  justify-content: space-between;
}
.memory-data {
  margin: 0;
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 0.35rem 0.6rem;
}
.memory-data dt {
  color: var(--text-2);
}
.memory-data dd {
  margin: 0;
  min-width: 0;
}
.memory-panel label:not(.memory-actions label) {
  display: grid;
  gap: 0.35rem;
  min-width: 0;
}
.memory-panel .input {
  width: 100%;
  min-width: 0;
}
.memory-actions select.input {
  width: auto;
}
.memory-panel pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 26rem;
  overflow: auto;
  background: var(--surface-raised);
  padding: 0.65rem;
  margin: 0.5rem 0 0;
}
.memory-panel summary {
  cursor: pointer;
}
.memory-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
}
.memory-wide {
  grid-column: 1 / -1;
}
.memory-table {
  table-layout: fixed;
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
.memory-table th,
.memory-table td {
  padding: 0.35rem 0.45rem;
  border-bottom: 1px solid var(--border);
}
.memory-table th:last-child {
  width: 36%;
}
.memory-row {
  display: block;
  color: var(--accent);
  border: 0;
  background: transparent;
  padding: 0.34rem 0;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.memory-current {
  background: var(--surface-hover);
}
.memory-warnings,
.memory-segments {
  margin: 0;
  padding-inline-start: 1.25rem;
}
.memory-segments {
  max-height: 16rem;
  overflow: auto;
}
.memory-error,
.memory-notice {
  padding: 0.6rem 0.8rem;
  border-inline-start: 3px solid var(--accent);
  background: var(--surface-raised);
}
.memory-error {
  border-color: var(--danger);
}
.memory-workspace > .memory-error,
.memory-workspace > .memory-notice {
  margin-bottom: 0.75rem;
}
@media (max-width: 1050px) {
  .memory-body {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 620px) {
  .memory-form {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
