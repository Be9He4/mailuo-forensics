<script setup lang="ts">
import { ChevronRight } from '@lucide/vue';

withDefaults(
  defineProps<{
    title: string;
    open?: boolean;
  }>(),
  { open: false },
);
</script>

<template>
  <details class="ui-disclosure" :open="open || undefined">
    <summary class="ui-disclosure-summary">
      <ChevronRight :size="14" class="ui-disclosure-arrow" aria-hidden="true" />
      <span>{{ title }}</span>
      <slot name="meta" />
    </summary>
    <div class="ui-disclosure-body">
      <slot />
    </div>
  </details>
</template>

<style scoped>
.ui-disclosure {
  border-top: 1px solid var(--line-soft);
}
.ui-disclosure-summary {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 0;
  cursor: pointer;
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--text-2);
  list-style: none;
  user-select: none;
}
.ui-disclosure-summary::-webkit-details-marker {
  display: none;
}
.ui-disclosure-summary:hover {
  color: var(--text);
}
.ui-disclosure-arrow {
  flex-shrink: 0;
  color: var(--text-3);
  transition: transform 0.14s ease;
}
.ui-disclosure[open] > .ui-disclosure-summary .ui-disclosure-arrow {
  transform: rotate(90deg);
}
.ui-disclosure-body {
  padding-bottom: 10px;
}
</style>
