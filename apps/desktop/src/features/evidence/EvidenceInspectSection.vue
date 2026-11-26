<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import {
  nativeVolumeSnapshots,
  type CaseRuntime,
  type DockerIndexStatus,
  type DriveLetterReport,
  type EvidenceInfo,
  type FileRecord,
  type EvidenceRecord,
  type EvidenceTree,
  type IosAuditReport,
  type NativeVolumeSnapshots,
} from '@contracts';
import { findVolumePartition, nodeInode } from '../../lib/evidence-display';
import { iosAuditSummaries } from '../../lib/native-summary';
import UiPresentedError from '../../ui/UiPresentedError.vue';
import UiDialog from '../../ui/UiDialog.vue';
import UiDisclosure from '../../ui/UiDisclosure.vue';
import NativeCaseGuide from './NativeCaseGuide.vue';
import { invoke } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import UiDataTable from '../../ui/UiDataTable.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';
import ImageMultiHashPanel from './ImageMultiHashPanel.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{
  section: 'overview' | 'tree' | 'indexes' | 'views';
  source: EvidenceRecord;
  directoryPath: string;
  directoryLabel: string;
  busy: boolean;
  selectedFile?: FileRecord | null;
  selectedVolume?: string;
}>();
const emit = defineEmits<{ caseOpened: [] }>();
const { act, error, pending, isActive } = useScopedAction();
const disabled = computed(() => pending.value || props.busy);
const evidenceId = props.source.id;
const store = useWorkspace();
const imageHashRunning = computed(
  () =>
    store.workspace?.tasks.some(
      (task) =>
        task.evidenceId === evidenceId &&
        task.journalKind === 'image-multi-hash' &&
        (task.state === 'running' || task.state === 'cancelling'),
    ) ?? false,
);
const info = shallowRef<EvidenceInfo>();
const driveLetters = shallowRef<DriveLetterReport>();
const tree = shallowRef<EvidenceTree>();
const path = ref('');
const depth = ref(2);
const limit = ref(500);
const name = ref('');
const snapshots = shallowRef<NativeVolumeSnapshots>();
const indexCaseState = ref<'checking' | 'unmounted' | 'opened'>('checking');
const indexCaseOpen = computed(() => indexCaseState.value === 'opened');
const indexLocked = ref(false);
const volId = ref(''),
  metaAddr = ref(''),
  metaAddrHigh = ref('0'),
  fullPath = ref('');
const match = ref<string | null>();
const deleteTarget = ref<string>();
const indexRows = computed(() =>
  (snapshots.value ?? []).map((snapshot) => ({
    snapshot,
    partition: info.value && findVolumePartition(info.value, snapshot.volumeKey),
  })),
);
const selectedInode = computed(() => nodeInode(props.selectedFile));
const notice = ref('');
const docker = shallowRef<DockerIndexStatus>();
const audit = shallowRef<IosAuditReport>();
const isFolder = props.source.sourceFingerprint?.kind === 'directory';
const dockerTarget = computed(() => props.directoryPath || 'root');

const treeRows = computed(() => {
  if (!tree.value) return [];
  const rows = tree.value.items;
  const ids = new Set(rows.map(({ node }) => node.id));
  const byParent = new Map<string, typeof rows>();
  const roots: typeof rows = [];
  for (const row of rows) {
    const parent = row.node.parentId;
    if (parent && ids.has(parent) && parent !== row.node.id) {
      const children = byParent.get(parent) ?? [];
      children.push(row);
      byParent.set(parent, children);
    } else roots.push(row);
  }
  const result: { row: (typeof rows)[number]; indent: number }[] = [];
  const visited = new Set<(typeof rows)[number]>();
  function visit(row: (typeof rows)[number], indent: number) {
    if (visited.has(row)) return;
    visited.add(row);
    result.push({ row, indent });
    for (const child of byParent.get(row.node.id) ?? []) visit(child, Math.min(indent + 1, 16));
  }
  for (const row of roots) visit(row, 0);
  for (const row of rows) visit(row, 0);
  return result;
});
function readInfo() {
  return act(async () => {
    info.value = undefined;
    const data = await invoke<EvidenceInfo>({ operation: 'evidence.info', evidenceId });
    if (isActive()) info.value = data;
  });
}
function readLetters() {
  return act(async () => {
    driveLetters.value = undefined;
    const data = await invoke<DriveLetterReport>({
      operation: 'evidence.driveLetters',
      evidenceId,
    });
    if (isActive()) driveLetters.value = data;
  });
}
function readTree() {
  return act(async () => {
    tree.value = undefined;
    const data = await invoke<EvidenceTree>({
      operation: 'files.tree',
      evidenceId,
      parentId: props.directoryPath || undefined,
      path: path.value || undefined,
      name: name.value || undefined,
      depth: depth.value,
      limit: limit.value,
    });
    if (isActive()) tree.value = data;
  });
}
async function readIndexes() {
  snapshots.value = undefined;
  indexCaseState.value = 'checking';
  indexLocked.value = false;
  const r = await invoke<CaseRuntime>({ operation: 'cases.runtime', caseId: props.source.caseId });
  if (!isActive()) return;
  const current = r.native.find((item) => item.evidenceId === evidenceId);
  if (!current) throw new Error('未找到此检材的原生案件状态。');
  if (current.state === 'error') throw new Error(current.error ?? '无法读取原生案件。');
  indexCaseState.value = current.state === 'loaded' ? 'opened' : 'unmounted';
  indexLocked.value = current.locked === true;
  if (!indexCaseOpen.value) return;
  const native = await invoke<EvidenceInfo>({ operation: 'evidence.info', evidenceId });
  if (!isActive()) return;
  info.value = native;
  snapshots.value = nativeVolumeSnapshots
    .parse(current.record?.snapshots)
    .filter(
      (row) =>
        row.imageId === native.id &&
        (!props.selectedVolume || row.volumeKey === props.selectedVolume),
    );
}
function openCase() {
  return act(async () => {
    await invoke({ operation: 'cases.nativeOpen', caseId: props.source.caseId, evidenceId });
    if (isActive()) emit('caseOpened');
  });
}
function lookup() {
  return act(async () => {
    match.value = undefined;
    const result = await invoke<string | null>({
      operation: 'indexes.lookupMeta',
      evidenceId,
      query: {
        volId: volId.value,
        metaAddr: metaAddr.value,
        metaAddrHigh: metaAddrHigh.value,
        fullPath: fullPath.value || undefined,
      },
    });
    if (isActive()) match.value = result;
  });
}
function reviewDelete(volumeKey: string) {
  deleteTarget.value = volumeKey;
}
function drop() {
  const volumeKey = deleteTarget.value;
  if (!volumeKey) return;
  deleteTarget.value = undefined;
  return act(async () => {
    notice.value = '';
    await invoke({ operation: 'indexes.delete', evidenceId, volumeKey, confirmed: true });
    if (!isActive()) return;
    notice.value = `已删除卷索引 ${volumeKey}`;
    match.value = undefined;
    await readIndexes();
  });
}
function dockerRequest(build: boolean) {
  return act(async () => {
    docker.value = undefined;
    const data = await invoke<DockerIndexStatus>({
      operation: build ? 'evidence.dockerBuild' : 'evidence.dockerStatus',
      evidenceId,
      rootId: dockerTarget.value,
    });
    if (isActive()) docker.value = data;
  });
}
function runAudit() {
  return act(async () => {
    audit.value = undefined;
    const data = await invoke<IosAuditReport>({ operation: 'ios.audit', evidenceId });
    if (isActive()) audit.value = data;
  });
}
function initialRead() {
  if (props.busy || imageHashRunning.value || pending.value) return;
  if (props.section === 'overview' && !info.value) void readInfo();
  if (props.section === 'indexes' && !snapshots.value && !indexCaseOpen.value)
    void act(readIndexes);
}
watch([() => props.busy, imageHashRunning], initialRead);
onMounted(initialRead);
</script>

<template>
  <div class="inspect-section">
    <UiPresentedError v-if="error" :error="error">
      <template v-if="section === 'indexes' && !indexCaseOpen" #actions>
        <button class="button small" :disabled="disabled" @click="openCase">打开原生案件</button>
      </template>
    </UiPresentedError>
    <p v-if="pending" role="status">正在读取原生检材…</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <template v-if="section === 'overview'">
      <div class="toolbar">
        <button class="button small" :disabled="disabled || imageHashRunning" @click="readInfo">
          刷新检材信息
        </button>
        <button v-if="!isFolder" class="button small" :disabled="disabled" @click="readLetters">
          读取 Windows 盘符
        </button>
      </div>
      <UiKeyValue
        v-if="info"
        :rows="[
          { label: '原生格式', value: info.sourceFormat },
          { label: '逻辑容量', value: info.sizeBytes + ' 字节', mono: true },
          {
            label: '源文件占用',
            value: info.onDiskBytes == null ? null : info.onDiskBytes + ' 字节',
            mono: true,
          },
          { label: '扇区大小', value: info.sectorSize + ' 字节', mono: true },
          { label: '分区表', value: info.tableScheme },
          { label: '磁盘标识', value: info.diskId },
        ]"
        :raw="info"
        raw-label="原生信息与容器细节"
      />
      <UiDataTable
        v-if="info?.partitions.length"
        :columns="[
          { key: 'volume', label: '分区' },
          { key: 'type', label: '类型' },
          { key: 'start', label: '起始 LBA' },
          { key: 'length', label: '扇区数' },
          { key: 'letter', label: 'Windows 原盘符' },
        ]"
      >
        <tr v-for="p in info.partitions" :key="p.id">
          <td class="mono">part:{{ p.id }}{{ p.label ? ' · ' + p.label : '' }}</td>
          <td>{{ p.kind }}</td>
          <td class="mono">{{ p.startLba }}</td>
          <td class="mono">{{ p.lengthLba }}</td>
          <td>
            {{
              driveLetters?.assignments
                .filter((row) => row.partitionId === p.id)
                .map((row) => row.driveLetter)
                .join('、') || '—'
            }}
          </td>
        </tr>
      </UiDataTable>
      <template v-if="driveLetters">
        <p v-if="driveLetters.ambiguous" class="inline-warn">原生报告发现冲突的盘符映射。</p>
        <p v-if="!driveLetters.assignments.length" class="muted">原生未找到 Windows 盘符映射。</p>
        <details>
          <summary>盘符解析回执 · Windows SYSTEM / MountedDevices</summary>
          <pre>{{ JSON.stringify(driveLetters, null, 2) }}</pre>
        </details>
      </template>
      <ImageMultiHashPanel v-if="!isFolder" :evidence-id="evidenceId" :busy="busy || pending" />
    </template>
    <template v-else-if="section === 'tree'">
      <p class="muted">查询范围：{{ directoryLabel || selectedVolume || '检材根' }}</p>
      <form class="toolbar" @submit.prevent="readTree">
        <label
          >相对子目录<input
            v-model="path"
            class="input mono"
            placeholder="默认当前目录"
            :disabled="disabled"
        /></label>
        <label>名称过滤<input v-model="name" class="input" :disabled="disabled" /></label>
        <label
          >深度<input
            v-model.number="depth"
            class="input"
            type="number"
            min="1"
            max="16"
            required
            :disabled="disabled"
        /></label>
        <label
          >条数上限<input
            v-model.number="limit"
            class="input"
            type="number"
            min="1"
            max="5000"
            required
            :disabled="disabled"
        /></label>
        <button class="button small primary" :disabled="disabled">读取目录树</button>
      </form>
      <template v-if="tree">
        <p role="status">
          {{ tree.items.length }} 项<span v-if="tree.truncated" class="inline-warn">
            · 结果已截断</span
          >
        </p>
        <UiDataTable
          v-if="treeRows.length"
          :columns="[
            { key: 'name', label: '节点' },
            { key: 'path', label: '检材内路径' },
            { key: 'bytes', label: '字节' },
          ]"
        >
          <tr v-for="{ row, indent } in treeRows" :key="row.path + ':' + row.node.id">
            <td :style="{ paddingInlineStart: 10 + indent * 16 + 'px' }">
              {{ row.node.kind === 'dir' ? '▾ ' : '· ' }}{{ row.node.name }}
            </td>
            <td class="mono">{{ row.path }}</td>
            <td class="mono">{{ row.node.size }}</td>
          </tr>
        </UiDataTable>
      </template>
    </template>
    <template v-else-if="section === 'indexes'">
      <div class="toolbar">
        <button class="button small" :disabled="disabled" @click="act(readIndexes)">
          刷新卷索引
        </button>
      </div>
      <NativeCaseGuide
        v-if="indexCaseState === 'unmounted' && !error"
        :disabled="disabled"
        @open="openCase"
      />
      <p v-if="indexLocked" class="inline-warn">原生案件已锁定；可反查，不可删除索引。</p>
      <p v-if="snapshots && !snapshots.length" class="muted">
        暂无已发布卷索引。等待自动索引，或通过检材文件名搜索准备索引。
      </p>
      <UiDataTable
        v-if="snapshots?.length"
        :columns="[
          { key: 'volume', label: '卷键 / 分区' },
          { key: 'count', label: '索引项' },
          { key: 'created', label: '构建时间' },
          { key: 'actions', label: '操作' },
        ]"
      >
        <tr v-for="{ snapshot: index, partition } in indexRows" :key="index.volumeKey">
          <td>
            <code class="mono">{{ index.volumeKey }}</code>
            <div v-if="partition">{{ partition.label || '未命名分区' }} · {{ partition.kind }}</div>
            <div v-else class="muted">未关联分区</div>
          </td>
          <td class="mono">{{ index.entryCount }}{{ index.truncated ? ' · 截断' : '' }}</td>
          <td>
            <div class="mono">{{ index.builtAt }}</div>
            <UiDisclosure title="原生索引记录">
              <pre>{{ JSON.stringify(index, null, 2) }}</pre>
            </UiDisclosure>
          </td>
          <td>
            <button
              class="button small"
              :disabled="disabled || indexLocked"
              @click="reviewDelete(index.volumeKey)"
            >
              删除卷索引
            </button>
          </td>
        </tr>
      </UiDataTable>
      <template v-if="indexCaseOpen">
        <p class="muted">
          填写原生索引记录中的卷编号和地址；发布记录不含卷编号，请勿用分区号代填。按路径寻址时，再填索引完整路径。
        </p>
        <p v-if="selectedFile?.native" class="muted">
          所选：{{ selectedFile.name }} · <code class="mono">{{ selectedFile.path }}</code>
          <template v-if="selectedInode">
            · 原生 inode <code class="mono">{{ selectedInode }}</code
            >（不一定等同于 MetaAddr）
          </template>
        </p>
      </template>
      <form v-if="indexCaseOpen" class="toolbar" @submit.prevent="lookup">
        <label
          >原生卷编号（volId）<input
            v-model="volId"
            class="input mono"
            inputmode="numeric"
            required
            :disabled="disabled"
        /></label>
        <label
          >元数据地址（MetaAddr）<input
            v-model="metaAddr"
            class="input mono"
            inputmode="numeric"
            required
            :disabled="disabled"
        /></label>
        <label
          >高位地址（MetaAddrHigh）<input
            v-model="metaAddrHigh"
            class="input mono"
            inputmode="numeric"
            required
            :disabled="disabled"
        /></label>
        <label
          >索引完整路径<input
            v-model="fullPath"
            class="input mono"
            placeholder="路径寻址时必填"
            :disabled="disabled"
        /></label>
        <button class="button small primary" :disabled="disabled">反查节点</button>
      </form>
      <p v-if="match !== undefined" class="mono" role="status">
        {{ match === null ? '索引中没有匹配节点。' : '节点 ID：' + match }}
      </p>
      <UiDialog
        v-if="deleteTarget"
        title="删除卷索引？"
        confirm-label="确认删除索引"
        danger
        :busy="disabled || indexLocked"
        @dismiss="deleteTarget = undefined"
        @confirm="drop"
      >
        <template #description>
          将移除卷 <code class="mono">{{ deleteTarget }}</code> 的派生索引。不会修改源检材。
        </template>
      </UiDialog>
    </template>
    <template v-else>
      <section v-if="isFolder" aria-label="iOS 备份审计">
        <div class="toolbar">
          <strong>iOS 备份审计</strong>
          <button class="button small primary" :disabled="disabled" @click="runAudit">
            执行 iOS 审计
          </button>
        </div>
        <p class="muted">针对登记的 iOS 本地备份目录；加密备份需先解锁并切换到解锁视图。</p>
        <UiDataTable
          v-if="audit"
          :columns="[
            { key: 'code', label: '发现' },
            { key: 'note', label: '说明' },
            { key: 'source', label: '来源' },
          ]"
        >
          <tr v-for="(finding, i) in audit" :key="finding.code + ':' + i">
            <td>
              <strong>{{ finding.code }}</strong
              ><br />{{ finding.severity ?? '未评级' }}
            </td>
            <td>
              {{ iosAuditSummaries[finding.code] ?? '此条发现请查看上游原文。' }}
              <UiDisclosure title="上游原文与证据">
                <p>{{ finding.note }}</p>
                <pre>{{ JSON.stringify(finding.evidence, null, 2) }}</pre>
              </UiDisclosure>
            </td>
            <td>{{ finding.source.analyzer }} · {{ finding.source.scope }}</td>
          </tr>
        </UiDataTable>
      </section>
      <section v-else aria-label="Docker 容器视图">
        <div class="toolbar">
          <strong>Docker 容器视图</strong>
          <button class="button small" :disabled="disabled" @click="dockerRequest(false)">
            查看容器状态
          </button>
          <button class="button small primary" :disabled="disabled" @click="dockerRequest(true)">
            构建容器视图
          </button>
        </div>
        <p class="muted">
          在文件列表中进入「Docker 容器」下的一个容器根。当前：{{
            directoryLabel || '检材根'
          }}。固定 CLI 仅在未打开此检材的原生案件时支持状态查询和构建。
        </p>
        <UiKeyValue
          v-if="docker"
          :rows="[
            { label: '视图', value: docker.ready ? '就绪' : '未构建' },
            { label: '持久化', value: docker.persisted ? '是' : '否' },
            { label: '条目数', value: docker.entryCount },
          ]"
          :raw="docker"
          raw-label="原生容器回执"
        />
      </section>
    </template>
  </div>
</template>

<style scoped>
.inspect-section {
  padding: 4px 0;
  display: grid;
  gap: 6px;
}
.inspect-section p {
  margin: 0;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  align-items: end;
}
.toolbar label {
  display: grid;
  gap: 4px;
}
input[type='number'] {
  width: 6rem;
}
.inspect-section td {
  overflow-wrap: anywhere;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
