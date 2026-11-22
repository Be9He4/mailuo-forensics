<script setup lang="ts">
import { computed, ref } from 'vue';
import type { VimSwapPreview } from '@contracts';
import UiCallout from '../ui/UiCallout.vue';
import UiKeyValue from '../ui/UiKeyValue.vue';

const props = defineProps<{ data: VimSwapPreview }>();
const page = ref(0);
const pageSize = 100;
const rows = computed(() => {
  const { meta, bytesRead, dataBlockCount, pointerBlockCount, unknownBlockCount } = props.data;
  return [
    { label: '原文件名（头部）', value: meta.fname, mono: true },
    { label: 'Vim 版本', value: meta.version },
    { label: '用户 / 主机', value: [meta.user, meta.host].filter(Boolean).join(' / ') },
    { label: '头部修改时间', value: meta.mtimeIso },
    { label: '读取 / 页大小（字节）', value: `${bytesRead} / ${meta.pageSize}`, mono: true },
    {
      label: '数据块 / 指针块 / 未知块',
      value: `${dataBlockCount} / ${pointerBlockCount} / ${unknownBlockCount}`,
      mono: true,
    },
  ];
});
</script>

<template>
  <UiKeyValue :rows="rows" :raw="data.meta" raw-label="完整交换文件头（JSON）" />
  <UiCallout v-if="data.encrypted" tone="warn"
    >原生报告标记疑似加密；不能据此推断原文件内容。</UiCallout
  >
  <section aria-label="恢复文本">
    <h4>恢复文本 · {{ data.lines.length }} 行</h4>
    <p class="muted">原生按数据块扫描提取，行序不代表原缓冲区顺序。</p>
    <pre v-if="data.lines.length" class="structured-code">{{
      data.lines.slice(page * pageSize, (page + 1) * pageSize).join('\n')
    }}</pre>
    <p v-else>当前读取窗口未恢复文本行。</p>
    <div v-if="data.lines.length > pageSize" class="structured-actions">
      <button class="button small" :disabled="page === 0" @click="page--">上一页</button>
      <span role="status">{{ page + 1 }} / {{ Math.ceil(data.lines.length / pageSize) }} 页</span>
      <button
        class="button small"
        :disabled="(page + 1) * pageSize >= data.lines.length"
        @click="page++"
      >
        下一页
      </button>
    </div>
  </section>
</template>
