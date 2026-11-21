<script setup lang="ts">
defineProps<{
  title: string;
  description?: string;
}>();
</script>

<template>
  <div class="ui-empty">
    <div v-if="$slots.icon" class="ui-empty-icon" aria-hidden="true"><slot name="icon" /></div>
    <p class="ui-empty-title">{{ title }}</p>
    <p v-if="description" class="ui-empty-desc">{{ description }}</p>
    <div v-if="$slots.actions" class="ui-empty-actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.ui-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 28px 20px;
  gap: 8px;
  color: var(--text-3);
}
.ui-empty-icon {
  color: var(--text-3);
  margin-bottom: 4px;
}
.ui-empty-title {
  font-size: var(--fs-md);
  font-weight: 600;
  color: var(--text-2);
}
.ui-empty-desc {
  font-size: var(--fs-sm);
  color: var(--text-3);
  max-width: 360px;
  line-height: 1.6;
}
.ui-empty-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
</style>
