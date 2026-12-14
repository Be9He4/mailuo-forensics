<script setup lang="ts">
import { computed } from 'vue';
import type { MactimeReceipt, NativeExportReceipt, TaskRecord } from '@contracts';
import UiCallout from '../../ui/UiCallout.vue';

const props = defineProps<{ task?: TaskRecord }>();
const receipt = computed(() => {
  if (!props.task?.result) return undefined;
  try {
    const value = JSON.parse(props.task.result);
    if (typeof value?.destination === 'string' && typeof value?.sha256 === 'string')
      return value as NativeExportReceipt | MactimeReceipt;
  } catch {
    // A malformed historical receipt must not break the task display.
  }
  return undefined;
});
</script>

<template>
  <p v-if="task?.state === 'running'" role="status">
    正在导出并核验<span v-if="task.progress !== '0'">
      · {{ task.progress }}{{ task.total ? ` / ${task.total}` : '' }} 字节</span
    >…
  </p>
  <p v-else-if="task?.state === 'cancelling'" role="status">
    正在取消发布，等待原生写入退出并清理…
  </p>
  <p v-else-if="task?.state === 'cancelled'" role="status">导出已取消，未发布文件。</p>
  <p v-else-if="task?.error" class="inline-error" role="alert">{{ task.error }}</p>
  <p v-if="task?.result && !receipt" class="inline-warn" role="status">导出回执格式无法读取。</p>
  <div v-if="receipt" role="status" style="overflow-wrap: anywhere">
    <UiCallout
      v-if="
        'badRegions' in receipt && Array.isArray(receipt.badRegions) && receipt.readFaultsDetected
      "
      tone="warn"
    >
      镜像含补零：{{ receipt.badRegions.length }} 处坏区，共 {{ receipt.syntheticBytes }} 字节。
    </UiCallout>
    <p>
      已导出 {{ receipt.bytes }} 字节<span v-if="'recordCount' in receipt">
        · {{ receipt.recordCount }} 条记录</span
      ><span v-if="'linesWritten' in receipt"> · {{ receipt.linesWritten }} 行</span>：{{
        receipt.destination
      }}
    </p>
    <p class="mono">SHA-256 {{ receipt.sha256 }}</p>
  </div>
</template>
