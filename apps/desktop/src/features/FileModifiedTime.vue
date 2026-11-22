<script setup lang="ts">
import { computed } from 'vue';
import type { FileRecord } from '../../../../packages/contracts/src/index';
import { formatDisplayTime } from '../lib/format';
import { modifiedSourceLabel, nativeFileTime } from './file-time';

const props = defineProps<{ file: FileRecord; compact?: boolean; sourceOnly?: boolean }>();
const native = computed(() =>
  props.file.native && !props.sourceOnly ? nativeFileTime(props.file) : null,
);
const title = computed(() =>
  native.value
    ? [
        `显示修改时间：${native.value.display}`,
        `显示时区与来源：${native.value.basis}`,
        `源修改时间（原始值）：${props.file.modifiedAt || '未知'}`,
        props.file.modifiedAtSource && `时间来源：${modifiedSourceLabel(props.file)}`,
        native.value.reason && `未转换：${native.value.reason}`,
      ]
        .filter(Boolean)
        .join('\n')
    : props.file.modifiedAt || '未知',
);
</script>

<template>
  <span class="file-modified-time" :title="title">
    <template v-if="native">
      {{ native.display }}
      <span v-if="native.unconverted" class="muted time-note">未转换</span>
      <span v-if="compact && file.modifiedAtSource" class="muted time-note">
        {{
          file.modifiedAtSource === 'ntfs-directory-index' ? '$FILE_NAME(索引)' : '$FILE_NAME(MFT)'
        }}
      </span>
    </template>
    <template v-else-if="sourceOnly">
      {{ file.modifiedAt || '未知' }}
      <span v-if="file.modifiedAtSource" class="muted time-note">{{
        modifiedSourceLabel(file)
      }}</span>
    </template>
    <template v-else>
      {{
        compact
          ? formatDisplayTime(file.modifiedAt)
          : file.modifiedAt
            ? new Date(file.modifiedAt).toLocaleString('zh-CN')
            : '未知'
      }}
    </template>
  </span>
</template>

<style scoped>
.file-modified-time {
  overflow-wrap: anywhere;
}
.time-note {
  display: block;
  font-size: var(--fs-xs);
}
</style>
