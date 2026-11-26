<script setup lang="ts">
import { ref } from 'vue';
import { CircleHelp } from '@lucide/vue';
import UiDialog from '../ui/UiDialog.vue';

const opener = ref<HTMLButtonElement>();
const open = ref(false);
</script>

<template>
  <button
    ref="opener"
    type="button"
    class="icon-button"
    title="快捷键与概念速查"
    aria-label="快捷键与概念速查"
    @click="open = true"
  >
    <CircleHelp :size="16" />
  </button>
  <UiDialog v-if="open" title="快捷键与概念速查" :return-focus="opener" @dismiss="open = false">
    <template #default="{ dismiss }">
      <h3>快捷键</h3>
      <dl class="help-shortcuts">
        <dt><kbd>Ctrl+K</kbd></dt>
        <dd>在当前原生检材中搜索文件名</dd>
        <dt><kbd>Ctrl+J</kbd></dt>
        <dd>在检材分析页展开或收起停靠工具</dd>
        <dt><kbd>↑</kbd> / <kbd>↓</kbd></dt>
        <dd>文件表聚焦时移到上一行或下一行</dd>
        <dt><kbd>Enter</kbd></dt>
        <dd>进入所选文件夹，或打开文件检视器</dd>
        <dt><kbd>Backspace</kbd></dt>
        <dd>文件表聚焦时返回上级目录</dd>
        <dt><kbd>Shift+F10</kbd></dt>
        <dd>打开当前文件行或检材的操作菜单</dd>
      </dl>
      <h3>两种记录存在哪里？</h3>
      <dl class="help-concepts">
        <dt>工作区案件</dt>
        <dd>从顶栏打开。管理检材登记、工作区书签和交付摘要。</dd>
        <dt>原生分析库</dt>
        <dd>按检材打开。保存标签、索引和分析结果；这些记录不写回原始检材。</dd>
      </dl>
      <div class="modal-actions">
        <button type="button" class="button primary" autofocus @click="dismiss">关闭速查</button>
      </div>
    </template>
  </UiDialog>
</template>

<style scoped>
h3 {
  margin-block: 0 8px;
}
dl {
  margin-block: 0 16px;
}
dt {
  color: var(--text);
  font-weight: 600;
}
dd {
  margin: 0;
  color: var(--text-2);
}
.help-shortcuts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 6px 14px;
}
.help-concepts dd + dt {
  margin-top: 6px;
}
</style>
