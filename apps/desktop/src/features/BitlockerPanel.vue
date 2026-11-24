<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { LockKeyhole, Shield } from '@lucide/vue';
import type { BitlockerState, TaskRecord } from '@contracts';
import { invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import UiDisclosure from '../ui/UiDisclosure.vue';

const props = defineProps<{ evidenceId: string; busy: boolean }>();
const emit = defineEmits<{
  changed: [volumeKey: string | undefined];
  scope: [volumeKey: string | undefined];
  indexReady: [volumeKey: string];
}>();
const store = useWorkspace();
const status = ref<BitlockerState | null>(null);
const password = ref('');
const error = ref('');
const loading = ref(false);
const active = ref('');
let generation = 0;
let finished = '';

const selected = computed(() =>
  status.value?.partitions.find((p) => p.volumeKey === status.value?.selectedVolume),
);
const running = computed(
  () =>
    store.workspace?.tasks.some(
      (t) => t.evidenceId === props.evidenceId && ['running', 'cancelling'].includes(t.state),
    ) ?? false,
);
const task = computed(() => store.workspace?.tasks.find((t) => t.id === active.value));

async function refresh(current: number, id: string) {
  const value = await invoke<BitlockerState>({ operation: 'bitlocker.status', evidenceId: id });
  if (current === generation && id === props.evidenceId) {
    const previous = selected.value;
    const ready = value.partitions.find((p) => p.volumeKey === value.selectedVolume);
    status.value = value;
    emit('scope', value.selectedVolume);
    if (
      previous?.volumeKey === ready?.volumeKey &&
      previous?.indexState === 'pending' &&
      ready?.indexState === 'ready'
    )
      emit('indexReady', ready.volumeKey);
  }
}

async function select(event: Event) {
  const current = ++generation;
  const id = props.evidenceId;
  password.value = '';
  error.value = '';
  loading.value = true;
  try {
    const value = await invoke<BitlockerState>({
      operation: 'bitlocker.select',
      evidenceId: id,
      partitionId: Number((event.target as HTMLSelectElement).value),
    });
    if (current !== generation || id !== props.evidenceId) return;
    status.value = value;
    emit('changed', status.value?.selectedVolume);
  } catch (e) {
    if (current === generation) error.value = String(e);
  } finally {
    if (current === generation) loading.value = false;
  }
}

async function finish() {
  const t = task.value;
  if (!t || ['running', 'cancelling'].includes(t.state) || finished === t.id) return;
  finished = t.id;
  const current = generation;
  const id = props.evidenceId;
  try {
    await refresh(current, id);
    if (current !== generation || id !== props.evidenceId) return;
    if (t.state === 'succeeded') emit('changed', status.value?.selectedVolume);
    else error.value = t.error ?? '解锁已取消';
  } catch (e) {
    if (current === generation) error.value = String(e);
  }
}

async function unlock() {
  if (!selected.value) return;
  const current = ++generation;
  const id = props.evidenceId;
  loading.value = true;
  error.value = '';
  const pending = store.run<TaskRecord>({
    operation: 'bitlocker.unlock',
    evidenceId: id,
    partitionId: selected.value.id,
    recoveryPassword: password.value,
  });
  password.value = '';
  try {
    const t = await pending;
    if (current !== generation || id !== props.evidenceId) return;
    if (t) {
      active.value = t.id;
      await finish();
    } else error.value = store.error;
  } finally {
    if (current === generation) loading.value = false;
  }
}

watch(
  () => props.evidenceId,
  () => {
    const current = ++generation;
    status.value = null;
    password.value = '';
    error.value = '';
    active.value = '';
    finished = '';
    void refresh(current, props.evidenceId).catch((e) => {
      if (current === generation) error.value = String(e);
    });
  },
  { immediate: true },
);
watch(
  () => store.workspace?.tasks.map((t) => `${t.id}:${t.state}`).join(','),
  () => void finish(),
);
const timer = setInterval(() => {
  if (
    !loading.value &&
    !running.value &&
    status.value?.partitions.some((p) => p.indexState === 'pending')
  ) {
    const current = generation;
    const id = props.evidenceId;
    void refresh(current, id).catch((e) => {
      if (current === generation && id === props.evidenceId) error.value = String(e);
    });
  }
}, 500);
onBeforeUnmount(() => {
  clearInterval(timer);
  generation++;
  password.value = '';
});
</script>

<template>
  <section
    v-if="status?.isBitlocker || error"
    :class="['unlock-strip bitlocker-panel', { locked: selected?.encrypted && selected.locked }]"
    aria-label="BitLocker 分区解锁"
  >
    <div class="unlock-strip-row">
      <div class="unlock-strip-title">
        <LockKeyhole v-if="selected?.locked" :size="14" style="color: var(--warn)" />
        <Shield v-else :size="14" style="color: var(--accent)" />
        <strong>BitLocker</strong>
        <label class="unlock-inline-select">
          <span class="muted">当前分区</span>
          <select
            class="input"
            aria-label="当前分区"
            :value="selected?.id ?? ''"
            :disabled="loading || running || busy || status?.sessionOnly"
            @change="select"
          >
            <option disabled value="">请选择分区</option>
            <option v-for="p in status?.partitions" :key="p.id" :value="p.id">
              {{ p.volumeKey }} · {{ p.label }} ·
              {{ p.encrypted ? (p.locked ? '已锁定' : '已解锁') : '普通分区' }}
            </option>
          </select>
        </label>
        <span v-if="!status?.sessionOnly" class="muted">
          搜索范围：{{
            status?.selectedVolume ?? '尚未选择分区'
          }}；释放、重新打开或重启后需重新解锁。
        </span>
        <span v-if="selected?.encrypted && !selected.locked" class="badge teal">
          已解锁 ·
          {{
            status?.sessionOnly
              ? '只读派生视图'
              : selected.indexState === 'ready'
                ? '索引就绪'
                : selected.indexState === 'failed'
                  ? '索引失败'
                  : '正在建立索引'
          }}（哈希和导出对应解密后字节）
        </span>
      </div>

      <div class="unlock-strip-controls">
        <form
          v-if="selected?.encrypted && selected.locked && status?.supported && !status.sessionOnly"
          class="unlock-inline-form"
          @submit.prevent="unlock"
        >
          <input
            v-model="password"
            class="input mono"
            type="password"
            aria-label="BitLocker 恢复密码"
            autocomplete="off"
            placeholder="八组六位恢复密码，以连字符分隔"
            :disabled="loading || running || busy"
          />
          <button class="button small primary" :disabled="loading || running || busy">
            解锁分区
          </button>
        </form>

        <div
          v-if="task && ['running', 'cancelling'].includes(task.state)"
          class="unlock-task-inline"
        >
          <span class="muted">{{ task.stage }}</span>
          <button
            class="button small"
            :disabled="task.state === 'cancelling'"
            @click="store.run({ operation: 'tasks.cancel', taskId: task.id })"
          >
            取消解锁
          </button>
        </div>
      </div>
    </div>

    <p v-if="status && !status.supported && !status.sessionOnly" class="inline-error">
      此入口支持 RAW 和无父链的 VHDX 文件镜像。
    </p>
    <p v-if="selected?.indexError" class="inline-error" role="alert">{{ selected.indexError }}</p>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>

    <UiDisclosure v-if="selected?.metadata" title="卷元数据">
      <pre class="bitlocker-meta">{{ JSON.stringify(selected.metadata, null, 2) }}</pre>
    </UiDisclosure>
  </section>
</template>

<style scoped>
.unlock-strip {
  padding: 6px 12px;
  border-bottom: 1px solid var(--line);
  border-left: 3px solid var(--accent);
  background: var(--pane-2);
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}
.unlock-strip.locked {
  border-left-color: var(--warn);
  background: var(--warn-wash);
}
.unlock-strip-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.unlock-strip-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: var(--fs-sm);
}
.unlock-strip-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.unlock-inline-form,
.unlock-inline-select,
.unlock-task-inline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.unlock-inline-form input {
  height: 26px;
  width: 240px;
}
.unlock-inline-select select {
  height: 26px;
  width: auto;
}
.bitlocker-meta {
  max-height: 200px;
  overflow: auto;
  padding: 8px;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  font-size: var(--fs-xs);
}
</style>
