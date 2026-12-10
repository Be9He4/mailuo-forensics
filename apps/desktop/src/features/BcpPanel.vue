<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import type { BcpCatalogResult, BcpPageResult } from '@contracts';
import { invoke } from '../lib/bridge';
import UiDataTable from '../ui/UiDataTable.vue';
import UiKeyValue from '../ui/UiKeyValue.vue';

const props = defineProps<{ evidenceId: string; revision: number; active?: boolean }>();
const emit = defineEmits<{ toggled: [open: boolean] }>();

const visible = ref(false);
const catalog = ref<BcpCatalogResult>();
const rows = ref<BcpPageResult>();
const code = ref('');
const busy = ref(false);
const error = ref('');
const cursors = ref<(string | null)[]>([null]);
const position = ref(0);
let generation = 0;

const dataset = computed(() => catalog.value?.data.datasets.find((d) => d.code === code.value));
const columns = computed(() =>
  Array.from(
    {
      length: Math.max(
        dataset.value?.fields.length ?? 0,
        ...(rows.value?.data.rows.map((r) => r.values.length) ?? []),
      ),
    },
    (_, i) => dataset.value?.fields[i] ?? { key: '', name: '', label: `额外列${i + 1}` },
  ),
);

function clear() {
  generation++;
  catalog.value = undefined;
  rows.value = undefined;
  busy.value = false;
  error.value = '';
  code.value = '';
  cursors.value = [null];
  position.value = 0;
}
watch(() => [props.evidenceId, props.revision], clear, { flush: 'sync' });
onBeforeUnmount(clear);

function toggle() {
  visible.value = !visible.value;
  if (!visible.value) clear();
  emit('toggled', visible.value);
}

async function page(cursor: string | null, index: number) {
  const g = ++generation;
  const id = props.evidenceId;
  const snapshot = catalog.value?.snapshotId;
  const selected = code.value;
  if (!snapshot) return;
  busy.value = true;
  error.value = '';
  rows.value = undefined;
  try {
    const r = await invoke({
      operation: 'bcp.rows',
      evidenceId: id,
      snapshotId: snapshot,
      code: selected,
      cursor,
    });
    if (
      g === generation &&
      id === props.evidenceId &&
      selected === code.value &&
      catalog.value?.snapshotId === snapshot
    ) {
      rows.value = r;
      position.value = index;
    }
  } catch (e) {
    if (g === generation) error.value = String(e);
  } finally {
    if (g === generation) busy.value = false;
  }
}

async function read() {
  clear();
  const g = generation;
  const id = props.evidenceId;
  busy.value = true;
  try {
    const r = await invoke({ operation: 'bcp.catalog', evidenceId: id });
    if (g !== generation || id !== props.evidenceId) return;
    catalog.value = r;
    code.value = r.data.datasets[0]?.code ?? '';
    if (code.value) await page(null, 0);
  } catch (e) {
    if (g === generation) error.value = String(e);
  } finally {
    if (g === generation) busy.value = false;
  }
}

function select() {
  cursors.value = [null];
  void page(null, 0);
}

function next() {
  if (!rows.value?.nextCursor) return;
  cursors.value[position.value + 1] = rows.value.nextCursor;
  void page(rows.value.nextCursor, position.value + 1);
}
</script>

<template>
  <section class="bcp-panel">
    <div class="bcp-trigger-bar">
      <button class="button small" :aria-expanded="visible" @click="toggle">
        {{ visible ? '收起BCP' : 'BCP目录与记录' }}
      </button>
      <template v-if="visible">
        <button class="button small primary" :disabled="busy" @click="read">读取BCP目录</button>
        <button class="button small" @click="clear">清除BCP预览</button>
        <span class="muted"> 只读浏览登记目录根部 BCP 数据；中止同步读取可使用“释放会话”。 </span>
      </template>
    </div>

    <div v-if="visible" class="bcp-content">
      <p v-if="busy" class="muted">正在读取BCP…</p>
      <p v-if="error" class="inline-error" role="alert">{{ error }}</p>

      <template v-if="catalog">
        <div class="bcp-meta-bar">
          <span class="muted">
            读取时间 {{ catalog.source.observedAt }} · 原生报告 {{ catalog.data.totalRows }} 行／{{
              catalog.data.totalFiles
            }}
            文件（声明与实际读取可能不同）
          </span>
          <label>
            BCP数据表
            <select
              class="input"
              aria-label="BCP数据表"
              v-model="code"
              :disabled="busy"
              @change="select"
            >
              <option v-for="(d, i) in catalog.data.datasets" :key="i" :value="d.code">
                {{ d.code }} · {{ d.rows }} 行 · {{ d.encoding }}
              </option>
            </select>
          </label>
        </div>

        <p v-if="dataset" class="muted">
          原生报告行数 {{ dataset.rows }} · 编码 {{ dataset.encoding }} · 文件
          {{ dataset.files.map((f) => f.name).join('、') }}
        </p>

        <ul v-if="catalog.notes.length || rows?.notes?.length" class="bcp-notes muted">
          <li v-for="note in [...new Set([...catalog.notes, ...(rows?.notes ?? [])])]" :key="note">
            {{ note }}
          </li>
        </ul>

        <div v-if="rows" class="bcp-rows">
          <p class="muted mono">第 {{ position + 1 }} 页 · 本页 {{ rows.data.rows.length }} 条</p>
          <UiDataTable wrap-class="bcp-table">
            <template #head>
              <tr>
                <th class="align-right">行号</th>
                <th>来源文件</th>
                <th v-for="(c, i) in columns" :key="i">
                  {{ c.label || c.name || c.key }}
                  <small>{{ c.key }} {{ c.name }}</small>
                </th>
              </tr>
            </template>
            <template #body>
              <tr v-for="r in rows.data.rows" :key="r.number">
                <td class="num">{{ r.number }}</td>
                <td class="mono">{{ r.fileName }}</td>
                <td v-for="(_, i) in columns" :key="i">
                  {{ i < r.values.length ? r.values[i] : '—（缺列）' }}
                </td>
              </tr>
            </template>
          </UiDataTable>
          <div class="bcp-pager">
            <button
              class="button small"
              :disabled="busy || position === 0"
              @click="page(cursors[position - 1], position - 1)"
            >
              上一页BCP
            </button>
            <button class="button small" :disabled="busy || !rows.nextCursor" @click="next">
              下一页BCP
            </button>
          </div>
        </div>

        <UiKeyValue
          :rows="[]"
          :raw="{
            snapshotId: catalog.snapshotId,
            source: rows?.source ?? catalog.source,
            nativeCursor: rows?.data.nextCursor,
          }"
          raw-label="BCP来源与游标"
        />
      </template>
    </div>
  </section>
</template>

<style scoped>
.bcp-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bcp-trigger-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.bcp-content {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bcp-meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.bcp-meta-bar label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
}
.bcp-meta-bar select {
  width: auto;
  height: 26px;
  max-width: 100%;
}
.bcp-notes {
  margin: 0;
  padding-left: 18px;
}
.bcp-table {
  max-height: 280px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--pane);
  margin: 4px 0 8px;
}
.bcp-table th,
.bcp-table td {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  min-width: 120px;
  max-width: 420px;
}
.bcp-table small {
  display: block;
  color: var(--text-3);
  font-weight: 400;
}
.bcp-pager {
  display: flex;
  gap: 6px;
}
</style>
