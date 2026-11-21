<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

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
  },
);

const size = ref(props.initialSize);
const dragging = ref(false);
const container = ref<HTMLElement | null>(null);
const fixedPane = ref<HTMLElement | null>(null);
let stopDrag: (() => void) | undefined;

onMounted(() => {
  if (props.storageKey) {
    const saved = Number(localStorage.getItem(props.storageKey));
    if (Number.isFinite(saved) && saved >= props.minSize && saved <= props.maxSize) size.value = saved;
  }
});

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
  const startSize = Math.min(props.maxSize, Math.max(props.minSize, measured));
  size.value = startSize;

  function onMove(e: MouseEvent) {
    const current = props.direction === 'horizontal' ? e.clientX : e.clientY;
    const delta = props.secondSide ? startPos - current : current - startPos;
    const next = Math.min(props.maxSize, Math.max(props.minSize, startSize + delta));
    size.value = next;
  }
  function onUp() {
    dragging.value = false;
    if (props.storageKey) localStorage.setItem(props.storageKey, String(Math.round(size.value)));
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
    ref="container"
    :class="[
      'ui-split',
      `dir-${direction}`,
      { dragging, 'second-side': secondSide, 'fit-content': fit && !dragging },
    ]"
    :style="{ '--split-size': `${size}px` }"
  >
    <template v-if="!secondSide && !collapsed">
      <div ref="fixedPane" class="ui-split-fixed"><slot name="fixed" /></div>
      <div
        class="ui-split-handle"
        role="separator"
        :aria-orientation="direction === 'horizontal' ? 'vertical' : 'horizontal'"
        @mousedown="startDrag"
      ></div>
    </template>
    <div key="flex" class="ui-split-flex"><slot name="flex" /></div>
    <template v-if="secondSide && !collapsed">
      <div
        class="ui-split-handle"
        role="separator"
        :aria-orientation="direction === 'horizontal' ? 'vertical' : 'horizontal'"
        @mousedown="startDrag"
      ></div>
      <div ref="fixedPane" class="ui-split-fixed"><slot name="fixed" /></div>
    </template>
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
.ui-split-handle:hover::before,
.ui-split.dragging > .ui-split-handle::before {
  opacity: 1;
}
</style>
