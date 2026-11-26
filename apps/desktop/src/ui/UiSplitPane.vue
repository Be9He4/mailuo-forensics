<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  clampSplitSize,
  readSplitSize,
  saveSplitSize,
  splitPresentation,
  splitSizeForKey,
} from '../lib/split-pane';

const props = withDefaults(
  defineProps<{
    direction?: 'horizontal' | 'vertical';
    storageKey?: string;
    initialSize?: number;
    minSize?: number;
    maxSize?: number;
    secondSide?: boolean;
    /** Fixed pane shrinks to its content; the stored size acts as an upper bound. */
    fit?: boolean;
    /** Hide the fixed pane and drag handle without unmounting the flex slot. */
    collapsed?: boolean;
    /** Retain fixed-slot state during a temporary collapse. */
    retainFixed?: boolean;
    label?: string;
    paneId?: string;
    narrow?: boolean;
    drawerOpen?: boolean;
  }>(),
  {
    direction: 'horizontal',
    storageKey: '',
    initialSize: 240,
    minSize: 160,
    maxSize: 640,
    secondSide: false,
    fit: false,
    collapsed: false,
    label: '调整分栏尺寸',
    narrow: false,
    drawerOpen: false,
  },
);

const size = ref(props.initialSize);
const dragging = ref(false);
const presentation = computed(() =>
  splitPresentation(props.collapsed, props.narrow, props.drawerOpen),
);
const fixedPane = ref<HTMLElement | null>(null);
let stopDrag: (() => void) | undefined;

onMounted(() => {
  size.value = readSplitSize(localStorage, props.storageKey, props);
});
watch(
  () => presentation.value.showHandle,
  (showHandle) => {
    if (!showHandle) stopDrag?.();
  },
);

function resizeByKey(event: KeyboardEvent) {
  const next = splitSizeForKey(event, size.value, props);
  if (next === undefined) return;
  event.preventDefault();
  size.value = next;
  saveSplitSize(localStorage, props.storageKey, next);
}

function startDrag(event: MouseEvent) {
  event.preventDefault();
  stopDrag?.();
  dragging.value = true;
  const startPos = props.direction === 'horizontal' ? event.clientX : event.clientY;
  const measured =
    props.fit && fixedPane.value
      ? props.direction === 'horizontal'
        ? fixedPane.value.offsetWidth
        : fixedPane.value.offsetHeight
      : size.value;
  const startSize = clampSplitSize(measured, props);
  size.value = startSize;

  function onMove(e: MouseEvent) {
    const current = props.direction === 'horizontal' ? e.clientX : e.clientY;
    const delta = props.secondSide ? startPos - current : current - startPos;
    const next = clampSplitSize(startSize + delta, props);
    size.value = next;
  }
  function onUp() {
    dragging.value = false;
    saveSplitSize(localStorage, props.storageKey, size.value);
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    stopDrag = undefined;
  }
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  stopDrag = onUp;
}

onBeforeUnmount(() => {
  stopDrag?.();
  dragging.value = false;
});
</script>

<template>
  <div
    :class="[
      'ui-split',
      `dir-${direction}`,
      { dragging, 'fit-content': fit && !dragging, 'narrow-split': narrow },
    ]"
    :style="narrow ? undefined : { '--split-size': `${size}px` }"
  >
    <div
      v-if="secondSide"
      key="flex"
      class="ui-split-flex"
      v-show="!(narrow && presentation.showFixed)"
    >
      <slot name="flex" />
    </div>
    <div
      v-if="!secondSide && (!collapsed || retainFixed)"
      v-show="presentation.showFixed"
      :id="paneId"
      ref="fixedPane"
      class="ui-split-fixed"
    >
      <slot name="fixed" />
    </div>
    <div
      v-if="presentation.showHandle"
      class="ui-split-handle"
      role="separator"
      tabindex="0"
      :aria-label="label"
      :aria-controls="paneId"
      :aria-orientation="direction === 'horizontal' ? 'vertical' : 'horizontal'"
      :aria-valuenow="size"
      :aria-valuemin="minSize"
      :aria-valuemax="maxSize"
      @mousedown="startDrag"
      @keydown="resizeByKey"
    ></div>
    <div
      v-if="secondSide && (!collapsed || retainFixed)"
      v-show="presentation.showFixed"
      :id="paneId"
      ref="fixedPane"
      class="ui-split-fixed"
    >
      <slot name="fixed" />
    </div>
    <div
      v-if="!secondSide"
      key="flex"
      class="ui-split-flex"
      v-show="!(narrow && presentation.showFixed)"
    >
      <slot name="flex" />
    </div>
  </div>
</template>

<style scoped>
.ui-split {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.ui-split.dir-horizontal {
  flex-direction: row;
}
.ui-split.dir-vertical {
  flex-direction: column;
}
.ui-split.dir-horizontal > .ui-split-fixed {
  width: var(--split-size);
  flex-shrink: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.ui-split.dir-vertical > .ui-split-fixed {
  height: var(--split-size);
  flex-shrink: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.ui-split.fit-content.dir-horizontal > .ui-split-fixed {
  width: auto;
  max-width: var(--split-size);
}
.ui-split.fit-content.dir-vertical > .ui-split-fixed {
  height: auto;
  max-height: var(--split-size);
}
.ui-split-flex {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.ui-split-handle {
  flex-shrink: 0;
  background: var(--line);
  position: relative;
  z-index: 2;
}
.ui-split-handle::before {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--accent);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
}
.ui-split.dir-horizontal > .ui-split-handle {
  width: 1px;
  cursor: col-resize;
}
.ui-split.dir-horizontal > .ui-split-handle::after {
  content: '';
  position: absolute;
  inset: 0 -3px;
}
.ui-split.dir-vertical > .ui-split-handle {
  height: 1px;
  cursor: row-resize;
}
.ui-split.dir-vertical > .ui-split-handle::after {
  content: '';
  position: absolute;
  inset: -3px 0;
}
.ui-split.narrow-split > .ui-split-fixed {
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
}
.ui-split-handle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 0;
}
.ui-split-handle:hover::before,
.ui-split.dragging > .ui-split-handle::before {
  opacity: 1;
}
</style>
