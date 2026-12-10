<script lang="ts">
export interface DataTableColumn {
  key: string;
  label: string;
  width?: string;
  align?: 'left' | 'right';
  mono?: boolean;
}
</script>

<script setup lang="ts">
import { onBeforeUnmount, reactive, ref } from 'vue';

const props = withDefaults(
  defineProps<{
    columns?: DataTableColumn[];
    resizable?: boolean;
    bordered?: boolean;
    nowrap?: boolean;
    maxHeight?: string;
    wrapClass?: string;
    tableClass?: string;
  }>(),
  {
    columns: undefined,
    resizable: true,
    bordered: true,
    nowrap: false,
    maxHeight: undefined,
    wrapClass: undefined,
    tableClass: undefined,
  },
);

const colWidths = reactive<Record<string, number>>({});
const resizingKey = ref('');
let cleanupDrag: (() => void) | undefined;

function startResize(event: MouseEvent, key: string) {
  event.preventDefault();
  event.stopPropagation();
  const th = (event.currentTarget as HTMLElement | null)?.parentElement;
  if (!th) return;
  const startX = event.clientX;
  const startWidth = th.getBoundingClientRect().width;
  resizingKey.value = key;

  function onMove(e: MouseEvent) {
    colWidths[key] = Math.max(56, Math.round(startWidth + (e.clientX - startX)));
  }
  function onUp() {
    resizingKey.value = '';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    cleanupDrag = undefined;
  }
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  cleanupDrag = onUp;
}

onBeforeUnmount(() => cleanupDrag?.());

function colStyle(col: DataTableColumn) {
  const dragged = colWidths[col.key];
  const width = dragged ? `${dragged}px` : col.width;
  return width ? { width, minWidth: width } : undefined;
}
</script>

<template>
  <div
    :class="[
      'ui-table-wrap',
      { bordered, flush: !bordered, nowrap, resizing: Boolean(resizingKey) },
      wrapClass,
    ]"
    :style="maxHeight ? { maxHeight } : undefined"
  >
    <table :class="['ui-table', 'data-table', tableClass]">
      <thead>
        <slot name="head">
          <tr v-if="columns?.length">
            <th
              v-for="(col, idx) in columns"
              :key="col.key"
              :class="[
                col.align === 'right' ? 'align-right' : undefined,
                col.mono ? 'mono' : undefined,
              ]"
              :style="colStyle(col)"
            >
              <span>{{ col.label }}</span>
              <span
                v-if="resizable && idx < columns.length - 1"
                :class="['ui-col-resizer', { active: resizingKey === col.key }]"
                aria-hidden="true"
                @mousedown="startResize($event, col.key)"
              ></span>
            </th>
          </tr>
        </slot>
      </thead>
      <tbody>
        <slot name="body">
          <slot />
        </slot>
      </tbody>
    </table>
    <slot name="empty" />
  </div>
</template>

<style scoped>
.ui-table-wrap {
  overflow: auto;
  min-width: 0;
  min-height: 0;
  width: 100%;
}
.ui-table-wrap.bordered {
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.ui-table-wrap.resizing {
  user-select: none;
  cursor: col-resize;
}
.ui-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: var(--fs-sm);
}
.ui-table-wrap.nowrap .ui-table {
  white-space: nowrap;
}
.ui-table :deep(thead th) {
  position: sticky;
  top: 0;
  z-index: 1;
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--text-2);
  background: var(--pane-2);
  padding: 5px 12px;
  height: 28px;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
  user-select: none;
}
.ui-table :deep(tbody td) {
  font-size: var(--fs-sm);
  color: var(--text-2);
  padding: 5px 12px;
  height: 28px;
  border-bottom: 1px solid var(--line-soft);
  vertical-align: middle;
}
.ui-table :deep(tbody td:first-child) {
  color: var(--text);
}
.ui-table :deep(tbody tr:hover td) {
  background: var(--hover);
}
.ui-table :deep(tbody tr.selected td) {
  background: var(--selected);
}
.ui-table :deep(.align-right),
.ui-table :deep(.num) {
  text-align: right;
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ui-col-resizer {
  position: absolute;
  top: 4px;
  right: 0;
  bottom: 4px;
  width: 5px;
  cursor: col-resize;
  border-right: 1px solid transparent;
  transition: border-color 0.12s ease;
}
.ui-table :deep(thead th:hover) .ui-col-resizer,
.ui-col-resizer.active {
  border-right-color: var(--line);
}
.ui-col-resizer:hover,
.ui-col-resizer.active {
  border-right-color: var(--accent);
}
</style>
