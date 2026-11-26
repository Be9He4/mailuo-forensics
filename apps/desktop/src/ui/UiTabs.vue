<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useMediaQuery } from '../lib/useMediaQuery';
import { tabPanel } from './tab-panel';

export interface UiTabItem {
  id: string;
  label: string;
  count?: number | string | null;
  disabled?: boolean;
  reason?: string;
  title?: string;
}

const props = defineProps<{
  tabs: UiTabItem[];
  modelValue: string;
  ariaLabel?: string;
  group: string;
  variant?: 'primary' | 'subpill' | 'rail';
}>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const compactRail = props.variant === 'rail' ? useMediaQuery('(max-width: 760px)') : null;
const vertical = computed(() => compactRail?.value === false);

const listEl = ref<HTMLElement | null>(null);
const focused = ref<string>();

function leave(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !listEl.value?.contains(event.relatedTarget))
    focused.value = undefined;
}
function enabledTabButtons(): HTMLButtonElement[] {
  if (!listEl.value) return [];
  return [...listEl.value.querySelectorAll<HTMLButtonElement>('button')].filter(
    (btn) => !btn.disabled && btn.getAttribute('aria-disabled') !== 'true',
  );
}

function onKeydown(event: KeyboardEvent) {
  const [previous, following] = vertical.value
    ? ['ArrowUp', 'ArrowDown']
    : ['ArrowLeft', 'ArrowRight'];
  if (![previous, following, 'Home', 'End'].includes(event.key)) return;
  const buttons = enabledTabButtons();
  if (!buttons.length) return;
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (current < 0) return;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (current + (event.key === previous ? -1 : 1) + buttons.length) % buttons.length;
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
    role="tablist"
    :class="`ui-tabs--${variant ?? 'primary'}`"
    :aria-label="ariaLabel"
    :aria-orientation="variant === 'rail' ? (vertical ? 'vertical' : 'horizontal') : undefined"
    @keydown="onKeydown"
    @focusout="leave"
  >
    <button
      v-for="tab in tabs"
      :key="tab.id"
      type="button"
      role="tab"
      :id="tabPanel(group, tab.id)['aria-labelledby']"
      :aria-controls="tabPanel(group, tab.id).id"
      :tabindex="
        (focused ?? modelValue) === tab.id || (!focused && !modelValue && tab === tabs[0]) ? 0 : -1
      "
      :aria-selected="modelValue === tab.id"
      :aria-disabled="tab.disabled || undefined"
      :title="tab.reason ?? tab.title"
      :aria-description="tab.reason"
      class="ui-tab"
      @focus="focused = tab.id"
      @click="!tab.disabled && emit('update:modelValue', tab.id)"
    >
      <span>{{ tab.label }}</span>
      <span v-if="tab.count !== undefined && tab.count !== null" class="ui-tab-count mono">{{
        tab.count
      }}</span>
    </button>
    <template v-for="tab in tabs" :key="'panel:' + tab.id">
      <div v-if="tab.id !== modelValue" v-bind="tabPanel(group, tab.id)" hidden />
    </template>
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
  scrollbar-width: thin;
  scrollbar-color: var(--line) transparent;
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
.ui-tab:hover:not([aria-disabled='true']) {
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
.ui-tab[aria-disabled='true'] {
  color: var(--text-3);
  cursor: not-allowed;
}
.ui-tabs--subpill {
  flex-wrap: wrap;
  overflow: visible;
}
.ui-tabs--rail {
  scrollbar-width: none;
}
.ui-tabs--rail[aria-orientation='vertical'] {
  flex-direction: column;
  align-items: stretch;
  overflow: visible;
}
.ui-tabs--subpill .ui-tab {
  padding-inline: 8px;
}
.ui-tabs--subpill .ui-tab,
.ui-tabs--rail .ui-tab {
  height: 24px;
  border-radius: var(--radius-sm);
}
.ui-tabs--subpill .ui-tab[aria-selected='true'],
.ui-tabs--rail .ui-tab[aria-selected='true'] {
  background: var(--selected);
  font-weight: 600;
}
.ui-tabs--subpill .ui-tab::after,
.ui-tabs--rail .ui-tab::after {
  content: none;
}
.ui-tab:focus-visible {
  outline-offset: -2px;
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
