<script setup lang="ts">
import { X } from '@lucide/vue';

defineProps<{
  selectedFiles: ReadonlyMap<string, { name: string; directory: string }>;
  batchExportRoot: string;
  browseBusy: boolean;
  nativeFileBusy: boolean;
  loading: boolean;
}>();

const emit = defineEmits<{
  'update:batchExportRoot': [value: string];
  clear: [];
  runBatch: [exporting: boolean];
  removeFile: [nodeId: string];
}>();
</script>

<template>
  <div :class="['browser-toolbar batch-toolbar', { 'has-selection': selectedFiles.size > 0 }]">
    <strong aria-live="polite">已选 {{ selectedFiles.size }} 个文件</strong>
    <span v-if="!selectedFiles.size" class="batch-hint">勾选文件后可批量 SHA-256 或核验导出</span>
    <template v-else>
      <button class="button small" :disabled="nativeFileBusy" @click="emit('clear')">
        清空选择
      </button>
      <button
        class="button small"
        :disabled="browseBusy || nativeFileBusy || loading"
        @click="emit('runBatch', false)"
      >
        批量 SHA-256
      </button>
    </template>
    <input
      :value="batchExportRoot"
      class="input mono"
      aria-label="批量导出目录"
      placeholder="导出父目录（可留空，导出时选择）"
      @input="emit('update:batchExportRoot', ($event.target as HTMLInputElement).value)"
    />
    <button
      v-if="selectedFiles.size"
      class="button small primary"
      :disabled="browseBusy || nativeFileBusy || loading"
      @click="emit('runBatch', true)"
    >
      批量核验导出
    </button>
  </div>

  <details v-if="selectedFiles.size" class="batch-selection">
    <summary>查看已选文件 <span class="muted">· 可跨目录继续勾选</span></summary>
    <ul aria-label="已选文件">
      <li v-for="[nodeId, item] in selectedFiles" :key="nodeId">
        <div>
          <strong>{{ item.name }}</strong>
          <small class="muted mono">{{ item.directory }}</small>
        </div>
        <button
          type="button"
          class="icon-button"
          :aria-label="'取消勾选 ' + item.name + '（' + item.directory + '）'"
          :disabled="nativeFileBusy || loading"
          @click="emit('removeFile', nodeId)"
        >
          <X :size="14" />
        </button>
      </li>
    </ul>
  </details>
</template>
