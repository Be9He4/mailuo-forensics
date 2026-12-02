<script setup lang="ts">
import UiOperationError from '../ui/UiOperationError.vue';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { ArrowUpRight, Clock3, FolderOutput, GitFork, Plus, RefreshCw } from '@lucide/vue';
import {
  correlationDimensions,
  type CorrelationDimension,
  type CorrelationResult,
  type CorrelationRun,
  type InvestigationLanding,
  type SynthesisEvent,
  type SynthesisFilter,
  type SynthesisKind,
  type SynthesisPage,
  type SynthesisReceipt,
  type SynthesisRef,
  type SynthesisRequest,
  type SynthesisSnapshot,
  type SynthesisTimelinePage,
} from '@contracts';
import { bridge, invoke } from '../lib/bridge';
import { caseReplies } from '../lib/case-reply';
import UiTabs from '../ui/UiTabs.vue';
import UiCallout from '../ui/UiCallout.vue';
import { tabPanel } from '../ui/tab-panel';
import SourceRefDetails from './SourceRefDetails.vue';
import SynthesisGraph from './SynthesisGraph.vue';

const props = defineProps<{
  caseId: string;
  blocked: boolean;
  citation?: Extract<InvestigationLanding, { kind: 'synthesis' }>;
}>();
const emit = defineEmits<{ locate: [landing: InvestigationLanding]; closeCitation: [] }>();
const tabs = [
  { id: 'timeline', label: '统一时间线' },
  { id: 'correlation', label: '跨检材关联与关系图' },
];
const kinds: Record<SynthesisKind, string> = {
  native: '原生检材',
  'wi-original': '原始采集报告',
  'wi-derived': '采集报告离线研判（W3）',
  'memory-artifact': '离线内存镜像',
  note: '人工记录',
};
const dimensions: Record<CorrelationDimension, string> = {
  hash: '文件哈希',
  path: '路径与文件名',
  account: '账户与 SID',
  network: '网络指标',
  process: '进程 PID 与命令行',
  time: '时间邻近',
};
const confidence = { strong: '强', moderate: '中', weak: '弱' };
const basis = {
  'explicit-utc': '源值明确标为 UTC',
  'explicit-offset': '源值带明确偏移',
  'native-unix': '原生 Unix 秒',
  'unknown-local': '本地时区未知',
  unconvertible: '原值不可换算',
};
const tab = ref('timeline');
const busy = ref(false),
  error = ref<unknown>(''),
  message = ref('');
const gate = caseReplies(() => props.caseId);
const snap = shallowRef<SynthesisSnapshot>();
const timePage = shallowRef<SynthesisTimelinePage>();
const resultPage = shallowRef<SynthesisPage<CorrelationResult>>();
const run = shallowRef<CorrelationRun>();
const event = shallowRef<SynthesisEvent>();
const result = shallowRef<CorrelationResult>();
const selectedSource = ref<number | null>(null),
  sourceOffset = ref(0);
const sourceSize = 6;
const pageSize = 100;
const tp = ref(0),
  rp = ref(0);
const sourceKeys = ref<string[]>([]);
const eventType = ref('');
const keyword = ref('');
const start = ref(''),
  end = ref('');
const filter = shallowRef<SynthesisFilter>();
const windowSeconds = ref(60);
const noteCorrelation = ref(false);
const dimension = ref<CorrelationDimension | ''>('');
const csv = ref<'csv' | 'json'>('csv');
const added = ref(new Set<string>());
const owner = () => ({ caseId: props.caseId, snapshotId: snap.value!.snapshotId });
const selectedRefs = computed<readonly SynthesisRef[]>(
  () => props.citation?.citation.sources ?? result.value?.sources ?? [],
);
const graphSource = computed(() =>
  selectedSource.value === null ? undefined : selectedRefs.value[selectedSource.value],
);
const pageCount = (total: number) => Math.max(1, Math.ceil(total / pageSize));
const advice = computed(
  () => snap.value?.sources.filter((s) => s.detail && s.kind !== 'wi-derived') ?? [],
);
const groups = computed(() =>
  Object.entries(kinds)
    .map(([kind, label]) => ({
      label,
      rows: snap.value?.sources.filter((s) => s.kind === kind) ?? [],
    }))
    .filter((g) => g.rows.length),
);

async function work(fn: (current: () => boolean) => Promise<void>) {
  if (busy.value) return;
  const current = gate.begin();
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    await fn(current);
  } catch (reason) {
    if (current()) error.value = reason;
  } finally {
    if (current()) busy.value = false;
  }
}
watch(
  () => [props.caseId, props.blocked],
  () => {
    gate.invalidate();
    busy.value = false;
    error.value = '';
    message.value = '';
    snap.value = undefined;
    timePage.value = undefined;
    run.value = undefined;
    resultPage.value = undefined;
    event.value = undefined;
    chooseResult(undefined);
    added.value = new Set();
    if (props.caseId && !props.blocked && !props.citation) void capture();
  },
  { immediate: true, flush: 'sync' },
);
watch(
  () => props.citation?.itemId,
  () => {
    selectedSource.value = null;
    sourceOffset.value = 0;
  },
  { flush: 'sync' },
);
onBeforeUnmount(gate.invalidate);

async function askTime(current: () => boolean, value: SynthesisFilter, page: number) {
  const next = await invoke<SynthesisTimelinePage>({
    operation: 'synthesis.timeline',
    ...owner(),
    filter: value,
    page,
    pageSize,
  });
  if (!current()) return;
  timePage.value = next;
  filter.value = value;
  tp.value = page;
  event.value = undefined;
}
function capture() {
  void work(async (current) => {
    const next = await invoke<SynthesisSnapshot>({
      operation: 'synthesis.capture',
      caseId: props.caseId,
    });
    if (!current()) return;
    snap.value = next;
    timePage.value = undefined;
    run.value = undefined;
    resultPage.value = undefined;
    event.value = undefined;
    chooseResult(undefined);
    added.value = new Set();
    sourceKeys.value = next.sources
      .filter((s) => s.kind !== 'note' && s.count !== null)
      .map((s) => s.key);
    eventType.value = keyword.value = start.value = end.value = '';
    await askTime(
      current,
      { sources: [...sourceKeys.value], types: [], group: 'merged', keyword: '' },
      0,
    );
  });
}
function apply(group = filter.value?.group ?? 'merged') {
  if (start.value && end.value && start.value > end.value) {
    error.value = '起始日期不得晚于结束日期。';
    return;
  }
  void work((current) =>
    askTime(
      current,
      {
        sources: [...sourceKeys.value],
        types: eventType.value ? [eventType.value] : [],
        start: start.value || undefined,
        end: end.value || undefined,
        keyword: keyword.value,
        group,
      },
      0,
    ),
  );
}
function chooseEvent(row: SynthesisEvent) {
  event.value = row;
  void nextTick(() =>
    document.getElementById('synthesis-event-detail')?.scrollIntoView({ block: 'nearest' }),
  );
}
function chooseResult(row: CorrelationResult | undefined) {
  result.value = row;
  selectedSource.value = null;
  sourceOffset.value = 0;
  if (row && window.matchMedia('(max-width: 1100px)').matches) {
    void nextTick(() =>
      document.getElementById('synthesis-correlation-detail')?.scrollIntoView({ block: 'nearest' }),
    );
  }
}
function revealSource() {
  if (selectedSource.value !== null)
    document
      .getElementById('synthesis-source-' + selectedSource.value)
      ?.scrollIntoView({ block: 'nearest' });
}
function shiftSources(by: number) {
  sourceOffset.value += by * sourceSize;
  selectedSource.value = null;
}
async function askResults(current: () => boolean, runId: string, page: number) {
  const next = await invoke<SynthesisPage<CorrelationResult>>({
    operation: 'synthesis.results',
    ...owner(),
    runId,
    page,
    pageSize,
    dimension: dimension.value || undefined,
  });
  if (!current()) return;
  resultPage.value = next;
  rp.value = page;
  chooseResult(undefined);
}
function compute() {
  if (
    !Number.isInteger(windowSeconds.value) ||
    windowSeconds.value < 1 ||
    windowSeconds.value > 86400
  ) {
    error.value = '邻近窗口须为 1–86400 秒的整数。';
    return;
  }
  void work(async (current) => {
    const next = await invoke<CorrelationRun>({
      operation: 'synthesis.correlate',
      ...owner(),
      windowSeconds: windowSeconds.value,
      includeNotes: noteCorrelation.value,
    });
    if (!current()) return;
    run.value = next;
    resultPage.value = undefined;
    await askResults(current, next.runId, 0);
  });
}
type Selection = Extract<SynthesisRequest, { operation: 'synthesis.add' }>['selection'];
const eventSelection = (row: SynthesisEvent): Selection => ({ kind: 'event', itemId: row.id });
const resultSelection = (row: CorrelationResult): Selection => ({
  kind: 'result',
  itemId: row.id,
  runId: run.value!.runId,
});
const itemKey = (s: Selection) => (s.kind === 'event' ? 'e' : s.runId) + ':' + s.itemId;
function add(selection: Selection) {
  void work(async (current) => {
    await invoke({ operation: 'synthesis.add', ...owner(), selection });
    if (!current()) return;
    added.value.add(itemKey(selection));
    added.value = new Set(added.value);
    message.value = '固定引用已加入调查篮。';
  });
}
function locate(selection: Selection | undefined, refIndex = 0) {
  void work(async (current) => {
    const landing = await invoke<InvestigationLanding>(
      props.citation
        ? {
            operation: 'synthesis.locateCitation',
            caseId: props.caseId,
            itemId: props.citation.itemId,
            refIndex,
          }
        : { operation: 'synthesis.locate', ...owner(), selection: selection!, refIndex },
    );
    if (current()) emit('locate', landing);
  });
}
const canLocate = (ref: SynthesisRef & { target?: unknown }) =>
  !!(ref.target || ref.nativeLocator || ref.noteId || ref.artifactSha256);
function output(mode: 'timeline' | 'correlation') {
  void work(async (current) => {
    const destination = await bridge.chooseDirectory();
    if (!destination || !current()) return;
    const receipt = await invoke<SynthesisReceipt>(
      mode === 'timeline'
        ? {
            operation: 'synthesis.export',
            ...owner(),
            filter: filter.value!,
            format: csv.value,
            destination,
          }
        : { operation: 'synthesis.save', ...owner(), runId: run.value!.runId, destination },
    );
    if (current())
      message.value = `已保存 ${receipt.files.map((file) => file.name).join('、')} 与 SHA-256 清单：${receipt.directory}`;
  });
}
function rawTime(row: SynthesisEvent) {
  const value = row.rawTimestamp;
  return value === null
    ? '缺失'
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
}
function utc(row: SynthesisEvent) {
  if (row.sortEpochNs === null) return '未归并';
  const n = BigInt(row.sortEpochNs),
    unit = 1000000000n;
  const frac = ((n % unit) + unit) % unit;
  const seconds = (n - frac) / unit;
  const date = new Date(Number(seconds) * 1000);
  if (!Number.isFinite(+date)) return row.sortEpochNs + ' ns';
  const digits = row.precision.startsWith('fraction-') ? +row.precision.slice(9) : 0;
  return date
    .toISOString()
    .replace('.000Z', (digits ? '.' + String(frac).padStart(9, '0').slice(0, digits) : '') + 'Z');
}
</script>

<template>
  <section class="page synthesis-page" aria-label="综合研判">
    <header class="synth-heading">
      <div>
        <h1><GitFork :size="20" /> 综合研判</h1>
        <p>把同案检材、采集报告与人工线索放在一起核对。</p>
      </div>
      <button
        v-if="caseId && !blocked && !citation"
        class="button"
        :disabled="busy"
        @click="capture"
      >
        <RefreshCw :size="15" /> {{ snap ? '重新读取来源' : '读取来源' }}
      </button>
    </header>
    <UiOperationError v-if="error" :cause="error" />
    <p v-if="message" class="synth-feedback" role="status">{{ message }}</p>
    <p v-if="busy" class="synth-progress" role="status">正在处理固定快照…</p>
    <UiCallout v-if="!caseId">请先打开案件。</UiCallout>
    <UiCallout v-else-if="blocked">请在案件概览打开或恢复案件，再使用综合研判。</UiCallout>
    <template v-else-if="citation">
      <section class="binding" aria-label="已保存的调查篮引用">
        <div class="synth-row">
          <div>
            <p class="muted">调查篮 · 固定引用</p>
            <h2>{{ citation.citation.title }}</h2>
          </div>
          <button
            class="button"
            @click="
              emit('closeCitation');
              capture();
            "
          >
            打开工作台
          </button>
        </div>
        <p>{{ citation.citation.basis }}</p>
        <ul v-if="citation.citation.flags.length">
          <li v-for="flag in citation.citation.flags" :key="flag">{{ flag }}</li>
        </ul>
      </section>
    </template>
    <template v-else-if="snap">
      <div class="snapshot-line">
        <span
          ><Clock3 :size="14" /> 固定快照
          <time :datetime="snap.capturedAt">{{ snap.capturedAt }}</time></span
        >
        <span
          >{{ snap.sources.filter((s) => s.kind !== 'note').length }} 个时间线来源 ·
          {{ snap.objectCount }} 条对象记录</span
        >
      </div>
      <details v-if="advice.length || snap.warnings.length" class="source-notices">
        <summary>来源状态与覆盖范围（{{ advice.length + snap.warnings.length }}）</summary>
        <ul>
          <li v-for="s in advice" :key="s.key">{{ s.label }} · {{ s.detail }}</li>
          <li v-for="warning in snap.warnings" :key="warning">{{ warning }}</li>
        </ul>
      </details>
      <UiTabs v-model="tab" :tabs="tabs" group="synthesis" aria-label="研判视图" />
      <section
        v-if="tab === 'timeline'"
        v-bind="tabPanel('synthesis', 'timeline')"
        class="synth-pane"
      >
        <form class="filters" @submit.prevent="apply()">
          <details class="source-picker">
            <summary>时间线来源 · {{ sourceKeys.length }} 项已选</summary>
            <div class="source-grid">
              <fieldset v-for="group in groups" :key="group.label">
                <legend>{{ group.label }}</legend>
                <label v-for="source in group.rows" :key="source.key">
                  <input
                    v-model="sourceKeys"
                    type="checkbox"
                    :value="source.key"
                    :disabled="source.count === null || busy"
                  />
                  <span
                    >{{ source.label }} · {{ source.count ?? '不可用'
                    }}<small v-if="source.detail">{{ source.detail }}</small></span
                  >
                </label>
              </fieldset>
            </div>
          </details>
          <div class="filter-fields">
            <label>起始日期（UTC）<input v-model="start" type="date" class="input" /></label>
            <label>结束日期（UTC，含当天）<input v-model="end" type="date" class="input" /></label>
            <label
              >事件类型<select v-model="eventType" class="input">
                <option value="">全部类型</option>
                <option v-for="type in snap.eventTypes" :key="type" :value="type">
                  {{ type === 'WI W3 派生时间线' ? '采集报告离线研判时间线' : type }}
                </option>
              </select></label
            >
            <label class="search-field"
              >关键词<input
                v-model="keyword"
                class="input"
                maxlength="512"
                placeholder="事件内容、来源或原始时间"
            /></label>
            <button class="button primary" type="submit" :disabled="busy">应用筛选</button>
          </div>
        </form>
        <div class="synth-row table-actions">
          <div class="group-toggle" aria-label="时间归并">
            <button
              class="button"
              :aria-pressed="filter?.group === 'merged'"
              :disabled="busy || !filter"
              @click="apply('merged')"
            >
              UTC 已归并
            </button>
            <button
              class="button unmerged"
              :aria-pressed="filter?.group === 'unmerged'"
              :disabled="busy || !filter"
              @click="apply('unmerged')"
            >
              未归并／未知时区 <strong>{{ timePage?.unmerged ?? '—' }}</strong>
            </button>
          </div>
          <div class="row-actions">
            <label class="sr-only" for="synth-format">时间线导出格式</label>
            <select id="synth-format" v-model="csv" class="input">
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
            <button class="button" :disabled="busy || !filter" @click="output('timeline')">
              <FolderOutput :size="15" /> 导出当前分组
            </button>
          </div>
        </div>
        <p v-if="filter?.group === 'unmerged'" class="unmerged-info">
          此组保留原始值；不按 UTC 日期筛选，也不参与时间邻近聚合。
        </p>
        <div v-if="timePage?.items.length" class="synth-table">
          <table aria-label="统一时间线事件">
            <thead>
              <tr>
                <th scope="col">时间</th>
                <th scope="col">来源与角色</th>
                <th scope="col">事件</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in timePage.items"
                :key="row.id"
                :class="{ active: event?.id === row.id }"
              >
                <td>
                  <code>{{ utc(row) }}</code
                  ><small v-if="row.rawTimestamp !== utc(row)">原值 · {{ rawTime(row) }}</small>
                </td>
                <td>
                  <span>{{ row.label }}</span
                  ><small>{{ kinds[row.sourceKind] }} · {{ row.timeRole === 'WI Derived Event' ? '研判推导时间' : row.timeRole }}</small>
                </td>
                <td>
                  <button
                    class="row-link"
                    :aria-pressed="event?.id === row.id"
                    @click="chooseEvent(row)"
                  >
                    {{ row.original }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else-if="timePage" class="synth-empty">当前筛选没有事件。</p>
        <div v-if="timePage" class="pager">
          <span
            >{{ timePage.total }} 条 · 第 {{ tp + 1 }} / {{ pageCount(timePage.total) }} 页</span
          >
          <button
            class="button small"
            :disabled="busy || !tp"
            @click="work((current) => askTime(current, filter!, tp - 1))"
          >
            上一页
          </button>
          <button
            class="button small"
            :disabled="busy || tp + 1 >= pageCount(timePage.total)"
            @click="work((current) => askTime(current, filter!, tp + 1))"
          >
            下一页
          </button>
        </div>
        <section v-if="event" id="synthesis-event-detail" class="binding" aria-label="事件详情">
          <div class="synth-row">
            <h2>{{ event.original }}</h2>
            <div class="row-actions">
              <button
                class="button"
                :disabled="busy || !canLocate(event)"
                @click="locate(eventSelection(event))"
              >
                <ArrowUpRight :size="15" /> 回跳原来源
              </button>
              <button
                class="button primary"
                :disabled="busy || added.has(itemKey(eventSelection(event)))"
                @click="add(eventSelection(event))"
              >
                <Plus :size="15" />
                {{ added.has(itemKey(eventSelection(event))) ? '已加入调查篮' : '加入调查篮' }}
              </button>
            </div>
          </div>
          <dl class="details-list">
            <div>
              <dt>来源</dt>
              <dd>{{ kinds[event.sourceKind] }} · {{ event.label }}</dd>
            </div>
            <div>
              <dt>原始时间</dt>
              <dd>{{ rawTime(event) }}</dd>
            </div>
            <div>
              <dt>时区依据</dt>
              <dd>{{ basis[event.timezoneBasis] }}</dd>
            </div>
            <div>
              <dt>UTC 排序键（ns）</dt>
              <dd>
                <code>{{ event.sortEpochNs ?? '无' }}</code>
              </dd>
            </div>
          </dl>
          <SourceRefDetails :source="event.ref" />
        </section>
      </section>
      <section v-else v-bind="tabPanel('synthesis', 'correlation')" class="synth-pane">
        <form class="filter-fields" @submit.prevent="compute">
          <label
            >时间邻近窗口（秒）<input
              v-model.number="windowSeconds"
              class="input"
              type="number"
              min="1"
              max="86400"
              required
          /></label>
          <label class="checkbox-field"
            ><input v-model="noteCorrelation" type="checkbox" /> 纳入人工记录</label
          >
          <button class="button primary" :disabled="busy" type="submit">计算关联</button>
        </form>
        <p v-if="!run" class="synth-empty">
          使用已保存的文件摘要、索引记录、WI 报告、离线内存分析与可换算事件。不会启动扫描。
        </p>
        <template v-else>
          <div class="synth-row">
            <label class="dimension"
              >关联维度
              <select
                v-model="dimension"
                class="input"
                :disabled="busy"
                @change="work((current) => askResults(current, run!.runId, 0))"
              >
                <option value="">全部维度</option>
                <option v-for="d in correlationDimensions" :key="d" :value="d">
                  {{ dimensions[d] }}（{{ run.counts[d] }}）
                </option>
              </select>
            </label>
            <button class="button" :disabled="busy" @click="output('correlation')">
              <FolderOutput :size="15" /> 保存只读运行快照
            </button>
          </div>
          <div class="correlation-layout">
            <div class="correlation-list">
              <div v-if="resultPage?.items.length" class="synth-table">
                <table aria-label="跨检材关联结果">
                  <thead>
                    <tr>
                      <th scope="col">关联键</th>
                      <th scope="col">强度／提示</th>
                      <th scope="col">来源</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="row in resultPage.items"
                      :key="row.id"
                      :class="{ active: result?.id === row.id }"
                    >
                      <td>
                        <small>{{ dimensions[row.dimension] }}</small
                        ><button
                          class="row-link"
                          :aria-pressed="result?.id === row.id"
                          @click="chooseResult(row)"
                        >
                          {{ row.key }}
                        </button>
                      </td>
                      <td>
                        {{ confidence[row.confidence] }}
                        <span v-if="row.conflict" class="conflict-tag">冲突</span
                        ><span v-else-if="row.ambiguous" class="ambiguity-tag">歧义</span>
                      </td>
                      <td>{{ row.sources.length }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else-if="resultPage" class="synth-empty">此维度没有跨来源命中。</p>
              <div v-if="resultPage" class="pager">
                <span
                  >{{ resultPage.total }} 条 · 第 {{ rp + 1 }} /
                  {{ pageCount(resultPage.total) }} 页</span
                >
                <button
                  class="button small"
                  :disabled="busy || !rp"
                  @click="work((current) => askResults(current, run!.runId, rp - 1))"
                >
                  上一页
                </button>
                <button
                  class="button small"
                  :disabled="busy || rp + 1 >= pageCount(resultPage.total)"
                  @click="work((current) => askResults(current, run!.runId, rp + 1))"
                >
                  下一页
                </button>
              </div>
            </div>
            <section
              v-if="result"
              id="synthesis-correlation-detail"
              class="binding correlation-detail"
              aria-label="关联详情"
            >
              <h2>{{ result.key }}</h2>
              <p>{{ result.basis }}</p>
              <ul
                v-if="result.flags.length"
                :class="result.conflict ? 'conflict-tag' : 'ambiguity-tag'"
              >
                <li v-for="flag in result.flags" :key="flag">{{ flag }}</li>
              </ul>
              <SynthesisGraph
                :result="result"
                :offset="sourceOffset"
                :selected="selectedSource"
                @select="selectedSource = $event"
              />
              <div v-if="graphSource" class="synth-row graph-selection">
                <span>{{ graphSource.label }} · {{ graphSource.original }}</span>
                <button class="button small" @click="revealSource">查看命中来源</button>
              </div>
              <button
                class="button primary"
                :disabled="busy || added.has(itemKey(resultSelection(result)))"
                @click="add(resultSelection(result))"
              >
                <Plus :size="15" />
                {{ added.has(itemKey(resultSelection(result))) ? '已加入调查篮' : '加入调查篮' }}
              </button>
            </section>
            <p v-else class="synth-empty">选择关联键查看关系图和原始来源。</p>
          </div>
        </template>
      </section>
    </template>
    <section
      v-if="(citation || (tab === 'correlation' && result)) && selectedRefs.length"
      class="binding"
      aria-label="命中来源"
    >
      <div class="synth-row">
        <h2>
          命中来源 <span class="muted">{{ selectedRefs.length }}</span>
        </h2>
        <div v-if="selectedRefs.length > sourceSize" class="pager">
          <span
            >{{ sourceOffset + 1 }}–{{
              Math.min(sourceOffset + sourceSize, selectedRefs.length)
            }}</span
          >
          <button class="button small" :disabled="!sourceOffset" @click="shiftSources(-1)">
            上一组来源
          </button>
          <button
            class="button small"
            :disabled="sourceOffset + sourceSize >= selectedRefs.length"
            @click="shiftSources(1)"
          >
            下一组来源
          </button>
        </div>
      </div>
      <div
        v-for="(source, i) in selectedRefs.slice(sourceOffset, sourceOffset + sourceSize)"
        :key="sourceOffset + i"
        :id="'synthesis-source-' + (sourceOffset + i)"
        class="source-record"
        :class="{ active: selectedSource === sourceOffset + i }"
      >
        <div class="synth-row">
          <button
            class="row-link"
            :aria-expanded="selectedSource === sourceOffset + i"
            @click="selectedSource = selectedSource === sourceOffset + i ? null : sourceOffset + i"
          >
            {{ source.label }} · {{ source.original }}
          </button>
          <button
            class="button small"
            :disabled="busy || !canLocate(source)"
            @click="locate(result ? resultSelection(result) : undefined, sourceOffset + i)"
          >
            <ArrowUpRight :size="14" /> 回跳
          </button>
        </div>
        <template v-if="selectedSource === sourceOffset + i">
          <dl
            v-if="source.observations || source.reportSha256 || source.artifactSha256"
            class="details-list"
          >
            <div v-for="(value, field) in source.observations" :key="field">
              <dt>{{ field }}</dt>
              <dd>{{ value }}</dd>
            </div>
            <div v-if="source.reportSha256">
              <dt>原报告 SHA-256</dt>
              <dd>
                <code>{{ source.reportSha256 }}</code>
              </dd>
            </div>
            <div v-if="source.artifactSha256">
              <dt>派生文件 SHA-256</dt>
              <dd>
                <code>{{ source.artifactSha256 }}</code>
              </dd>
            </div>
          </dl>
          <SourceRefDetails :source="source.ref" />
        </template>
      </div>
    </section>
  </section>
</template>

<style scoped>
.synthesis-page {
  display: grid;
  gap: 12px;
  align-content: start;
  min-width: 0;
}
.synth-heading,
.synth-row,
.filter-fields,
.row-actions,
.group-toggle,
.pager,
.snapshot-line,
.snapshot-line span {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.synth-heading,
.synth-row,
.snapshot-line {
  justify-content: space-between;
}
.synth-heading h1 {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0;
}
.synth-heading p,
.snapshot-line,
.synth-progress,
.synth-feedback {
  color: var(--text-2);
  margin: 0;
  overflow-wrap: anywhere;
}
.synth-feedback {
  color: var(--ok);
}
.snapshot-line {
  padding: 7px 10px;
  background: var(--pane-2);
  border-radius: var(--radius);
}
.snapshot-line time,
code {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
}
.synth-pane,
.filters {
  display: grid;
  min-width: 0;
  gap: 12px;
}
.source-picker,
.source-notices {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--pane);
  padding: 8px 12px;
}
summary {
  cursor: pointer;
}
.source-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(230px, 100%), 1fr));
  gap: 8px;
  margin-top: 10px;
}
fieldset {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  padding: 8px;
}
fieldset label {
  display: flex;
  gap: 7px;
  align-items: start;
  overflow-wrap: anywhere;
}
fieldset input {
  margin-top: 3px;
}
fieldset small,
td small {
  display: block;
  color: var(--text-2);
  padding-top: 2px;
}
.filter-fields {
  align-items: end;
}
.filter-fields label {
  color: var(--text-2);
  display: grid;
  gap: 4px;
  min-width: 0;
}
.filter-fields .checkbox-field {
  display: flex;
  align-items: center;
  align-self: center;
}
.search-field {
  flex: 1 1 200px;
}
#synth-format,
.dimension .input {
  width: auto;
}
.dimension {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.button[aria-pressed='true'] {
  color: var(--accent);
  background: var(--accent-wash);
  border-color: var(--accent);
}
.unmerged,
.unmerged-info,
.ambiguity-tag {
  color: var(--warn);
}
.unmerged-info {
  margin: 0;
  padding: 7px 10px;
  background: var(--warn-wash);
  border-radius: var(--radius);
}
.conflict-tag {
  color: var(--error);
}
.synth-table {
  overflow: auto;
  max-height: min(52vh, 540px);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--pane);
}
.synth-table table {
  width: 100%;
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 0;
  text-align: left;
}
.synth-table th,
.synth-table td {
  padding: 7px 10px;
  border-bottom: 1px solid var(--line-soft);
  vertical-align: top;
  overflow-wrap: anywhere;
}
.synth-table th {
  position: sticky;
  top: 0;
  background: var(--pane-2);
  z-index: 1;
  color: var(--text-2);
}
.synth-table table[aria-label='统一时间线事件'] th:last-child {
  width: 42%;
}
.correlation-list th:first-child {
  width: 62%;
}
.correlation-list th:last-child {
  width: 15%;
}
.active {
  background: var(--accent-wash);
}
.row-link {
  background: none;
  border: 0;
  color: var(--accent);
  cursor: pointer;
  padding: 0;
  text-align: left;
  overflow-wrap: anywhere;
  min-width: 0;
  font: inherit;
}
.active .row-link { color: var(--accent-hover); }
.unmerged-info { color: var(--text); }
.row-link:hover {
  text-decoration: underline;
}
.synth-empty {
  margin: 0;
  padding: 18px;
  border: 1px dashed var(--line);
  border-radius: var(--radius);
  color: var(--text-2);
}
.pager {
  justify-content: end;
  color: var(--text-2);
}
.correlation-layout {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
  gap: 12px;
  align-items: start;
}
.correlation-list {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.binding {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 11px 13px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--pane);
  overflow-wrap: anywhere;
}
.binding h2,
.binding p,
.binding ul {
  margin: 0;
}
.binding h2 {
  font-size: var(--fs-lg);
}
.binding ul {
  padding-inline-start: 20px;
}
.binding > button {
  justify-self: start;
}
.details-list {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  margin: 0;
}
.details-list dt {
  color: var(--text-2);
}
.details-list dd {
  margin: 0;
}
.graph-selection {
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--accent-wash);
}
.graph-selection span {
  flex: 1 1 170px;
  min-width: 0;
}
.source-record {
  padding: 7px 9px;
  border-top: 1px solid var(--line-soft);
}
.source-record .row-link {
  flex: 1 1 190px;
}
@media (max-width: 1560px) {
  .correlation-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 570px) {
  .filter-fields label {
    flex: 1 1 130px;
  }
  .synth-table th,
  .synth-table td {
    padding: 6px;
  }
}
</style>
