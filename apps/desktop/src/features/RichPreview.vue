<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, onDeactivated, inject, type Ref } from 'vue';
import type { RichPreviewInfo, TaskRecord } from '@contracts';
import { invoke } from '../lib/bridge';
declare const __OMITTED_RICH_EXTENSIONS__: readonly string[];
const props = defineProps<{ evidenceId: string; path: string; revision: number; name?: string }>();
const omittedExtension = computed(() => {
  const extension = /\.([^.]+)$/.exec(info.value?.name ?? props.name ?? '')?.[1].toLowerCase();
  return extension && __OMITTED_RICH_EXTENSIONS__.includes(extension) ? extension : undefined;
});
const info = ref<RichPreviewInfo>(),
  busy = ref(false),
  error = ref(''),
  task = ref<TaskRecord>(),
  frame = ref<HTMLIFrameElement>(),
  nonce = ref('');
const theme = inject<Ref<'dark' | 'light'>>('workspaceTheme', ref('dark'));
let feedback: MessagePort | undefined;
let generation = 0,
  lease: { caseId: string; id: string } | undefined;
const frameUrl = computed(() =>
  info.value ? `mailuo-preview://app/rich-preview.html#${nonce.value}` : '',
);
async function close() {
  generation++;
  feedback?.close();
  feedback = undefined;
  info.value = undefined;
  busy.value = false;
  task.value = undefined;
  const old = lease;
  lease = undefined;
  if (old) await invoke({ operation: 'files.richRelease', caseId: old.caseId, previewId: old.id });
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
  const g = generation + 1;
  try {
    await close();
  } catch (e) {
    error.value = String(e);
    return;
  }
  if (generation !== g) return;
  busy.value = true;
  error.value = '';
  try {
    const created = await invoke({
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
      const current = await invoke({
        operation: 'tasks.get',
        taskId: created.id,
      });
      if (g !== generation) return;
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
      await new Promise((done) => setTimeout(done, 400));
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
function openFrame() {
  const target = frame.value?.contentWindow;
  if (!target || !info.value) return;
  feedback?.close();
  const channel = new MessageChannel(),
    g = generation;
  feedback = channel.port1;
  feedback.onmessage = (event) => {
    if (g === generation && typeof event.data === 'string') error.value = event.data.slice(0, 2000);
  };
  target.postMessage(
    {
      kind: 'mailuo-rich-open',
      theme: theme.value,
      nonce: nonce.value,
      size: info.value.size,
      url: `mailuo-preview://content/${info.value.id}/${encodeURIComponent(info.value.name)}`,
    },
    'mailuo-preview://app',
    [channel.port2],
  );
}
watch(theme, (value) => feedback?.postMessage(value));
onDeactivated(() => {
  void close().catch(() => {});
});
onBeforeUnmount(() => {
  void close().catch(() => {});
});
</script>
<template>
  <section class="rich-preview">
    <p>
      按文件原类型预览。渲染器与资源均在本机，内容来自核验后的临时副本；关闭或切换文件时释放。导出文件沿用上方案件导出入口。
    </p>
    <p v-if="omittedExtension" role="status">
      当前构建未包含 .{{ omittedExtension }} 的离线渲染模块，请使用完整预览构建。
    </p>
    <button v-else class="button" :disabled="busy" @click="prepare">准备原类型预览</button>
    <button class="button" v-if="busy || info" @click="close().catch((e) => (error = String(e)))">
      {{ busy ? '取消预览准备' : '关闭原类型预览' }}
    </button>
    <p v-if="busy">正在准备预览… {{ task?.progress ?? '0' }} / {{ task?.total ?? '未知' }} 字节</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="info">
      <p class="rich-info">
        {{ info.name }} · {{ info.size }} 字节 · 副本 SHA-256 {{ info.sha256 }}
      </p>
      <p v-if="!omittedExtension && info.size === '0'">空文件，无可渲染内容。</p>
      <iframe
        v-else-if="!omittedExtension"
        ref="frame"
        :key="info.id"
        :src="frameUrl"
        @load="openFrame"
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
