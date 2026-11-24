<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { StructuredFormat, StructuredPreviewResult } from '@contracts';
import { invoke } from '../lib/bridge';
import UiCallout from '../ui/UiCallout.vue';
import BinaryPreview from './BinaryPreview.vue';
import GgufPreview from './GgufPreview.vue';
import ZipPreview from './ZipPreview.vue';
import VimSwapPreview from './VimSwapPreview.vue';
import SourceRefDetails from './SourceRefDetails.vue';
import { usePreviewRead } from './usePreviewRead';

const props = defineProps<{ evidenceId: string; path: string; name: string; revision: number }>();
const formats: Record<StructuredFormat, string> = {
  'files.binary': '二进制（PE / ELF / Mach-O）',
  'files.gguf': 'GGUF',
  'files.zip': 'ZIP 归档',
  'files.vimSwap': 'Vim Swap',
};
function suggest(name: string): StructuredFormat {
  if (/\.gguf$/i.test(name)) return 'files.gguf';
  if (/\.zip$/i.test(name)) return 'files.zip';
  if (/\.sw[a-p]$/i.test(name)) return 'files.vimSwap';
  return 'files.binary';
}
const format = ref<StructuredFormat>(suggest(props.name));
watch(
  () => [props.evidenceId, props.path, props.name, props.revision],
  () => {
    format.value = suggest(props.name);
  },
  { flush: 'sync' },
);

type Result = Exclude<StructuredPreviewResult, { operation: 'files.zipMember' }>;
const { result, busy, error, read } = usePreviewRead<Result>(() => [
  props.evidenceId,
  props.path,
  props.revision,
  format.value,
]);
const notices = computed(() => {
  const r = result.value;
  if (!r) return [];
  switch (r.operation) {
    case 'files.binary':
      return [
        ...(r.data.truncated ? ['文件读取已截断，结构报告可能不完整。'] : []),
        ...r.data.parseWarnings,
      ];
    case 'files.gguf':
      return [...(r.data.tensorsTruncated ? ['张量列表已截断。'] : []), ...r.data.parseWarnings];
    case 'files.zip':
      return [
        ...(r.data.truncatedBytes ? ['归档读取已截断。'] : []),
        ...(r.data.entriesTruncated ? ['成员列表不完整。'] : []),
        ...r.data.warnings,
      ];
    case 'files.vimSwap':
      return [...(r.data.truncated ? ['交换文件读取已截断。'] : []), ...r.data.notes];
  }
});
function load() {
  void read(() =>
    invoke<Result>({
      operation: format.value,
      evidenceId: props.evidenceId,
      path: props.path,
    }),
  );
}
</script>

<template>
  <section class="structured-preview" aria-label="结构化预览">
    <div class="structured-actions">
      <label>
        解析格式
        <select class="input" v-model="format" aria-label="解析格式">
          <option v-for="(label, operation) in formats" :key="operation" :value="operation">
            {{ label }}
          </option>
        </select>
      </label>
      <button class="button small primary" :disabled="busy" @click="load">读取结构</button>
    </div>
    <p v-if="busy" role="status">正在读取结构…</p>
    <UiCallout v-if="error" tone="error" role="alert">{{ error }}</UiCallout>
    <template v-if="result">
      <UiCallout v-if="notices.length" tone="warn">
        <ul>
          <li v-for="(notice, i) in notices" :key="i">{{ notice }}</li>
        </ul>
      </UiCallout>
      <BinaryPreview v-if="result.operation === 'files.binary'" :data="result.data" />
      <GgufPreview v-else-if="result.operation === 'files.gguf'" :data="result.data" />
      <ZipPreview
        v-else-if="result.operation === 'files.zip'"
        :data="result.data"
        :evidence-id="evidenceId"
        :path="path"
        :revision="revision"
      />
      <VimSwapPreview v-else :data="result.data" />
      <SourceRefDetails :source="result.sourceRef" />
    </template>
  </section>
</template>

<style scoped>
.structured-preview {
  padding: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.structured-actions,
.structured-preview :deep(.structured-actions) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
}
select {
  min-height: 26px;
  max-width: 100%;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  color: var(--text);
  background: var(--bg);
}
p,
ul {
  margin: 0;
}
ul {
  padding-inline-start: 20px;
}
.structured-preview :deep(.structured-code) {
  margin: 4px 0;
  padding: 8px 10px;
  max-height: 240px;
  overflow: auto;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}
</style>
