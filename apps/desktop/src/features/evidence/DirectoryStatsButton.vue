<script setup lang="ts">
import { onScopeDispose, ref } from 'vue';
import { directoryStatsLimit, type DirStats } from '@contracts';
import { invoke } from '../../lib/bridge';
import { formatBytesDisplay, formatExactBytes } from '../../lib/format';
import UiCallout from '../../ui/UiCallout.vue';
import UiDataTable from '../../ui/UiDataTable.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import { forensicsView } from './forensics-view';

const props = defineProps<{ evidenceId: string; path: string; disabled?: boolean }>();
const dialog = ref<HTMLDialogElement>();
const result = ref<DirStats>();
const error = ref('');
const loading = ref(false);
const view = forensicsView();
onScopeDispose(view.close);
async function open() {
  const current = view.begin();
  result.value = undefined;
  error.value = '';
  loading.value = true;
  dialog.value?.showModal();
  try {
    const value = await invoke<DirStats>({
      operation: 'files.dirStats',
      evidenceId: props.evidenceId,
      path: props.path,
    });
    if (current()) result.value = value;
  } catch (reason) {
    if (current()) error.value = String(reason);
  } finally {
    if (current()) loading.value = false;
  }
}
</script>

<template>
  <button class="button small" :disabled="disabled" @click="open">目录统计</button>
  <dialog
    ref="dialog"
    class="stats-dialog"
    aria-labelledby="dir-stats-title"
    @cancel="view.begin()"
  >
    <header>
      <h2 id="dir-stats-title">目录统计</h2>
      <button
        class="button small"
        autofocus
        @click="
          view.begin();
          dialog?.close();
        "
      >
        关闭
      </button>
    </header>
    <p v-if="loading" role="status">正在遍历目录…</p>
    <UiCallout v-if="error" tone="error" role="alert">{{ error }}</UiCallout>
    <template v-if="result">
      <p class="mono">{{ result.path }}</p>
      <UiCallout v-if="result.truncated" tone="warn" role="status">
        统计已截断：上游最多遍历
        {{ directoryStatsLimit.toLocaleString('en-US') }} 项。以下只汇总已遍历的子集。
      </UiCallout>
      <UiKeyValue
        :rows="[
          { label: '文件数', value: result.fileCount, mono: true },
          { label: '子目录数', value: result.dirCount, mono: true },
          {
            label: '总字节',
            value:
              formatExactBytes(result.totalBytes) + ' · ' + formatBytesDisplay(result.totalBytes),
            mono: true,
          },
        ]"
      />
      <h3>扩展名分布（原生最多返回 12 类）</h3>
      <UiDataTable
        :columns="[
          { key: 'ext', label: '扩展名' },
          { key: 'count', label: '文件数' },
          { key: 'bytes', label: '字节' },
        ]"
        max-height="40vh"
      >
        <tr v-for="row in result.extensions" :key="row.extension">
          <td>{{ row.extension }}</td>
          <td class="mono">{{ row.count }}</td>
          <td class="mono">{{ formatExactBytes(row.bytes) }}</td>
        </tr>
      </UiDataTable>
    </template>
  </dialog>
</template>

<style scoped>
.stats-dialog {
  width: min(620px, 92vw);
  max-height: 85vh;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--pane-2);
  color: var(--text);
}
.stats-dialog::backdrop {
  background: rgb(0 0 0 / 50%);
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
h2 {
  margin: 0;
}
</style>
