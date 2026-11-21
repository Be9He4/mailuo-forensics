<script setup lang="ts">
import type { FileRecord } from '../../../../packages/contracts/src/index';
import { formatDisplayTime } from '../lib/format';

defineProps<{ file: FileRecord; compact?: boolean }>();
const sourceLabels = {
  'ntfs-directory-index': 'NTFS 目录索引（$FILE_NAME）',
  'ntfs-mft-file-name': 'NTFS MFT 记录（$FILE_NAME）',
};
const shortSourceLabels = {
  'ntfs-directory-index': '$FILE_NAME(索引)',
  'ntfs-mft-file-name': '$FILE_NAME(MFT)',
};
</script>

<template>
  <span class="file-modified-time" :title="file.modifiedAt || '未知'">
    <template v-if="compact">
      {{ file.modifiedAt ? formatDisplayTime(file.modifiedAt) : '未知' }}
      <span
        v-if="file.modifiedAt && file.modifiedAtSource && shortSourceLabels[file.modifiedAtSource]"
        class="muted file-time-source-compact"
        :title="sourceLabels[file.modifiedAtSource]"
      >
        {{ shortSourceLabels[file.modifiedAtSource] }}
      </span>
    </template>
    <template v-else>
      {{
        file.modifiedAt && !file.native
          ? new Date(file.modifiedAt).toLocaleString('zh-CN')
          : file.modifiedAt || '未知'
      }}
      <span
        v-if="file.modifiedAt && file.modifiedAtSource && sourceLabels[file.modifiedAtSource]"
        class="muted file-time-source"
      >
        {{ sourceLabels[file.modifiedAtSource] }}
      </span>
    </template>
  </span>
</template>

<style scoped>
.file-time-source {
  display: block;
  font-size: var(--fs-xs);
}
.file-time-source-compact {
  margin-left: 6px;
  font-size: var(--fs-xs);
}
</style>
