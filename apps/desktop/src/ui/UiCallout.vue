<script setup lang="ts">
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from '@lucide/vue';

withDefaults(
  defineProps<{
    tone?: 'info' | 'warn' | 'error' | 'ok';
    role?: string;
  }>(),
  { tone: 'info', role: undefined },
);
</script>

<template>
  <div :class="['ui-callout', `tone-${tone}`]" :role="role">
    <AlertCircle v-if="tone === 'error'" :size="15" class="ui-callout-icon" aria-hidden="true" />
    <AlertTriangle
      v-else-if="tone === 'warn'"
      :size="15"
      class="ui-callout-icon"
      aria-hidden="true"
    />
    <CheckCircle2
      v-else-if="tone === 'ok'"
      :size="15"
      class="ui-callout-icon"
      aria-hidden="true"
    />
    <Info v-else :size="15" class="ui-callout-icon" aria-hidden="true" />
    <div class="ui-callout-body"><slot /></div>
    <div v-if="$slots.actions" class="ui-callout-actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.ui-callout {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--line);
  border-left-width: 3px;
  background: var(--pane-2);
  font-size: var(--fs-sm);
  line-height: 1.5;
  color: var(--text);
}
.ui-callout-icon {
  flex-shrink: 0;
}
.ui-callout-body {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.ui-callout-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.ui-callout.tone-info {
  border-left-color: var(--accent);
}
.ui-callout.tone-info .ui-callout-icon {
  color: var(--accent);
}
.ui-callout.tone-warn {
  border-left-color: var(--warn);
  background: var(--warn-wash);
}
.ui-callout.tone-warn .ui-callout-icon {
  color: var(--warn);
}
.ui-callout.tone-error {
  border-left-color: var(--error);
  background: var(--error-wash);
}
.ui-callout.tone-error .ui-callout-icon {
  color: var(--error);
}
.ui-callout.tone-ok {
  border-left-color: var(--ok);
  background: var(--ok-wash);
}
.ui-callout.tone-ok .ui-callout-icon {
  color: var(--ok);
}
</style>
