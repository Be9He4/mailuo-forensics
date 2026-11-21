<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';

export interface UiTabItem {
  id: string;
  label: string;
  count?: number | string | null;
  disabled?: boolean;
}

const props = defineProps<{
  tabs: UiTabItem[];
  modelValue: string;
  ariaLabel?: string;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const listEl = ref<HTMLElement | null>(null);
const supportsFocusGroup =
  typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;

const tablistAttrs = computed<Record<string, string | undefined>>(() => ({
  focusgroup: 'tablist nomemory',
  role: supportsFocusGroup ? undefined : 'tablist',
}));

function enabledTabButtons(): HTMLButtonElement[] {
  if (!listEl.value) return [];
  return [...listEl.value.querySelectorAll<HTMLButtonElement>('button')].filter(
    (btn) => !btn.disabled,
  );
}

function onKeydown(event: KeyboardEvent) {
  const keys = supportsFocusGroup
    ? ['Home', 'End']
    : ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  const buttons = enabledTabButtons();
  if (!buttons.length) return;
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (current < 0) return;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (current + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
  event.preventDefault();
  buttons[next]?.focus();
}

watch(
  () => props.modelValue,
  () => {
    void nextTick(() => {
      const selected = listEl.value?.querySelector<HTMLElement>('[aria-selected="true"]');
      selected?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        container: 'nearest',
      } as ScrollIntoViewOptions);
    });
  },
);
</script>

<template>
  <div
    ref="listEl"
    class="ui-tabs"
    v-bind="tablistAttrs"
    :aria-label="ariaLabel"
    @keydown="onKeydown"
  >
    <button
      v-for="tab in tabs"
      :key="tab.id"
      type="button"
      :role="supportsFocusGroup ? undefined : 'tab'"
      :tabindex="supportsFocusGroup ? undefined : modelValue === tab.id ? 0 : -1"
      :aria-selected="modelValue === tab.id ? 'true' : 'false'"
      :focusgroupstart="modelValue === tab.id ? '' : undefined"
      :disabled="tab.disabled"
      class="ui-tab"
      @click="emit('update:modelValue', tab.id)"
    >
      <span>{{ tab.label }}</span>
      <span v-if="tab.count !== undefined && tab.count !== null" class="ui-tab-count mono">{{
        tab.count
      }}</span>
    </button>
  </div>
</template>

<style scoped>
.ui-tabs {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  scroll-snap-type: inline proximity;
}
.ui-tab {
  flex: none;
  scroll-snap-align: start;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  font-size: var(--fs-sm);
  font-weight: 500;
  color: var(--text-2);
  white-space: nowrap;
  position: relative;
}
.ui-tab:hover:not(:disabled) {
  background: var(--hover);
  color: var(--text);
}
.ui-tab[aria-selected='true'] {
  color: var(--text);
  background: var(--pane);
}
.ui-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 6px 0;
  border-block-end: 2px solid var(--accent);
}
.ui-tab-count {
  font-size: var(--fs-xs);
  color: var(--text-3);
  padding: 0 4px;
  border-radius: 3px;
  background: var(--bg);
}
.ui-tab[aria-selected='true'] .ui-tab-count {
  color: var(--accent);
}
</style>
