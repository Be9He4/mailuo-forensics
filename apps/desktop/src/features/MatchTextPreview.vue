<script setup lang="ts">
import { computed } from 'vue';
import type { Preview } from '../../../../packages/contracts/src/index';
import { searchTextParts } from '../lib/search-text';
const props = defineProps<{
  preview: Preview;
  offset: string;
  length: string;
  encoding: 'UTF-8' | 'UTF-16LE';
}>();
const parts = computed(() =>
  searchTextParts(props.preview, props.offset, props.length, props.encoding),
);
</script>
<template>
  <div class="preview-source">按搜索编码 {{ encoding }} 解码此窗口 · 命中字节偏移 {{ offset }}</div>
  <pre
    aria-label="命中文本窗口"
  ><span>{{parts.prefix}}</span><mark>{{parts.matched}}</mark><span>{{parts.suffix}}</span></pre>
  <p v-if="parts.boundaryAdjusted" class="preview-source">
    窗口上下文存在不完整或不可解码字符，已截断边界或使用替代字符；原始字节保留在十六进制视图。
  </p>
</template>
