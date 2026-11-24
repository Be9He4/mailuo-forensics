<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref } from 'vue';
import type {
  AnalysisAudit,
  AnalysisDetail,
  AnalysisNode,
  AnalysisPage,
  AnalysisTree,
} from '@contracts';
import { invoke } from '../../lib/bridge';
import UiCallout from '../../ui/UiCallout.vue';
import UiDataTable from '../../ui/UiDataTable.vue';
import UiDisclosure from '../../ui/UiDisclosure.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import { forensicsView } from './forensics-view';

const props = defineProps<{ evidenceId: string }>();
const tree = ref<AnalysisTree>();
const result = ref<AnalysisNode>();
const page = ref<AnalysisPage>();
const detail = ref<AnalysisDetail>();
const audit = ref<AnalysisAudit>();
const auditAbsent = ref(false);
const detailPanel = ref<HTMLElement>();
const auditPanel = ref<HTMLElement>();
const error = ref('');
const busy = ref(false);
const view = forensicsView();
onScopeDispose(view.close);
const form = ref({ keyword: '', sort: '', descending: false, limit: 25 });
const query = ref({ ...form.value });
const skip = ref('0');
const columns = computed(() => page.value?.columns.filter((c) => !c.hidden) ?? []);
const next = computed(
  () => !!page.value && BigInt(skip.value) + BigInt(query.value.limit) < BigInt(page.value.total),
);
const display = (value: unknown) =>
  typeof value === 'string' ? value : value == null ? '—' : JSON.stringify(value);

async function run(action: (current: () => boolean) => Promise<void>) {
  const current = view.begin();
  busy.value = true;
  error.value = '';
  try {
    await action(current);
  } catch (reason) {
    if (current()) error.value = String(reason);
  } finally {
    if (current()) busy.value = false;
  }
}
function refresh() {
  result.value = page.value = detail.value = audit.value = undefined;
  auditAbsent.value = false;
  return run(async (current) => {
    const native = await invoke<AnalysisTree>({
      operation: 'analysis.tree',
      evidenceId: props.evidenceId,
    });
    if (current()) tree.value = native;
  });
}
function choose(node: AnalysisNode) {
  result.value = node;
  page.value = undefined;
  audit.value = undefined;
  auditAbsent.value = false;
  form.value = { ...form.value, sort: '' };
  return records('0', true);
}
function records(offset: string, apply = false) {
  const node = result.value;
  if (!node) return;
  detail.value = undefined;
  const criteria = apply ? { ...form.value } : query.value;
  return run(async (current) => {
    const data = await invoke<AnalysisPage>({
      operation: 'analysis.records',
      evidenceId: props.evidenceId,
      runId: node.runId,
      recordType: node.artifactType,
      legacy: node.legacy,
      skip: offset,
      limit: String(criteria.limit),
      keyword: criteria.keyword || undefined,
      sort: criteria.sort || undefined,
      descending: criteria.descending,
    });
    if (current()) {
      page.value = data;
      query.value = criteria;
      skip.value = offset;
    }
  });
}
function advance(direction: 1 | -1) {
  const offset = BigInt(skip.value) + BigInt(direction * query.value.limit);
  return records((offset < 0n ? 0n : offset).toString());
}
async function reveal(panel: typeof detailPanel, current: () => boolean) {
  await nextTick();
  if (!current()) return;
  panel.value?.focus({ preventScroll: true });
  panel.value?.scrollIntoView({ block: 'start' });
}
function openRecord(recordId: string) {
  detail.value = undefined;
  return run(async (current) => {
    const data = await invoke<AnalysisDetail | null>({
      operation: 'analysis.recordDetail',
      evidenceId: props.evidenceId,
      recordId,
    });
    if (!current()) return;
    if (!data) throw new Error('记录已不存在。请刷新结果树。');
    detail.value = data;
    await reveal(detailPanel, current);
  });
}
function openAudit() {
  const runId = result.value?.runId;
  if (!runId || result.value?.legacy) return;
  audit.value = undefined;
  auditAbsent.value = false;
  return run(async (current) => {
    const data = await invoke<AnalysisAudit | null>({
      operation: 'analysis.runAudit',
      evidenceId: props.evidenceId,
      runId,
    });
    if (!current()) return;
    audit.value = data ?? undefined;
    auditAbsent.value = !data;
    await reveal(auditPanel, current);
  });
}
const detailRows = computed(() => {
  const d = detail.value;
  if (!d) return [];
  const labels = new Map(d.columns.map((c) => [c.id, c.label]));
  return Object.entries(d.record.values).map(([key, value]) => ({
    label: labels.get(key) ?? key,
    value: display(value),
  }));
});
onMounted(refresh);
</script>

<template>
  <section class="analysis-results" aria-label="分析结果">
    <div class="section-heading">
      <h2>已发布的分析结果</h2>
      <button class="button small" :disabled="busy" @click="refresh">刷新结果树</button>
    </div>
    <UiCallout v-if="error" tone="error" role="alert">{{ error }}</UiCallout>
    <p v-if="busy" class="muted" role="status">正在读取原生记录…</p>
    <p v-if="tree && !tree.some((e) => e.children.length)" class="muted">
      此原生案件尚无已发布的分析结果。
    </p>
    <div v-else-if="tree" class="result-grid">
      <nav aria-label="分析结果树" class="result-tree">
        <UiDisclosure v-for="e in tree" :key="e.nodeId" :title="e.label" open>
          <UiDisclosure
            v-for="category in e.children"
            :key="category.nodeId"
            :title="category.label"
            open
          >
            <UiDisclosure
              v-for="run in category.children"
              :key="run.nodeId"
              :title="run.label + (run.legacy ? ' · 旧记录（只读）' : '')"
              open
            >
              <p v-if="run.targetLabel" class="muted run-target">{{ run.targetLabel }}</p>
              <ul>
                <li v-for="node in run.children" :key="node.nodeId">
                  <button
                    class="button small"
                    :class="{ primary: result?.nodeId === node.nodeId }"
                    :aria-pressed="result?.nodeId === node.nodeId"
                    @click="choose(node)"
                  >
                    {{ node.label }}（{{ node.childCount }}）
                  </button>
                </li>
              </ul>
            </UiDisclosure>
          </UiDisclosure>
        </UiDisclosure>
      </nav>
      <div v-if="result" class="result-content">
        <div class="result-toolbar">
          <strong>{{ result.label }}</strong>
          <span v-if="result.legacy" class="muted">旧记录 · 只读</span>
          <button v-else class="button small" :disabled="busy" @click="openAudit">
            查看运行审计
          </button>
        </div>
        <form class="result-toolbar" @submit.prevent="records('0', true)">
          <label>关键词 <input class="input" v-model="form.keyword" /></label>
          <label
            >排序
            <select class="input" v-model="form.sort" aria-label="记录排序">
              <option value="">原生顺序</option>
              <option v-for="c in columns" :key="c.id" :value="c.id">{{ c.label }}</option>
            </select></label
          >
          <label><input v-model="form.descending" type="checkbox" /> 降序</label>
          <label
            >每页
            <select class="input" v-model.number="form.limit" aria-label="每页记录数">
              <option v-for="size in [1, 10, 25, 50, 100]" :key="size" :value="size">
                {{ size }}
              </option>
            </select></label
          >
          <button class="button small" :disabled="busy">筛选记录</button>
        </form>
        <template v-if="page">
          <UiDataTable
            v-if="page.items.length"
            :columns="[
              { key: '$record', label: '记录' },
              ...columns.map((c) => ({ key: c.id, label: c.label })),
            ]"
            max-height="250px"
            nowrap
          >
            <tr v-for="row in page.items" :key="row.recordId">
              <td>
                <button class="button small" :disabled="busy" @click="openRecord(row.recordId)">
                  {{ row.title || row.recordId }}
                </button>
              </td>
              <td v-for="c in columns" :key="c.id">{{ display(row.values[c.id]) }}</td>
            </tr>
          </UiDataTable>
          <p v-else class="muted">此筛选下没有记录。</p>
          <nav class="result-toolbar" aria-label="分析记录分页">
            <span
              >共 {{ page.total }} 条 · 第
              {{ (BigInt(skip) / BigInt(query.limit) + 1n).toString() }} 页</span
            >
            <button class="button small" :disabled="busy || skip === '0'" @click="advance(-1)">
              上一页
            </button>
            <button class="button small" :disabled="busy || !next" @click="advance(1)">
              下一页
            </button>
          </nav>
        </template>
        <section
          v-if="detail"
          ref="detailPanel"
          class="result-readout"
          aria-label="记录详情"
          tabindex="-1"
        >
          <UiDisclosure :title="'记录详情 · ' + detail.record.title" open>
            <UiKeyValue :rows="detailRows" :raw="detail" />
          </UiDisclosure>
        </section>
        <section
          v-if="audit || auditAbsent"
          ref="auditPanel"
          class="result-readout"
          aria-label="运行审计"
          tabindex="-1"
        >
          <UiDisclosure v-if="audit" title="运行审计" open>
            <UiKeyValue
              :rows="[
                { label: '运行 ID', value: audit.runId, mono: true },
                { label: '运行状态', value: audit.state },
                { label: '分析器', value: audit.analyzerName + ' · ' + audit.pluginVersion },
                {
                  label: '目标',
                  value: audit.target.label || audit.target.id || audit.target.kind,
                },
                { label: '输入数', value: audit.inputCount },
                { label: '记录数', value: audit.recordCount },
                { label: '告警数', value: audit.warningCount },
                { label: '补零字节数', value: audit.syntheticBytes },
              ]"
              :raw="audit"
              raw-label="完整运行审计（JSON）"
            />
            <UiDisclosure title="输入文件与告警">
              <UiKeyValue
                :rows="audit.inputs.map((x) => ({ label: x.path, value: x.size + ' B' }))"
                :raw="audit.warnings"
                raw-label="原始告警"
              />
            </UiDisclosure>
            <UiDisclosure title="运行选项与画像事实">
              <UiKeyValue
                :rows="[
                  { label: '运行选项', value: display(audit.options) },
                  { label: '输入画像事实', value: display(audit.profile) },
                ]"
              />
            </UiDisclosure>
          </UiDisclosure>
          <UiCallout v-if="auditAbsent"
            >此运行没有可用的审计。若任务已重跑，请刷新结果树。</UiCallout
          >
        </section>
      </div>
      <p v-else class="muted">选择一个记录类型，查看记录和运行审计。</p>
    </div>
  </section>
</template>

<style scoped>
.analysis-results {
  display: grid;
  gap: 8px;
}
.result-grid {
  display: grid;
  grid-template-columns: minmax(185px, 26%) minmax(0, 1fr);
  gap: 16px;
}
.result-tree {
  border-right: 1px solid var(--line);
  padding-right: 8px;
  overflow-wrap: anywhere;
}
.result-tree ul {
  list-style: none;
  display: grid;
  gap: 4px;
  padding: 4px 0;
  margin: 0;
}
.result-tree button {
  text-align: left;
  white-space: normal;
}
.run-target {
  margin: 0 0 4px;
}
.result-content {
  display: grid;
  gap: 8px;
  min-width: 0;
  align-content: start;
}
.result-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.result-readout {
  scroll-margin-top: 40px;
  min-width: 0;
}
.result-toolbar label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  white-space: nowrap;
}
.result-toolbar .input {
  width: auto;
  max-width: 12em;
  min-width: 0;
}
@media (max-width: 850px) {
  .result-grid {
    grid-template-columns: 1fr;
  }
  .result-tree {
    border: 0;
  }
}
</style>
