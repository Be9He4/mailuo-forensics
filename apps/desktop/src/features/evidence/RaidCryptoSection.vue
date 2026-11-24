<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type {
  BitlockerState,
  DerivedViewState,
  EvidenceRecord,
  FilevaultInventory,
  RaidCryptoRequest,
  RaidStack,
  ShadowCopies,
  TaskRecord,
  VmkScan,
  VmkUnlock,
} from '@contracts';
import { bridge, invoke } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import NativeExportResult from './NativeExportResult.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{ source: EvidenceRecord; category: string; busy: boolean }>();
const emit = defineEmits<{ changed: [volumeKey?: string, recoveryKey?: string] }>();
const { act, pending, error, isActive } = useScopedAction();
const store = useWorkspace();
const evidenceId = props.source.id;
const disabled = computed(() => props.busy || pending.value);
const choices = computed(() =>
  store.evidence.filter(
    (e) =>
      e.caseId === props.source.caseId &&
      e.kind === 'native' &&
      !e.detachedAt &&
      e.sourceFingerprint?.kind === 'file',
  ),
);
const views = shallowRef<DerivedViewState>();
const inventory = shallowRef<FilevaultInventory>();
const snapshots = shallowRef<ShadowCopies>();
const raid = shallowRef<RaidStack>();
const candidates = shallowRef<VmkScan>();
const partitions = shallowRef<BitlockerState>();
const encryptedPart = ref<number>();
const offset = ref('');
const length = ref('');
const plistEvidenceId = ref('');
const scheme = ref<'luks' | 'veracrypt' | 'filevault'>('luks');
const target = ref<'newImage' | 'sourcePartition'>('newImage');
const password = ref('');
const masterKeyHex = ref('');
const pim = ref<number>();
const logicalVolumeIndex = ref<number>();
const hidden = ref(false);
const partitionId = ref<number>();
const memoryEvidenceId = ref('');
const vmkHex = ref('');
const memberSlots = ref<string[]>([evidenceId, '']);
const ignoredSlots = ref<number[]>([]);
const level = ref<-1 | 0 | 1 | 4 | 5 | 6 | 10>(1);
const layout = ref(0);
const chunkSectors = ref(128);
const dataOffsetSectors = ref('0');
const destination = ref('');
const bitlockerPartition = computed(() =>
  partitions.value?.partitions.find((p) => p.id === partitionId.value),
);
const exportTask = computed(() =>
  store.workspace?.tasks.find(
    (t) => t.evidenceId === evidenceId && t.journalKind === 'bitlocker-export',
  ),
);
const running = computed(() => ['running', 'cancelling'].includes(exportTask.value?.state ?? ''));
const call = <T,>(request: RaidCryptoRequest) => invoke<T>(request);
const optionalNumber = (value: unknown) => (typeof value === 'number' ? value : undefined);
const inputRange = computed(() => optionalNumber(encryptedPart.value) === undefined);
const canUnlock = computed(
  () => Boolean(password.value) !== (scheme.value !== 'veracrypt' && Boolean(masterKeyHex.value)),
);
const fileOptions = () => ({
  partitionId: optionalNumber(encryptedPart.value),
  offset: inputRange.value ? offset.value || undefined : undefined,
  length: inputRange.value ? length.value || undefined : undefined,
  plistEvidenceId: scheme.value === 'filevault' ? plistEvidenceId.value || undefined : undefined,
});
function load() {
  return act(async () => {
    const value = await call<DerivedViewState>({ operation: 'evidence.derivedViews', evidenceId });
    if (!isActive()) return;
    views.value = value;
    if (props.category === 'bitlocker') {
      const status = await invoke<BitlockerState>({ operation: 'bitlocker.status', evidenceId });
      if (!isActive()) return;
      partitions.value = status;
      partitionId.value =
        status.partitions.find((part) => part.encrypted && part.volumeKey === status.selectedVolume)
          ?.id ?? status.partitions.find((part) => part.encrypted)?.id;
    }
  });
}
watch(
  () => props.busy,
  (busy) => {
    if (!busy && !views.value) void load();
  },
  { immediate: true },
);

async function changed(recoveryKey?: string) {
  if (!isActive()) return;
  const state = await call<DerivedViewState>({ operation: 'evidence.derivedViews', evidenceId });
  if (isActive()) emit('changed', state.selectedVolume, recoveryKey);
}
function selectView(viewId: string) {
  return act(async () => {
    const state = await call<DerivedViewState>({
      operation: 'evidence.selectDerivedView',
      evidenceId,
      viewId,
    });
    if (isActive()) emit('changed', state.selectedVolume);
  });
}
function inspect() {
  return act(async () => {
    inventory.value = undefined;
    const result = await call<FilevaultInventory>({
      operation: 'filevault.inspect',
      evidenceId,
      options: fileOptions(),
    });
    if (isActive()) inventory.value = result;
  });
}
function unlock() {
  return act(async () => {
    const request = call({
      operation: 'encryptedVolumes.unlock',
      evidenceId,
      options: {
        ...fileOptions(),
        scheme: scheme.value,
        target: target.value,
        password: password.value,
        masterKeyHex: scheme.value !== 'veracrypt' ? masterKeyHex.value || undefined : undefined,
        hidden: scheme.value === 'veracrypt' ? hidden.value : undefined,
        pim: scheme.value === 'veracrypt' ? optionalNumber(pim.value) : undefined,
        logicalVolumeIndex:
          scheme.value === 'filevault' ? optionalNumber(logicalVolumeIndex.value) : undefined,
      },
    });
    password.value = '';
    masterKeyHex.value = '';
    await request;
    await changed();
  });
}
function listShadows() {
  return act(async () => {
    snapshots.value = undefined;
    const result = await call<ShadowCopies>({ operation: 'shadowCopies.list', evidenceId });
    if (isActive()) snapshots.value = result;
  });
}
function openShadow(partitionId: number, index: number) {
  return act(async () => {
    await call({ operation: 'shadowCopies.open', evidenceId, partitionId, index });
    await changed();
  });
}
function scan() {
  const selected = partitionId.value;
  if (selected === undefined || !memoryEvidenceId.value) return;
  return act(async () => {
    candidates.value = undefined;
    const result = await call<VmkScan>({
      operation: 'bitlocker.scanVmks',
      evidenceId,
      partitionId: selected,
      memoryEvidenceId: memoryEvidenceId.value,
    });
    if (isActive()) candidates.value = result;
  });
}
function unlockVmk(candidate = vmkHex.value) {
  const selected = partitionId.value;
  if (selected === undefined || !candidate) return;
  return act(async () => {
    vmkHex.value = '';
    const result = await call<VmkUnlock>({
      operation: 'bitlocker.unlockVmk',
      evidenceId,
      partitionId: selected,
      vmkHex: candidate,
    });
    await changed(result.recoveryKey);
  });
}
function exportImage() {
  const selected = partitionId.value;
  if (selected === undefined) return;
  return act(async () => {
    const path = await bridge.chooseExportFile('bitlocker-plaintext.raw');
    if (!path || !isActive()) return;
    destination.value = path;
    const task = await call<TaskRecord>({
      operation: 'bitlocker.exportDecrypted',
      evidenceId,
      partitionId: selected,
      destination: destination.value,
    });
    store.observeTask(task);
    await store.refresh();
  });
}
function cancelExport() {
  const taskId = exportTask.value?.id;
  if (taskId)
    void act(async () => {
      await invoke({ operation: 'tasks.cancel', taskId });
      await store.refresh();
    });
}
function detect(degradedSets?: string[]) {
  const memberEvidenceIds = memberSlots.value.filter(Boolean);
  return act(async () => {
    raid.value = undefined;
    const report = await call<RaidStack>({
      operation: 'raid.detect',
      evidenceId,
      memberEvidenceIds,
      degradedSets,
    });
    if (!isActive()) return;
    raid.value = report;
    if (
      report.arrays.some((array) => array.assembledImageId) ||
      report.volumeGroups.some((vg) => vg.logicalVolumes.some((lv) => lv.assembledImageId))
    )
      await changed();
  });
}
function assemble() {
  return act(async () => {
    await call({
      operation: 'raid.assemble',
      evidenceId,
      geometry: {
        memberEvidenceIds: memberSlots.value.map((id) => id || null),
        level: level.value,
        layout: layout.value,
        chunkSectors: chunkSectors.value,
        dataOffsetSectors: dataOffsetSectors.value,
        missingSlots: ignoredSlots.value.filter((slot) => Boolean(memberSlots.value[slot])),
      },
    });
    await changed();
  });
}
function removeMemberSlot() {
  memberSlots.value.pop();
  ignoredSlots.value = ignoredSlots.value.filter((slot) => slot < memberSlots.value.length);
}
const memberCount = computed(() => memberSlots.value.filter(Boolean).length);
</script>

<template>
  <div class="derived-tools">
    <div v-if="views" class="toolbar">
      <label
        >活动只读视图
        <select
          class="input"
          aria-label="活动只读视图"
          :value="views.current.id"
          :disabled="disabled || (views.views.length < 2 && views.current.kind === 'original')"
          @change="selectView(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="view in views.views" :key="view.id" :value="view.id">
            {{ view.label ?? '原始镜像' }}
          </option>
          <option
            v-if="!views.views.some((v) => v.id === views?.current.id)"
            :value="views.current.id"
          >
            已解锁分区
          </option>
        </select>
      </label>
      <span v-if="views.current.kind !== 'original'" class="muted">仅本次会话 · 源镜像未改写</span>
    </div>
    <p v-if="views?.current.raid" class="muted">
      {{
        { manual: '手工几何', metadata: '阵列元数据', heuristic: '启发式推断', lvm: 'LVM 元数据' }[
          views.current.raid.basis
        ]
      }}
      ·
      {{
        views.current.raid.memberEvidenceIds
          .map((id) => (id ? (choices.find((e) => e.id === id)?.name ?? id) : '缺盘'))
          .join(' / ')
      }}
    </p>
    <p v-if="views?.current.encrypted" class="muted">
      源偏移 {{ views.current.encrypted.sourceOffset }} · 源范围
      {{ views.current.encrypted.sourceLength }} 字节
    </p>
    <p v-if="error" class="inline-error" role="alert">
      {{ error }} <button v-if="!views" class="button small" @click="load">重试</button>
    </p>
    <p v-if="pending" role="status">固定引擎正在处理…</p>

    <form v-if="category === 'encrypted'" @submit.prevent="unlock">
      <div class="toolbar">
        <label
          >格式
          <select v-model="scheme" aria-label="格式" class="input" :disabled="disabled">
            <option value="luks">LUKS</option>
            <option value="veracrypt">VeraCrypt</option>
            <option value="filevault">FileVault / CoreStorage</option>
          </select>
        </label>
        <label
          >解锁目标
          <select v-model="target" class="input" :disabled="disabled">
            <option value="newImage">独立明文视图</option>
            <option value="sourcePartition">在隔离会话中接入源分区</option>
          </select>
        </label>
        <label
          >口令
          <input
            class="input"
            v-model="password"
            type="password"
            autocomplete="off"
            :disabled="disabled"
        /></label>
        <label v-if="scheme !== 'veracrypt'"
          >主密钥（十六进制）
          <input
            class="input"
            v-model="masterKeyHex"
            type="password"
            autocomplete="off"
            :disabled="disabled"
        /></label>
      </div>
      <details>
        <summary>源范围与格式选项</summary>
        <div class="toolbar">
          <label
            >分区号
            <input
              class="input compact"
              type="number"
              min="0"
              max="255"
              v-model="encryptedPart"
              :disabled="disabled"
          /></label>
          <label
            >起始字节
            <input
              class="input"
              v-model="offset"
              inputmode="numeric"
              :disabled="disabled || !inputRange"
          /></label>
          <label
            >字节长度
            <input
              class="input"
              v-model="length"
              inputmode="numeric"
              :disabled="disabled || !inputRange"
          /></label>
          <template v-if="scheme === 'veracrypt'">
            <label
              >PIM
              <input class="input compact" type="number" min="0" v-model="pim" :disabled="disabled"
            /></label>
            <label><input v-model="hidden" type="checkbox" :disabled="disabled" /> 隐藏卷</label>
          </template>
          <template v-if="scheme === 'filevault'">
            <label
              >逻辑卷序号
              <input
                class="input compact"
                type="number"
                min="0"
                v-model="logicalVolumeIndex"
                :disabled="disabled"
            /></label>
            <label
              >加密上下文
              <select v-model="plistEvidenceId" class="input" :disabled="disabled">
                <option value="">使用源镜像上下文</option>
                <option v-for="choice in choices" :key="choice.id" :value="choice.id">
                  {{ choice.name }}
                </option>
              </select>
            </label>
          </template>
        </div>
      </details>
      <div class="toolbar">
        <button class="button small primary" :disabled="disabled || !canUnlock">解锁容器</button>
        <button
          v-if="scheme === 'filevault'"
          class="button small"
          type="button"
          :disabled="disabled"
          @click="inspect"
        >
          检视 FileVault
        </button>
      </div>
    </form>
    <div v-if="category === 'encrypted' && inventory">
      <p>
        源范围 {{ inventory.sourceOffset }} 起 · {{ inventory.sourceLength }} 字节 · 元数据头
        {{ inventory.headerOffset }}
      </p>
      <p v-if="!inventory.volumes.length">未发现 CoreStorage 逻辑卷。</p>
      <ul>
        <li v-for="v in inventory.volumes" :key="v.index">
          逻辑卷 {{ v.index }} · {{ v.name ?? v.identifier ?? '未命名' }} · {{ v.size }} 字节
          <ul v-if="v.findings.length">
            <li v-for="(finding, i) in v.findings" :key="i">
              {{ finding.severity }} · {{ finding.code }}：{{ finding.note }}
            </li>
          </ul>
        </li>
      </ul>
    </div>

    <template v-if="category === 'shadow'">
      <button class="button small primary" :disabled="disabled" @click="listShadows">
        枚举卷影副本
      </button>
      <p v-if="snapshots && !snapshots.length">没有发现带 VSS 元数据的 NTFS 卷。</p>
      <div v-for="volume in snapshots" :key="volume.partitionId">
        <strong>分区 {{ volume.partitionId }} · {{ volume.volumeSize }} 字节</strong>
        <p v-if="volume.error" class="inline-error">{{ volume.error }}</p>
        <p v-else-if="!volume.shadowCopies.length">此卷没有可枚举的快照。</p>
        <ul>
          <li v-for="copy in volume.shadowCopies" :key="copy.index">
            序号 {{ copy.index }} · Store {{ copy.storeId }} · 源创建时间（Unix ms）{{
              copy.createdUnixMs ?? '未知'
            }}
            <span v-if="copy.openImageId"> · 已在会话打开</span>
            <span v-if="copy.unavailableReason"> · {{ copy.unavailableReason }}</span>
            <button
              class="button small"
              :disabled="disabled || !!copy.unavailableReason"
              @click="openShadow(volume.partitionId, copy.index)"
            >
              打开快照
            </button>
          </li>
        </ul>
      </div>
    </template>

    <template v-if="category === 'bitlocker'">
      <p v-if="partitions && !partitions.isBitlocker">
        活动镜像未识别到 BitLocker 分区。请从原始 BitLocker 镜像扫描，或切换到已解锁视图导出。
      </p>
      <div
        v-if="views?.current.kind === 'bitlocker-unlocked' && bitlockerPartition?.locked === false"
        class="toolbar"
      >
        <span>分区 {{ partitionId }} 已解锁 · 可核验导出整份镜像</span>
        <button class="button small primary" :disabled="disabled || running" @click="exportImage">
          导出明文镜像…
        </button>
      </div>
      <template v-else-if="partitions?.isBitlocker">
        <div class="toolbar">
          <label
            >BitLocker 目标分区
            <select
              v-model="partitionId"
              class="input"
              :disabled="disabled"
              @change="candidates = undefined"
            >
              <option
                v-for="p in partitions.partitions.filter((p) => p.encrypted)"
                :key="p.id"
                :value="p.id"
              >
                {{ p.id }} · {{ p.label }}
              </option>
            </select>
          </label>
          <label
            >已登记内存镜像
            <select
              v-model="memoryEvidenceId"
              aria-label="已登记内存镜像"
              class="input"
              :disabled="disabled"
              @change="candidates = undefined"
            >
              <option value="">请选择普通文件</option>
              <option
                v-for="choice in choices.filter((e) => e.id !== evidenceId)"
                :key="choice.id"
                :value="choice.id"
              >
                {{ choice.name }}
              </option>
            </select>
          </label>
          <button class="button small" :disabled="disabled || !memoryEvidenceId" @click="scan">
            扫描 VMK
          </button>
        </div>
        <p v-if="candidates && !candidates.candidates.length">未找到 VMK 候选。</p>
        <ul v-if="candidates?.candidates.length" class="candidate-list">
          <li v-for="(c, i) in candidates.candidates" :key="i">
            偏移 {{ c.offset }} · 类型 {{ c.typeFlag }}/{{ c.keyType }} ·
            <code>{{ c.vmkHex }}</code>
            <span v-if="c.recoveryKey">
              · 恢复密钥 <code>{{ c.recoveryKey }}</code></span
            >
            <button class="button small" :disabled="disabled" @click="unlockVmk(c.vmkHex)">
              用此 VMK 解锁
            </button>
          </li>
        </ul>
        <form @submit.prevent="unlockVmk()">
          <label
            >VMK（十六进制）
            <input
              class="input"
              v-model="vmkHex"
              type="password"
              autocomplete="off"
              :disabled="disabled"
          /></label>
          <button class="button small primary" :disabled="disabled || !vmkHex">
            解锁 BitLocker
          </button>
          <button
            class="button small"
            type="button"
            :disabled="disabled || running || bitlockerPartition?.locked !== false"
            @click="exportImage"
          >
            导出明文镜像…
          </button>
        </form>
      </template>
      <button v-if="exportTask?.state === 'running'" class="button small" @click="cancelExport">
        取消发布
      </button>
      <NativeExportResult :task="exportTask" />
    </template>

    <form v-if="category === 'raid'" @submit.prevent="assemble">
      <p>按列序选择成员。手工组装时留空的列视为缺盘；自动识别只读取明确选择的成员。</p>
      <div class="toolbar">
        <label v-for="(_, slot) in memberSlots" :key="slot"
          >列 {{ slot }}
          <select
            v-model="memberSlots[slot]"
            :aria-label="`列 ${slot}`"
            class="input"
            :disabled="disabled"
          >
            <option value="">缺盘／未选择</option>
            <option
              v-for="choice in choices"
              :key="choice.id"
              :value="choice.id"
              :disabled="memberSlots.some((id, i) => id === choice.id && i !== slot)"
            >
              {{ choice.name }}
            </option>
          </select>
        </label>
        <button
          type="button"
          class="button small"
          :disabled="disabled || memberSlots.length >= 64"
          @click="memberSlots.push('')"
        >
          增加列
        </button>
        <button
          type="button"
          class="button small"
          :disabled="disabled || memberSlots.length <= 1"
          @click="removeMemberSlot"
        >
          移除末列
        </button>
      </div>
      <div class="toolbar">
        <button
          type="button"
          class="button small primary"
          :disabled="disabled || !memberCount"
          @click="detect()"
        >
          自动识别 RAID
        </button>
      </div>
      <details>
        <summary>手工阵列几何</summary>
        <div v-if="memberCount" class="toolbar">
          <label
            v-for="(member, slot) in memberSlots"
            v-show="member"
            :key="slot"
            class="check-label"
          >
            <input v-model="ignoredSlots" :value="slot" type="checkbox" :disabled="disabled" />
            重建列 {{ slot }}（不读此成员）
          </label>
        </div>
        <div class="toolbar">
          <label
            >级别
            <select v-model="level" class="input" :disabled="disabled">
              <option v-for="l in [-1, 0, 1, 4, 5, 6, 10]" :key="l" :value="l">
                {{ l === -1 ? 'Linear' : 'RAID ' + l }}
              </option>
            </select></label
          >
          <label
            >布局号
            <input
              v-model="layout"
              class="input compact"
              type="number"
              min="0"
              :disabled="disabled"
          /></label>
          <label
            >条带块（512 B 扇区）<input
              v-model="chunkSectors"
              class="input compact"
              type="number"
              min="0"
              :disabled="disabled"
          /></label>
          <label
            >成员数据起点（512 B 扇区）<input
              v-model="dataOffsetSectors"
              class="input"
              inputmode="numeric"
              :disabled="disabled"
              required
          /></label>
          <button class="button small" :disabled="disabled || !memberCount">手工组装 RAID</button>
        </div>
      </details>
    </form>
    <div v-if="category === 'raid' && raid">
      <p>{{ raid.arrays.length }} 个阵列 · {{ raid.volumeGroups.length }} 个卷组</p>
      <p v-for="message in raid.diagnostics" :key="message" class="muted">{{ message }}</p>
      <ul>
        <li v-for="a in raid.arrays" :key="a.setUuid">
          {{ a.setName || a.setUuid }} · RAID {{ a.level }} · {{ a.assembledBytes }} 字节
          <span v-if="a.heuristic"> · 启发式推断</span><span v-if="a.degraded"> · 降级</span>
          <button
            v-if="a.degradable && !a.assembledImageId"
            class="button small"
            :disabled="disabled"
            @click="detect([a.setUuid])"
          >
            确认降级组装
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.derived-tools,
form {
  display: grid;
  gap: 10px;
  justify-items: start;
}
.derived-tools {
  padding-top: 10px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: end;
}
.check-label {
  display: flex;
}
label {
  display: grid;
  gap: 4px;
}
.compact {
  width: 7rem;
}
.candidate-list {
  max-height: 12rem;
  overflow: auto;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  margin-bottom: 6px;
}
</style>
