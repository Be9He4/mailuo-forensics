<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import type { RealmReadResult, RealmCell } from '../../../../packages/contracts/src/index';
import SourceRefDetails from './SourceRefDetails.vue';
import { invoke } from '../lib/bridge';
import UiDataTable from '../ui/UiDataTable.vue';
const props = defineProps<{ evidenceId: string; path: string; revision: number }>();
const digest = ref<Extract<RealmReadResult, { kind: 'schema' }>>(),
  result = ref<Extract<RealmReadResult, { kind: 'rows' }>>();
const selectedRow = ref<string>();
watch(result, () => {
  selectedRow.value = undefined;
});
const rowSource = computed(
  () => result.value?.data.rows.find((row) => row.index === selectedRow.value)?.sourceRef,
);
const columns = computed(() =>
  result.value?.data.columns.map((col) => ({ index: col.index, name: col.name ?? '未命名列' })),
);
const table = ref(''),
  busy = ref(false),
  error = ref('');
let generation = 0;
function clear() {
  generation++;
  digest.value = undefined;
  result.value = undefined;
  table.value = '';
  error.value = '';
  busy.value = false;
}
watch(() => [props.evidenceId, props.path, props.revision], clear, { flush: 'sync' });
onBeforeUnmount(clear);
async function schema() {
  const g = ++generation;
  digest.value = undefined;
  result.value = undefined;
  table.value = '';
  error.value = '';
  busy.value = true;
  try {
    const r = await invoke<RealmReadResult>({
      operation: 'files.realmSchema',
      evidenceId: props.evidenceId,
      path: props.path,
    });
    if (g === generation && r.kind === 'schema') digest.value = r;
  } catch (e) {
    if (g === generation) error.value = String(e);
  } finally {
    if (g === generation) busy.value = false;
  }
}
async function rows(offset = '0') {
  if (table.value === '') return;
  const g = ++generation;
  result.value = undefined;
  error.value = '';
  busy.value = true;
  try {
    const r = await invoke<RealmReadResult>({
      operation: 'files.realmRows',
      evidenceId: props.evidenceId,
      path: props.path,
      tableNumber: table.value,
      offset,
      pageSize: 50,
    });
    if (g === generation && r.kind === 'rows') result.value = r;
  } catch (e) {
    if (g === generation) error.value = String(e);
  } finally {
    if (g === generation) busy.value = false;
  }
}
function turn(delta: bigint) {
  if (result.value) void rows((BigInt(result.value.data.offset) + delta).toString());
}
function text(cell: RealmCell): string {
  if (cell.kind === 'null') return 'NULL';
  if (cell.kind === 'string') return cell.value.text + (cell.value.truncated ? '（已截断）' : '');
  if (cell.kind === 'int' || cell.kind === 'bool' || cell.kind === 'timestamp')
    return String(cell.value);
  if (cell.kind === 'float' || cell.kind === 'double')
    return cell.value === null ? '原生未提供有限数值' : String(cell.value);
  return typeof cell.value === 'string' ? cell.value : JSON.stringify(cell.value);
}
</script>
<template>
  <section class="realm-preview">
    <p>
      固定后端只支持未加密的 Realm
      9.9。结构与记录来自当前原生会话的字节缓存；要重新读取源，请释放并重新打开检材。
    </p>
    <p>
      文本最多500字符，二进制前缀最多64字节，链接集合最多24项；以各单元格截断标记为准。错误与不支持的值保留，时间字符串按原样显示。
    </p>
    <button class="button" :disabled="busy" @click="schema">读取 Realm 结构</button>
    <p v-if="busy">正在读取 Realm…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="digest">
      <p>读取字节 {{ digest.data.bytesRead }} · 字节截断 {{ digest.data.truncatedBytes }}</p>
      <p v-for="(n, i) in digest.data.notes" :key="i" role="alert">{{ n }}</p>
      <label
        >Realm 表<select v-model="table" aria-label="Realm 表" :disabled="busy" @change="rows()">
          <option value="">选择表</option>
          <option v-for="t in digest.data.tables" :key="t.tableNumber" :value="t.tableNumber">
            #{{ t.tableNumber }} {{ t.name }}（{{ t.rowCount ?? '未知' }} 行）
          </option>
        </select></label
      >
      <p v-for="t in digest.data.tables.filter((t) => t.error)" :key="t.tableNumber" role="alert">
        {{ t.name }}：{{ t.error }}
      </p>
      <button class="button" v-if="table !== ''" :disabled="busy" @click="rows()">
        刷新 Realm 表记录
      </button>
      <details>
        <summary>表结构与列属性</summary>
        <pre>{{ JSON.stringify(digest.data, null, 2) }}</pre>
      </details>
      <p class="muted">来源 {{ JSON.stringify(digest.source) }}</p>
    </template>
    <div v-if="result" class="realm-rows">
      <p>
        请求偏移 {{ result.requestedOffset }} · 返回偏移 {{ result.data.offset }} · 本页
        {{ result.data.returned }} · 总行数 {{ result.data.total }}
      </p>
      <SourceRefDetails v-if="rowSource" :source="rowSource" :columns="columns" />
      <UiDataTable nowrap wrap-class="realm-scroll">
        <template #head>
          <tr>
            <th class="align-right">原生行号</th>
            <th v-for="c in result.data.columns" :key="c.index">
              #{{ c.index }} {{ c.name ?? '未命名列' }}
              <small>{{ c.nullable ? '可空' : '' }} {{ c.indexed ? '有索引' : '' }}</small>
            </th>
          </tr>
        </template>
        <template #body>
          <tr v-for="r in result.data.rows" :key="r.index">
            <td class="num">
              <button
                v-if="r.sourceRef"
                class="button small mono"
                :aria-label="`定位 Realm 第 ${r.index} 行`"
                :aria-pressed="selectedRow === r.index"
                @click="selectedRow = selectedRow === r.index ? undefined : r.index"
              >
                {{ r.index }}
              </button>
              <template v-else>{{ r.index }}</template>
            </td>
            <td
              v-for="(c, i) in r.cells"
              :key="i"
              :class="{ 'realm-cell-error': c.kind === 'error' || c.kind === 'unsupported' }"
            >
              <small>{{ c.kind }}</small
              ><br />{{ text(c) }}
            </td>
          </tr>
        </template>
      </UiDataTable>
      <p v-if="!result.data.returned">本页无返回记录；不代表源不存在其他或无法读取的内容。</p>
      <button
        class="button"
        :disabled="busy || BigInt(result.data.offset) === 0n"
        @click="turn(-50n)"
      >
        上一页 Realm
      </button>
      <button
        class="button"
        :disabled="busy || BigInt(result.data.offset) + 50n >= BigInt(result.data.total)"
        @click="turn(50n)"
      >
        下一页 Realm
      </button>
    </div>
  </section>
</template>
<style scoped>
.realm-preview {
  padding: 12px;
  overflow: auto;
  font-size: var(--fs-sm);
}
.realm-preview > p {
  margin-bottom: 6px;
}
.realm-preview .button {
  margin: 4px 6px 4px 0;
}
.realm-preview select {
  height: 26px;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  padding: 0 8px;
  font-size: var(--fs-sm);
}
.realm-scroll {
  max-height: 360px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
  margin: 8px 0;
}
td,
th {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
pre,
p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.realm-cell-error {
  color: var(--error);
}
label {
  display: inline-flex;
  gap: 6px;
  margin: 6px 10px 6px 0;
  align-items: center;
}
small {
  color: var(--text-3);
}
</style>
