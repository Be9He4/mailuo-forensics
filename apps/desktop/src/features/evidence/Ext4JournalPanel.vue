<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue';
import type { Ext4Journal, Ext4JournalBlocks } from '@contracts';
import { invoke } from '../../lib/bridge';
import UiCallout from '../../ui/UiCallout.vue';
import UiDataTable from '../../ui/UiDataTable.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import { forensicsView } from './forensics-view';

const props = defineProps<{ evidenceId: string; path: string }>();
const journal = ref<Ext4Journal>();
const blocks = ref<Ext4JournalBlocks>();
const stack = ref<(string | undefined)[]>([undefined]);
const error = ref('');
const loading = ref(false);
const view = forensicsView();
onScopeDispose(view.close);
const base = () => ({ evidenceId: props.evidenceId, path: props.path });
const sequences = computed(() => {
  const grouped = new Map<string, number>();
  for (const block of journal.value?.blocks ?? [])
    grouped.set(block.sequence, (grouped.get(block.sequence) ?? 0) + 1);
  return [...grouped].map(([sequence, count]) => ({ sequence, count }));
});
const warnings = computed(() => [
  ...new Set([...(journal.value?.warnings ?? []), ...(blocks.value?.warnings ?? [])]),
]);
async function load(nextStack = [undefined] as (string | undefined)[], summary = false) {
  const current = view.begin();
  loading.value = true;
  error.value = '';
  try {
    if (summary) {
      const value = await invoke<Ext4Journal>({ operation: 'files.ext4Journal', ...base() });
      if (!current()) return;
      journal.value = value;
    }
    const cursor = nextStack.at(-1);
    const value = await invoke<Ext4JournalBlocks>({
      operation: 'files.ext4JournalBlocks',
      ...base(),
      pageSize: 25,
      ...(cursor ? { cursor } : {}),
    });
    if (current()) {
      blocks.value = value;
      stack.value = nextStack;
    }
  } catch (reason) {
    if (current()) error.value = String(reason);
  } finally {
    if (current()) loading.value = false;
  }
}
onMounted(() => load(undefined, true));
</script>

<template>
  <section class="journal-panel" aria-label="ext4 jbd2 日志">
    <header>
      <strong>ext4 jbd2 日志</strong>
      <button class="button small" :disabled="loading" @click="load(undefined, true)">
        重新读取
      </button>
    </header>
    <UiCallout v-if="error" tone="error" role="alert">{{ error }}</UiCallout>
    <p v-if="loading" role="status">正在读取原生日志…</p>
    <template v-if="journal">
      <UiCallout tone="warn">
        {{ journal.truncated || blocks?.truncated ? '原生报告已截断。' : '' }}
        固定引擎最多读取日志的 64 MiB，无法从返回值确认日志完整性。
      </UiCallout>
      <UiCallout v-for="warning in warnings" :key="warning" tone="warn">{{ warning }}</UiCallout>
      <div class="journal-summary">
        <UiKeyValue
          compact
          :rows="[
            { label: '日志块大小（字节）', value: journal.blockSize, mono: true },
            { label: '发现的提交事务', value: journal.transactions, mono: true },
            { label: '已解析块引用', value: String(journal.blocks.length), mono: true },
            { label: '撤销块', value: String(journal.revoked.length), mono: true },
          ]"
        />
        <details v-if="sequences.length">
          <summary>按块引用查看事务序列（{{ sequences.length }}）</summary>
          <UiDataTable
            :columns="[
              { key: 'sequence', label: '序列号' },
              { key: 'count', label: '块引用数' },
            ]"
            max-height="140px"
          >
            <tr v-for="row in sequences" :key="row.sequence">
              <td class="mono">{{ row.sequence }}</td>
              <td class="mono">{{ row.count }}</td>
            </tr>
          </UiDataTable>
        </details>
      </div>
    </template>
    <template v-if="blocks">
      <nav aria-label="日志块游标导航">
        <strong>历史块引用</strong>
        <button
          class="button small"
          :disabled="loading || stack.length === 1"
          @click="load(stack.slice(0, -1))"
        >
          上一页
        </button>
        <button
          class="button small"
          :disabled="loading || !blocks.nextCursor"
          @click="load([...stack, blocks.nextCursor ?? undefined])"
        >
          下一页
        </button>
      </nav>
      <UiDataTable
        :columns="[
          { key: 'sequence', label: '事务序列号' },
          { key: 'fs', label: '文件系统块号' },
          { key: 'off', label: '日志内偏移（字节）' },
        ]"
        max-height="240px"
      >
        <tr v-for="(row, index) in blocks.items" :key="index" class="mono">
          <td>{{ row.sequence }}</td>
          <td>{{ row.fsBlock }}</td>
          <td>{{ row.journalOffset }}</td>
        </tr>
      </UiDataTable>
      <p v-if="!blocks.items.length" class="muted">原生日志中未解析出历史块引用。</p>
    </template>
  </section>
</template>

<style scoped>
.journal-panel {
  display: grid;
  gap: 8px;
  padding: 10px 12px;
}
.journal-summary {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(230px, 1fr);
  align-items: start;
  gap: 12px;
}
.journal-summary :deep(.ui-kv-grid) {
  grid-template-columns: repeat(2, minmax(115px, max-content) minmax(45px, 1fr));
  margin-bottom: 0;
}
.journal-summary summary {
  cursor: pointer;
  margin-bottom: 5px;
}
header,
nav {
  display: flex;
  align-items: center;
  gap: 8px;
}
header strong,
nav strong {
  margin-right: auto;
}
</style>
