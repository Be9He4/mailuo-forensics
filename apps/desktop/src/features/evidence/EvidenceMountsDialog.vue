<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import type { NativeMountDiskResult, NativeMountRequest } from '@contracts';
import { bridge, BridgeError, invoke } from '../../lib/bridge';
import { presentError } from '../../lib/error-present';
import UiDialog from '../../ui/UiDialog.vue';
import UiPresentedError from '../../ui/UiPresentedError.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{
  opener: HTMLElement;
  evidenceId: string;
  nodeId?: string;
  targetLabel: string;
}>();
const emit = defineEmits<{ dismiss: [] }>();
const rows = ref<NativeMountDiskResult<'mounts.list'>>();
const points = ref<string[]>([]);
const folder = ref('');
const mountPoint = ref('');
const root = ref('');
const name = ref('挂载');
const status = ref('');
const error = ref<ReturnType<typeof presentError>>();
const { act, pending, isActive } = useScopedAction();

type Write = Extract<NativeMountRequest, { confirmed: true }>;
// An IPC payload must remain a plain object, not a Vue Proxy.
const confirmation = shallowRef<Write>();
const actionLabels = {
  'mounts.create': '创建只读挂载',
  'mounts.delete': '确认卸载',
  'mounts.share': '确认创建 SMB 共享',
  'mounts.unshare': '确认取消共享',
  'mounts.pointsCreate': '确认创建挂载文件夹',
} satisfies Record<Write['operation'], string>;
const warning = computed(() => {
  switch (confirmation.value?.operation) {
    case 'mounts.create':
      return 'Windows 本机程序将能读取选定的检材投影。此操作需要 Dokany 驱动和相应权限。';
    case 'mounts.delete':
      return '将取消关联的 SMB 共享并卸载，已打开的本机或网络客户端会中断。';
    case 'mounts.share':
      return '共享会将检材内容暴露给拥有访问权限的网络客户端。仅在获批的隔离网络使用；需要管理员权限和已配置的 SMB 服务。';
    case 'mounts.unshare':
      return '网络客户端将失去访问；本机只读挂载保留。';
    case 'mounts.pointsCreate':
      return '在所选专用目录下创建空文件夹。本步骤不会挂载或发布共享。';
    default:
      return '';
  }
});

function run(callback: () => Promise<void>) {
  return act(async () => {
    status.value = '';
    error.value = undefined;
    try {
      await callback();
    } catch (cause) {
      if (!isActive()) return;
      const presented = presentError(cause);
      error.value =
        cause instanceof BridgeError
          ? { ...presented, code: cause.response.code, raw: cause.response.message }
          : presented;
    }
  });
}
async function readMounts() {
  rows.value = undefined;
  const response = await invoke<NativeMountDiskResult<'mounts.list'>>({
    operation: 'mounts.list',
    evidenceId: props.evidenceId,
  });
  if (isActive()) rows.value = response;
}
onMounted(() => run(readMounts));

function readPoints(choose: boolean) {
  return run(async () => {
    if (choose) {
      const response = await invoke<string>({
        operation: 'mounts.pointsGet',
        evidenceId: props.evidenceId,
      });
      if (isActive()) {
        if (!points.value.includes(response)) points.value = [...points.value, response];
        mountPoint.value = response;
        status.value = '已选择推荐盘符。';
      }
    } else {
      points.value = [];
      if (mountPoint.value !== folder.value) mountPoint.value = '';
      const response = await invoke<string[]>({
        operation: 'mounts.pointsList',
        evidenceId: props.evidenceId,
      });
      if (isActive()) {
        points.value = response;
        status.value = response.length ? '请选择可用盘符。' : '没有可用盘符。';
      }
    }
  });
}
function chooseRoot() {
  return run(async () => {
    const path = await bridge.chooseDirectory();
    if (path && isActive()) root.value = path;
  });
}
function approve() {
  const request = confirmation.value;
  if (!request) return;
  confirmation.value = undefined;
  return run(async () => {
    if (request.operation === 'mounts.pointsCreate') {
      const response = await invoke<string>(request);
      if (!isActive()) return;
      folder.value = mountPoint.value = response;
      status.value = '已创建空文件夹挂载点。';
    } else {
      await invoke(request);
      if (!isActive()) return;
      await readMounts();
      if (isActive()) status.value = '操作完成。';
    }
  });
}
function confirmMount(
  operation: 'mounts.delete' | 'mounts.share' | 'mounts.unshare',
  mountId: string,
) {
  confirmation.value = { operation, mountId, evidenceId: props.evidenceId, confirmed: true };
}
function confirmProjection() {
  if (!props.nodeId || !mountPoint.value) return;
  confirmation.value = {
    operation: 'mounts.create',
    evidenceId: props.evidenceId,
    nodeId: props.nodeId,
    mountPoint: mountPoint.value,
    confirmed: true,
  };
}
</script>

<template>
  <UiDialog title="只读挂载与共享" :return-focus="opener" @dismiss="emit('dismiss')">
    <template #description>
      本会话的挂载仅供读取。挂载需要 Windows、Dokany 和相应权限；SMB
      共享需管理员权限，且仅可在获批的隔离网络启用。
    </template>
    <div class="mount-tools">
      <UiPresentedError v-if="error" :error="error" />
      <p v-if="pending" role="status">正在处理…</p>
      <p v-else-if="status" role="status">{{ status }}</p>
      <section aria-label="新建挂载">
        <h3>新建挂载</h3>
        <p v-if="nodeId" class="muted">
          检材目录：<strong>{{ targetLabel }}</strong>
        </p>
        <p v-else class="muted">打开一个检材分区或目录后，再挂载该位置。</p>
        <div class="mount-actions">
          <button class="button small" :disabled="pending" @click="readPoints(true)">
            推荐盘符
          </button>
          <button class="button small" :disabled="pending" @click="readPoints(false)">
            列出可用盘符
          </button>
        </div>
        <label
          >挂载点
          <select v-model="mountPoint" class="input" :disabled="pending">
            <option value="">请选择盘符或创建空目录</option>
            <option v-for="point in points" :key="point" :value="point">{{ point }}</option>
            <option v-if="folder" :value="folder">专用文件夹</option>
          </select>
        </label>
        <code v-if="folder && mountPoint === folder" class="mono mount-path">{{ folder }}</code>
        <details>
          <summary>使用文件夹挂载点</summary>
          <label
            >专用根目录
            <input
              v-model="root"
              class="input"
              :disabled="pending"
              placeholder="输入或选择本机绝对路径"
            />
          </label>
          <button class="button small" :disabled="pending" @click="chooseRoot">选择目录…</button>
          <label
            >挂载文件夹名称
            <input v-model="name" class="input" maxlength="100" :disabled="pending" />
          </label>
          <button
            class="button small"
            :disabled="pending || !root || !name"
            @click="
              confirmation = {
                operation: 'mounts.pointsCreate',
                evidenceId,
                root,
                name,
                confirmed: true,
              }
            "
          >
            创建挂载文件夹
          </button>
        </details>
        <button
          class="button primary"
          :disabled="pending || !mountPoint || !nodeId"
          @click="confirmProjection"
        >
          只读挂载当前目录
        </button>
      </section>
      <section aria-label="本会话挂载">
        <div class="mount-actions">
          <h3>本会话挂载</h3>
          <button class="button small" :disabled="pending" @click="run(readMounts)">
            刷新挂载
          </button>
        </div>
        <p v-if="rows?.length === 0" class="muted">本会话没有只读挂载。</p>
        <ul v-else-if="rows?.length" class="mount-list">
          <li v-for="row in rows" :key="row.id">
            <strong class="mono">{{ row.mount_point }}</strong> ·
            {{ row.running ? '运行中' : '已停止' }}
            <p v-if="row.share" class="mono">{{ row.share.unc_path }}</p>
            <div class="mount-actions">
              <button
                v-if="row.share"
                class="button small"
                :disabled="pending"
                @click="confirmMount('mounts.unshare', row.id)"
              >
                取消共享
              </button>
              <button
                v-else
                class="button small"
                :disabled="pending || !row.running"
                @click="confirmMount('mounts.share', row.id)"
              >
                创建 SMB 共享
              </button>
              <button
                class="button small"
                :disabled="pending"
                @click="confirmMount('mounts.delete', row.id)"
              >
                卸载
              </button>
            </div>
          </li>
        </ul>
      </section>
    </div>
    <div class="modal-actions">
      <button class="button" autofocus @click="emit('dismiss')">关闭</button>
    </div>
  </UiDialog>
  <UiDialog
    v-if="confirmation"
    :title="actionLabels[confirmation.operation]"
    danger
    :confirm-label="actionLabels[confirmation.operation]"
    @confirm="approve"
    @dismiss="confirmation = undefined"
  >
    <template #description>{{ warning }}</template>
    <p v-if="confirmation.operation === 'mounts.create'" class="mono mount-path">
      {{ confirmation.mountPoint }}
    </p>
    <p v-if="confirmation.operation === 'mounts.pointsCreate'" class="mono mount-path">
      {{ confirmation.root }} · {{ confirmation.name }}
    </p>
    <p v-if="'mountId' in confirmation" class="mono mount-path">
      {{
        rows?.find((row) => row.id === (confirmation as { mountId: string }).mountId)?.mount_point
      }}
    </p>
  </UiDialog>
</template>

<style scoped>
.mount-tools,
.mount-tools section,
.mount-tools label,
.mount-tools details[open] {
  display: grid;
  gap: 8px;
  min-inline-size: 0;
}
.mount-tools {
  overflow-wrap: anywhere;
}
.mount-path {
  overflow-wrap: anywhere;
  user-select: text;
}
.mount-tools section + section {
  border-block-start: 1px solid var(--line-soft);
  padding-block-start: 12px;
}
.mount-tools label {
  gap: 4px;
}
.mount-tools h3,
.mount-tools p {
  margin: 0;
}
.mount-tools select,
.mount-tools input {
  inline-size: 100%;
  min-inline-size: 0;
}
.mount-tools summary {
  cursor: pointer;
}
.mount-tools button {
  justify-self: start;
}
.mount-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.mount-list {
  padding-inline-start: 18px;
  margin-block: 0;
}
.mount-list li + li {
  margin-block-start: 10px;
}
</style>
