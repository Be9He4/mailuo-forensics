<script setup lang="ts">
import InvestigationAdd from './InvestigationAdd.vue';
import type { SynthesisNativeEvent } from '@contracts';
import { utcDateFilter } from './timeline-date';
import { computed, onScopeDispose, ref, watch } from 'vue';
import type {
  FileRecord,
  Preview,
  TimelineFilter,
  TimelinePage,
  TimelineStatus,
  UsnPage,
} from '@contracts';
import { bridge, invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import UiCallout from '../ui/UiCallout.vue';
import UiDataTable, { type DataTableColumn } from '../ui/UiDataTable.vue';
import TimelineStatistics from './TimelineStatistics.vue';
import UiStatus from '../ui/UiStatus.vue';
import UiTabs from '../ui/UiTabs.vue';
import { tabPanel } from '../ui/tab-panel';

const timelineColumns: DataTableColumn[] = [
  { key: 'time', label: '时间（UTC）', width: '254px', mono: true },
  { key: 'action', label: '事件', width: '110px' },
  { key: 'content', label: '内容与原生来源' },
  { key: 'locate', label: '回源', width: '136px' },
];

const usnColumns: DataTableColumn[] = [
  { key: 'timestamp', label: '原始时间', width: '210px', mono: true },
  { key: 'name', label: '名称与原因' },
  { key: 'ref', label: '历史引用' },
];

const props = defineProps<{
  evidenceId: string;
  active: boolean;
  landing?: SynthesisNativeEvent;
}>();
const emit = defineEmits<{ locate: [node: FileRecord, preview?: Preview] }>();
const store = useWorkspace();
const tab = ref('events');
const timelineTabs = [
  { id: 'events', label: '时间线事件' },
  { id: 'usn', label: 'USN 日志' },
];
const status = ref<TimelineStatus>();
const busy = ref(false);
const error = ref('');
const done = ref('');
const taskId = ref('');
const task = computed(() => store.workspace?.tasks.find((item) => item.id === taskId.value));
const running = computed(
  () =>
    taskId.value !== '' && (!task.value || ['running', 'cancelling'].includes(task.value.state)),
);
const events = ref<TimelinePage>();
const page = ref(0);
const pageSize = 50;
const start = ref('');
const end = ref('');
const kind = ref<'' | 'file' | 'usn'>('');
const filter = ref<TimelineFilter>({});
const destination = ref('');
const volume = ref('');
const journal = ref<UsnPage>();
const cursors = ref<(string | undefined)[]>([undefined]);
const journalPage = computed(() => cursors.value.length);
const labels = {
  buildRequired: '尚未建立',
  running: '正在建立',
  stale: '需要更新',
  ready: '可查询',
};
const sourceLabels = {
  'ntfs-directory-index': '目录索引（$FILE_NAME）',
  'ntfs-mft-file-name': 'MFT 记录（$FILE_NAME）',
};
const hasNext = computed(
  () => events.value && BigInt((page.value + 1) * pageSize) < BigInt(events.value.total),
);

let epoch = 0;
let disposed = false;
onScopeDispose(() => {
  disposed = true;
  epoch++;
});
const isCurrent = (ticket: number) => !disposed && props.active && epoch === ticket;

async function act(run: (ticket: number) => Promise<void>) {
  if (busy.value || !props.active || disposed) return;
  const ticket = ++epoch;
  busy.value = true;
  error.value = '';
  try {
    await run(ticket);
  } catch (reason) {
    if (isCurrent(ticket)) error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    if (isCurrent(ticket)) busy.value = false;
  }
}
async function loadEvents(index: number, query: TimelineFilter, ticket: number) {
  const result = await invoke({
    operation: 'timeline.page',
    evidenceId: props.evidenceId,
    filter: { ...query },
    page: index,
    pageSize,
  });
  if (!isCurrent(ticket)) return;
  events.value = result;
  page.value = index;
  if (filter.value !== query) filter.value = query;
}
function refresh() {
  return act(async (ticket) => {
    const value = await invoke({
      operation: 'timeline.status',
      evidenceId: props.evidenceId,
    });
    if (!isCurrent(ticket)) return;
    status.value = value;
    if (!volume.value) volume.value = value.volumes[0] ?? '';
    if (value.state === 'ready') await loadEvents(0, filter.value, ticket);
    else events.value = undefined;
  });
}
function applyFilter() {
  return act((ticket) =>
    loadEvents(
      0,
      {
        ...utcDateFilter(start.value, end.value),
        ...(kind.value ? { kind: kind.value } : {}),
      },
      ticket,
    ),
  );
}
function resetFilter() {
  return act(async (ticket) => {
    await loadEvents(0, {}, ticket);
    if (isCurrent(ticket)) {
      start.value = '';
      end.value = '';
      kind.value = '';
    }
  });
}

async function startTask(operation: 'timeline.build' | 'timeline.export') {
  await act(async (ticket) => {
    const evidenceId = props.evidenceId;
    done.value = '';
    let request;
    if (operation === 'timeline.build') request = { operation, evidenceId } as const;
    else {
      const output = destination.value || (await bridge.chooseExportFile('ntfs-timeline.csv'));
      if (!output || !isCurrent(ticket)) return;
      request = {
        operation,
        evidenceId,
        filter: { ...filter.value },
        destination: output,
      } as const;
    }
    const result = await store.run(request);
    if (!result) throw new Error(store.error);
    if (!disposed) taskId.value = result.id;
  });
}
watch(
  () => task.value?.state,
  async (state) => {
    if (!state || state === 'running' || state === 'cancelling') return;
    const completed = task.value;
    taskId.value = '';
    if (completed?.state !== 'succeeded') {
      await refresh();
      if (!disposed && props.active) error.value = completed?.error ?? '时间线任务未完成';
    } else if (completed.title.startsWith('导出')) {
      const result = JSON.parse(completed.result ?? '{}') as {
        outputPath?: string;
        recordCount?: string;
      };
      done.value = `已导出 ${result.recordCount} 条：${result.outputPath}`;
    } else {
      await refresh();
    }
  },
);
function goToSource(nodeId: string) {
  return act(async (ticket) => {
    const result = await invoke({
      operation: 'timeline.locate',
      evidenceId: props.evidenceId,
      nodeId,
    });
    if (isCurrent(ticket)) emit('locate', result.node, result.preview);
  });
}
function loadJournal(history: (string | undefined)[] = [undefined]) {
  return act(async (ticket) => {
    const result = await invoke({
      operation: 'timeline.usn',
      evidenceId: props.evidenceId,
      volume: volume.value,
      cursor: history.at(-1),
    });
    if (!isCurrent(ticket)) return;
    journal.value = result;
    cursors.value = history;
  });
}
watch(
  () => props.active,
  (active) => {
    epoch++;
    busy.value = false;
    if (active && !running.value) void refresh();
  },
  { immediate: true, flush: 'sync' },
);
</script>

<template>
  <section class="timeline-panel" aria-label="NTFS 时间线">
    <div class="timeline-top">
      <header class="timeline-head">
        <strong>NTFS 时间线</strong>
        <UiTabs v-model="tab" :tabs="timelineTabs" group="timeline-view" aria-label="时间线视图" />
        <UiStatus
          v-if="status"
          :tone="status.state === 'ready' ? 'ok' : status.state === 'stale' ? 'warn' : 'neutral'"
        >
          {{ labels[status.state] }}{{ status.detail ? ' · ' + status.detail : '' }}
        </UiStatus>
        <button class="button small" :disabled="busy || running" @click="refresh">刷新状态</button>
        <button
          v-if="tab === 'events'"
          class="button small primary"
          :disabled="!status || busy || running"
          @click="startTask('timeline.build')"
        >
          {{ status?.state === 'ready' ? '重建时间线' : '建立时间线' }}
        </button>
      </header>

      <TimelineStatistics
        v-if="tab === 'events' && active && status?.state === 'ready' && !running"
        :evidence-id="evidenceId"
        :filter="filter"
      />
    </div>

    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <UiCallout v-if="done" tone="ok" role="status">{{ done }}</UiCallout>
    <UiCallout v-if="running" tone="info" role="status">任务运行中，可在任务中心查看。</UiCallout>

    <div v-if="tab === 'events'" class="timeline-view" v-bind="tabPanel('timeline-view', tab)">
      <form
        v-if="status?.state === 'ready' && !running"
        class="timeline-controls"
        @submit.prevent="applyFilter"
      >
        <label>
          开始日期（UTC）
          <input
            v-model="start"
            class="input"
            aria-label="开始日期（UTC）"
            type="text"
            placeholder="YYYY-MM-DD"
            autocomplete="off"
            maxlength="10"
          />
        </label>
        <label>
          结束日期（UTC）
          <input
            v-model="end"
            class="input"
            aria-label="结束日期（UTC）"
            type="text"
            placeholder="YYYY-MM-DD"
            autocomplete="off"
            maxlength="10"
          />
        </label>
        <select v-model="kind" class="input" aria-label="事件类型">
          <option value="">全部事件</option>
          <option value="file">文件修改</option>
          <option value="usn">USN 变更</option>
        </select>
        <button class="button small" :disabled="busy">应用筛选</button>
        <button
          type="button"
          class="button small"
          :disabled="busy || (!start && !end && !kind && !Object.keys(filter).length)"
          @click="resetFilter"
        >
          重置筛选
        </button>

        <template v-if="events">
          <input
            v-model="destination"
            class="input mono"
            aria-label="时间线 CSV 目标"
            placeholder="CSV 绝对路径（可留空选择）"
            style="flex: 1; min-width: 180px"
          />
          <button
            type="button"
            class="button small"
            :disabled="busy"
            @click="startTask('timeline.export')"
          >
            导出筛选结果
          </button>
        </template>
      </form>

      <section v-if="landing" class="notice" aria-label="已定位时间线事件">
        <strong>已定位时间线事件</strong>
        <p v-if="landing.kind === 'plugin'">
          插件投影{{ landing.runId ? ' · 运行 ' + landing.runId : '' }}
        </p>
        <p>{{ landing.action }} · {{ landing.content }}</p>
        <p class="mono">
          {{ landing.source }} · {{ landing.sourceId }} ·
          {{ landing.originalTime ?? landing.epochSeconds }}
        </p>
        <button
          v-if="landing.nodeId && !landing.deleted"
          class="button small"
          :disabled="busy"
          @click="goToSource(landing.nodeId)"
        >
          定位来源文件
        </button>
      </section>
      <template v-if="events && !running">
        <UiDataTable :columns="timelineColumns" wrap-class="timeline-scroll">
          <template #body>
            <tr v-for="event in events.items" :key="event.id">
              <td class="mono timeline-event-time">
                {{
                  event.originalTime ??
                  new Date(event.epochSeconds * 1000).toISOString().replace('.000Z', 'Z')
                }}
                <small class="muted">{{
                  event.originalTime
                    ? event.modifiedAtSource
                      ? sourceLabels[event.modifiedAtSource]
                      : event.kind === 'usn'
                        ? 'USN 原始时间'
                        : '原始来源未标注'
                    : '投影时间（秒）'
                }}</small>
              </td>
              <td>{{ event.action }}</td>
              <td>
                {{ event.content }}
                <small class="muted mono">{{ event.source }} · {{ event.sourceId }}</small>
              </td>
              <td>
                <InvestigationAdd
                  :target="{
                    kind: 'timeline-event',
                    evidenceId,
                    eventId: event.id,
                    epochSeconds: event.epochSeconds,
                    eventKind: event.kind,
                  }"
                  :disabled="busy"
                  compact
                />
                <button
                  v-if="event.nodeId && !event.deleted"
                  class="button small"
                  :disabled="busy"
                  @click="goToSource(event.nodeId)"
                >
                  定位来源
                </button>
                <span v-else class="muted">{{ event.deleted ? '已删除' : '保留历史引用' }}</span>
              </td>
            </tr>
          </template>
        </UiDataTable>
        <p v-if="!events.items.length" class="muted">没有符合本次筛选的事件。</p>
        <div class="timeline-pager">
          <span class="muted mono">{{ events.total }} 条 · 第 {{ page + 1 }} 页</span>
          <div class="timeline-pager-actions">
            <button
              class="button small"
              :disabled="busy || page === 0"
              @click="act((ticket) => loadEvents(page - 1, filter, ticket))"
            >
              上一页事件
            </button>
            <button
              class="button small"
              :disabled="busy || !hasNext"
              @click="act((ticket) => loadEvents(page + 1, filter, ticket))"
            >
              下一页事件
            </button>
          </div>
        </div>
      </template>
    </div>

    <div v-else class="timeline-view" v-bind="tabPanel('timeline-view', tab)">
      <div class="timeline-controls">
        <label>
          NTFS 卷
          <select v-model="volume" class="input" aria-label="USN 卷" @change="journal = undefined">
            <option v-for="key in status?.volumes" :key="key" :value="key">{{ key }}</option>
          </select>
        </label>
        <button
          class="button small primary"
          :disabled="!volume || busy || running"
          @click="loadJournal()"
        >
          读取 USN 日志
        </button>
      </div>
      <template v-if="journal">
        <p v-if="journal.journalPresent === false" class="muted">此卷没有 $UsnJrnl 日志。</p>
        <UiCallout v-else-if="journal.truncated" tone="warn">
          读取窗口已截断，后续记录未读，总数未知。
        </UiCallout>
        <p v-else-if="!journal.items.length" class="muted">
          {{
            journal.journalPresent
              ? '日志存在，但没有可读取的记录。'
              : '未读到记录，当前引擎未报告日志是否存在。'
          }}
        </p>
        <UiDataTable v-if="journal.items.length" :columns="usnColumns" wrap-class="timeline-scroll">
          <template #body>
            <tr v-for="event in journal.items" :key="event.usn + ':' + event.fileRecord">
              <td class="mono">{{ event.timestamp ?? '未知' }}</td>
              <td>
                {{ event.name }}
                <small class="muted">{{ event.reasons.join(' / ') }}</small>
              </td>
              <td>
                {{ volume }} · USN {{ event.usn }}
                <small class="muted mono"
                  >MFT #{{ event.fileRecord }} · 父目录 #{{ event.parentRecord }} ·
                  历史引用不可直接定位</small
                >
              </td>
            </tr>
          </template>
        </UiDataTable>
        <div class="timeline-pager">
          <span class="muted mono"
            >总数 {{ journal.total ?? '未知' }} · 第 {{ journalPage }} 页</span
          >
          <div class="timeline-pager-actions">
            <button
              class="button small"
              :disabled="busy || running || journalPage <= 1"
              @click="loadJournal(cursors.slice(0, -1))"
            >
              上一页日志
            </button>
            <button
              class="button small"
              :disabled="busy || running || !journal.nextCursor"
              @click="loadJournal([...cursors, journal.nextCursor ?? undefined])"
            >
              下一页日志
            </button>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.timeline-panel,
.timeline-view {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.timeline-top,
.timeline-head,
.timeline-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
}
.timeline-controls label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
  color: var(--text-2);
}
.timeline-controls .input {
  width: auto;
  height: 26px;
  font-size: var(--fs-sm);
}
.timeline-panel small {
  display: block;
  margin: 0;
}
.timeline-scroll {
  overflow: auto;
  max-height: 260px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--pane);
}
.timeline-event-time {
  white-space: nowrap;
}
.timeline-panel td {
  overflow-wrap: anywhere;
}
.timeline-panel .timeline-scroll td {
  padding: 4px 8px;
  line-height: 1.2;
}
.timeline-panel .timeline-scroll td .button.small {
  height: 24px;
}
.timeline-panel > p {
  margin: 0;
}
.timeline-pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.timeline-pager-actions {
  display: flex;
  gap: 6px;
}
</style>
