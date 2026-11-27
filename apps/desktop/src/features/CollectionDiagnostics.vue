<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  wiWorkerSourceHasIssue as hasIssue,
  wiWorkerStageLabels,
  type WiWorkerDiagnostics,
} from '../../../../packages/contracts/src/wininspect-worker';

const props = defineProps<{ diagnostics: WiWorkerDiagnostics }>();
type Source = WiWorkerDiagnostics['sources'][number];
const states: Record<Source['status'], string> = {
  ok: '已读取',
  empty: '可读，无符合条件的记录',
  'access-denied': '访问被拒绝',
  'channel-missing': '通道不存在或未启用',
  truncated: '读取不完整',
  'parse-failed': '解析失败',
  unsupported: '未确认或不适用',
  error: '读取错误',
};
const issues = computed(() => props.diagnostics.sources.filter(hasIssue));
const onlyIssues = ref(true);
const visible = computed(() =>
  onlyIssues.value && issues.value.length ? issues.value : props.diagnostics.sources,
);
</script>

<template>
  <details class="sources">
    <summary>
      逐源诊断 · {{ diagnostics.sources.length }} 个结果 / {{ issues.length }} 项受限
    </summary>
    <label v-if="issues.length && issues.length < diagnostics.sources.length" class="source-filter">
      <input type="checkbox" v-model="onlyIssues" /> 仅看受限项
    </label>
    <p v-if="!visible.length" class="muted">旁车未提供源记录。</p>
    <ul v-else class="source-list" aria-label="逐源诊断结果">
      <li v-for="(row, index) in visible" :key="index">
        <div class="source-title">
          <strong>{{ wiWorkerStageLabels[row.stage] }} · {{ row.label }}</strong>
          <span :class="{ 'source-issue': hasIssue(row) }">{{ states[row.status] }}</span>
        </div>
        <div class="source-meta muted">
          <code>{{ row.sourceId }}</code>
          <span v-if="row.recordCount !== undefined">观测记录 {{ row.recordCount }}</span>
          <span v-if="row.truncated">已截断</span>
          <span v-if="row.code"
            >错误或原因码 <code>{{ row.code }}</code></span
          >
        </div>
        <p v-if="row.detail" class="source-reason">{{ row.detail }}</p>
      </li>
    </ul>
  </details>
</template>

<style scoped>
.sources {
  margin: 12px 0 0;
  border-block: 1px solid var(--line);
  padding: 8px 0;
}
.sources summary {
  cursor: pointer;
  font-weight: 600;
}
.source-filter {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
.source-list {
  max-height: 350px;
  overflow: auto;
  padding: 0;
  margin: 8px 0 0;
  list-style: none;
}
.source-list li {
  padding: 8px 4px;
  border-top: 1px solid var(--line);
}
.source-title,
.source-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}
.source-issue {
  color: var(--text);
  font-weight: 600;
}
.source-reason {
  margin: 4px 0 0;
  white-space: pre-wrap;
}
</style>
