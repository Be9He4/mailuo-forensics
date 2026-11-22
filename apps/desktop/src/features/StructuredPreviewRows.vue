<script setup lang="ts">
import { ref, watch } from 'vue';
import UiDataTable from '../ui/UiDataTable.vue';

const props = defineProps<{ title: string; columns: string[]; rows: unknown[][] }>();
const page = ref(0);
const pageSize = 50;
watch(
  () => props.rows,
  () => {
    page.value = 0;
  },
);
const display = (value: unknown) => (Array.isArray(value) ? value.join('、') : (value ?? '—'));
</script>

<template>
  <section v-if="rows.length" :aria-label="title" class="preview-rows">
    <h4>
      {{ title }} <small>{{ rows.length }} 项</small>
    </h4>
    <UiDataTable :max-height="'280px'">
      <template #head>
        <tr>
          <th v-for="column in columns" :key="column" scope="col">{{ column }}</th>
        </tr>
      </template>
      <tr v-for="(row, i) in rows.slice(page * pageSize, (page + 1) * pageSize)" :key="i">
        <td v-for="(value, j) in row" :key="j">{{ display(value) }}</td>
      </tr>
    </UiDataTable>
    <div v-if="rows.length > pageSize" class="row-paging">
      <button class="button small" :disabled="page === 0" @click="page--">上一页</button>
      <span role="status">{{ page + 1 }} / {{ Math.ceil(rows.length / pageSize) }} 页</span>
      <button class="button small" :disabled="(page + 1) * pageSize >= rows.length" @click="page++">
        下一页
      </button>
    </div>
  </section>
</template>

<style scoped>
h4 {
  margin: 0 0 6px;
}
small {
  color: var(--text-3);
  margin-left: 6px;
  font-weight: normal;
}
.preview-rows :deep(th),
.preview-rows :deep(td) {
  padding-inline: 8px;
}
td {
  overflow-wrap: break-word;
  max-width: 166px;
  white-space: pre-wrap;
}
.row-paging {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
}
</style>
