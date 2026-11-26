<script setup lang="ts">
import { ref, watch, onBeforeUnmount, computed } from 'vue';
import type { SqliteReadResult } from '../../../../packages/contracts/src/index';
import SourceRefDetails from './SourceRefDetails.vue';
import { BridgeError, invoke } from '../lib/bridge';
import { presentSqliteError } from '../lib/error-present';
import UiPresentedError from '../ui/UiPresentedError.vue';
import UiDataTable, { type DataTableColumn } from '../ui/UiDataTable.vue';

const sqliteRecoveryColumns: DataTableColumn[] = [
  { key: 'table', label: '表与关联' },
  { key: 'origin', label: '原生来源类型' },
  { key: 'page', label: '页／原生偏移', align: 'right', mono: true },
  { key: 'rowid', label: 'rowid／confidence', align: 'right', mono: true },
  { key: 'wal', label: 'WAL帧／溢出页', mono: true },
  { key: 'values', label: '候选值／当前值' },
  { key: 'source-ref', label: '来源', width: '80px' },
];
const props = defineProps<{ evidenceId: string; path: string; revision: number }>();
const digest = ref<Extract<SqliteReadResult, { kind: 'schema' }>>(),
  result = ref<Extract<SqliteReadResult, { kind: 'rows' }>>();
const recovery = ref<Extract<SqliteReadResult, { kind: 'recovery' }>>(),
  recoveryPage = ref(0);
const recoveryRows = computed(
  () =>
    recovery.value?.data.records.slice(recoveryPage.value * 50, (recoveryPage.value + 1) * 50) ??
    [],
);
const selectedRow = ref<number>();
const selectedRecovery = ref<number>();
watch(result, () => {
  selectedRow.value = undefined;
});
watch(recoveryRows, () => {
  selectedRecovery.value = undefined;
});
const liveSource = computed(() =>
  selectedRow.value === undefined ? undefined : result.value?.rowSources?.[selectedRow.value],
);
const recoveredSource = computed(() =>
  selectedRecovery.value === undefined
    ? undefined
    : recoveryRows.value[selectedRecovery.value]?.sourceRef,
);
const rowColumns = computed(() =>
  result.value?.data.columns.map((c, i) => ({ name: c.name, index: String(i) })),
);
const recoveredColumns = computed(() =>
  selectedRecovery.value === undefined
    ? undefined
    : recoveryRows.value[selectedRecovery.value]?.values.map((_, i) => ({
        name: '候选值',
        index: String(i),
      })),
);
const busy = ref(false),
  error = ref<ReturnType<typeof presentSqliteError>>(),
  table = ref(''),
  offset = ref('0'),
  sort = ref(''),
  descending = ref(false);
const declaredCipher = ref(false);
const passphrase = ref(''),
  rawKey = ref(''),
  compatibility = ref(''),
  pageSize = ref(''),
  kdfIter = ref('');
let generation = 0;
function reset() {
  generation++;
  digest.value = undefined;
  result.value = undefined;
  recovery.value = undefined;
  recoveryPage.value = 0;
  error.value = undefined;
  busy.value = false;
  table.value = '';
  offset.value = '0';
  sort.value = '';
  descending.value = false;
  declaredCipher.value = false;
  passphrase.value = '';
  rawKey.value = '';
  compatibility.value = '';
  pageSize.value = '';
  kdfIter.value = '';
}
watch(() => [props.evidenceId, props.path, props.revision], reset, { flush: 'sync' });
onBeforeUnmount(reset);
function cipherOptions() {
  if (!declaredCipher.value) return {};
  return {
    formatHint: 'sqlcipher' as const,
    key: {
      passphrase: passphrase.value || undefined,
      rawHexKey: rawKey.value || undefined,
      compatibility: compatibility.value ? Number(compatibility.value) : undefined,
      pageSize: pageSize.value ? Number(pageSize.value) : undefined,
      kdfIter: kdfIter.value ? Number(kdfIter.value) : undefined,
    },
  };
}
async function schema() {
  const g = ++generation;
  busy.value = true;
  error.value = undefined;
  digest.value = undefined;
  result.value = undefined;
  recovery.value = undefined;
  recoveryPage.value = 0;
  table.value = '';
  sort.value = '';
  offset.value = '0';
  try {
    const r = await invoke<SqliteReadResult>({
      operation: 'files.sqliteSchema',
      evidenceId: props.evidenceId,
      path: props.path,
      ...cipherOptions(),
    });
    if (g === generation && r.kind === 'schema') digest.value = r;
  } catch (e) {
    if (g === generation)
      error.value = presentSqliteError(
        e,
        e instanceof BridgeError ? e.response.sqliteFailure : undefined,
      );
  } finally {
    if (g === generation) busy.value = false;
  }
}
async function rows(next = '0') {
  if (!table.value) return;
  const g = ++generation;
  busy.value = true;
  error.value = undefined;
  result.value = undefined;
  recovery.value = undefined;
  recoveryPage.value = 0;
  try {
    const r = await invoke<SqliteReadResult>({
      operation: 'files.sqliteRows',
      evidenceId: props.evidenceId,
      path: props.path,
      table: table.value,
      offset: next,
      pageSize: 50,
      orderBy: sort.value || undefined,
      descending: descending.value,
      ...cipherOptions(),
    });
    if (g === generation && r.kind === 'rows') {
      result.value = r;
      offset.value = r.data.offset;
    }
  } catch (e) {
    if (g === generation)
      error.value = presentSqliteError(
        e,
        e instanceof BridgeError ? e.response.sqliteFailure : undefined,
      );
  } finally {
    if (g === generation) busy.value = false;
  }
}
function selectTable() {
  sort.value = '';
  void rows();
}
async function recover() {
  const g = ++generation;
  busy.value = true;
  error.value = undefined;
  digest.value = undefined;
  result.value = undefined;
  recovery.value = undefined;
  recoveryPage.value = 0;
  try {
    const r = await invoke<SqliteReadResult>({
      operation: 'files.sqliteRecovery',
      evidenceId: props.evidenceId,
      path: props.path,
      ...cipherOptions(),
    });
    if (g === generation && r.kind === 'recovery') recovery.value = r;
  } catch (e) {
    if (g === generation)
      error.value = presentSqliteError(
        e,
        e instanceof BridgeError ? e.response.sqliteFailure : undefined,
      );
  } finally {
    if (g === generation) busy.value = false;
  }
}
function turn(delta: bigint) {
  void rows((BigInt(offset.value) + delta).toString());
}
</script>
<template>
  <section class="sqlite-preview">
    <p>
      结构和表记录来自当前原生会话的导入缓存；刷新表不会重新读取源。要重新读取数据库和
      WAL，请释放并重新打开检材。
    </p>
    <p>
      原生只读 SQLite 分析。显示实际读取的 WAL 来源；BLOB
      仅显示字节数，文本按原引擎限制截断。恢复候选包含历史版本和残留，不等同已证实的删除事实。
    </p>
    <label>
      <input v-model="declaredCipher" type="checkbox" :disabled="busy" />
      已确认来源为 SQLCipher
    </label>
    <details v-if="declaredCipher">
      <summary>SQLCipher 密钥与兼容参数（仅当前视图内存）</summary>
      <p>
        原始密钥支持64个十六进制字符或附salt的96字符，允许0x前缀及空白。附salt密钥可读取结构和表记录；固定原生恢复接口不支持该形式，会明确报错。
      </p>
      <label
        >口令<input
          class="input"
          v-model="passphrase"
          type="password"
          autocomplete="off"
          :disabled="busy"
      /></label>
      <label
        >原始十六进制密钥<input
          class="input"
          v-model="rawKey"
          type="password"
          autocomplete="off"
          :disabled="busy"
      /></label>
      <label
        >兼容版本<input
          class="input"
          v-model="compatibility"
          type="number"
          min="1"
          max="4"
          :disabled="busy"
      /></label>
      <label>页大小<input class="input" v-model="pageSize" type="number" :disabled="busy" /></label>
      <label
        >KDF 迭代<input class="input" v-model="kdfIter" type="number" min="1" :disabled="busy"
      /></label>
    </details>
    <button class="button small" :disabled="busy" @click="schema">读取 SQLite 结构</button>
    <button class="button small" :disabled="busy" @click="recover">读取恢复候选</button>
    <p v-if="busy">正在读取 SQLite…</p>
    <UiPresentedError v-if="error" :error="error" technical-details />
    <div v-if="recovery" class="sqlite-recovery">
      <p>
        恢复候选 {{ recovery.data.records.length }} · 未返回 {{ recovery.data.omitted }} · 页大小
        {{ recovery.data.pageSize }} · 页数 {{ recovery.data.pageCount }} · 空闲链页
        {{ recovery.data.freelistPages }}
      </p>
      <p>
        加密配置 {{ recovery.data.cipher ?? '非加密' }} · 参与恢复的伴随文件
        {{ recovery.data.sidecars.join('，') || '未参与／未发现' }} · 读取基础
        {{ recovery.readBasis }}
      </p>
      <p v-for="(note, i) in recovery.data.notes" :key="i" role="alert">{{ note }}</p>
      <p>
        表关联 known／inferred／ambiguous／unattributed
        分别表示页表已知、推测、多表歧义、未归属；confidence
        为原生启发式评分。页、原生偏移、WAL帧和溢出页链原样保留，不推导宿主绝对位置。
      </p>
      <SourceRefDetails
        v-if="recoveredSource"
        :source="recoveredSource"
        :columns="recoveredColumns"
      />
      <UiDataTable
        :columns="sqliteRecoveryColumns"
        max-height="360px"
        wrap-class="sqlite-table-scroll"
      >
        <template #body>
          <tr v-for="(r, i) in recoveryRows" :key="i">
            <td>{{ r.table ?? '未归属' }} · {{ r.link }}</td>
            <td>{{ r.origin }}</td>
            <td class="num">{{ r.page ?? '未知' }} / {{ r.offset ?? '未知' }}</td>
            <td class="num">{{ r.rowid ?? '未知' }} / {{ r.confidence ?? '未知' }}</td>
            <td class="mono">{{ r.walFrame ?? '无' }} / {{ r.overflowPages.join(',') }}</td>
            <td>
              {{ JSON.stringify(r.values) }}<br v-if="r.currentValues" />{{
                r.currentValues ? JSON.stringify(r.currentValues) : ''
              }}
            </td>
            <td>
              <button
                v-if="r.sourceRef"
                class="button small"
                :aria-pressed="selectedRecovery === i"
                @click="selectedRecovery = selectedRecovery === i ? undefined : i"
              >
                定位
              </button>
            </td>
          </tr>
        </template>
      </UiDataTable>
      <p v-if="!recovery.data.records.length">原生未返回候选；不代表没有删除或历史记录。</p>
      <button class="button small" :disabled="recoveryPage === 0" @click="recoveryPage--">
        上一页候选
      </button>
      <span>第 {{ recoveryPage + 1 }} 页，每页最多50条</span>
      <button
        class="button small"
        :disabled="(recoveryPage + 1) * 50 >= recovery.data.records.length"
        @click="recoveryPage++"
      >
        下一页候选
      </button>
      <details>
        <summary>恢复元数据与残留表结构</summary>
        <pre>{{ JSON.stringify({ ...recovery.data, records: undefined }, null, 2) }}</pre>
      </details>
      <p class="muted">来源 {{ JSON.stringify(recovery.source) }}</p>
    </div>
    <template v-if="digest">
      <p>
        已解密 {{ digest.data.encrypted }} · 读取字节 {{ digest.data.bytesCopied }} · 部分内容
        {{ digest.data.truncated }}
      </p>
      <p class="sqlite-sidecars">
        已读取伴随文件：{{
          digest.data.sidecars.join('，') || '未发现／未读取 WAL；不代表没有其他伴随文件'
        }}
      </p>
      <label
        >SQLite 表<select
          class="input"
          aria-label="SQLite 表"
          v-model="table"
          :disabled="busy"
          @change="selectTable"
        >
          <option value="">选择表或视图</option>
          <option v-for="t in digest.data.tables" :key="t.name" :value="t.name">
            {{ t.name }}（{{ t.kind }}，{{ t.rowCount ?? '未知' }} 行）
          </option>
        </select></label
      >
      <p v-for="t in digest.data.tables.filter((t) => t.error)" :key="t.name" role="alert">
        {{ t.name }}：{{ t.error }}
      </p>
      <template v-if="table"
        ><label
          >排序列<select
            class="input"
            aria-label="排序列"
            v-model="sort"
            :disabled="busy"
            @change="rows()"
          >
            <option value="">原生默认顺序</option>
            <option
              v-for="c in digest.data.tables.find((t) => t.name === table)?.columns"
              :key="c.name"
              :value="c.name"
            >
              {{ c.name }}
            </option>
          </select></label
        >
        <label
          ><input
            v-model="descending"
            type="checkbox"
            :disabled="busy"
            @change="rows()"
          />降序</label
        >
        <button class="button small" :disabled="busy" @click="rows()">刷新表记录</button>
      </template>
      <details>
        <summary>数据库结构、索引与采样</summary>
        <pre>{{ JSON.stringify(digest.data, null, 2) }}</pre>
      </details>
      <p class="muted">来源 {{ JSON.stringify(digest.source) }}</p>
    </template>
    <div v-if="result" class="sqlite-rows">
      <p>
        偏移 {{ result.data.offset }} · 本页 {{ result.data.returned }} · 总行数
        {{ result.data.total }}
      </p>
      <SourceRefDetails v-if="liveSource" :source="liveSource" :columns="rowColumns" />
      <UiDataTable
        :columns="[
          ...result.data.columns.map((c, i) => ({
            key: `field:${i}`,
            label: `${c.name} · ${c.typeName}`,
          })),
          ...(result.rowSources ? [{ key: 'source-ref', label: '来源', width: '80px' }] : []),
        ]"
        nowrap
        max-height="360px"
        wrap-class="sqlite-table-scroll"
      >
        <template #body>
          <tr v-for="(row, i) in result.data.rows" :key="i">
            <td v-for="(cell, j) in row" :key="j">
              {{
                cell.kind === 'null'
                  ? 'NULL'
                  : cell.kind === 'blob'
                    ? `[BLOB ${cell.value.size} bytes]`
                    : cell.value
              }}
            </td>
            <td v-if="result.rowSources">
              <button
                v-if="result.rowSources[i]"
                class="button small"
                :aria-pressed="selectedRow === i"
                @click="selectedRow = selectedRow === i ? undefined : i"
              >
                定位
              </button>
            </td>
          </tr>
        </template>
      </UiDataTable>
      <p v-if="!result.data.returned">本页无记录。</p>
      <button class="button small" :disabled="busy || BigInt(offset) === 0n" @click="turn(-50n)">
        上一页
      </button>
      <button
        class="button small"
        :disabled="busy || BigInt(offset) + 50n >= BigInt(result.data.total)"
        @click="turn(50n)"
      >
        下一页
      </button>
    </div>
  </section>
</template>
<style scoped>
.sqlite-table-scroll {
  max-height: 360px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
  margin: 8px 0;
}
.sqlite-preview {
  padding: 12px;
  overflow: auto;
  font-size: var(--fs-sm);
}
.sqlite-preview > p,
.sqlite-recovery > p {
  margin-bottom: 6px;
}
.sqlite-preview .button {
  margin: 4px 6px 4px 0;
}
.sqlite-preview .input {
  width: auto;
  min-width: 0;
}
label {
  display: inline-flex;
  gap: 6px;
  margin: 4px 10px 4px 0;
  align-items: center;
  font-size: var(--fs-sm);
}
td,
th {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: var(--fs-xs);
}
p {
  overflow-wrap: anywhere;
}
</style>
