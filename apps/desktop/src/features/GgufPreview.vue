<script setup lang="ts">
import { computed, ref } from 'vue';
import type { GgufPreview } from '@contracts';
import UiKeyValue from '../ui/UiKeyValue.vue';
import StructuredPreviewRows from './StructuredPreviewRows.vue';

const props = defineProps<{ data: GgufPreview }>();
const inspectRaw = ref(false);
const fields = computed(() => {
  const d = props.data;
  return [
    { label: '模型', value: d.name },
    { label: '架构', value: d.architecture },
    { label: 'GGUF 版本', value: d.version },
    { label: '量化', value: d.quantization },
    { label: '张量 / 参数', value: `${d.tensorCount} / ${d.totalParameters}`, mono: true },
    { label: '元数据键值数', value: d.metadataKvCount, mono: true },
    { label: '张量区起点（字节）', value: d.tensorDataOffset, mono: true },
  ];
});
const metadata = computed(() => props.data.metadata.map((m) => [m.key, m.typeName, m.value]));
const tensors = computed(() =>
  props.data.tensors.map((t) => [t.name, t.typeName, t.dimensions.join(' × '), t.offset]),
);
</script>

<template>
  <UiKeyValue :rows="fields" />
  <StructuredPreviewRows title="元数据" :columns="['键', '类型', '值']" :rows="metadata" />
  <StructuredPreviewRows
    title="张量"
    :columns="['名称', '类型', '维度', '张量区内偏移']"
    :rows="tensors"
  />
  <details @toggle="inspectRaw = ($event.currentTarget as HTMLDetailsElement).open">
    <summary>完整模型报告（JSON）</summary>
    <pre v-if="inspectRaw" class="structured-code">{{ JSON.stringify(data, null, 2) }}</pre>
  </details>
</template>
