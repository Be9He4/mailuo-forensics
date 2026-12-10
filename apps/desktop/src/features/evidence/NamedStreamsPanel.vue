<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue';
import {
  streamExportReceiptSchema,
  streamPreviewLimit,
  type Streams,
  type StreamPreview,
  type StreamExportReceipt,
  type TaskRecord,
} from '@contracts';
import { invoke } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import { formatBytesDisplay, formatExactBytes } from '../../lib/format';
import SourceRefDetails from '../SourceRefDetails.vue';
import UiCallout from '../../ui/UiCallout.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import { forensicsView } from './forensics-view';

const props = defineProps<{ evidenceId: string; path: string; busy: boolean }>();
const store = useWorkspace();
const list = ref<Streams>();
const preview = ref<StreamPreview>();
const selected = ref<Streams[number]>();
const loading = ref(false);
const error = ref('');
const exportError = ref('');
const mode = ref<'text' | 'hex'>('text');
const page = ref(0);
const destination = ref('');
const task = ref<TaskRecord>();
const receipt = ref<StreamExportReceipt>();
const exporting = ref(false);
const view = forensicsView();
const exportView = forensicsView();
const base = () => ({ evidenceId: props.evidenceId, path: props.path });
onScopeDispose(() => {
  view.close();
  exportView.close();
});
onMounted(async () => {
  const current = view.begin();
  loading.value = true;
  try {
    const value = await invoke({ operation: 'files.streams', ...base() });
    if (current()) list.value = value.filter((item) => item.name !== '');
  } catch (reason) {
    if (current()) error.value = String(reason);
  } finally {
    if (current()) loading.value = false;
  }
});
async function select(stream: Streams[number]) {
  const current = view.begin();
  selected.value = stream;
  receipt.value = undefined;
  task.value = undefined;
  exportError.value = '';
  preview.value = undefined;
  loading.value = true;
  error.value = '';
  page.value = 0;
  mode.value = 'text';
  try {
    const value = await invoke({
      operation: 'files.streamPreview',
      ...base(),
      streamName: stream.name,
      maxBytes: streamPreviewLimit,
    });
    if (current()) preview.value = value;
  } catch (reason) {
    if (current()) error.value = String(reason);
  } finally {
    if (current()) loading.value = false;
  }
}
const pageLength = 1024;
const hex = computed(() => {
  const start = page.value * pageLength;
  return (
    preview.value?.data
      .slice(start * 2, (start + pageLength) * 2)
      .match(/.{1,32}/g)
      ?.map(
        (row, i) =>
          (start + i * 16).toString(16).padStart(8, '0') + '  ' + row.match(/../g)?.join(' '),
      )
      .join('\n') ?? ''
  );
});
const textPageLength = 4096;
const text = computed(
  () =>
    preview.value?.text.slice(page.value * textPageLength, (page.value + 1) * textPageLength) ?? '',
);
const next = computed(
  () =>
    (page.value + 1) * (mode.value === 'hex' ? pageLength : textPageLength) <
    (mode.value === 'hex' ? Number(preview.value?.bytesRead) : (preview.value?.text.length ?? 0)),
);
async function exportStream() {
  if (!selected.value || !destination.value || exporting.value || props.busy) return;
  const current = exportView.begin();
  exporting.value = true;
  receipt.value = undefined;
  exportError.value = '';
  task.value = undefined;
  try {
    let value = await invoke({
      operation: 'files.streamExport',
      ...base(),
      streamName: selected.value.name,
      destination: destination.value,
    });
    store.observeTask(value);
    while (current()) {
      task.value = value;
      if (value.state === 'succeeded') {
        receipt.value = streamExportReceiptSchema.parse(JSON.parse(value.result ?? 'null'));
        break;
      }
      if (value.state !== 'running' && value.state !== 'cancelling') {
        exportError.value = value.error ?? '导出未完成';
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (!current()) break;
      const next = await invoke({ operation: 'tasks.get', taskId: value.id });
      if (!next) throw new Error('导出任务已不存在');
      value = next;
      store.observeTask(value);
    }
  } catch (reason) {
    if (current()) exportError.value = String(reason);
  } finally {
    if (current()) exporting.value = false;
  }
}
</script>

<template>
  <section class="fs-forensics-panel" aria-label="命名数据流">
    <header><strong>命名数据流</strong></header>
    <UiCallout v-if="error" tone="error" role="alert">{{ error }}</UiCallout>
    <p v-if="list?.length === 0" class="muted">此文件没有命名数据流。</p>
    <ul v-if="list?.length" class="stream-list">
      <li v-for="stream in list" :key="stream.name">
        <button
          class="button small"
          :aria-pressed="selected?.name === stream.name"
          :disabled="exporting"
          @click="select(stream)"
        >
          <span>{{ stream.name }}</span>
          <small
            >{{ formatExactBytes(stream.size) }} · {{ stream.resident ? '驻留' : '非驻留' }}</small
          >
        </button>
      </li>
    </ul>
    <p v-if="loading" role="status">正在读取数据流…</p>
    <template v-if="preview && selected">
      <UiCallout v-if="BigInt(selected.size) > BigInt(preview.bytesRead)" tone="warn">
        预览不完整：已读 {{ formatExactBytes(preview.bytesRead) }}，上限
        {{ formatBytesDisplay(preview.maxBytes) }}。
      </UiCallout>
      <UiCallout v-else-if="preview.reachedLimit" tone="info">预览达到 1 MiB 上限。</UiCallout>
      <UiCallout v-if="preview.utf8Replaced && mode === 'text'" tone="warn">
        文本含无效 UTF-8，已替换；切换十六进制查看原始字节。
      </UiCallout>
      <div class="segmented" role="group" aria-label="数据流预览格式">
        <button
          v-for="format in ['text', 'hex'] as const"
          :key="format"
          :class="{ active: mode === format }"
          :aria-pressed="mode === format"
          @click="
            mode = format;
            page = 0;
          "
        >
          {{ format === 'text' ? '流文本' : '流十六进制' }}
        </button>
      </div>
      <pre aria-label="数据流预览">{{ (mode === 'hex' ? hex : text) || '（零字节）' }}</pre>
      <nav aria-label="数据流预览分页">
        <button class="button small" :disabled="page === 0" @click="page--">上一页</button>
        <span class="muted">第 {{ page + 1 }} 页</span>
        <button class="button small" :disabled="!next" @click="page++">下一页</button>
      </nav>
    </template>
    <form v-if="selected" @submit.prevent="exportStream">
      <label for="stream-output-path">数据流导出目标</label>
      <div class="stream-output">
        <input
          id="stream-output-path"
          v-model="destination"
          class="input mono"
          placeholder="新文件的绝对路径"
          required
          :disabled="exporting"
        />
        <button class="button small" :disabled="busy || exporting || !destination">
          导出数据流
        </button>
      </div>
    </form>
    <p v-if="exporting" role="status">正在导出并独立核验{{ task ? '…' : '，等待任务登记…' }}</p>
    <UiCallout v-if="exportError" tone="error" role="alert">{{ exportError }}</UiCallout>
    <UiCallout v-if="receipt" class="stream-receipt" tone="ok" role="status">
      数据流已导出
      <UiKeyValue
        :rows="[
          { label: '文件', value: receipt.destination },
          { label: '写入字节', value: formatExactBytes(receipt.bytes) },
          { label: '独立 SHA-256', value: receipt.sha256, mono: true },
          { label: '核验时间', value: receipt.verifiedAt, mono: true },
        ]"
      />
    </UiCallout>
    <SourceRefDetails v-if="preview" :source="preview.sourceRef" />
  </section>
</template>

<style scoped>
.fs-forensics-panel {
  display: grid;
  gap: 10px;
  padding: 12px;
}
.stream-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
}
.stream-list button {
  width: 100%;
  display: flex;
  justify-content: space-between;
  gap: 10px;
  overflow-wrap: anywhere;
}
.stream-list button[aria-pressed='true'] {
  border-color: var(--accent);
}
pre {
  margin: 0;
  max-height: 240px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding: 10px;
  background: var(--bg);
  border: 1px solid var(--line);
}
nav,
.stream-output {
  display: flex;
  align-items: center;
  gap: 8px;
}
.stream-receipt :deep(.ui-kv-grid) {
  grid-template-columns: max-content minmax(0, 1fr);
  margin: 6px 0 0;
}
.stream-output .input {
  min-width: 0;
  flex: 1;
}
</style>
