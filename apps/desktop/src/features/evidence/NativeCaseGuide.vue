<script setup lang="ts">
import UiCallout from '../../ui/UiCallout.vue';

defineProps<{ disabled?: boolean; raw?: string }>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <UiCallout class="native-case-guide">
    <div role="status">
      <strong>当前检材尚未打开原生派生案件</strong>
      <div>打开后可访问此检材的原生分析库，与顶栏的工作区案件分开。</div>
    </div>
    <details class="guide-details">
      <summary>技术详情</summary>
      <code class="mono">CASE_NOT_OPEN</code>
      <p v-if="raw" class="mono">{{ raw }}</p>
    </details>
    <template #actions>
      <button class="button small primary" :disabled="disabled" @click="emit('open')">
        打开原生案件
      </button>
    </template>
  </UiCallout>
</template>

<style scoped>
.guide-details p {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
