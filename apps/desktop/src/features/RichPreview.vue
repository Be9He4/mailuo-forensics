<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, onMounted } from 'vue';
import type { RichPreviewInfo, TaskRecord } from '../../../../packages/contracts/src/index';
import { invoke } from '../lib/bridge';
const props = defineProps<{ evidenceId: string; path: string; revision: number }>();
const info = ref<RichPreviewInfo>(),
  busy = ref(false),
  error = ref(''),
  task = ref<TaskRecord>(),
  frame = ref<HTMLIFrameElement>(),
  nonce = ref('');
let generation = 0,
  lease: { caseId: string; id: string } | undefined;
const frameUrl = computed(() =>
  info.value ? `mailuo-preview://app/rich-preview.html#${nonce.value}` : '',
);
async function close() {
  generation++;
  info.value = undefined;
  busy.value = false;
  task.value = undefined;
  const old = lease;
  if (old) await invoke({ operation: 'files.richRelease', caseId: old.caseId, previewId: old.id });
  if (lease === old) lease = undefined;
}
watch(
  () => [props.evidenceId, props.path, props.revision],
  () => {
    void close().catch(() => {});
    error.value = '';
  },
  { flush: 'sync' },
);
async function prepare() {
  try {
    await close();
  } catch (e) {
    error.value = String(e);
    return;
  }
  const g = generation;
  busy.value = true;
  error.value = '';
  try {
    const created = await invoke<TaskRecord & { previewId: string }>({
      operation: 'files.richPrepare',
      evidenceId: props.evidenceId,
      path: props.path,
    });
    if (!created.caseId) throw new Error('预览缺少案件身份');
    if (g !== generation) {
      await invoke({
        operation: 'files.richRelease',
        caseId: created.caseId,
        previewId: created.previewId,
      });
      return;
    }
    lease = { caseId: created.caseId, id: created.previewId };
    task.value = created;
    while (g === generation) {
      const workspace = await invoke<{ tasks: TaskRecord[] }>({ operation: 'workspace.get' });
      if (g !== generation) return;
      const current = workspace.tasks.find((t) => t.id === created.id);
      if (!current) throw new Error('预览任务已不存在');
      task.value = current;
      if (current.state === 'succeeded') {
        const ready = JSON.parse(current.result ?? 'null') as RichPreviewInfo;
        if (
          !ready ||
          ready.id !== created.previewId ||
          ready.evidenceId !== props.evidenceId ||
          ready.caseId !== created.caseId
        )
          throw new Error('预览结果身份不一致');
        nonce.value = crypto.randomUUID();
        info.value = ready;
        break;
      }
      if (!['running', 'cancelling'].includes(current.state))
        throw new Error(current.error ?? `预览任务${current.state}`);
      await new Promise((done) => setTimeout(done, 100));
    }
  } catch (e) {
    if (g === generation) {
      error.value = String(e);
      await close().catch(() => {});
    }
  } finally {
    if (g === generation) busy.value = false;
  }
}
function message(event: MessageEvent) {
  if (
    event.source !== frame.value?.contentWindow ||
    event.origin !== 'mailuo-preview://app' ||
    event.data?.nonce !== nonce.value
  )
    return;
  if (event.data.kind === 'mailuo-rich-ready' && info.value)
    frame.value?.contentWindow?.postMessage(
      {
        kind: 'mailuo-rich-open',
        nonce: nonce.value,
        size: info.value.size,
        url: `mailuo-preview://content/${info.value.id}/${encodeURIComponent(info.value.name)}`,
      },
      'mailuo-preview://app',
    );
  if (event.data.kind === 'mailuo-rich-error')
    error.value = String(event.data.message).slice(0, 2000);
}
onMounted(() => window.addEventListener('message', message));
onBeforeUnmount(() => {
  window.removeEventListener('message', message);
  void close().catch(() => {});
});
</script>
<template>
  <section class="rich-preview">
    <p>
      按文件原类型预览。渲染器与资源均在本机，内容来自核验后的临时副本；关闭或切换文件时释放。导出文件沿用上方案件导出入口。
    </p>
    <button class="button" :disabled="busy" @click="prepare">准备原类型预览</button>
    <button class="button" v-if="busy || info" @click="close().catch((e) => (error = String(e)))">
      {{ busy ? '取消预览准备' : '关闭原类型预览' }}
    </button>
    <p v-if="busy">正在准备预览… {{ task?.progress ?? '0' }} / {{ task?.total ?? '未知' }} 字节</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="info">
      <p class="rich-info">
        {{ info.name }} · {{ info.size }} 字节 · 副本 SHA-256 {{ info.sha256 }}
      </p>
      <p v-if="info.size === '0'">空文件，无可渲染内容。</p>
      <iframe
        v-else
        ref="frame"
        :key="info.id"
        :src="frameUrl"
        title="原类型文件预览"
        sandbox="allow-scripts allow-same-origin allow-forms"
      />
      <details>
        <summary>预览来源</summary>
        <pre>{{ JSON.stringify(info, null, 2) }}</pre>
      </details>
    </template>
  </section>
</template>
<style scoped>
.rich-preview {
  padding: 12px;
  font-size: var(--fs-sm);
}
.rich-preview p,
pre {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
iframe {
  width: 100%;
  height: 540px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
  margin-top: 8px;
}
.button {
  margin: 4px 6px 4px 0;
}
</style>
