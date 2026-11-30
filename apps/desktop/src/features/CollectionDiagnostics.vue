<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  wiWorkerSourceHasIssue as hasIssue,
  wiWorkerStageLabels,
  type WiWorkerDiagnostics,
} from '../../../../packages/contracts/src/wininspect-worker';

import {
  collectionDetailPage,
  filterCollectionSources,
  type DiagnosticStageFilter,
  type DiagnosticStatusFilter,
} from './collection-diagnostics';

const props = defineProps<{ diagnostics: WiWorkerDiagnostics }>();
type Source = WiWorkerDiagnostics['sources'][number];
const states: Record<Source['status'], string> = {
  ok: '已读取',
  empty: '可读，无记录',
  'access-denied': '访问被拒绝',
  'channel-missing': '通道不存在或未启用',
  truncated: '读取不完整',
  'parse-failed': '解析失败',
  unsupported: '未确认或不适用',
  error: '读取错误',
};
const sources = computed(() => props.diagnostics.sources);
const issueCount = computed(() =>
  sources.value.reduce((count, row) => count + Number(hasIssue(row)), 0),
);
const stages = computed(() => new Set(sources.value.map((row) => row.stage)));
const stage = ref<DiagnosticStageFilter>('all');
const status = ref<DiagnosticStatusFilter>();
const page = ref(0);
const opened = ref(false);
const list = ref<HTMLUListElement | null>(null);
const selectedStatus = computed(() => status.value ?? (issueCount.value ? 'issues' : 'all'));
const matches = computed(() =>
  filterCollectionSources(sources.value, stage.value, selectedStatus.value),
);
const visible = computed(() => collectionDetailPage(matches.value, page.value));

watch([stage, status], () => {
  page.value = 0;
});
watch(
  [stage, status, page],
  () => {
    if (list.value) list.value.scrollTop = 0;
  },
  { flush: 'post' },
);

function onToggle(event: Event) {
  opened.value = (event.currentTarget as HTMLDetailsElement).open;
}
</script>

<template>
  <details class="sources" @toggle="onToggle">
    <summary>逐源诊断 · {{ sources.length }} 个结果 / {{ issueCount }} 项受限</summary>
    <template v-if="opened">
      <div class="source-controls" v-if="sources.length">
        <label>
          阶段
          <select class="input" v-model="stage" aria-label="诊断阶段">
            <option value="all">全部阶段</option>
            <option v-for="key in stages" :key="key" :value="key">
              {{ wiWorkerStageLabels[key] }}
            </option>
          </select>
        </label>
        <label>
          状态
          <select
            class="input"
            :value="selectedStatus"
            @change="status = ($event.target as HTMLSelectElement).value as DiagnosticStatusFilter"
            aria-label="诊断状态"
          >
            <option value="issues">仅看受限项</option>
            <option value="all">全部状态</option>
            <option v-for="(label, key) in states" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <span class="muted" role="status">{{ matches.length }} 项</span>
      </div>
      <p v-if="!sources.length" class="muted">旁车未提供源记录。</p>
      <p v-else-if="!matches.length" class="muted">没有符合筛选条件的源记录。</p>
      <nav v-if="visible.pageCount > 1" class="source-controls" aria-label="诊断结果分页">
        <button
          class="button small"
          :disabled="visible.index === 0"
          @click="page = visible.index - 1"
        >
          上一页诊断
        </button>
        <span class="muted">第 {{ visible.index + 1 }} / {{ visible.pageCount }} 页</span>
        <button
          class="button small"
          :disabled="visible.index === visible.pageCount - 1"
          @click="page = visible.index + 1"
        >
          下一页诊断
        </button>
      </nav>
      <ul v-if="matches.length" ref="list" class="source-list" aria-label="逐源诊断结果">
        <li v-for="(row, index) in visible.rows" :key="index">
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
    </template>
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
.source-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 8px;
}
.source-controls label {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.source-controls select {
  max-width: 100%;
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
  overflow-wrap: anywhere;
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
