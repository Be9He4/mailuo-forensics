<script setup lang="ts">
withDefaults(
  defineProps<{
    tone?: 'ok' | 'warn' | 'error' | 'neutral' | 'accent' | 'unverified';
    label?: string;
    dot?: boolean;
  }>(),
  { tone: 'neutral', dot: true },
);
</script>

<template>
  <span :class="['ui-status', `tone-${tone}`]">
    <span v-if="dot" class="ui-status-dot" aria-hidden="true"></span>
    <slot>{{ label }}</slot>
  </span>
</template>

<style scoped>
.ui-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-xs);
  line-height: 1.4;
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--line);
  color: var(--text-2);
  background: transparent;
  white-space: nowrap;
}
.ui-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-3);
  flex-shrink: 0;
}
.ui-status.tone-ok {
  color: var(--ok);
  border-color: color-mix(in srgb, var(--ok) 35%, transparent);
}
.ui-status.tone-ok .ui-status-dot {
  background: var(--ok);
}
.ui-status.tone-warn {
  color: var(--warn);
  border-color: color-mix(in srgb, var(--warn) 35%, transparent);
}
.ui-status.tone-warn .ui-status-dot {
  background: var(--warn);
}
.ui-status.tone-unverified {
  color: var(--warn);
  border-style: dashed;
  border-color: color-mix(in srgb, var(--warn) 55%, transparent);
}
.ui-status.tone-unverified .ui-status-dot {
  background: var(--warn);
}
.ui-status.tone-error {
  color: var(--error);
  border-color: color-mix(in srgb, var(--error) 40%, transparent);
}
.ui-status.tone-error .ui-status-dot {
  background: var(--error);
}
.ui-status.tone-accent {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 40%, transparent);
}
.ui-status.tone-accent .ui-status-dot {
  background: var(--accent);
}
</style>
