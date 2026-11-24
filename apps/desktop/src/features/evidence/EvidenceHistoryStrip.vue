<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import type {
  EvidenceOperationPage,
  FileOperationPage,
} from '../../../../../packages/contracts/src/index';
import { invoke } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import FileModifiedTime from '../FileModifiedTime.vue';

const props = defineProps<{
  evidenceId: string;
  activeDockTab: string;
  evidenceHistoryRequested: number;
  fileHistoryRequested: number;
}>();

const emit = defineEmits<{
  activateTab: [tab: 'evidence-history' | 'file-history'];
  error: [message: string];
}>();

const store = useWorkspace();
const evidenceHistory = ref<EvidenceOperationPage | null>(null);
const evidenceHistoryPage = ref(0);
const evidenceHistoryOpen = ref(false);
const history = ref<FileOperationPage | null>(null);
const historyPage = ref(0);
const fileHistoryOpen = ref(false);

let evidenceGeneration = 0;
let historyGeneration = 0;

async function loadEvidenceHistory() {
  const id = props.evidenceId;
  const current = ++evidenceGeneration;
  if (!id) {
    evidenceHistory.value = null;
    return;
  }
  const result = await store.run<EvidenceOperationPage>({
    operation: 'evidence.operations',
    evidenceId: id,
    page: evidenceHistoryPage.value,
    pageSize: 10,
  });
  if (current === evidenceGeneration && id === props.evidenceId && result)
    evidenceHistory.value = result;
}

async function loadHistory() {
  const current = ++historyGeneration;
  const id = props.evidenceId;
  if (!id) {
    history.value = null;
    return;
  }
  try {
    const result = await invoke<FileOperationPage>({
      operation: 'files.operations',
      caseId: store.activeCaseId,
      evidenceId: id,
      page: historyPage.value,
      pageSize: 10,
    });
    if (current === historyGeneration && id === props.evidenceId) history.value = result;
  } catch (reason) {
    if (current === historyGeneration) emit('error', String(reason));
  }
}

const copied = ref('');
let copyAttempt = 0;
let copyTimer: ReturnType<typeof setTimeout> | undefined;
function resetCopyFeedback() {
  copyAttempt++;
  clearTimeout(copyTimer);
  copied.value = '';
}
async function copyText(key: string, value: string) {
  resetCopyFeedback();
  const attempt = copyAttempt;
  try {
    await navigator.clipboard.writeText(value);
    if (attempt !== copyAttempt) return;
    copied.value = key;
    copyTimer = setTimeout(() => (copied.value = ''), 2000);
  } catch (reason) {
    if (attempt === copyAttempt) emit('error', String(reason));
  }
}

function onEvidenceHistoryToggle(event: Event) {
  const details = event.target as HTMLDetailsElement;
  evidenceHistoryOpen.value = details.open;
  if (details.open) {
    emit('activateTab', 'evidence-history');
    void loadEvidenceHistory();
  }
}

function onFileHistoryToggle(event: Event) {
  const details = event.target as HTMLDetailsElement;
  fileHistoryOpen.value = details.open;
  if (details.open) {
    emit('activateTab', 'file-history');
    void loadHistory();
  }
}

watch(
  () => props.evidenceId,
  () => {
    resetCopyFeedback();
    evidenceGeneration++;
    evidenceHistory.value = null;
    evidenceHistoryPage.value = 0;
    evidenceHistoryOpen.value = false;
    history.value = null;
    historyPage.value = 0;
    fileHistoryOpen.value = false;
    void loadHistory();
  },
  { immediate: true },
);

watch(
  () => props.evidenceHistoryRequested,
  () => {
    evidenceHistoryOpen.value = true;
    void loadEvidenceHistory();
  },
);

watch(
  () => props.fileHistoryRequested,
  () => {
    fileHistoryOpen.value = true;
    void loadHistory();
  },
);

watch(
  () => store.workspace?.tasks.map((task) => `${task.id}:${task.state}`).join(','),
  () => {
    if (props.evidenceId) void loadHistory();
  },
);

onBeforeUnmount(() => {
  resetCopyFeedback();
  evidenceGeneration++;
  historyGeneration++;
});
</script>

<template>
  <div class="dock-history-strip">
    <details
      class="native-details"
      :open="activeDockTab === 'evidence-history' && evidenceHistoryOpen"
      @toggle="onEvidenceHistoryToggle"
    >
      <summary>目录与检材操作记录</summary>
      <div class="history-toolbar">
        <button class="button small" @click="loadEvidenceHistory">刷新检材记录</button>
        <button
          class="button small"
          :disabled="!evidenceHistoryPage"
          @click="
            evidenceHistoryPage--;
            loadEvidenceHistory();
          "
        >
          上一页检材记录
        </button>
        <button
          class="button small"
          :disabled="!evidenceHistory || (evidenceHistoryPage + 1) * 10 >= evidenceHistory.total"
          @click="
            evidenceHistoryPage++;
            loadEvidenceHistory();
          "
        >
          下一页检材记录
        </button>
      </div>
      <div v-for="record in evidenceHistory?.items" :key="record.id" class="source-note">
        <template v-if="record.mode === 'directory-export'">
          <strong
            >目录导出 · {{ record.result.state }} · {{ record.result.succeeded }}/{{
              record.result.total
            }}
            文件</strong
          >
          <p>{{ record.finishedAt }}</p>
          <p class="mono">{{ record.result.destination }}</p>
          <p v-if="record.result.error" class="inline-error">
            {{ record.result.error }}
          </p>
        </template>
        <template v-else>
          <strong
            >{{
              record.scope === 'source-file'
                ? '源文件 SHA-256（物理字节）'
                : '逻辑磁盘 SHA-256（整个原始磁盘，密文）'
            }}
            · {{ record.result.state }}</strong
          >
          <p>
            {{ record.finishedAt }} · {{ record.result.bytes ?? '?' }} /
            {{ record.result.total ?? '?' }} bytes
          </p>
          <p class="mono">{{ record.result.sha256 }}</p>
          <p v-if="record.result.error" class="inline-error">
            {{ record.result.error }}
          </p>
        </template>
        <details>
          <summary>整次记录与清单</summary>
          <pre>{{ JSON.stringify(record, null, 2) }}</pre>
        </details>
      </div>
    </details>

    <details
      class="native-details"
      :open="activeDockTab === 'file-history' && fileHistoryOpen"
      @toggle="onFileHistoryToggle"
    >
      <summary>文件操作记录（当前检材）</summary>
      <div class="history-toolbar">
        <button class="button small" @click="loadHistory">刷新记录</button>
        <button
          class="button small"
          :disabled="!historyPage"
          @click="
            historyPage--;
            loadHistory();
          "
        >
          上一页记录
        </button>
        <button
          class="button small"
          :disabled="!history || (historyPage + 1) * 10 >= history.total"
          @click="
            historyPage++;
            loadHistory();
          "
        >
          下一页记录
        </button>
        <span class="muted mono">{{ history?.total ?? 0 }} 条 · 第 {{ historyPage + 1 }} 页</span>
      </div>
      <p v-if="!history?.items.length" class="muted">尚无已保存的文件操作记录。</p>
      <div v-for="record in history?.items" :key="record.id" class="source-note">
        <strong
          >{{ record.mode === 'hash' ? 'SHA-256 计算' : '文件导出' }} · {{ record.displayPath }} ·
          {{ record.state }}</strong
        >
        <p v-if="record.batch">
          批次 {{ record.batch.id }} · 第 {{ record.batch.index + 1 }} / {{ record.batch.total }} 项
        </p>
        <p>{{ record.finishedAt }}{{ record.verifiedAt ? ' · 输出核对完成' : '' }}</p>
        <p v-if="record.result" class="mono">
          {{ record.result.sha256 }} · {{ record.result.bytes }} bytes
          <button
            class="button small"
            aria-label="复制哈希"
            @click="copyText(record.id + ':hash', record.result.sha256)"
          >
            {{ copied === record.id + ':hash' ? '已复制' : '复制哈希' }}
          </button>
        </p>
        <p v-if="record.destination" class="mono">
          导出位置：{{ record.destination }}
          <button
            class="button small"
            aria-label="复制位置"
            @click="copyText(record.id + ':path', record.destination)"
          >
            {{ copied === record.id + ':path' ? '已复制' : '复制位置' }}
          </button>
        </p>
        <p v-if="record.result?.node?.modifiedAtSource" class="muted">
          源修改时间：<FileModifiedTime :file="record.result.node" source-only />
        </p>
        <p v-if="record.error" class="inline-error">{{ record.error }}</p>
        <details>
          <summary>当次来源与原始记录</summary>
          <pre class="mono">{{ JSON.stringify(record, null, 2) }}</pre>
        </details>
      </div>
    </details>
    <span class="sr-only" role="status">{{ copied ? '已复制' : '' }}</span>
  </div>
</template>

<style scoped>
.dock-history-strip {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line-soft);
}
.history-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin: 6px 0;
}
</style>
