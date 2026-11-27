<script setup lang="ts">
import { ref } from 'vue';
import type { NativeMountDiskResult } from '@contracts';
import { invoke } from '../../lib/bridge';
import UiDialog from '../../ui/UiDialog.vue';
import UiPresentedError from '../../ui/UiPresentedError.vue';
import { useScopedAction } from './useScopedAction';

defineProps<{ opener: HTMLElement }>();
const emit = defineEmits<{ dismiss: [] }>();
const disks = ref<NativeMountDiskResult<'disks.list'>>();
const { act, pending, error, isActive } = useScopedAction();
function enumerate() {
  return act(async () => {
    disks.value = undefined;
    const response = await invoke<NativeMountDiskResult<'disks.list'>>({
      operation: 'disks.list',
      confirmed: true,
    });
    if (isActive()) disks.value = response;
  });
}
</script>

<template>
  <UiDialog title="物理磁盘枚举" :return-focus="opener" @dismiss="emit('dismiss')">
    <template #description>
      仅限授权 Windows
      设备。枚举会尝试以只读方式获取设备容量、扇区大小及型号，不会添加检材或读取盘面内容。权限不足时，设备可能不出现在清单中。
    </template>
    <p v-if="pending" role="status">正在查询设备元数据…</p>
    <UiPresentedError v-if="error" :error="error" />
    <template v-if="disks">
      <p role="status">引擎返回 {{ disks.length }} 个可见设备。</p>
      <ul class="disk-list" aria-label="可见物理磁盘">
        <li v-for="disk in disks" :key="disk.path">
          <strong>{{ disk.display }} · {{ disk.model ?? '型号未知' }}</strong>
          <div class="mono">{{ disk.path }}</div>
          <div>
            {{ disk.size_bytes }} 字节 · {{ disk.sector_size }} 字节／扇区 ·
            {{ disk.is_removable ? '可移动' : '不可移动' }}
          </div>
        </li>
      </ul>
    </template>
    <div class="modal-actions">
      <button class="button" autofocus @click="emit('dismiss')">关闭</button>
      <button class="button primary" :disabled="pending" @click="enumerate">确认枚举</button>
    </div>
  </UiDialog>
</template>

<style scoped>
.disk-list {
  padding-inline-start: 1.3em;
  max-block-size: 40vh;
  overflow: auto;
  overflow-wrap: anywhere;
}
.disk-list li + li {
  margin-block-start: 8px;
}
</style>
