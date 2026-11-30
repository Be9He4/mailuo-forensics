<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type {
  BundleRecord,
  AttachmentPage,
  CollectionRunRecord,
} from '../../../../packages/contracts/src/index';
import { invoke } from '../lib/bridge';
import { formatDisplayTime } from '../lib/format';
import { useWorkspace } from '../stores/workspace';
import CollectionDiagnostics from './CollectionDiagnostics.vue';
import UiCallout from '../ui/UiCallout.vue';
import UiDataTable, { type DataTableColumn } from '../ui/UiDataTable.vue';
import UiStatus from '../ui/UiStatus.vue';

const bundleColumns: DataTableColumn[] = [
  { key: 'relativePath', label: '原相对路径' },
  { key: 'status', label: '核验状态', width: '132px' },
  { key: 'size', label: '预期／实际大小', width: '140px', align: 'right', mono: true },
  { key: 'sha256', label: '预期／实际 SHA-256' },
  { key: 'destination', label: '保存位置／原因' },
];

const props = defineProps<{ caseId: string; reportId?: string }>();
const store = useWorkspace();
const bundles = ref<BundleRecord[]>([]);
const selected = ref('');
const record = ref<BundleRecord | null>(null);
const run = ref<CollectionRunRecord | null>(null);
const listing = ref<AttachmentPage | null>(null);
const error = ref('');
const busy = ref(false);
const page = ref(0);
const status = ref('');
let generation = 0;
let listGeneration = 0;
let detailGeneration = 0;
let pageGeneration = 0;

const labels: Record<string, string> = {
  running: '导入中',
  complete: '清单与附件核验通过',
  partial: '报告已保留／附件部分成功或完整性未知',
  failed: '导入失败',
  cancelled: '已取消',
  interrupted: '重启中断',
  verified: '核验通过',
  mismatch: '不匹配（副本保留）',
  missing: '文件缺失',
  unlisted: '未列入清单',
  unsafe: '清单路径／条目异常',
  control: '原始清单',
  external: '外来包，运行信息未知',
  local: '本机已记录运行',
  standalone: '独立采集端导入',
};
const options = ['verified', 'mismatch', 'missing', 'unlisted', 'failed', 'unsafe', 'control'];

async function refresh() {
  const owner = generation;
  const current = ++listGeneration;
  try {
    const result = await invoke<BundleRecord[]>({
      operation: 'acquisition.bundles',
      caseId: props.caseId,
      reportId: props.reportId,
    });
    if (owner !== generation || current !== listGeneration) return;
    bundles.value = result;
    if (selected.value) await details(false);
  } catch (e) {
    if (owner === generation && current === listGeneration) error.value = String(e);
  }
}

watch(
  () => [props.caseId, props.reportId],
  () => {
    generation++;
    listGeneration++;
    detailGeneration++;
    pageGeneration++;
    bundles.value = [];
    selected.value = '';
    record.value = null;
    run.value = null;
    listing.value = null;
    error.value = '';
    busy.value = false;
    page.value = 0;
    status.value = '';
    void refresh();
  },
  { immediate: true, flush: 'sync' },
);
watch(
  () => store.workspace?.tasks,
  () => {
    void refresh();
  },
);
onBeforeUnmount(() => {
  generation++;
  listGeneration++;
  detailGeneration++;
  pageGeneration++;
});

async function choose(id: string) {
  detailGeneration++;
  pageGeneration++;
  selected.value = id;
  record.value = null;
  run.value = null;
  listing.value = null;
  page.value = 0;
  status.value = '';
  error.value = '';
  await details(true);
}

async function details(clear: boolean) {
  const owner = generation;
  const current = ++detailGeneration;
  const id = selected.value;
  if (!id) return;
  busy.value = true;
  if (clear) listing.value = null;
  try {
    const value = await invoke<{ record: BundleRecord; run?: CollectionRunRecord }>({
      operation: 'acquisition.bundle',
      caseId: props.caseId,
      bundleId: id,
    });
    if (owner !== generation || current !== detailGeneration || id !== selected.value) return;
    record.value = value.record;
    run.value = value.run ?? null;
    await loadPage();
  } catch (e) {
    if (owner === generation && current === detailGeneration) error.value = String(e);
  } finally {
    if (owner === generation && current === detailGeneration) busy.value = false;
  }
}

async function loadPage() {
  const owner = generation;
  const current = ++pageGeneration;
  const id = selected.value;
  try {
    const value = await invoke<AttachmentPage>({
      operation: 'acquisition.attachments',
      caseId: props.caseId,
      bundleId: id,
      page: page.value,
      pageSize: 50,
      status: status.value,
    });
    if (owner === generation && current === pageGeneration && id === selected.value)
      listing.value = value;
  } catch (e) {
    if (owner === generation && current === pageGeneration) error.value = String(e);
  }
}

function filter() {
  pageGeneration++;
  listing.value = null;
  page.value = 0;
  void loadPage();
}
function turn(delta: number) {
  pageGeneration++;
  listing.value = null;
  page.value += delta;
  void loadPage();
}
const warningsLabel = computed(() =>
  record.value?.exportWarnings === null
    ? '导出警告未知'
    : `原生导出警告 ${record.value?.exportWarnings.length ?? 0} 条`,
);
</script>

<template>
  <section class="panel bundle-browser" aria-label="附件包核验">
    <div class="section-heading">
      <h2>附件包核验</h2>
      <button class="button small" @click="refresh">刷新附件包</button>
    </div>
    <p class="muted">清单核验与采集覆盖分别记录；附件和报告中的路径不会触发主机动作。</p>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <p v-if="!bundles.length" class="muted" style="margin-top: 6px">暂无附件包记录。</p>

    <div v-else class="bundle-list">
      <button
        v-for="item in bundles"
        :key="item.id"
        :class="['bundle-card', { active: selected === item.id }]"
        :data-bundle-id="item.id"
        @click="choose(item.id)"
      >
        <div class="bundle-card-head">
          <strong>{{ labels[item.state] }}</strong>
          <small class="mono"
            >{{ formatDisplayTime(item.startedAt) }} · {{ item.completed }} /
            {{ item.total }} 项</small
          >
        </div>
        <small class="mono muted">{{ item.sourcePath }}</small>
      </button>
    </div>

    <p v-if="busy" class="muted">正在读取附件包…</p>

    <section v-if="record" class="bundle-detail" aria-label="附件包详情">
      <div class="bundle-detail-head">
        <h3>{{ labels[record.state] }}</h3>
        <UiStatus
          :tone="
            record.manifestState === 'verified'
              ? 'ok'
              : record.manifestState === 'missing'
                ? 'warn'
                : 'error'
          "
        >
          清单：{{
            record.manifestState === 'verified'
              ? '核验通过'
              : record.manifestState === 'missing'
                ? '未提供'
                : '存在未通过项'
          }}
        </UiStatus>
        <span class="muted">{{ warningsLabel }}</span>
      </div>

      <p class="muted">
        {{ run ? labels[run.origin] : '运行信息未知' }}。原生警告为空也不代表采集覆盖完整。
      </p>
      <p v-if="run?.executableSha256" class="muted mono" style="margin-top: 4px">
        采集程序 SHA-256：{{ run.executableSha256 }} · 退出码 {{ run.exitCode ?? '未知' }}
      </p>

      <div v-if="run?.collectorReceipt" class="collector-origin">
        <p>
          采集主机：<strong>{{ run.collectorReceipt.host.hostname }}</strong> · 独立端
          {{ run.collectorReceipt.collectorVersion }} ·
          {{ run.collectorReceipt.outcome === 'partial' ? '采集部分成功' : '采集成功' }}
        </p>
        <p class="muted mono">
          原采集时间：{{ run.collectorReceipt.startedAt }} → {{ run.collectorReceipt.finishedAt }}
        </p>
        <details v-if="run.collectorReceipt.issues.length" class="collector-issues">
          <summary>采集提示（{{ run.collectorReceipt.issues.length }}）</summary>
          <ul class="muted">
            <li v-for="(issue, index) in run.collectorReceipt.issues" :key="index">{{ issue }}</li>
          </ul>
        </details>
      </div>
      <CollectionDiagnostics v-if="run?.diagnostics" :key="run.id" :diagnostics="run.diagnostics" />

      <UiCallout
        v-for="(warning, i) in record.exportWarnings ?? []"
        :key="'w' + i"
        tone="warn"
        style="margin-top: 6px"
      >
        原生导出警告：{{ warning }}
      </UiCallout>
      <UiCallout
        v-for="(issue, i) in record.issues"
        :key="'i' + i"
        tone="info"
        style="margin-top: 6px"
      >
        导入提示：{{ issue }}
      </UiCallout>

      <div class="bundle-filter-row">
        <button
          v-if="record.state === 'running'"
          class="button small"
          @click="store.run({ operation: 'tasks.cancel', taskId: record.id })"
        >
          取消附件导入
        </button>
        <select v-model="status" class="input" aria-label="附件核验状态筛选" @change="filter">
          <option value="">全部附件状态</option>
          <option v-for="value in options" :key="value" :value="value">{{ labels[value] }}</option>
        </select>
        <span v-if="listing" class="muted mono">{{ listing.total }} 项 · 第 {{ page + 1 }} 页</span>
      </div>

      <template v-if="listing">
        <UiDataTable :columns="bundleColumns" max-height="400px" wrap-class="bundle-table-wrap">
          <template #body>
            <tr v-for="item in listing.items" :key="item.index">
              <td class="mono">{{ item.relativePath }}</td>
              <td>
                {{
                  item.status === 'control' && item.relativePath === 'collector-receipt.json'
                    ? '独立采集回执'
                    : labels[item.status]
                }}
              </td>
              <td class="num">
                {{ item.expectedSize ?? '未知' }}<br />{{ item.actualSize ?? '未取得' }}
              </td>
              <td class="mono">
                {{ item.expectedSha256 ?? '未知' }}<br />{{ item.actualSha256 ?? '未取得' }}
              </td>
              <td class="mono">{{ item.destination ?? '未保存' }}<br />{{ item.error }}</td>
            </tr>
          </template>
        </UiDataTable>
        <div class="bundle-pagination">
          <button class="button small" :disabled="!page" @click="turn(-1)">上一页附件</button>
          <button
            class="button small"
            :disabled="(page + 1) * 50 >= listing.total"
            @click="turn(1)"
          >
            下一页附件
          </button>
        </div>
      </template>
    </section>
  </section>
</template>

<style scoped>
.collector-origin {
  margin: 8px 0;
  overflow-wrap: anywhere;
}
.collector-origin p {
  margin: 4px 0;
}
.collector-issues summary {
  cursor: pointer;
}

.bundle-browser {
  margin-top: 16px;
  min-width: 0;
}
.bundle-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 10px 0;
}
.bundle-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
  overflow-wrap: anywhere;
}
.bundle-card:hover {
  background: var(--hover);
}
.bundle-card.active {
  background: var(--selected);
  border-color: var(--accent);
}
.bundle-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.bundle-detail {
  border-top: 1px solid var(--line);
  margin-top: 12px;
  padding-top: 12px;
  min-width: 0;
}
.bundle-detail-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}
.bundle-filter-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 0;
  flex-wrap: wrap;
}
.bundle-filter-row select {
  width: auto;
  height: 28px;
  font-size: var(--fs-sm);
}
.bundle-table-wrap {
  overflow: auto;
  max-height: 380px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.bundle-table-wrap td {
  max-width: 360px;
  min-width: 110px;
  overflow-wrap: anywhere;
  vertical-align: top;
}
.bundle-pagination {
  display: flex;
  gap: 6px;
  margin: 10px 0 0;
}
</style>
