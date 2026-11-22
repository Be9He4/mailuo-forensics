<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { SourceRef } from '@contracts';
import UiKeyValue from '../ui/UiKeyValue.vue';

const props = defineProps<{
  source: SourceRef;
  columns?: { name: string; index: string }[];
}>();
const column = ref('');
watch(
  () => props.source,
  () => {
    column.value = '';
  },
);
const field = computed(() => props.columns?.find((item) => item.index === column.value));
const labels: Record<SourceRef['basis'], string> = {
  'logical-only': '仅逻辑定位',
  'physical-ranges': '卷内簇区间',
  'carved-offset': '检材流字节偏移',
  'sqlite-record': 'SQLite 表记录',
  'sqlite-recovery': 'SQLite 恢复候选',
  'realm-record': 'Realm 表记录',
};
const rows = computed(() => {
  const s = props.source;
  const items: { label: string; value: string; mono?: boolean }[] = [];
  const add = (label: string, value: string | undefined, mono = true) => {
    if (value !== undefined) items.push({ label, value, mono });
  };
  add('定位依据', labels[s.basis], false);
  if (s.recordBasis) add('记录类型', labels[s.recordBasis], false);
  add('检材 ID', s.evidenceId);
  add('分区', s.partitionId);
  add('卷列表索引', s.volumeIndex);
  add('节点 ID', s.nodeId);
  add('显示路径', s.displayPath);
  add('归档内成员路径', s.memberPath);
  add('命名数据流', s.streamName);
  add('数据库', s.database);
  add('表', s.table);
  add('表号', s.tableNumber);
  add('rowid', s.rowId);
  add('行号（从 0 起）', s.rowIndex);
  add('字段', field.value?.name ?? s.column, false);
  add('字段序号（从 0 起）', field.value?.index ?? s.columnIndex);
  add('页号', s.page);
  add('页内偏移（字节）', s.pageOffset);
  add('WAL 帧', s.walFrame);
  if (s.overflowPages?.length) add('溢出页', s.overflowPages.join('、'));
  add('原生来源', s.origin);
  add('表关联', s.link);
  for (const [i, range] of (s.ranges ?? []).entries()) {
    const unit = range.unit === 'clusters' ? '簇' : '字节';
    const allocation =
      range.allocated === undefined ? '' : range.allocated ? ' · 已分配' : ' · 未分配';
    add(`区间 ${i + 1}`, `起始 ${range.offset} · 长度 ${range.length} ${unit}${allocation}`);
  }
  if (s.rangesTruncated) add('区间列表', '已截断', false);
  add('定位限制', s.limitation, false);
  return items;
});
</script>

<template>
  <section class="source-ref-details" aria-label="来源定位">
    <header>
      <strong>来源定位</strong>
      <label v-if="columns?.length">
        字段
        <select v-model="column" aria-label="来源定位字段">
          <option value="">整条记录</option>
          <option v-for="item in columns" :key="item.index" :value="item.index">
            #{{ item.index }} {{ item.name }}
          </option>
        </select>
      </label>
    </header>
    <UiKeyValue :rows="rows" />
  </section>
</template>

<style scoped>
.source-ref-details {
  margin: 8px 0;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}
select {
  max-width: 100%;
  color: var(--text);
  background: var(--bg);
}
</style>
