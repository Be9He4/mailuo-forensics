<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import type { ZipMemberResult, ZipPreview, ZipPreviewEntry } from '@contracts';
import { invoke } from '../lib/bridge';
import UiCallout from '../ui/UiCallout.vue';
import UiDataTable from '../ui/UiDataTable.vue';
import UiKeyValue from '../ui/UiKeyValue.vue';
import SourceRefDetails from './SourceRefDetails.vue';
import { usePreviewRead } from './usePreviewRead';

const props = defineProps<{
  data: ZipPreview;
  evidenceId: string;
  path: string;
  revision: number;
}>();
const member = shallowRef<ZipPreviewEntry>();
const mode = ref<'text' | 'hex'>('text');
const page = ref(0);
const hexPage = ref(0);
const pageSize = 50;
const hexPageBytes = 4096;
const { read, busy, error, result } = usePreviewRead<ZipMemberResult>(() => [
  props.data,
  props.evidenceId,
  props.path,
  props.revision,
]);
const rows = computed(() => [
  {
    label: '成员 / 文件 / 目录',
    value: `${props.data.entryCount} / ${props.data.fileCount} / ${props.data.dirCount}`,
  },
  {
    label: '压缩 / 原始字节',
    value: `${props.data.totalCompressed} / ${props.data.totalUncompressed}`,
    mono: true,
  },
  { label: '加密成员', value: props.data.encryptedCount },
  ...(props.data.comment ? [{ label: '归档备注', value: props.data.comment }] : []),
]);
const duplicatePaths = computed(() => {
  const seen = new Set<string>(),
    duplicates = new Set<string>();
  for (const entry of props.data.entries) {
    if (seen.has(entry.path)) duplicates.add(entry.path);
    seen.add(entry.path);
  }
  return duplicates;
});
const hex = computed(() => {
  const offset = hexPage.value * hexPageBytes;
  return (
    result.value?.data.data.slice(offset * 2, (offset + hexPageBytes) * 2).match(/.{1,32}/g) ?? []
  )
    .map(
      (line, i) =>
        `${(offset + i * 16).toString(16).padStart(8, '0')}  ${line.match(/../g)?.join(' ')}`,
    )
    .join('\n');
});
const isPrefix = computed(
  () =>
    result.value && member.value && BigInt(result.value.data.bytesRead) < BigInt(member.value.size),
);
const kinds = { file: '文件', dir: '目录', symlink: '符号链接', other: '不可读' } as const;
function open(entry: ZipPreviewEntry) {
  member.value = entry;
  mode.value = 'text';
  hexPage.value = 0;
  void read(async () => {
    const response = await invoke<ZipMemberResult>({
      operation: 'files.zipMember',
      evidenceId: props.evidenceId,
      path: props.path,
      memberPath: entry.path,
      maxBytes: 1024 * 1024,
    });
    const { maxBytes, bytesRead } = response.data;
    if (bytesRead !== (BigInt(entry.size) > BigInt(maxBytes) ? maxBytes : Number(entry.size)))
      throw new Error('ZIP 成员实际读取长度与中央目录及读取上限不符。');
    return response;
  });
}
</script>

<template>
  <UiKeyValue :rows="rows" />
  <section aria-label="ZIP 成员列表" class="zip-entries">
    <UiCallout v-if="duplicatePaths.size" tone="warn">
      列表含无法按路径区分的同名成员；这些行不可读取。
    </UiCallout>
    <UiDataTable :max-height="'264px'">
      <template #head>
        <tr>
          <th scope="col">成员路径</th>
          <th scope="col">类型 / 加密</th>
          <th scope="col">压缩方式</th>
          <th scope="col" class="align-right">压缩 / 原始 B</th>
        </tr>
      </template>
      <tr
        v-for="(entry, i) in data.entries.slice(page * pageSize, (page + 1) * pageSize)"
        :key="i"
        :class="{ selected: entry === member }"
      >
        <td class="member-path">
          <button
            v-if="entry.kind === 'file' && !duplicatePaths.has(entry.path)"
            class="member-open"
            :aria-label="'读取成员 ' + entry.path"
            :aria-pressed="entry === member"
            @click="open(entry)"
          >
            {{ entry.path }}
          </button>
          <span v-else>{{ entry.path }}</span>
        </td>
        <td>{{ kinds[entry.kind] }}{{ entry.encrypted ? ' · 已加密' : '' }}</td>
        <td>{{ entry.method }}</td>
        <td class="num">{{ entry.compressedSize }} / {{ entry.size }}</td>
      </tr>
      <template #empty
        ><p v-if="!data.entries.length" class="muted">当前解析窗口未列出成员。</p></template
      >
    </UiDataTable>
    <div v-if="data.entries.length > pageSize" class="structured-actions">
      <button class="button small" :disabled="page === 0" @click="page--">上一页成员</button>
      <span role="status">{{ page + 1 }} / {{ Math.ceil(data.entries.length / pageSize) }} 页</span>
      <button
        class="button small"
        :disabled="(page + 1) * pageSize >= data.entries.length"
        @click="page++"
      >
        下一页成员
      </button>
    </div>
  </section>
  <section v-if="member" aria-label="ZIP 成员内容" class="zip-member">
    <h4>{{ member.path }}</h4>
    <p v-if="busy" role="status">正在读取成员…</p>
    <UiCallout v-if="error" tone="error" role="alert">{{ error }}</UiCallout>
    <template v-if="result">
      <div class="structured-actions">
        <div class="segmented" role="group" aria-label="成员内容显示方式">
          <button
            :class="{ active: mode === 'text' }"
            :aria-pressed="mode === 'text'"
            @click="mode = 'text'"
          >
            成员文本
          </button>
          <button
            :class="{ active: mode === 'hex' }"
            :aria-pressed="mode === 'hex'"
            @click="mode = 'hex'"
          >
            成员十六进制
          </button>
        </div>
        <span class="muted">{{ result.data.bytesRead }} / {{ member.size }} 字节</span>
      </div>
      <UiCallout v-if="isPrefix" tone="warn">
        成员超出 1 MiB 预览上限，仅显示开头，未校验整个成员。
      </UiCallout>
      <UiCallout v-else-if="result.data.reachedLimit" tone="info">
        读取达到上限；引擎未报告完整成员的校验状态。
      </UiCallout>
      <UiCallout v-if="mode === 'text' && result.data.utf8Replaced" tone="warn">
        读取窗口含无效或不完整的 UTF-8 序列；文本以 � 替换，原字节请看十六进制。
      </UiCallout>
      <pre class="structured-code" :class="{ 'member-hex': mode === 'hex' }">{{
        result.data.bytesRead ? (mode === 'hex' ? hex : result.data.text) : '空成员'
      }}</pre>
      <div v-if="mode === 'hex' && result.data.bytesRead > hexPageBytes" class="structured-actions">
        <button class="button small" :disabled="hexPage === 0" @click="hexPage--">
          上一页字节
        </button>
        <span role="status"
          >{{ hexPage + 1 }} / {{ Math.ceil(result.data.bytesRead / hexPageBytes) }} 页</span
        >
        <button
          class="button small"
          :disabled="(hexPage + 1) * hexPageBytes >= result.data.bytesRead"
          @click="hexPage++"
        >
          下一页字节
        </button>
      </div>
      <SourceRefDetails :source="result.sourceRef" />
    </template>
  </section>
</template>

<style scoped>
.zip-entries,
.zip-member {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.zip-member h4 {
  margin: 0;
  overflow-wrap: anywhere;
}
.member-path {
  min-width: 110px;
  overflow-wrap: anywhere;
}
.zip-entries :deep(.ui-table th),
.zip-entries :deep(.ui-table td) {
  padding-inline: 6px;
}
.zip-entries :deep(.ui-table th.align-right) {
  white-space: normal;
}
.member-open {
  color: var(--accent);
  text-align: left;
  text-decoration: underline;
  overflow-wrap: anywhere;
}
.member-hex {
  white-space: pre;
}
</style>
