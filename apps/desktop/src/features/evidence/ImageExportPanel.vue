<script setup lang="ts">
import { computed, onScopeDispose, ref } from 'vue';
import type { BadRegions, TaskRecord } from '@contracts';
import { bridge, invoke } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import NativeExportResult from './NativeExportResult.vue';

const props = defineProps<{ evidenceId: string; busy: boolean }>();
const store = useWorkspace();
const faults = ref<BadRegions>();
const error = ref('');
const pending = ref(false);
const destination = ref('');
const policy = ref<'zeroFillAndReport' | 'strict'>('zeroFillAndReport');
const mode = ref<'source' | 'unlockedPartitions'>('source');
const task = computed(() =>
  store.workspace?.tasks.find(
    (row) => row.evidenceId === props.evidenceId && row.journalKind === 'image-export',
  ),
);
const running = computed(() => ['running', 'cancelling'].includes(task.value?.state ?? ''));
let current = true;
onScopeDispose(() => {
  current = false;
});

async function act(work: () => Promise<void>) {
  pending.value = true;
  error.value = '';
  try {
    await work();
  } catch (cause) {
    if (current) error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (current) pending.value = false;
  }
}

function list() {
  faults.value = undefined;
  return act(async () => {
    const value = await invoke<BadRegions>({
      operation: 'evidence.badRegions',
      evidenceId: props.evidenceId,
    });
    if (current) faults.value = value;
  });
}
function choose() {
  return act(async () => {
    const path = await bridge.chooseExportFile('image.raw');
    if (current && path) destination.value = path;
  });
}
function start() {
  return act(async () => {
    const result = await store.run<TaskRecord>({
      operation: 'evidence.exportRaw',
      evidenceId: props.evidenceId,
      destination: destination.value,
      mode: mode.value,
      readFaultPolicy: policy.value,
    });
    if (!result) throw new Error(store.error);
  });
}
</script>

<template>
  <section aria-label="坏区与镜像导出" class="image-tools">
    <button class="button small" :disabled="pending || running || busy" @click="list">
      坏区清单
    </button>
    <div v-if="faults">
      <p role="status">
        {{ faults.badRegions.length }} 处坏区 · 补零 {{ faults.syntheticBytes }} 字节
      </p>
      <ul v-if="faults.badRegions.length">
        <li v-for="region in faults.badRegions" :key="region.offset" class="mono">
          起始偏移 {{ region.offset }} · 长度 {{ region.len }} 字节
        </li>
      </ul>
    </div>
    <form @submit.prevent="start">
      <label
        >读取策略
        <select v-model="policy" class="input" :disabled="running">
          <option value="zeroFillAndReport">补零并报告</option>
          <option value="strict">严格遇错失败</option>
        </select>
      </label>
      <label
        >导出模式
        <select v-model="mode" class="input" :disabled="running">
          <option value="source">原始源字节</option>
          <option value="unlockedPartitions">已解锁分区明文</option>
        </select>
      </label>
      <label class="image-target"
        >目标路径 <input v-model="destination" class="input" :disabled="running" required
      /></label>
      <button type="button" class="button small" :disabled="pending || running" @click="choose">
        选择文件…
      </button>
      <button class="button small primary" :disabled="pending || running || busy">
        导出 RAW 镜像
      </button>
    </form>
    <button
      v-if="task?.state === 'running' && task.cancellable !== false"
      class="button small"
      @click="store.run({ operation: 'tasks.cancel', taskId: task.id })"
    >
      取消发布
    </button>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <NativeExportResult :task="task" />
  </section>
</template>
<style scoped>
.image-tools {
  padding: 12px;
  display: grid;
  gap: 8px;
  justify-items: start;
}
.image-tools form {
  display: flex;
  flex-wrap: wrap;
  width: 100%;
  gap: 8px;
  align-items: end;
}
.image-target {
  flex: 1 1 260px;
  max-width: 580px;
}
.image-target input {
  width: 100%;
}
.image-tools ul {
  max-height: 14rem;
  overflow: auto;
}
</style>
