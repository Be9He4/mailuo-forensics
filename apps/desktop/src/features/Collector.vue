<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import type { CollectionJob } from '../../../../packages/contracts/src/index';
import CollectionDiagnostics from './CollectionDiagnostics.vue';
import { collectionDetailPage } from './collection-diagnostics';
import { invoke } from '../lib/bridge';
import { formatDisplayTime } from '../lib/format';
import { useWorkspace } from '../stores/workspace';
import UiCallout from '../ui/UiCallout.vue';

const emit = defineEmits<{ openReport: [id: string] }>();
const props = defineProps<{ caseId: string }>();
const store = useWorkspace();
const days = ref(1);
const attachments = ref(false);
const evtx = ref(false);
const rows = ref<CollectionJob[]>([]);
const selected = ref<CollectionJob | null>(null);
const warningsOpen = ref(false);
const warningPage = ref(0);
const warnings = computed(() =>
  collectionDetailPage(selected.value?.issues ?? [], warningPage.value),
);
watch(
  () => selected.value?.id,
  () => {
    warningsOpen.value = false;
    warningPage.value = 0;
  },
);
const error = ref('');
const log = ref('');
const stream = ref<'stdout' | 'stderr'>('stdout');
const offset = ref('0');
const page = ref(0);
const total = ref(0);
let generation = 0;
let request = 0;
let logRequest = 0;

const labels: Record<string, string> = {
  running: '采集中',
  importing: '核验导入中',
  succeeded: '执行与导入完成',
  partial: '部分成功，报告及错误已保留',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '重启中断',
};

async function refresh() {
  const owner = generation;
  const current = ++request;
  try {
    const r = await invoke<{ items: CollectionJob[]; total: number }>({
      operation: 'acquisition.collections',
      caseId: props.caseId,
      page: page.value,
      pageSize: 50,
    });
    if (owner !== generation || current !== request) return;
    rows.value = r.items;
    total.value = r.total;
    if (selected.value) selected.value = r.items.find((j) => j.id === selected.value?.id) ?? null;
  } catch (e) {
    if (owner === generation && current === request) error.value = String(e);
  }
}

watch(
  () => props.caseId,
  () => {
    generation++;
    request++;
    logRequest++;
    rows.value = [];
    selected.value = null;
    error.value = '';
    log.value = '';
    offset.value = '0';
    page.value = 0;
    void refresh();
  },
  { immediate: true, flush: 'sync' },
);
watch(
  () => store.workspace?.tasks,
  () => void refresh(),
);
watch(attachments, (v) => {
  if (!v) evtx.value = false;
});
onBeforeUnmount(() => {
  generation++;
  request++;
  logRequest++;
});

async function start() {
  const owner = generation;
  error.value = '';
  try {
    await invoke({
      operation: 'acquisition.collect',
      caseId: props.caseId,
      days: days.value,
      attachments: attachments.value,
      evtx: evtx.value,
    });
    await store.refresh();
    if (owner === generation) await refresh();
  } catch (e) {
    if (owner === generation) error.value = String(e);
  }
}

function choose(job: CollectionJob) {
  logRequest++;
  selected.value = job;
  log.value = '';
  offset.value = '0';
}

async function more(reset = false) {
  if (!selected.value) return;
  const owner = generation;
  const current = ++logRequest;
  const id = selected.value.id;
  if (reset) {
    offset.value = '0';
    log.value = '';
  }
  try {
    const r = await invoke<{ text: string; nextOffset: string }>({
      operation: 'acquisition.collectionLogs',
      caseId: props.caseId,
      runId: id,
      stream: stream.value,
      offset: offset.value,
      length: 65536,
    });
    if (owner === generation && current === logRequest && selected.value?.id === id) {
      log.value = r.text;
      offset.value = r.nextOffset;
    }
  } catch (e) {
    if (owner === generation && current === logRequest) error.value = String(e);
  }
}

function turn(delta: number) {
  page.value += delta;
  selected.value = null;
  log.value = '';
  logRequest++;
  void refresh();
}
</script>

<template>
  <section class="panel collector-panel" aria-label="本机现场采集">
    <div class="section-heading">
      <h2>本机现场采集</h2>
      <button class="button small" @click="refresh">刷新采集历史</button>
    </div>
    <p class="muted">
      使用当前 Windows 权限；默认一天、仅 JSON，不自动提权。阶段结束不代表覆盖完整。
    </p>
    <form @submit.prevent="start" class="collector-form">
      <label>
        最近天数
        <input
          class="input"
          aria-label="采集最近天数"
          type="number"
          min="1"
          max="4294967295"
          required
          v-model.number="days"
        />
      </label>
      <label><input type="checkbox" v-model="attachments" aria-label="采集附件包" />附件包</label>
      <label>
        <input
          type="checkbox"
          v-model="evtx"
          :disabled="!attachments"
          aria-label="额外导出 EVTX"
        />额外 EVTX（耗时及可用性受权限影响）
      </label>
      <button
        class="button small primary"
        :disabled="
          store.workspace?.environment.platform !== 'win32' ||
          store.workspace.tasks.some(
            (t) => t.title === '本机现场采集' && ['running', 'cancelling'].includes(t.state),
          )
        "
      >
        开始本机采集
      </button>
    </form>

    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>

    <div v-if="rows.length" class="collection-list">
      <button
        v-for="job in rows"
        :key="job.id"
        :data-run-id="job.id"
        :class="['collection-card', { active: selected?.id === job.id }]"
        @click="choose(job)"
      >
        <span>
          <strong>{{ labels[job.state] }}</strong> ·
          <span class="mono" :title="job.startedAt">{{ formatDisplayTime(job.startedAt) }}</span> ·
          {{ job.days }} 天 · {{ job.attachments ? '附件包' : '仅 JSON' }}
        </span>
        <small class="muted">
          {{ job.worker ? '未报受限的阶段' : '阶段完成提示' }}
          {{ job.completedStages.length }} / 10 · {{ job.stage }}
        </small>
      </button>
    </div>

    <div v-if="rows.length || page > 0" class="collector-pagination">
      <button class="button small" :disabled="!page" @click="turn(-1)">上一页采集</button>
      <button class="button small" :disabled="(page + 1) * 50 >= total" @click="turn(1)">
        下一页采集
      </button>
    </div>

    <section v-if="selected" class="collection-detail" aria-label="采集任务详情">
      <div class="section-heading">
        <h3>{{ labels[selected.state] }}</h3>
        <div style="display: flex; gap: 6px; flex-wrap: wrap">
          <button
            v-if="selected.reportId"
            class="button small primary"
            @click="emit('openReport', selected.reportId)"
          >
            查看本次报告
          </button>
          <button
            v-if="['running', 'importing'].includes(selected.state)"
            class="button small"
            @click="store.run({ operation: 'tasks.cancel', taskId: selected.id })"
          >
            取消本次采集
          </button>
        </div>
      </div>
      <p class="muted">
        退出码 {{ selected.exitCode ?? '尚未取得' }} · 报告
        {{ selected.reportId ? '已保留' : '未导入' }} · 附件
        {{ selected.bundleId ? '查看下方附件包记录' : '无关联包' }}
      </p>
      <code class="mono" style="font-size: var(--fs-xs); color: var(--text-3)">
        程序 SHA-256：{{ selected.executableSha256 ?? '尚未核验' }}
      </code>
      <CollectionDiagnostics
        v-if="selected.worker?.diagnostics"
        :key="selected.id"
        :diagnostics="selected.worker.diagnostics"
      />
      <details
        v-if="selected.worker?.diagnostics && selected.issues.length"
        :key="selected.id"
        class="job-warnings"
        @toggle="warningsOpen = ($event.currentTarget as HTMLDetailsElement).open"
      >
        <summary>任务告警（{{ selected.issues.length }}）</summary>
        <template v-if="warningsOpen">
          <nav v-if="warnings.pageCount > 1" class="collector-pagination" aria-label="任务告警分页">
            <button
              class="button small"
              :disabled="warnings.index === 0"
              @click="warningPage = warnings.index - 1"
            >
              上一页告警
            </button>
            <span class="muted">第 {{ warnings.index + 1 }} / {{ warnings.pageCount }} 页</span>
            <button
              class="button small"
              :disabled="warnings.index === warnings.pageCount - 1"
              @click="warningPage = warnings.index + 1"
            >
              下一页告警
            </button>
          </nav>
          <UiCallout
            v-for="(issue, i) in warnings.rows"
            :key="i"
            tone="warn"
            style="margin-top: 8px; overflow-wrap: anywhere"
          >
            {{ issue }}
          </UiCallout>
        </template>
      </details>
      <template v-else>
        <UiCallout
          v-for="(issue, i) in selected.issues"
          :key="i"
          tone="warn"
          style="margin-top: 8px"
        >
          {{ issue }}
        </UiCallout>
      </template>
      <div class="collector-log-toolbar">
        <select class="input" aria-label="采集日志流" v-model="stream" @change="more(true)">
          <option value="stdout">stdout</option>
          <option value="stderr">stderr</option>
        </select>
        <button class="button small" @click="more(true)">从头读取日志</button>
        <button class="button small" @click="more(false)">读取下一段日志</button>
      </div>
      <pre>{{ log }}</pre>
    </section>
  </section>
</template>

<style scoped>
.collector-panel {
  margin-bottom: 16px;
}
.collector-form {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin: 10px 0;
}
.collector-form label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
}
.collector-form input[type='checkbox'] {
  accent-color: var(--accent);
}
.collector-form .input {
  width: 96px;
  height: 28px;
}
.collection-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}
.collection-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  text-align: left;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.collection-card:hover {
  background: var(--hover);
}
.collection-card.active {
  background: var(--selected);
  border-color: var(--accent);
}
.collection-detail {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.job-warnings {
  margin-top: 10px;
}
.job-warnings summary {
  cursor: pointer;
}
.collector-log-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 10px 0 8px;
}
.collector-log-toolbar select {
  width: auto;
  height: 26px;
  font-size: var(--fs-sm);
}
.collection-detail pre {
  max-height: 280px;
  overflow: auto;
  white-space: pre-wrap;
  font-size: var(--fs-xs);
  background: var(--bg);
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}
.collector-pagination {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
</style>
