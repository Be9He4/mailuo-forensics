<script setup lang="ts">
import { ref, onBeforeUnmount, shallowRef } from 'vue';
import type { ExportSection, ExportHistoryRow, HistoryPage } from '@contracts';
import { invoke } from '../../lib/bridge';

const props = defineProps<{
  evidenceId: string;
  id: string;
  file?: boolean;
  directory?: boolean;
}>();
const tabs: Record<ExportSection, string> = { items: '文件', directories: '目录', issues: '问题' };
const detail = shallowRef<unknown>();
const rows = shallowRef<HistoryPage<ExportHistoryRow>>();
const section = ref<ExportSection>('items');
const busy = ref(false);
const error = ref('');
let epoch = 0;
function clear() {
  epoch++;
  detail.value = rows.value = undefined;
  busy.value = false;
  error.value = '';
}
onBeforeUnmount(clear);
async function load(key: ExportSection = 'items', page = 0) {
  const version = ++epoch;
  const { evidenceId, id } = props;
  error.value = '';
  busy.value = true;
  try {
    if (!detail.value) {
      const value = props.file
        ? await invoke({ operation: 'files.operationDetail', evidenceId, id })
        : await invoke({ operation: 'evidence.operationDetail', evidenceId, id });
      if (version !== epoch) return;
      detail.value = value;
    }
    if (props.directory) {
      const data = await invoke({
        operation: 'exports.items',
        evidenceId,
        id,
        section: key,
        page,
        pageSize: 100,
      });
      if (version === epoch) {
        section.value = key;
        rows.value = data;
      }
    }
  } catch (reason) {
    if (version === epoch) error.value = String(reason);
  } finally {
    if (version === epoch) busy.value = false;
  }
}
function toggle(e: Event) {
  if ((e.target as HTMLDetailsElement).open) void load();
  else clear();
}
</script>
<template>
  <details @toggle="toggle">
    <summary>{{ file ? '当次来源与原始记录' : '整次记录与清单' }}</summary>
    <p v-if="error" role="alert" class="inline-error">{{ error }}</p>
    <p v-if="busy" role="status">正在读取操作记录…</p>
    <template v-if="directory && detail">
      <div class="history-toolbar">
        <button
          v-for="(name, key) in tabs"
          :key="key"
          class="button small"
          :aria-pressed="key === section"
          :disabled="busy"
          @click="load(key)"
        >
          {{ name }}
        </button>
        <template v-if="rows">
          <span>共 {{ rows.total }} 条 · 第 {{ rows.page + 1 }} 页</span>
          <button
            class="button small"
            :disabled="busy || !rows.page"
            @click="load(section, rows.page - 1)"
          >
            上一页明细
          </button>
          <button
            class="button small"
            :disabled="busy || (rows.page + 1) * rows.pageSize >= rows.total"
            @click="load(section, rows.page + 1)"
          >
            下一页明细
          </button>
        </template>
      </div>
      <pre v-if="rows" class="mono">{{ JSON.stringify(rows.items, null, 2) }}</pre>
    </template>
    <pre v-if="detail" class="mono">{{ JSON.stringify(detail, null, 2) }}</pre>
  </details>
</template>
<style scoped>
pre {
  max-height: 22rem;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.history-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
button[aria-pressed='true'] {
  background: var(--accent);
  color: var(--bg);
}
</style>
