<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type {
  ReportSummary,
  ReportSection,
  ReportPage,
  ReportDetail,
  ReportField,
} from '@contracts';
import { invoke } from '../lib/bridge';
import UiCallout from '../ui/UiCallout.vue';
import UiDataTable, { type DataTableColumn } from '../ui/UiDataTable.vue';
import UiDisclosure from '../ui/UiDisclosure.vue';
import InvestigationAdd from './InvestigationAdd.vue';
import ReportCaseMarks from './ReportCaseMarks.vue';
import ReportOfflineActions from './ReportOfflineActions.vue';

const marks = ref<InstanceType<typeof ReportCaseMarks>>();
const props = defineProps<{
  caseId: string;
  reportId: string;
  landing?: { section: ReportSection; index: number };
  derivedLanding?: Extract<import('@contracts').InvestigationLanding, { kind: 'wi-derived' }>;
}>();
const summary = ref<ReportSummary | null>(null);
const section = ref<ReportSection | 'overview'>('overview');
const listing = ref<ReportPage | null>(null);
const detail = ref<ReportDetail | null>(null);
const raw = ref<string | null>(null);
const query = ref('');
const severity = ref('');
const status = ref('');
const page = ref(0);
const pageSize = ref(50);
const hideEmptySections = ref(false);
const busy = ref(false);
const rowsBusy = ref(false);
const detailBusy = ref(false);
const rawBusy = ref(false);
const error = ref('');

let generation = 0;
let pageGeneration = 0;
let detailGeneration = 0;
let rawGeneration = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const visibleSections = computed(() => {
  const list = summary.value?.sections ?? [];
  if (!hideEmptySections.value) return list;
  return list.filter(
    (s) => s.total === null || s.total > 0 || s.state !== 'present' || s.section === section.value,
  );
});

function clearDetail() {
  detailGeneration++;
  detail.value = null;
  detailBusy.value = false;
}
function resetRequests() {
  pageGeneration++;
  rawGeneration++;
  clearDetail();
  clearTimeout(timer);
  listing.value = null;
  raw.value = null;
  rawBusy.value = false;
}

watch(
  () => [props.caseId, props.reportId],
  async () => {
    const current = ++generation;
    resetRequests();
    summary.value = null;
    section.value = 'overview';
    query.value = '';
    severity.value = '';
    status.value = '';
    page.value = 0;
    pageSize.value = 50;
    busy.value = true;
    error.value = '';
    try {
      const value = await invoke({
        operation: 'acquisition.summary',
        caseId: props.caseId,
        reportId: props.reportId,
      });
      if (current === generation) {
        summary.value = value;
        if (props.derivedLanding) {
          await nextTick();
          if (current === generation) document.getElementById('wi-derived-landing')?.focus();
        }
        if (props.landing) {
          section.value = props.landing.section;
          page.value = Math.floor(props.landing.index / pageSize.value);
          await loadPage();
          if (current === generation && section.value === props.landing.section) {
            await openRow(props.landing.index);
            await nextTick();
            if (current === generation)
              document.querySelector('.report-detail')?.scrollIntoView({ block: 'nearest' });
          }
        }
      }
    } catch (reason) {
      if (current === generation) error.value = String(reason);
    } finally {
      if (current === generation) busy.value = false;
    }
  },
  { immediate: true, flush: 'sync' },
);
onBeforeUnmount(() => {
  generation++;
  resetRequests();
});

function info() {
  return summary.value?.sections.find((s) => s.section === section.value);
}

async function loadPage() {
  if (section.value === 'overview') return;
  const current = ++pageGeneration;
  const owner = generation;
  clearDetail();
  rowsBusy.value = true;
  listing.value = null;
  error.value = '';
  try {
    const value = await invoke({
      operation: 'acquisition.page',
      caseId: props.caseId,
      reportId: props.reportId,
      section: section.value,
      page: page.value,
      pageSize: pageSize.value,
      query: query.value,
      severity: severity.value,
      status: status.value,
    });
    if (owner === generation && current === pageGeneration) listing.value = value;
  } catch (reason) {
    if (owner === generation && current === pageGeneration) error.value = String(reason);
  } finally {
    if (owner === generation && current === pageGeneration) rowsBusy.value = false;
  }
}

function choose(value: ReportSection | 'overview') {
  resetRequests();
  section.value = value;
  page.value = 0;
  query.value = '';
  severity.value = '';
  status.value = '';
  rowsBusy.value = false;
  error.value = '';
  if (value !== 'overview') void loadPage();
}

function changed(delayed = false) {
  pageGeneration++;
  clearDetail();
  clearTimeout(timer);
  listing.value = null;
  page.value = 0;
  rowsBusy.value = true;
  if (delayed) timer = setTimeout(() => void loadPage(), 200);
  else void loadPage();
}

function turn(delta: number) {
  clearTimeout(timer);
  page.value += delta;
  void loadPage();
}

async function openRow(index: number) {
  if (section.value === 'overview') return;
  const current = ++detailGeneration;
  const owner = generation;
  detail.value = null;
  detailBusy.value = true;
  error.value = '';
  try {
    const value = await invoke({
      operation: 'acquisition.row',
      caseId: props.caseId,
      reportId: props.reportId,
      section: section.value,
      index,
    });
    if (owner === generation && current === detailGeneration) detail.value = value;
  } catch (reason) {
    if (owner === generation && current === detailGeneration) error.value = String(reason);
  } finally {
    if (owner === generation && current === detailGeneration) detailBusy.value = false;
  }
}

async function showRaw() {
  if (raw.value !== null) {
    rawGeneration++;
    raw.value = null;
    return;
  }
  const current = ++rawGeneration;
  const owner = generation;
  rawBusy.value = true;
  error.value = '';
  try {
    const value = await invoke({
      operation: 'acquisition.raw',
      caseId: props.caseId,
      reportId: props.reportId,
    });
    if (owner === generation && current === rawGeneration) raw.value = value.raw;
  } catch (reason) {
    if (owner === generation && current === rawGeneration) error.value = String(reason);
  } finally {
    if (owner === generation && current === rawGeneration) rawBusy.value = false;
  }
}

function text(field?: ReportField): string {
  if (!field || field.state === 'missing') return '未提供';
  if (field.state === 'null') return '未知（null）';
  if (field.state === 'invalid')
    return field.raw === undefined ? '结构异常' : `${String(field.raw)}（类型异常）`;
  if (typeof field.value === 'boolean') return field.value ? '是' : '否';
  if (Array.isArray(field.value)) return field.value.length ? field.value.join('；') : '空列表';
  if (field.value === '') return '空字符串';
  return field.value ?? '未提供';
}

function countLabel(value: number | null) {
  return value === null ? '不可计数' : String(value);
}

const numericCols = new Set([
  'pid',
  'ppid',
  'memory_kib',
  'memory_kb',
  'size',
  'port',
  'local_port',
  'remote_port',
  'event_id',
]);

const reportColumns = computed<DataTableColumn[]>(() => [
  { key: '__row', label: '原始行号', width: '76px', align: 'right', mono: true },
  ...(listing.value?.columns ?? []).map((col) => ({
    key: col.key,
    label: col.label,
    align: (numericCols.has(col.key) ? 'right' : 'left') as 'left' | 'right',
    mono: numericCols.has(col.key),
  })),
  { key: '__issues', label: '结构提示', width: '84px' },
]);

function riskBadgeTone(colKey: string, val: string): string {
  if (!['risk', 'severity'].includes(colKey)) return '';
  if (val === 'Critical' || val === 'High') return 'badge error';
  if (val === 'Medium') return 'badge amber';
  if (val === 'Low' || val === 'Info') return 'badge';
  return '';
}
</script>

<template>
  <section
    :class="['panel report-browser', { 'has-summary': Boolean(summary) }]"
    aria-label="结构化报告浏览"
  >
    <section v-if="derivedLanding" id="wi-derived-landing" tabindex="-1" class="report-detail">
      <h3>W3 派生时间线 · {{ derivedLanding.event.title }}</h3>
      <p>{{ derivedLanding.event.detail }}</p>
      <p>
        源时间：<time>{{ derivedLanding.event.time }}</time> · 行号（从 0 起）：{{
          derivedLanding.index
        }}
      </p>
      <p>
        派生文件 SHA-256：<code style="overflow-wrap: anywhere">{{ derivedLanding.sha256 }}</code>
      </p>
    </section>
    <div class="section-heading">
      <h2>结构化报告浏览</h2>
      <button class="button small" :disabled="busy || rawBusy" @click="showRaw">
        {{ raw === null ? '查看原始 JSON' : '关闭原始 JSON' }}
      </button>
    </div>

    <p v-if="busy" class="muted">正在读取报告概览…</p>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>

    <template v-if="summary">
      <div class="report-source">
        <strong>{{ summary.record.tool }}</strong>
        <span>采集开始 {{ summary.record.started ?? '未知' }}</span>
        <span>采集结束 {{ summary.record.finished ?? '未知' }}</span>
        <span>导入时间 {{ summary.record.importedAt }}</span>
        <code class="mono">{{ summary.record.sha256 }}</code>
      </div>

      <UiCallout
        :tone="summary.reportedErrors > 0 ? 'error' : summary.reportedLogGaps > 0 ? 'warn' : 'info'"
        class="report-gaps"
      >
        <span>阶段 Done 表示流程执行结束，不代表覆盖完整。发现与建议按原报告展示。</span>
        <template #actions>
          <button
            :class="['button small', summary.reportedErrors > 0 ? 'danger' : '']"
            @click="choose('errors')"
          >
            采集错误 {{ summary.reportedErrors }}
          </button>
          <button class="button small" @click="choose('log_gaps')">
            日志缺口 {{ summary.reportedLogGaps }}
          </button>
        </template>
      </UiCallout>

      <div class="report-tools">
        <ReportOfflineActions :key="reportId" :record="summary.record" />
        <ReportCaseMarks ref="marks" :key="reportId + ':marks'" :record="summary.record" />
      </div>
      <div class="report-layout">
        <div class="report-sidebar-col">
          <label class="report-hide-empty">
            <input v-model="hideEmptySections" type="checkbox" />
            <span>隐藏空分类</span>
          </label>
          <nav class="report-sections" aria-label="报告类别">
            <button
              class="report-sec-btn"
              :aria-current="section === 'overview' ? 'page' : undefined"
              @click="choose('overview')"
            >
              <span>主机与概览</span>
            </button>
            <button
              v-for="item in visibleSections"
              :key="item.section"
              :class="[
                'report-sec-btn',
                {
                  'is-zero': item.total === 0 && item.state === 'present',
                  'is-issue': item.state !== 'present',
                },
              ]"
              :aria-current="section === item.section ? 'page' : undefined"
              @click="choose(item.section)"
            >
              <span class="report-sec-name">{{ item.label }}</span>
              <span class="sr-only"> · </span>
              <span class="report-sec-count mono">
                {{ countLabel(item.total) }}
                <template v-if="item.state !== 'present'">
                  ·
                  {{
                    item.state === 'missing'
                      ? '未提供'
                      : item.state === 'unreadable'
                        ? '无法读取'
                        : '结构异常'
                  }}
                </template>
              </span>
            </button>
          </nav>
        </div>

        <div class="report-main">
          <div v-if="section === 'overview'" class="report-overview-scroll">
            <UiCallout
              v-if="summary.offlineEventVerification"
              tone="info"
              style="margin-bottom: 8px"
            >
              离线 EVTX 验证报告
            </UiCallout>
            <UiCallout
              :tone="summary.eventQueryDiagnostics.state === 'invalid' ? 'warn' : 'info'"
              class="event-query-diagnostics"
              style="margin-bottom: 12px"
            >
              事件查询诊断：{{
                summary.eventQueryDiagnostics.state === 'present'
                  ? `已保存 ${summary.eventQueryDiagnostics.count} 项，可查看原始 JSON`
                  : summary.eventQueryDiagnostics.state === 'invalid'
                    ? '字段格式异常，原值保留'
                    : '未知（无可用诊断）'
              }}
            </UiCallout>
            <h3>主机与概览</h3>
            <p class="muted">以下为采集时的原始字段；未知与未提供分别显示。</p>
            <dl class="report-properties">
              <template v-for="(field, key) in summary.host.fields" :key="key">
                <dt>{{ summary.hostLabels[key] ?? key }}</dt>
                <dd :class="{ 'report-field-warning': field.issue }">
                  {{ text(field) }}<small v-if="field.issue"> · {{ field.issue }}</small>
                </dd>
              </template>
            </dl>
            <UiCallout v-if="summary.host.issues.length" tone="warn" style="margin-bottom: 8px">
              主机字段结构提示 {{ summary.host.issues.length }} 项；原值保留在原始 JSON。
            </UiCallout>
            <UiCallout
              v-if="summary.unknownRootFields.length"
              tone="info"
              style="margin-bottom: 8px"
            >
              其他原始根字段：{{ summary.unknownRootFields.join('、') }}。可按需查看原始 JSON。
            </UiCallout>
            <UiCallout v-if="summary.unknownHostFields.length" tone="info">
              其他主机字段：{{ summary.unknownHostFields.join('、') }}。
            </UiCallout>
          </div>

          <template v-else>
            <div class="report-main-head">
              <h3>{{ info()?.label }}</h3>
              <span v-if="listing && listing.state === 'present'" class="muted report-count mono">
                原始 {{ listing.total }} 条 · 筛选后 {{ listing.matched }} 条 · 第 {{ page + 1 }} 页
              </span>
            </div>

            <div class="report-filters">
              <input
                class="input"
                aria-label="报告类别关键字"
                maxlength="256"
                placeholder="搜索本类别全部原始字段值"
                v-model="query"
                @input="changed(true)"
              />
              <select
                v-if="info()?.riskField"
                class="input"
                aria-label="原报告风险筛选"
                v-model="severity"
                @change="changed()"
              >
                <option value="">全部风险／严重度</option>
                <option v-for="value in ['Info', 'Low', 'Medium', 'High', 'Critical']" :key="value">
                  {{ value }}
                </option>
              </select>
              <select
                v-if="info()?.statusValues"
                class="input"
                aria-label="原报告状态筛选"
                v-model="status"
                @change="changed()"
              >
                <option value="">全部原生状态</option>
                <option v-for="value in info()?.statusValues" :key="value">{{ value }}</option>
              </select>
              <select
                class="input"
                aria-label="报告每页条数"
                v-model="pageSize"
                @change="changed()"
              >
                <option :value="50">50 条／页</option>
                <option :value="100">100 条／页</option>
              </select>
            </div>

            <p v-if="rowsBusy" class="muted">正在读取本类别…</p>

            <template v-if="listing">
              <UiCallout v-if="listing.state !== 'present'" tone="warn" class="report-unavailable">
                {{ listing.message }}
              </UiCallout>
              <template v-else>
                <UiDataTable
                  :columns="reportColumns"
                  nowrap
                  wrap-class="report-table-wrap"
                  table-class="report-table"
                >
                  <template #body>
                    <tr
                      v-for="row in listing.rows"
                      :key="row.index"
                      :data-original-index="row.index"
                      :class="{ selected: detail?.row.index === row.index }"
                      tabindex="0"
                      @click="openRow(row.index)"
                      @keydown.enter="openRow(row.index)"
                    >
                      <td class="num">{{ row.index + 1 }}</td>
                      <td
                        v-for="column in listing.columns"
                        :key="column.key"
                        :class="{ num: numericCols.has(column.key) }"
                        :title="
                          text(row.fields[column.key]) === '18446744073709551615'
                            ? '18446744073709551615 (u64::MAX / 2^64-1)'
                            : text(row.fields[column.key])
                        "
                      >
                        <span
                          :class="[
                            'report-cell',
                            riskBadgeTone(column.key, text(row.fields[column.key])),
                            { 'report-field-warning': row.fields[column.key]?.issue },
                          ]"
                        >
                          {{ text(row.fields[column.key]) }}
                        </span>
                      </td>
                      <td>{{ row.issues.length ? `${row.issues.length} 项` : '—' }}</td>
                    </tr>
                  </template>
                </UiDataTable>

                <p v-if="!listing.rows.length" class="muted" style="margin-top: 8px">
                  {{ listing.total === 0 ? '原报告此类别为空。' : '没有匹配记录。' }}
                </p>

                <div class="report-pagination">
                  <button class="button small" :disabled="!page" @click="turn(-1)">
                    上一页报告
                  </button>
                  <button
                    class="button small"
                    :disabled="(page + 1) * pageSize >= (listing.matched ?? 0)"
                    @click="turn(1)"
                  >
                    下一页报告
                  </button>
                </div>
              </template>
            </template>

            <p v-if="detailBusy" class="muted">正在读取单条详情…</p>
            <section v-if="detail" class="report-detail" aria-label="报告条目详情">
              <div class="section-heading">
                <h3>条目详情 · 原始行号 {{ detail.row.index + 1 }}</h3>
                <div class="report-tools">
                  <InvestigationAdd
                    v-if="!detail.row.issues.some((row) => row.field === '$row')"
                    :target="{
                      kind: 'wi-record',
                      reportId,
                      section: detail.section,
                      index: detail.row.index,
                    }"
                  />
                  <button
                    v-if="!detail.row.issues.some((row) => row.field === '$row')"
                    class="button small"
                    @click="marks?.show({ section: detail.section, index: detail.row.index })"
                  >
                    标注此条目
                  </button>
                  <button class="button small" @click="clearDetail">关闭详情</button>
                </div>
              </div>
              <UiCallout v-if="detail.row.issues.length" tone="warn" style="margin-bottom: 10px">
                结构提示：{{ detail.row.issues.map((x) => `${x.field}：${x.message}`).join('；') }}
              </UiCallout>
              <dl class="report-properties">
                <template v-for="(field, key) in detail.row.fields" :key="key">
                  <dt>{{ detail.labels[key] ?? key }}</dt>
                  <dd :class="{ 'report-field-warning': field.issue }">
                    {{ text(field) }}
                    <span
                      v-if="text(field) === '18446744073709551615'"
                      class="badge"
                      style="margin-left: 6px"
                      >u64::MAX (2⁶⁴−1)</span
                    >
                  </dd>
                </template>
              </dl>
              <p v-if="detail.unknownFields.length" class="muted">
                未知字段：{{ detail.unknownFields.join('、') }}
              </p>
              <UiDisclosure title="原始字段（无损解析）">
                <pre>{{ JSON.stringify(detail.raw, null, 2) }}</pre>
              </UiDisclosure>
            </section>
          </template>
        </div>
      </div>
    </template>

    <section v-if="raw !== null" class="report-raw" aria-label="原始 JSON">
      <h3>原始 JSON 文本</h3>
      <p class="muted">保存的原文，保留未知字段、原始整数文字及源时间。</p>
      <pre v-text="raw"></pre>
    </section>
  </section>
</template>

<style scoped>
.report-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: start;
}

.report-browser {
  margin-top: 16px;
  min-width: 0;
}
.report-browser.has-summary {
  height: calc(100vh - 104px);
  min-height: 500px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.report-browser > .section-heading,
.report-source,
.report-gaps {
  flex-shrink: 0;
}
.report-source {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: var(--fs-sm);
  margin: 0 0 10px;
  color: var(--text-3);
  align-items: center;
}
.report-source strong {
  color: var(--text);
}
.report-source code {
  overflow-wrap: anywhere;
  max-width: 100%;
  font-size: var(--fs-xs);
}
.report-gaps {
  margin-bottom: 10px;
}
.report-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  gap: 14px;
  align-items: stretch;
  overflow: hidden;
}
.report-sidebar-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
  padding: 6px;
  min-height: 0;
  overflow: hidden;
}
.report-hide-empty {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px 6px;
  font-size: var(--fs-xs);
  color: var(--text-2);
  border-bottom: 1px solid var(--line-soft);
  cursor: pointer;
  flex-shrink: 0;
}
.report-hide-empty input {
  accent-color: var(--accent);
}
.report-sections {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  overflow-x: hidden;
}
.report-sec-btn {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  text-align: left;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  font-size: var(--fs-sm);
  color: var(--text-2);
  flex-shrink: 0;
}
.report-sec-btn:hover {
  background: var(--hover);
  color: var(--text);
}
.report-sec-btn[aria-current='page'] {
  background: var(--selected);
  color: var(--text);
  font-weight: 600;
}
.report-sec-btn.is-zero {
  color: var(--text-3);
}
.report-sec-btn.is-issue {
  color: var(--warn);
}
.report-sec-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.report-sec-count {
  font-size: var(--fs-xs);
  color: var(--text-3);
  flex-shrink: 0;
}
.report-main {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.report-overview-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}
.report-main-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  flex-shrink: 0;
}
.report-properties {
  display: grid;
  grid-template-columns: minmax(110px, 160px) minmax(0, 1fr);
  font-size: var(--fs-sm);
  gap: 8px 12px;
  margin: 12px 0;
}
.report-properties dt {
  color: var(--text-3);
}
.report-properties dd {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.report-field-warning {
  color: var(--warn);
}
.report-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
  flex-shrink: 0;
}
.report-filters input {
  flex: 1;
  min-width: 180px;
  height: 28px;
}
.report-filters select {
  width: auto;
  height: 28px;
  font-size: var(--fs-sm);
}
.report-main :deep(.report-table-wrap) {
  flex: 1;
  min-height: 160px;
}
.report-main :deep(.report-table tbody tr) {
  cursor: pointer;
}
.report-cell {
  display: inline-block;
  max-width: 270px;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
}
.report-count {
  font-size: var(--fs-xs);
}
.report-pagination {
  display: flex;
  gap: 6px;
  margin: 8px 0 0;
  flex-shrink: 0;
}
.report-detail {
  flex-shrink: 0;
  max-height: 44%;
  overflow-y: auto;
  border-top: 1px solid var(--line);
  padding-top: 12px;
  margin-top: 10px;
}
.report-detail pre,
.report-raw pre {
  max-height: 320px;
  overflow: auto;
  white-space: pre;
  font-size: var(--fs-xs);
  background: var(--bg);
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}
.report-raw {
  flex-shrink: 0;
  max-height: 40%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--line);
  margin-top: 12px;
  padding-top: 10px;
}
.report-raw pre {
  flex: 1;
  min-height: 0;
  max-height: none;
  margin-top: 6px;
}
@media (max-width: 900px) {
  .report-browser.has-summary {
    height: auto;
    overflow: visible;
  }
  .report-layout {
    grid-template-columns: 1fr;
  }
  .report-sidebar-col {
    max-height: 220px;
  }
  .report-main :deep(.report-table-wrap) {
    max-height: 420px;
  }
  .report-properties {
    grid-template-columns: 110px minmax(0, 1fr);
  }
}
</style>
