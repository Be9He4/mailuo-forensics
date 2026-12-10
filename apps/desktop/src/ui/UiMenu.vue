<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, useId } from 'vue';

export interface UiMenuItem {
  id: string;
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
}

const props = withDefaults(
  defineProps<{
    items: UiMenuItem[];
    ariaLabel?: string;
  }>(),
  { ariaLabel: '上下文菜单' },
);

const emit = defineEmits<{
  select: [id: string];
  close: [];
}>();

const anchorEl = ref<HTMLElement | null>(null);
const popoverEl = ref<HTMLElement | null>(null);
const groupEl = ref<HTMLElement | null>(null);
const point = reactive({ x: 0, y: 0 });
const fallbackPos = reactive<{ left?: string; top?: string }>({});

const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
const anchorToken = `--ui-menu-${uid}`;

const supportsFocusGroup =
  typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
const supportsAnchorArea =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('position-area', 'block-end')
    : false;
const supportsImplicitSource =
  typeof ToggleEvent !== 'undefined' && 'source' in ToggleEvent.prototype;

const needsExplicitAnchor = supportsAnchorArea && !supportsImplicitSource;

const anchorStyle = computed<Record<string, string>>(() => ({
  left: `${point.x}px`,
  top: `${point.y}px`,
  ...(needsExplicitAnchor ? { anchorName: anchorToken } : {}),
}));

const popoverStyle = computed<Record<string, string>>(() => {
  const style: Record<string, string> = {};
  if (needsExplicitAnchor) style.positionAnchor = anchorToken;
  if (!supportsAnchorArea && fallbackPos.left && fallbackPos.top) {
    style.left = fallbackPos.left;
    style.top = fallbackPos.top;
  }
  return style;
});

const groupAttrs = computed<Record<string, string | undefined>>(() => ({
  focusgroup: 'menu nomemory',
  role: supportsFocusGroup ? undefined : 'menu',
}));

let returnFocusEl: HTMLElement | null = null;
let suppressCloseEmit = false;
let listenersAttached = false;

function enabledItems(): HTMLButtonElement[] {
  if (!groupEl.value) return [];
  return [...groupEl.value.querySelectorAll<HTMLButtonElement>('button')].filter(
    (btn) => !btn.disabled && btn.getAttribute('aria-disabled') !== 'true',
  );
}

function restoreFocus(fromPointer: boolean) {
  const target = returnFocusEl;
  returnFocusEl = null;
  if (!target || !target.isConnected) return;
  try {
    target.focus({
      preventScroll: true,
      focusVisible: !fromPointer,
    } as FocusOptions & { focusVisible?: boolean });
  } catch {
    target.focus({ preventScroll: true });
  }
}

function positionFallback() {
  const el = popoverEl.value;
  if (!el) return;
  const margin = 8;
  const rect = el.getBoundingClientRect();
  let left = point.x;
  let top = point.y;
  if (left + rect.width > window.innerWidth - margin) {
    left = Math.max(margin, point.x - rect.width);
  }
  if (top + rect.height > window.innerHeight - margin) {
    top = Math.max(margin, point.y - rect.height);
  }
  left = Math.max(margin, Math.min(left, window.innerWidth - rect.width - margin));
  top = Math.max(margin, Math.min(top, window.innerHeight - rect.height - margin));
  fallbackPos.left = `${Math.round(left)}px`;
  fallbackPos.top = `${Math.round(top)}px`;
}

function onOutsideFocusIn(event: FocusEvent) {
  const target = event.target as Node | null;
  if (target && popoverEl.value && !popoverEl.value.contains(target)) {
    close({ restoreFocus: false });
  }
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (!popoverEl.value?.matches(':popover-open')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close({ restoreFocus: true, fromPointer: false });
  } else if (event.key === 'Tab') {
    close({ restoreFocus: false });
  }
}

function attachListeners() {
  if (listenersAttached) return;
  listenersAttached = true;
  document.addEventListener('focusin', onOutsideFocusIn);
  document.addEventListener('keydown', onDocumentKeydown, true);
}

function detachListeners() {
  if (!listenersAttached) return;
  listenersAttached = false;
  document.removeEventListener('focusin', onOutsideFocusIn);
  document.removeEventListener('keydown', onDocumentKeydown, true);
}

function onToggle(event: Event) {
  const state = (event as ToggleEvent).newState;
  if (state === 'open') {
    attachListeners();
    if (!supportsAnchorArea) positionFallback();
  } else {
    detachListeners();
    if (!suppressCloseEmit) emit('close');
  }
}

function onKeydown(event: KeyboardEvent) {
  const navKeys = supportsFocusGroup ? ['Home', 'End'] : ['ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!navKeys.includes(event.key)) return;
  const items = enabledItems();
  if (!items.length) return;
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : current < 0
          ? event.key === 'ArrowUp'
            ? items.length - 1
            : 0
          : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
  event.preventDefault();
  event.stopImmediatePropagation();
  items[next]?.focus({ preventScroll: true });
}

function onItemPointerMove(event: PointerEvent) {
  const btn = event.currentTarget as HTMLButtonElement | null;
  if (!btn || btn.disabled) return;
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  if (!hit || !btn.contains(hit)) return;
  if (document.activeElement !== btn) {
    try {
      btn.focus({
        preventScroll: true,
        focusVisible: false,
      } as FocusOptions & { focusVisible?: boolean });
    } catch {
      btn.focus({ preventScroll: true });
    }
  }
}

function choose(item: UiMenuItem, event: MouseEvent) {
  if (item.disabled) return;
  const fromPointer = event.detail !== 0;
  close({ restoreFocus: true, fromPointer });
  emit('select', item.id);
}

async function openAt(
  x: number,
  y: number,
  options?: { source?: HTMLElement | null; fromKeyboard?: boolean },
) {
  point.x = Math.max(0, Math.min(x, window.innerWidth));
  point.y = Math.max(0, Math.min(y, window.innerHeight));
  returnFocusEl =
    options?.source ??
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const fromKeyboard = Boolean(options?.fromKeyboard);
  await nextTick();
  const pop = popoverEl.value as
    | (HTMLElement & {
        showPopover: (opts?: { source?: HTMLElement }) => void;
        hidePopover: () => void;
      })
    | null;
  if (!pop || !props.items.length) return;
  if (pop.matches(':popover-open')) {
    suppressCloseEmit = true;
    try {
      pop.hidePopover();
    } finally {
      suppressCloseEmit = false;
    }
  }
  if (!supportsAnchorArea) {
    fallbackPos.left = `${Math.round(point.x)}px`;
    fallbackPos.top = `${Math.round(point.y)}px`;
  }
  try {
    if (anchorEl.value) pop.showPopover({ source: anchorEl.value });
    else pop.showPopover();
  } catch {
    pop.showPopover();
  }
  // Attach dismiss listeners and move keyboard focus immediately so fast Escape/Tab
  // cannot race ahead of the asynchronously queued popover toggle event.
  attachListeners();
  if (!supportsAnchorArea) positionFallback();
  if (fromKeyboard) {
    enabledItems()[0]?.focus({ preventScroll: true });
  }
}

function close(options?: { restoreFocus?: boolean; fromPointer?: boolean }) {
  detachListeners();
  const pop = popoverEl.value as (HTMLElement & { hidePopover: () => void }) | null;
  if (options?.restoreFocus) restoreFocus(Boolean(options.fromPointer));
  else returnFocusEl = null;
  if (pop?.matches(':popover-open')) pop.hidePopover();
}

onBeforeUnmount(() => {
  detachListeners();
});

defineExpose({ openAt, close });
</script>

<template>
  <Teleport to="body">
    <div ref="anchorEl" class="ui-menu-anchor" aria-hidden="true" :style="anchorStyle"></div>
    <div
      ref="popoverEl"
      class="ui-menu-popover"
      popover="auto"
      :style="popoverStyle"
      @toggle="onToggle"
      @contextmenu.prevent
    >
      <div
        ref="groupEl"
        class="ui-menu-list"
        v-bind="groupAttrs"
        :aria-label="ariaLabel"
        @keydown="onKeydown"
      >
        <template v-for="item in items" :key="item.id">
          <hr v-if="item.dividerBefore" class="ui-menu-divider" />
          <button
            type="button"
            :role="supportsFocusGroup ? undefined : 'menuitem'"
            :disabled="item.disabled"
            :class="['ui-menu-item', { danger: item.danger }]"
            @pointermove="onItemPointerMove"
            @click="choose(item, $event)"
          >
            <span class="ui-menu-label">{{ item.label }}</span>
            <span v-if="item.hint" class="hint" aria-hidden="true">{{ item.hint }}</span>
          </button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<style>
.ui-menu-anchor {
  position: fixed;
  width: 0;
  height: 0;
  margin: 0;
  padding: 0;
  border: 0;
  pointer-events: none;
  overflow: hidden;
}

.ui-menu-popover[popover] {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  overflow: visible;
}

@supports (position-area: block-end) {
  .ui-menu-popover[popover]:has(> [focusgroup~='menu']) {
    position-area: block-end span-inline-end;
    position-try-fallbacks:
      flip-block,
      flip-inline,
      flip-block flip-inline;
    inset: auto;
    margin: 0;
  }
}

@supports not (position-area: block-end) {
  .ui-menu-popover[popover] {
    position: fixed;
    inset: auto;
    margin: 0;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .ui-menu-popover[popover]:has(> [focusgroup~='menu']) {
    opacity: 0;
    translate: 0 -4px;
    transition: opacity, translate, display, overlay;
    transition-duration: 0.14s;
    transition-behavior: allow-discrete;
  }

  .ui-menu-popover[popover]:has(> [focusgroup~='menu']):popover-open {
    opacity: 1;
    translate: 0 0;
    transition-duration: 0.1s;
    @starting-style {
      opacity: 0;
      translate: 0 -4px;
    }
  }
}
</style>

<style scoped>
.ui-menu-list {
  min-width: 184px;
  max-width: min(280px, calc(100vw - 16px));
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  background: var(--pane);
  border: 1px solid color-mix(in srgb, var(--line) 82%, var(--text-3));
  border-radius: var(--radius);
  padding: 4px;
  box-shadow: var(--shadow-popup);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ui-menu-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  text-align: left;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  font-size: var(--fs-sm);
  line-height: 1.4;
  color: var(--text);
  white-space: nowrap;
}

.ui-menu-item:hover:not(:disabled) {
  background: var(--hover);
}

.ui-menu-item:focus:not(:focus-visible):not(:disabled) {
  outline: none;
  background: var(--hover);
}

.ui-menu-item:focus-visible:not(:disabled) {
  background: var(--hover);
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.ui-menu-item.danger {
  color: var(--error);
}

.ui-menu-item.danger:hover:not(:disabled),
.ui-menu-item.danger:focus:not(:disabled) {
  background: var(--error-wash);
}

.ui-menu-item:disabled {
  opacity: 0.62;
  color: var(--text-2);
  cursor: not-allowed;
}

.ui-menu-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ui-menu-item .hint {
  margin-inline-start: auto;
  font-size: var(--fs-xs);
  color: var(--text-3);
}

.ui-menu-divider {
  border: 0;
  border-top: 1px solid var(--line-soft);
  margin: 4px 2px;
}
</style>
