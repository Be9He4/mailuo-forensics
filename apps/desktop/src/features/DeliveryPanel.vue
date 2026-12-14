<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import {
  deliverySections,
  type DeliveryEntry,
  type DeliveryInfo,
  type DeliveryPage,
  type DeliverySection,
} from '@contracts';
import { invoke, bridge } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import { formatDisplayTime } from '../lib/format';
import UiKeyValue from '../ui/UiKeyValue.vue';
import UiStatus from '../ui/UiStatus.vue';

const store = useWorkspace();
const info = ref<DeliveryInfo>();
const preview = ref<DeliveryPage>();
const section = ref<DeliverySection>('gaps');
const page = ref(0);
const busy = ref(false);
const error = ref('');
const taskId = ref('');
let generation = 0;
let request = 0;

const labels: Record<DeliverySection, string> = {
  case: '案件',
  evidence: '检材与元数据指纹',
  physicalHashes: '物理源文件哈希',
  logicalHashes: '原始逻辑磁盘哈希',
  fileOperations: '单文件／批次操作',
  batches: '批次汇总',
  directoryExports: '目录导出',
  searches: '搜索任务摘要',
  reports: '采集报告元数据',
  collections: '采集运行',
  bundles: '附件包',
  attachments: '附件核验记录',
  gaps: '案件异常与未完成项',
};

const stateMeta: Record<string, { label: string; tone: 'ok' | 'warn' | 'error' | 'neutral' }> = {
  recorded: { label: '已记录', tone: 'neutral' },
  succeeded: { label: '成功', tone: 'ok' },
  complete: { label: '完成', tone: 'ok' },
  verified: { label: '已核验', tone: 'ok' },
  partial: { label: '部分完成', tone: 'warn' },
  unknown: { label: '未知', tone: 'warn' },
  gap: { label: '缺口', tone: 'warn' },
  failed: { label: '失败', tone: 'error' },
  error: { label: '错误', tone: 'error' },
  interrupted: { label: '已中断', tone: 'error' },
  control: { label: '原始清单', tone: 'neutral' },
};

const tableLabels: Record<string, string> = {
  cases: '案件',
  evidence: '检材',
  file_operations: '文件操作',
  evidence_operations: '检材操作',
  search_runs: '搜索任务',
  acquisitions: '采集报告',
  collection_jobs: '采集任务',
  acquisition_runs: '采集运行',
  acquisition_bundles: '附件包',
  acquisition_attachments: '附件核验',
};

const fieldLabels: Record<string, string> = {
  registrationStatus: '登记状态',
  detachedAt: '移除登记时间',
  archiveStatus: '归档状态',
  archivedAt: '归档时间',
  message: '说明',
  name: '名称',
  sourceName: '来源文件',
  sourcePath: '源路径',
  displayPath: '检材路径',
  relativePath: '相对路径',
  destination: '输出位置',
  directory: '目录',
  kind: '类型',
  mode: '模式',
  scope: '范围',
  status: '核验状态',
  state: '状态',
  hostname: '主机名',
  tool: '采集工具',
  query: '搜索词',
  encoding: '编码',
  sha256: 'SHA-256',
  expectedSha256: '预期 SHA-256',
  actualSha256: '实际 SHA-256',
  executableSha256: '程序 SHA-256',
  expectedSize: '预期字节',
  actualSize: '实际字节',
  bytes: '字节数',
  total: '总计',
  completed: '已完成',
  succeeded: '成功',
  failed: '失败',
  processCount: '进程数',
  findingCount: '发现数',
  errorCount: '采集错误 (errorCount)',
  logGaps: '日志缺口数',
  logGapsSummary: '日志缺口 (logGapsSummary)',
  error: '错误',
  errorCode: '错误码',
  createdAt: '创建时间',
  startedAt: '开始时间',
  finishedAt: '完成时间',
  importedAt: '导入时间',
  verifiedAt: '核验时间',
  started: '采集开始',
  finished: '采集结束',
  nodeId: '原生节点',
  evidenceId: '检材 ID',
  reportId: '报告 ID',
  bundleId: '附件包 ID',
  exitCode: '退出码',
  stage: '阶段',
  fingerprintMeaning: '指纹说明',
};

const subFieldLabels: Record<string, string> = {
  'sourceFingerprint.path': '指纹路径',
  'sourceFingerprint.kind': '指纹类型',
  'sourceFingerprint.device': '设备标识',
  'sourceFingerprint.fileId': '文件标识',
  'sourceFingerprint.size': '指纹大小',
  'sourceFingerprint.mtimeMs': '修改时间戳',
  'sourceFingerprint.capturedAt': '指纹采集时间',
  'sourceFingerprint.origin': '指纹来源',
};

const monoFields = new Set([
  'sourcePath',
  'displayPath',
  'relativePath',
  'destination',
  'directory',
  'sha256',
  'expectedSha256',
  'actualSha256',
  'executableSha256',
  'nodeId',
  'evidenceId',
  'reportId',
  'bundleId',
  'expectedSize',
  'actualSize',
  'bytes',
  'createdAt',
  'startedAt',
  'finishedAt',
  'importedAt',
  'verifiedAt',
  'started',
  'finished',
  'errorCode',
]);

function entryStatus(state: string) {
  return stateMeta[state] ?? { label: state, tone: 'neutral' as const };
}

function formatScalar(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    if (!value.length) return '空列表';
    if (value.every((item) => item === null || typeof item !== 'object')) {
      return value.map((item) => String(item)).join('；');
    }
    return `${value.length} 项（见原始记录）`;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, v]) => v !== undefined,
  );
  if (!entries.length) return '—';
  if (entries.length <= 4 && entries.every(([, v]) => v === null || typeof v !== 'object')) {
    return entries.map(([k, v]) => `${k}=${v}`).join(' · ');
  }
  return `${entries.length} 项字段（见原始记录）`;
}

function entryRows(entry: DeliveryEntry) {
  const rows: { label: string; value: string; mono?: boolean }[] = [];
  const data = entry.data ?? {};
  const orderedKeys = Object.keys(data).sort((a, b) => {
    if (a === 'message') return -1;
    if (b === 'message') return 1;
    if (a === 'error') return -1;
    if (b === 'error') return 1;
    return 0;
  });

  for (const key of orderedKeys) {
    if (key === 'id' || key === 'caseId') continue;
    const val = data[key];
    if (val === undefined) continue;
    if (
      val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      ['result', 'summary', 'sourceFingerprint', 'batch'].includes(key)
    ) {
      const sub = Object.entries(val as Record<string, unknown>).filter(([, v]) => v !== undefined);
      for (const [subKey, subVal] of sub) {
        if (subVal && typeof subVal === 'object' && !Array.isArray(subVal)) continue;
        const compound = `${key}.${subKey}`;
        rows.push({
          label:
            subFieldLabels[compound] ??
            (key === 'sourceFingerprint' ? compound : (fieldLabels[subKey] ?? compound)),
          value: formatScalar(subVal),
          mono:
            monoFields.has(subKey) ||
            [
              'sourceFingerprint.path',
              'sourceFingerprint.device',
              'sourceFingerprint.fileId',
              'sourceFingerprint.capturedAt',
            ].includes(compound),
        });
      }
      continue;
    }
    rows.push({
      label: fieldLabels[key] ?? key,
      value: formatScalar(val),
      mono: monoFields.has(key),
    });
  }

  rows.push({
    label: '记录校验 (recordSha256)',
    value: entry.reference.recordSha256,
    mono: true,
  });
  if (entry.reference.rawSha256) {
    rows.push({
      label: '原文校验 (rawSha256)',
      value: entry.reference.rawSha256,
      mono: true,
    });
  }
  return rows;
}

const stateEntries = computed(() =>
  Object.entries(info.value?.states ?? {}).map(([key, count]) => ({
    key,
    count,
    label: stateMeta[key]?.label ?? key,
    tone: stateMeta[key]?.tone ?? 'neutral',
  })),
);

function clear() {
  generation++;
  request++;
  info.value = undefined;
  preview.value = undefined;
  error.value = '';
  busy.value = false;
  taskId.value = '';
  page.value = 0;
}
watch(() => store.activeCaseId, clear, { flush: 'sync' });
onBeforeUnmount(clear);

async function load() {
  const snap = info.value;
  const caseId = store.activeCaseId;
  const g = generation;
  const r = ++request;
  preview.value = undefined;
  if (!snap) return;
  try {
    const result = await invoke({
      operation: 'delivery.page',
      caseId,
      snapshotId: snap.snapshotId,
      section: section.value,
      page: page.value,
      pageSize: 50,
    });
    if (g === generation && r === request && caseId === store.activeCaseId) preview.value = result;
  } catch (e) {
    if (g === generation && r === request) error.value = String(e);
  }
}

async function prepare() {
  clear();
  busy.value = true;
  const g = generation;
  const caseId = store.activeCaseId;
  try {
    const result = await invoke({ operation: 'delivery.prepare', caseId });
    if (g !== generation || caseId !== store.activeCaseId) return;
    info.value = result;
    await load();
  } catch (e) {
    if (g === generation) error.value = String(e);
  } finally {
    if (g === generation) busy.value = false;
  }
}

watch(section, () => {
  page.value = 0;
  void load();
});

async function turn(delta: number) {
  page.value += delta;
  await load();
}

async function exportSummary() {
  const snap = info.value;
  const g = generation;
  const caseId = store.activeCaseId;
  if (!snap) return;
  try {
    const destination = await bridge.chooseDirectory();
    if (!destination || g !== generation || caseId !== store.activeCaseId) return;
    const task = await invoke({
      operation: 'delivery.export',
      caseId,
      snapshotId: snap.snapshotId,
      destination,
    });
    if (g === generation) taskId.value = task.id;
    await store.refreshTasks();
  } catch (e) {
    if (g === generation) error.value = String(e);
  }
}
</script>

<template>
  <section class="panel delivery-panel" v-if="store.activeCaseId">
    <div class="section-heading">
      <h2>交付摘要</h2>
      <div class="delivery-head-actions">
        <button class="button small" :disabled="busy" @click="prepare">
          {{ info ? '重新生成摘要' : '生成交付摘要' }}
        </button>
        <button
          v-if="info && !store.activeCase?.archivedAt"
          class="button small primary"
          @click="exportSummary"
        >
          选择目录导出摘要
        </button>
      </div>
    </div>

    <p class="muted">
      保存完整身份与路径，生成静态摘要与引用清单；原报告、附件及检材保留在各自记录中。
    </p>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>

    <template v-if="info">
      <div class="delivery-meta">
        <span class="delivery-snapshot mono" :title="info.generatedAt">
          快照 {{ formatDisplayTime(info.generatedAt) }} · {{ info.snapshotId }}
        </span>
        <div class="delivery-states">
          <UiStatus v-for="entry in stateEntries" :key="entry.key" :tone="entry.tone">
            {{ entry.label }} {{ entry.count }}
          </UiStatus>
        </div>
      </div>

      <details class="delivery-scope">
        <summary>摘要范围与项目能力限制（与案件缺口分列）</summary>
        <p v-for="note in info.notes" :key="note" class="muted">{{ note }}</p>
        <ul>
          <li v-for="gap in info.capabilityGaps" :key="gap">{{ gap }}</li>
        </ul>
      </details>

      <div class="delivery-split">
        <div class="delivery-sections" role="list" aria-label="交付摘要分类">
          <div class="delivery-sections-head">
            <span>分类</span>
            <span>记录</span>
            <span>状态</span>
          </div>
          <button
            v-for="s in deliverySections"
            :key="s"
            class="delivery-section-row"
            :aria-label="`${labels[s]} ${info.counts[s]}`"
            :aria-pressed="section === s"
            @click="section = s"
          >
            <span class="delivery-section-name">{{ labels[s] }}</span>
            <span class="delivery-section-count mono">{{ info.counts[s] }}</span>
            <span class="delivery-section-state">
              <span
                :class="[
                  'tiny-dot',
                  s === 'gaps' && info.counts[s] > 0 ? 'amber' : info.counts[s] > 0 ? '' : 'muted',
                ]"
              ></span>
              {{
                s === 'gaps' && info.counts[s] > 0 ? '需关注' : info.counts[s] > 0 ? '已记录' : '空'
              }}
            </span>
          </button>
        </div>

        <div class="delivery-detail-col">
          <div class="delivery-detail-head">
            <h4>{{ labels[section] }}</h4>
            <span v-if="preview" class="muted mono">共 {{ preview.total }} 条</span>
          </div>
          <p v-if="taskId" class="notice" role="status">
            导出任务已创建，完成状态见任务中心。{{ taskId }}
          </p>
          <div v-if="preview" class="delivery-preview">
            <article v-for="(entry, i) in preview.items" :key="i" class="delivery-entry">
              <div class="delivery-entry-head">
                <div class="delivery-entry-ref">
                  <span class="delivery-entry-table">{{
                    tableLabels[entry.reference.table] ?? entry.reference.table
                  }}</span>
                  <code class="delivery-entry-code">{{ entry.reference.table }}</code>
                  <code class="delivery-entry-id" :title="entry.reference.id">{{
                    entry.reference.id
                  }}</code>
                </div>
                <UiStatus :tone="entryStatus(entry.state).tone">
                  {{ entryStatus(entry.state).label }}
                </UiStatus>
              </div>
              <UiKeyValue
                compact
                :rows="entryRows(entry)"
                :raw="entry"
                raw-label="原始记录（JSON）"
              />
            </article>
            <p v-if="!preview.total" class="muted">此分类无已保存记录；不表示没有问题。</p>
            <div class="delivery-pager">
              <button class="button small" :disabled="page === 0" @click="turn(-1)">上一页</button>
              <span class="muted mono">第 {{ page + 1 }} 页 · 共 {{ preview.total }} 条</span>
              <button
                class="button small"
                :disabled="(page + 1) * 50 >= preview.total"
                @click="turn(1)"
              >
                下一页
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.delivery-head-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.delivery-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.delivery-snapshot {
  font-size: var(--fs-xs);
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.delivery-states {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.delivery-scope {
  margin-top: 8px;
}
.delivery-scope ul {
  margin: 6px 0;
  padding-left: 18px;
  font-size: var(--fs-sm);
  color: var(--text-2);
  line-height: 1.55;
}
.delivery-split {
  display: grid;
  grid-template-columns: minmax(220px, 260px) minmax(0, 1fr);
  gap: 12px;
  margin-top: 12px;
}
.delivery-sections {
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
  overflow: hidden;
  align-self: start;
}
.delivery-sections-head {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: 10px;
  padding: 6px 10px;
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--text-3);
  background: var(--pane-2);
  border-bottom: 1px solid var(--line);
}
.delivery-section-row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: 10px;
  align-items: center;
  width: 100%;
  padding: 6px 10px;
  font-size: var(--fs-sm);
  color: var(--text-2);
  text-align: left;
  border-bottom: 1px solid var(--line-soft);
}
.delivery-section-row:last-child {
  border-bottom: 0;
}
.delivery-section-row:hover {
  background: var(--hover);
  color: var(--text);
}
.delivery-section-row[aria-pressed='true'] {
  background: var(--selected);
  color: var(--text);
  font-weight: 600;
}
.delivery-section-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.delivery-section-count {
  font-size: var(--fs-xs);
  color: var(--text-3);
}
.delivery-section-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-xs);
  color: var(--text-3);
}
.delivery-detail-col {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.delivery-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.delivery-preview {
  max-height: 440px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
  padding: 8px;
}
.delivery-entry {
  background: var(--pane);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-sm);
  padding: 8px 10px;
  margin-bottom: 8px;
}
.delivery-entry:last-of-type {
  margin-bottom: 0;
}
.delivery-entry-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 6px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--line-soft);
  flex-wrap: wrap;
}
.delivery-entry-ref {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}
.delivery-entry-table {
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--text);
}
.delivery-entry-code {
  font-size: var(--fs-xs);
  color: var(--text-3);
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--pane-2);
}
.delivery-entry-id {
  font-size: var(--fs-xs);
  color: var(--text-3);
  overflow-wrap: anywhere;
}
.delivery-pager {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line-soft);
}
@media (max-width: 820px) {
  .delivery-split {
    grid-template-columns: 1fr;
  }
}
</style>
