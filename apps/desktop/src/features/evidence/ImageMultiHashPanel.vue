<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { digestAlgorithms, imageHashPolicy, imageMultiDigest } from '@contracts';
import { invoke } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{ evidenceId: string; busy: boolean }>();
const store = useWorkspace();
const { act, pending, error } = useScopedAction();
const algorithms = ref<(typeof digestAlgorithms)[number][]>([...digestAlgorithms]);
const policy = ref<'strict' | 'zeroFillAndReport'>('strict');
const labels = { md5: 'MD5', sha1: 'SHA-1', sha256: 'SHA-256', sm3: 'SM3' };
const task = computed(() =>
  store.workspace?.tasks.find(
    (row) => row.evidenceId === props.evidenceId && row.journalKind === 'image-multi-hash',
  ),
);
const running = computed(() =>
  ['queued', 'running', 'cancelling'].includes(task.value?.state ?? ''),
);
const now = ref(Date.now());
watch(
  running,
  (active, _, onCleanup) => {
    if (!active) return;
    now.value = Date.now();
    const timer = setInterval(() => (now.value = Date.now()), 1000);
    onCleanup(() => clearInterval(timer));
  },
  { immediate: true },
);
const elapsed = computed(() => {
  const started = Date.parse(task.value?.startedAt ?? '');
  if (!Number.isFinite(started)) return '';
  const seconds = Math.max(0, Math.floor((now.value - started) / 1000));
  return [Math.floor(seconds / 60), seconds % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
});
const receipt = computed(() => {
  if (!task.value?.result) return undefined;
  try {
    return imageMultiDigest
      .extend({ readFaultPolicy: imageHashPolicy })
      .parse(JSON.parse(task.value.result));
  } catch {
    return undefined;
  }
});
function start() {
  return act(async () => {
    const task = await invoke({
      operation: 'evidence.multiHash',
      evidenceId: props.evidenceId,
      algorithms: [...algorithms.value],
      readFaultPolicy: policy.value,
    });
    // The task is global and evidence-scoped, even if its originating tab has closed.
    store.observeTask(task);
  });
}
</script>

<template>
  <section aria-label="整盘多算法哈希" class="image-hash">
    <strong>整盘多算法哈希</strong>
    <form @submit.prevent="start">
      <fieldset :disabled="pending || running || busy">
        <legend>算法</legend>
        <label v-for="algo in digestAlgorithms" :key="algo">
          <input v-model="algorithms" type="checkbox" :value="algo" />{{ labels[algo] }}
        </label>
      </fieldset>
      <label
        >读取策略
        <select v-model="policy" class="input" :disabled="pending || running || busy">
          <option value="strict">严格读取</option>
          <option value="zeroFillAndReport">坏区补零并报告</option>
        </select>
      </label>
      <button
        class="button small primary"
        :disabled="pending || running || busy || !algorithms.length"
      >
        计算整盘哈希
      </button>
    </form>
    <p class="muted">读取原生镜像的逻辑字节流。运行中保留任务状态；固定 CLI 不连续回传字节进度。</p>
    <div v-if="pending || running" class="hash-running">
      <p role="status">
        {{ task?.state === 'queued' ? '排队中，等待磁盘读取槽位' : '正在计算整盘哈希…' }}
      </p>
      <span v-if="running && elapsed" class="mono">已用时 {{ elapsed }}</span>
      <button v-if="running" class="button small" @click="store.showTasks = true">
        打开任务中心
      </button>
    </div>
    <p v-if="error || task?.error" class="inline-error" role="alert">{{ error || task?.error }}</p>
    <p v-if="task?.result && !receipt" class="inline-error" role="alert">
      无法读取此任务的哈希回执。
    </p>
    <template v-if="receipt">
      <p role="status">
        {{ task?.state === 'partial' ? '哈希已计算，含坏区补零' : '整盘哈希已完成' }} ·
        {{ receipt.readFaultPolicy === 'strict' ? '严格读取' : '补零并报告' }}
      </p>
      <p v-if="receipt.readFaultsDetected" class="inline-warn">
        {{ receipt.badRegions.length }} 处坏区，补零 {{ receipt.syntheticBytes }} 字节。
      </p>
      <UiKeyValue
        :rows="
          digestAlgorithms
            .filter((algo) => receipt?.[algo] != null)
            .map((algo) => ({ label: labels[algo], value: receipt![algo], mono: true }))
        "
        :raw="receipt"
        raw-label="原生哈希回执及坏区范围"
      />
    </template>
  </section>
</template>

<style scoped>
.image-hash {
  display: grid;
  gap: 8px;
}
.image-hash p {
  margin: 0;
}
form,
fieldset,
.hash-running {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
}
form > label {
  display: flex;
  align-items: center;
  gap: 8px;
}
fieldset label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
fieldset {
  margin: 0;
}
</style>
