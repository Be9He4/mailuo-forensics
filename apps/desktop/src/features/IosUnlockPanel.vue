<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { LockKeyhole, Unlock } from '@lucide/vue';
import type { IosUnlockState, TaskRecord } from '../../../../packages/contracts/src/index';
import { invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';
import UiStatus from '../ui/UiStatus.vue';

const props = defineProps<{ evidenceId: string; busy: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const store = useWorkspace();
const status = ref<IosUnlockState | null>(null);
const password = ref('');
const error = ref('');
const loading = ref(false);
const active = ref('');
let generation = 0;
let lastFinished = '';

const running = computed(
  () =>
    store.workspace?.tasks.some(
      (t) => t.evidenceId === props.evidenceId && ['running', 'cancelling'].includes(t.state),
    ) ?? false,
);
const unlockTask = computed(() => store.workspace?.tasks.find((t) => t.id === active.value));

async function refresh(current: number, id: string) {
  const value = await invoke<IosUnlockState>({ operation: 'ios.status', evidenceId: id });
  if (current === generation && id === props.evidenceId) status.value = value;
}

async function finish() {
  const task = unlockTask.value;
  if (!task || ['running', 'cancelling'].includes(task.state) || lastFinished === task.id) return;
  lastFinished = task.id;
  const current = generation;
  const id = props.evidenceId;
  try {
    await refresh(current, id);
    if (current !== generation) return;
    if (task.state === 'succeeded') emit('changed');
    else error.value = task.error ?? '解锁已取消';
  } catch (reason) {
    if (current === generation) error.value = String(reason);
  }
}

async function unlock() {
  const current = ++generation;
  const id = props.evidenceId;
  error.value = '';
  loading.value = true;
  const pending = store.run<TaskRecord>({
    operation: 'ios.unlock',
    evidenceId: id,
    password: password.value,
  });
  password.value = '';
  try {
    const task = await pending;
    if (current !== generation || id !== props.evidenceId) return;
    if (task) {
      active.value = task.id;
      await finish();
    } else error.value = store.error;
  } finally {
    if (current === generation) loading.value = false;
  }
}

async function switchView(event: Event) {
  const view = (event.target as HTMLSelectElement).value as 'original' | 'ios-unlocked';
  const current = ++generation;
  const id = props.evidenceId;
  password.value = '';
  error.value = '';
  loading.value = true;
  try {
    const value = await invoke<IosUnlockState>({ operation: 'ios.view', evidenceId: id, view });
    if (current === generation && id === props.evidenceId) {
      status.value = value;
      emit('changed');
    }
  } catch (reason) {
    if (current === generation) error.value = String(reason);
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
    active.value = '';
    lastFinished = '';
    error.value = '';
    loading.value = true;
    void refresh(current, props.evidenceId)
      .catch((reason) => {
        if (current === generation) error.value = String(reason);
      })
      .finally(() => {
        if (current === generation) loading.value = false;
      });
  },
  { immediate: true },
);
watch(
  () => store.workspace?.tasks.map((t) => `${t.id}:${t.state}`).join(','),
  () => void finish(),
);
onBeforeUnmount(() => {
  generation++;
  password.value = '';
});
</script>

<template>
  <section
    v-if="status?.isIos || error"
    :class="['unlock-strip ios-panel', { locked: status?.encrypted && status.locked }]"
    aria-label="iOS 备份解锁"
  >
    <div class="unlock-strip-row">
      <div class="unlock-strip-title">
        <LockKeyhole v-if="status?.locked" :size="14" style="color: var(--warn)" />
        <Unlock v-else :size="14" style="color: var(--ok)" />
        <strong>iOS 备份</strong>
        <UiStatus v-if="status?.encrypted" :tone="status.locked ? 'warn' : 'ok'">
          {{ status.locked ? '已锁定' : '已解锁' }}
        </UiStatus>
        <UiStatus v-else-if="status" tone="neutral">未加密</UiStatus>
        <span v-if="status?.encrypted" class="muted">
          {{
            status.view.kind === 'ios-unlocked'
              ? '当前为 iOS 解锁逻辑视图，哈希和导出对应逻辑文件字节'
              : status.childAvailable
                ? '当前为原始检材视图，可切换到已解锁的逻辑视图'
                : '逻辑内容需解锁后读取'
          }}
        </span>
      </div>

      <div class="unlock-strip-controls">
        <form
          v-if="status?.encrypted && !status.childAvailable"
          class="unlock-inline-form"
          @submit.prevent="unlock"
        >
          <input
            v-model="password"
            class="input"
            type="password"
            aria-label="iOS 备份密码"
            autocomplete="off"
            placeholder="输入备份密码"
            :disabled="loading || running || busy"
          />
          <button class="button small primary" :disabled="loading || running || busy">
            解锁备份
          </button>
        </form>

        <label v-if="status?.childAvailable" class="unlock-inline-select">
          <span class="muted">检材视图</span>
          <select
            class="input"
            aria-label="iOS 检材视图"
            :value="status.view.kind"
            :disabled="loading || running || busy"
            @change="switchView"
          >
            <option value="original">原始检材视图</option>
            <option value="ios-unlocked">iOS 解锁逻辑视图</option>
          </select>
        </label>

        <div
          v-if="unlockTask && ['running', 'cancelling'].includes(unlockTask.state)"
          class="unlock-task-inline"
        >
          <span class="muted">
            {{
              unlockTask.state === 'cancelling'
                ? '正在取消，等待原生确认；密钥派生不能立即中断。'
                : '正在派生密钥或读取清单…'
            }}
          </span>
          <button
            class="button small"
            :disabled="unlockTask.state === 'cancelling'"
            @click="store.run({ operation: 'tasks.cancel', taskId: unlockTask.id })"
          >
            取消解锁
          </button>
        </div>
      </div>
    </div>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.unlock-strip {
  padding: 6px 12px;
  border-bottom: 1px solid var(--line);
  border-left: 3px solid var(--ok);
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
  width: 180px;
}
.unlock-inline-select select {
  height: 26px;
  width: auto;
}
</style>
