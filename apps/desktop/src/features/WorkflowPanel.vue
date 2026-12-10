<script setup lang="ts">
import UiOperationError from '../ui/UiOperationError.vue';
import { computed, onMounted, onScopeDispose, ref, shallowRef } from 'vue';
import { GitBranch, Play, X } from '@lucide/vue';
import {
  workflowLabels,
  type AcquisitionRecord,
  type EvidenceRecord,
  type WorkflowInput,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowTemplate,
} from '@contracts';
import { formatDisplayTime } from '../lib/format';
import { activityRefresh } from '../lib/activity-refresh';
import { bridge, onEvent, invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import UiDialog from '../ui/UiDialog.vue';

const props = defineProps<{
  caseId: string;
  evidence?: EvidenceRecord[];
  reports?: AcquisitionRecord[];
  disabled?: boolean;
  compact?: boolean;
}>();
const store = useWorkspace();
const runs = shallowRef<WorkflowRun[]>([]);
const template = ref<WorkflowTemplate>('triage');
const evidenceId = ref(''),
  reportId = ref('');
const chosenEvidence = computed(
  () => props.evidence?.find((x) => x.id === evidenceId.value)?.id ?? props.evidence?.[0]?.id ?? '',
);
const chosenReport = computed(
  () => props.reports?.find((x) => x.id === reportId.value)?.id ?? props.reports?.[0]?.id ?? '',
);
const selection = ref('');
const detail = computed(() => runs.value.find((run) => run.id === selection.value));
const shown = computed(() => runs.value.slice(0, props.compact ? 5 : 8));
const confirmCancel = ref(false);
const starting = ref(false),
  cancelling = ref(false),
  error = ref<unknown>('');
const key = ref(''),
  keyword = ref(''),
  preset = ref<3 | 4>(4);
const stateLabel: Record<WorkflowStep['state'], string> = {
  queued: '等待',
  running: '运行中',
  succeeded: '成功',
  partial: '部分完成',
  failed: '失败',
  skipped: '已跳过',
  cancelled: '已取消',
};
const artifactLabels: Record<string, string> = {
  evidence: '检材',
  platform: '平台识别',
  index: '文件索引',
  'source-sha256': '源文件 SHA-256',
  timeline: '时间线',
  'wi-report': '原始采集报告',
  'wi-analysis': '离线研判',
  correlation: '跨来源关联',
  'report-draft': '调查草稿',
  'wechat-candidates': '数据库候选',
  'wechat-copy': '分析副本',
  'wechat-statistics': '微信记录统计',
  'investigation-item': '调查篮引用',
};
const explanations = {
  triage: '只读打开 → 识别平台 → 建立索引 → 源文件校验 → NTFS 时间线',
  'windows-report': '核验本案报告 → 离线研判 → 跨检材关联 → 调查草稿',
  wechat: '枚举候选 → 解密副本 → 统计记录 → 关键词命中入篮',
};
const canStart = computed(
  () =>
    !props.disabled &&
    !starting.value &&
    Boolean(template.value === 'windows-report' ? chosenReport.value : chosenEvidence.value) &&
    (template.value !== 'wechat' || !key.value || /^[a-f\d]{64}$/i.test(key.value)),
);

let disposed = false;
async function refresh() {
  if (disposed || !props.caseId) return;
  try {
    const found = await invoke({ operation: 'workflow.list', caseId: props.caseId });
    if (!disposed) runs.value = found;
  } catch (e) {
    if (!disposed) error.value = e;
  }
}
const updates = activityRefresh(
  refresh,
  () => !bridge.onEvent && runs.value.some((run) => run.state === 'running'),
);
const unsubscribe = onEvent((kind) => {
  if (kind === 'workflow.updated') updates.invalidate();
});
onMounted(updates.invalidate);
onScopeDispose(() => {
  disposed = true;
  updates.stop();
  unsubscribe();
  key.value = '';
});

async function start() {
  if (!canStart.value) return;
  starting.value = true;
  error.value = '';
  const secret = key.value;
  key.value = '';
  const input: WorkflowInput =
    template.value === 'windows-report'
      ? { template: template.value, reportId: chosenReport.value }
      : template.value === 'triage'
        ? { template: template.value, evidenceId: chosenEvidence.value }
        : {
            template: template.value,
            evidenceId: chosenEvidence.value,
            keyword: keyword.value.trim() || undefined,
            key: secret ? { kind: 'raw', value: secret, preset: preset.value } : undefined,
          };
  try {
    const result = await invoke({
      operation: 'workflow.start',
      caseId: props.caseId,
      input,
    });
    store.observeTask(result.task);
    confirmCancel.value = false;
    selection.value = result.runId;
    updates.invalidate();
  } catch (e) {
    error.value = e;
  } finally {
    starting.value = false;
  }
}
async function cancel() {
  if (cancelling.value || !detail.value) return;
  cancelling.value = true;
  try {
    const task = await invoke({
      operation: 'tasks.cancel',
      taskId: detail.value.taskId,
    });
    store.observeTask(task);
    updates.invalidate();
  } catch (e) {
    error.value = e;
  } finally {
    cancelling.value = false;
  }
}
</script>

<template>
  <section
    v-if="!compact || shown.length || error"
    :class="['workflow', !compact && 'panel']"
    aria-label="自动工作流"
  >
    <header class="workflow-title">
      <GitBranch :size="17" />
      <h2>{{ compact ? '工作流历史' : '自动工作流' }}</h2>
    </header>
    <form v-if="!compact" class="workflow-form" @submit.prevent="start">
      <label
        >模板<select class="input" aria-label="模板" v-model="template" @change="key = ''">
          <option v-for="(label, id) in workflowLabels" :key="id" :value="id">{{ label }}</option>
        </select></label
      >
      <label v-if="template === 'windows-report'"
        >已导入报告
        <select
          class="input"
          aria-label="已导入报告"
          :value="chosenReport"
          @change="reportId = ($event.target as HTMLSelectElement).value"
        >
          <option v-if="!chosenReport" value="">本案没有已导入报告</option>
          <option v-for="report in reports" :key="report.id" :value="report.id">
            {{ report.sourceName || report.hostname || report.id }}
          </option>
        </select>
      </label>
      <label v-else
        >检材
        <select
          class="input"
          aria-label="检材"
          :value="chosenEvidence"
          @change="evidenceId = ($event.target as HTMLSelectElement).value"
        >
          <option v-if="!chosenEvidence" value="">请先登记检材</option>
          <option v-for="item in evidence" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
      </label>
      <template v-if="template === 'wechat'">
        <label
          >数据库密钥（可选）<input
            class="input"
            v-model="key"
            type="password"
            autocomplete="off"
            maxlength="64"
            placeholder="64 位十六进制"
        /></label>
        <label
          >兼容预设<select class="input" v-model="preset">
            <option :value="4">SQLCipher 4</option>
            <option :value="3">SQLCipher 3</option>
          </select></label
        >
        <label
          >入篮关键词<input
            class="input"
            v-model="keyword"
            maxlength="256"
            placeholder="留空则不自动入篮"
        /></label>
      </template>
      <button class="button primary" :disabled="!canStart"><Play :size="14" />启动工作流</button>
      <small>{{ explanations[template] }}</small>
    </form>
    <UiOperationError v-if="error" :cause="error" />
    <div v-if="shown.length" class="workflow-runs">
      <button
        v-for="run in shown"
        :key="run.id"
        class="workflow-run"
        @click="
          confirmCancel = false;
          selection = run.id;
        "
      >
        <span
          ><b>{{ workflowLabels[run.template] }}</b
          ><small>{{ formatDisplayTime(run.createdAt) }}</small></span
        >
        <span :data-state="run.state"
          >{{ stateLabel[run.state] }} · {{ run.steps.filter((step) => step.finishedAt).length }}/{{
            run.steps.length
          }}</span
        >
      </button>
    </div>
    <UiDialog v-if="detail" class="workflow-drawer" title="工作流步骤" @dismiss="selection = ''">
      <template #description
        >{{ workflowLabels[detail.template] }} · {{ stateLabel[detail.state] }}</template
      >
      <div class="workflow-steps">
        <ol>
          <li v-for="step in detail.steps" :key="step.id">
            <div class="workflow-step-title">
              <strong>{{ step.label }}</strong
              ><span :data-state="step.state">{{ stateLabel[step.state] }}</span>
            </div>
            <small>前置条件：{{ step.prerequisite }}</small>
            <small v-if="step.dependsOn.length"
              >依赖：{{
                step.dependsOn
                  .map((id) => detail?.steps.find((s) => s.id === id)?.label ?? id)
                  .join('、')
              }}</small
            >
            <p v-if="step.reason">{{ step.reason }}</p>
            <details v-if="step.artifacts.length">
              <summary>产物 · {{ step.artifacts.length }}</summary>
              <small v-for="item in step.artifacts" :key="item.kind + item.ref"
                >{{ artifactLabels[item.kind] ?? '其他产物' }}：{{ item.ref }}</small
              >
            </details>
          </li>
        </ol>
      </div>
      <div class="modal-actions">
        <button
          v-if="detail.state === 'running'"
          class="button danger"
          :disabled="cancelling"
          @click="confirmCancel = true"
        >
          <X :size="14" />取消工作流
        </button>
        <button class="button" @click="selection = ''">关闭</button>
      </div>
      <UiDialog
        v-if="confirmCancel && detail.state === 'running'"
        title="停止本次工作流？"
        danger
        confirm-label="确认取消"
        @dismiss="confirmCancel = false"
        @confirm="
          confirmCancel = false;
          cancel();
        "
      >
        <template #description>已完成的步骤保留，后续步骤不再执行。</template>
      </UiDialog>
    </UiDialog>
  </section>
</template>

<style scoped>
.workflow {
  display: grid;
  gap: 9px;
  min-width: 0;
  padding: 12px;
  overflow-wrap: anywhere;
}
.workflow-title,
.workflow-step-title {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.workflow-title h2 {
  margin: 0;
  font-size: 16px;
}
.workflow-form {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(auto-fit, minmax(min(163px, 100%), 1fr));
  align-items: end;
}
.workflow-form input,
.workflow-form select {
  display: block;
  width: 100%;
  min-width: 0;
}
.workflow-form small {
  grid-column: 1/-1;
}
.workflow-runs {
  display: grid;
}
.workflow-run {
  color: inherit;
  background: none;
  border: 0;
  border-top: 1px solid var(--border);
  text-align: left;
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 2px;
  cursor: pointer;
}
.workflow-run:hover {
  color: var(--accent);
}
small {
  color: var(--muted);
  display: block;
}
.workflow-drawer {
  position: fixed;
  inset: 0 0 0 auto;
  margin: 0;
  width: min(520px, 100vw);
  max-width: 100vw;
  height: 100dvh;
  max-height: 100dvh;
  border-radius: 0;
}
.workflow-steps {
  max-height: 52vh;
  overflow: auto;
}
.workflow-steps ol {
  margin: 0;
  padding-left: 24px;
}
.workflow-steps li {
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
  overflow-wrap: anywhere;
}
.workflow-step-title {
  justify-content: space-between;
}
[data-state='succeeded'] {
  color: var(--ok);
}
[data-state='failed'] {
  color: var(--error);
}
[data-state='partial'] {
  color: var(--warning, var(--accent));
}
</style>
