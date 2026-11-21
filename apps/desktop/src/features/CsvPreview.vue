<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import type { CsvReadResult } from '../../../../packages/contracts/src/index';
import { invoke } from '../lib/bridge';
import UiDataTable from '../ui/UiDataTable.vue';
const props = defineProps<{ evidenceId: string; path: string; revision: number }>();
const result = ref<CsvReadResult>(),
  delimiter = ref('auto'),
  custom = ref(':'),
  busy = ref(false),
  error = ref(''),
  page = ref(0);
let generation = 0;
function clear() {
  generation++;
  result.value = undefined;
  error.value = '';
  busy.value = false;
  page.value = 0;
}
watch(
  () => [props.evidenceId, props.path, props.revision],
  () => {
    clear();
    delimiter.value = 'auto';
    custom.value = ':';
  },
  { flush: 'sync' },
);
watch([delimiter, custom], clear, { flush: 'sync' });
onBeforeUnmount(clear);
const windowRows = computed(
  () => result.value?.data.rows.slice(page.value * 50, (page.value + 1) * 50) ?? [],
);
// Very wide input must not multiply a ragged page into millions of placeholder cells.
const columns = computed(() =>
  Math.min(
    100,
    windowRows.value.reduce((n, r) => Math.max(n, r.length), 0),
  ),
);
async function read() {
  clear();
  const g = generation,
    id = props.evidenceId,
    path = props.path;
  busy.value = true;
  try {
    const r = await invoke<CsvReadResult>({
      operation: 'files.csv',
      evidenceId: id,
      path,
      delimiter: delimiter.value === 'custom' ? custom.value : delimiter.value,
    });
    if (g === generation && id === props.evidenceId && path === props.path) result.value = r;
  } catch (e) {
    if (g === generation) error.value = String(e);
  } finally {
    if (g === generation) busy.value = false;
  }
}
</script>
<template>
  <div class="csv-preview">
    <p>
      读取原生文件前缀，每页显示50行；表头保留为普通行。清除仅清界面，中止读取可使用“释放会话”。
    </p>
    <label
      >CSV分隔符<select v-model="delimiter" aria-label="CSV分隔符">
        <option value="auto">自动</option>
        <option value=",">逗号</option>
        <option value=";">分号</option>
        <option :value="'\t'">制表符</option>
        <option value="|">竖线</option>
        <option value="custom">自定义单字符</option>
      </select></label
    >
    <label v-if="delimiter === 'custom'"
      >自定义分隔符<input v-model="custom" aria-label="自定义分隔符" maxlength="2"
    /></label>
    <button class="button small" :disabled="busy" @click="read">读取CSV／TSV</button>
    <button class="button small" @click="clear">清除CSV预览</button>
    <p v-if="busy">正在读取CSV／TSV…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="result">
      <p class="csv-stats">
        读取时间 {{ result.observedAt }} · 实际分隔符 {{ JSON.stringify(result.data.delimiter) }} ·
        {{ result.data.sniffed ? '自动嗅探' : '明确指定' }} · 读取窗口内
        {{ result.data.totalRows }} 行 · 返回 {{ result.data.rows.length }} 行／最大
        {{ result.data.colCount }} 列
      </p>
      <p
        v-if="result.data.truncatedRows || result.data.truncatedBytes"
        class="csv-truncated"
        role="status"
      >
        {{ result.data.truncatedRows ? '行数截断：只返回前50000行。' : '' }}
        {{
          result.data.truncatedBytes ? '字节截断：仅解析前16MiB，末行可能不完整。' : ''
        }}不是全文件结果。
      </p>
      <ul>
        <li v-for="note in result.notes" :key="note">{{ note }}</li>
      </ul>
      <p>第 {{ page + 1 }} 页 · 本页 {{ windowRows.length }} 行</p>
      <UiDataTable wrap-class="csv-table">
        <template #head>
          <tr>
            <th class="align-right">原始行号</th>
            <th v-for="i in columns" :key="i">列 {{ i }}</th>
            <th>原行详情</th>
          </tr>
        </template>
        <template #body>
          <tr v-for="(r, ri) in windowRows" :key="page * 50 + ri">
            <td class="num">{{ page * 50 + ri + 1 }}</td>
            <td v-for="i in columns" :key="i">{{ i <= r.length ? r[i - 1] : '—（缺列）' }}</td>
            <td>
              <details>
                <summary>{{ r.length }} 列原值</summary>
                <pre>{{ JSON.stringify(r, null, 2) }}</pre>
              </details>
            </td>
          </tr>
        </template>
      </UiDataTable>
      <p v-if="windowRows.some((r) => r.length > 100)">
        表格仅显示本页前100列；完整行值可展开“原行详情”。
      </p>
      <p v-if="!result.data.rows.length">当前解析窗口未返回记录；请结合源文件与解析限制核对。</p>
      <button class="button small" :disabled="page === 0" @click="page--">上一页CSV</button>
      <button
        class="button small"
        :disabled="(page + 1) * 50 >= result.data.rows.length"
        @click="page++"
      >
        下一页CSV
      </button>
      <details>
        <summary>CSV来源及原生元数据</summary>
        <pre>{{
          JSON.stringify(
            {
              source: result.source,
              node: result.node,
              readBasis: result.readBasis,
              requestedDelimiter: result.requestedDelimiter,
              data: { ...result.data, rows: undefined },
            },
            null,
            2,
          )
        }}</pre>
      </details>
    </template>
  </div>
</template>
<style scoped>
.csv-preview {
  padding: 12px;
  font-size: var(--fs-sm);
}
.csv-preview p,
.csv-preview pre,
.csv-preview li {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.csv-preview select,
.csv-preview input {
  height: 26px;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  padding: 0 8px;
  font-size: var(--fs-sm);
  margin: 4px;
}
.csv-preview .button {
  margin: 4px 6px 4px 0;
}
.csv-table {
  max-height: 380px;
  overflow: auto;
  margin: 8px 0;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.csv-table th,
.csv-table td {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  min-width: 100px;
  max-width: 440px;
}
.csv-truncated {
  font-weight: 600;
  color: var(--warn);
}
</style>
