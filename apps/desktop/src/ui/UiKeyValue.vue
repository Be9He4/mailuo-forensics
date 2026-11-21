<script setup lang="ts">
import { computed } from 'vue';
import UiDisclosure from './UiDisclosure.vue';

const props = withDefaults(
  defineProps<{
    rows: { label: string; value: string | number | boolean | null | undefined; mono?: boolean }[];
    raw?: unknown;
    rawLabel?: string;
    compact?: boolean;
  }>(),
  { rawLabel: '原始记录（JSON）', compact: false },
);

const rawJson = computed(() =>
  props.raw === undefined ? '' : JSON.stringify(props.raw, null, 2),
);
</script>

<template>
  <div :class="['ui-kv', { compact }]">
    <dl v-if="rows.length" class="ui-kv-grid">
      <template v-for="(row, index) in rows" :key="index">
        <dt>{{ row.label }}</dt>
        <dd :class="{ mono: row.mono }">
          {{ row.value === undefined || row.value === null || row.value === '' ? '—' : row.value }}
        </dd>
      </template>
    </dl>
    <UiDisclosure v-if="raw !== undefined" :title="rawLabel">
      <pre class="ui-kv-raw mono">{{ rawJson }}</pre>
    </UiDisclosure>
  </div>
</template>

<style scoped>
.ui-kv-grid {
  display: grid;
  grid-template-columns: minmax(100px, 148px) minmax(0, 1fr);
  gap: 6px 12px;
  margin: 0 0 8px;
  font-size: var(--fs-sm);
  line-height: 1.5;
}
.ui-kv.compact .ui-kv-grid {
  grid-template-columns: minmax(108px, 168px) minmax(0, 1fr);
  gap: 4px 10px;
  margin: 0 0 6px;
}
.ui-kv-grid dt {
  color: var(--text-3);
}
.ui-kv-grid dd {
  margin: 0;
  color: var(--text);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.ui-kv-raw {
  max-height: 220px;
  overflow: auto;
  padding: 8px 10px;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  font-size: var(--fs-xs);
  line-height: 1.6;
}
</style>
