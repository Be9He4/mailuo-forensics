<script setup lang="ts">
import { fileKindLabel } from '../../lib/evidence-display';
import { showInitialPreviewRange } from './e2-browse-view';
import FileRangePreview from './FileRangePreview.vue';
import NativeMediaTools from './NativeMediaTools.vue';
import FileContentTools from './FileContentTools.vue';
import NamedStreamsPanel from './NamedStreamsPanel.vue';
import { computed, ref, watch } from 'vue';
import { ChevronRight, FileSearch, Hash } from '@lucide/vue';
import type { EvidenceRecord, FileRecord, Preview, SearchLocation } from '@contracts';
import { formatBytesDisplay, formatExactBytes } from '../../lib/format';
import InvestigationAdd from '../InvestigationAdd.vue';
import BookmarkButton from '../BookmarkButton.vue';
import FileModifiedTime from '../FileModifiedTime.vue';
import { modifiedSourceLabel, nativeFileTime } from '../file-time';
import HexMatchPreview from '../HexMatchPreview.vue';
import MatchTextPreview from '../MatchTextPreview.vue';
import RichPreview from '../RichPreview.vue';
import CsvPreview from '../CsvPreview.vue';
import RealmPreview from '../RealmPreview.vue';
import StructuredPreview from '../StructuredPreview.vue';
import SqlitePreview from '../SqlitePreview.vue';
import UiTabs from '../../ui/UiTabs.vue';
import UiDialog from '../../ui/UiDialog.vue';
import { tabPanel } from '../../ui/tab-panel';
import {
  inspectorModes,
  inspectorViewFor,
  inspectorViews,
  structuredMode,
  type InspectorView,
} from './inspector-views';
import UiEmpty from '../../ui/UiEmpty.vue';
import UiKeyValue from '../../ui/UiKeyValue.vue';

const props = defineProps<{
  selected: FileRecord | null;
  preview: Preview | null;
  mode: string;
  source?: EvidenceRecord;
  selectedEvidence: string;
  viewRevision: number;
  selectedVolume?: string;
  exportPath: string;
  hex: string;
  searchHit: SearchLocation | null;
  nativeFileBusy: boolean;
  browseBusy: boolean;
  released: boolean;
  storeLoading: boolean;
  dockTagsRevision: number;
  narrow?: boolean;
}>();

const emit = defineEmits<{
  'update:mode': [mode: string];
  hashFile: [];
  exportFile: [path: string];
  caseFactsSaved: [];
  returnToFiles: [];
}>();

const match = computed(
  () =>
    props.searchHit && {
      offset: props.searchHit.matchOffset,
      length: props.searchHit.matchLength,
    },
);
const searchEncoding = computed(() => props.searchHit?.encoding);

const exporting = ref(false);
const exportDraft = ref('');
const native = computed(() => props.source?.kind === 'native');
const readable = computed(
  () => props.selected?.kind === 'file' && props.selected.readable && !props.released,
);
const view = computed(() => inspectorViewFor(props.mode));
const tabs = computed(() =>
  inspectorViews.map((item) => ({
    ...item,
    disabled: item.id === 'structure' && !native.value,
    reason: item.id === 'structure' && !native.value ? '结构化解析需要原生检材。' : undefined,
  })),
);
const subtabs = computed(() => inspectorModes(view.value, native.value, readable.value));
const selectionKey = computed(() =>
  JSON.stringify([
    props.selectedEvidence,
    props.selectedVolume,
    props.selected?.path,
    props.selected?.native?.imageId,
    props.viewRevision,
    props.released,
  ]),
);
watch(
  selectionKey,
  () => {
    exporting.value = false;
  },
  { flush: 'sync' },
);

function selectView(id: string) {
  if (id === view.value) return;
  const options = inspectorModes(id as InspectorView, native.value, readable.value);
  const recommendation =
    id === 'structure' && props.selected ? structuredMode(props.selected.name) : undefined;
  const next = options.find((item) => item.id === recommendation) ?? options[0];
  if (next) emit('update:mode', next.id);
}
function openExport() {
  exportDraft.value = props.exportPath;
  exporting.value = true;
}
function confirmExport() {
  if (props.storeLoading || props.nativeFileBusy || props.browseBusy) return;
  exporting.value = false;
  emit('exportFile', exportDraft.value);
}
const sourceLabel = computed(() => {
  if (!props.selected) return '';
  if (props.selected.native?.view?.kind === 'ios-unlocked') return 'iOS 解锁逻辑文件';
  if (props.selected.native?.view?.kind === 'bitlocker-unlocked')
    return 'BitLocker 解锁文件 · ' + props.selected.native.view.partition?.volumeKey;
  return props.selected.native ? '原生节点' : '相对路径';
});

const fileTime = computed(() => (props.selected?.native ? nativeFileTime(props.selected) : null));

const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const previewZone = computed(() => {
  if (fileTime.value?.unconverted) return '未转换';
  if (!props.selected?.native) return systemZone;
  const zone = props.selected.timestampDisplay?.timeZone?.zone;
  return zone?.startsWith('TZif:') ? '原始 TZif' : (zone ?? '时区未知');
});
const previewRange = computed(
  () => `偏移 ${props.preview?.offset ?? '0'} · 读取 ${props.preview?.bytesRead ?? 0} 字节`,
);

const propertyRows = computed(() => {
  if (!props.selected) return [];
  return [
    { label: '文件名', value: props.selected.name, mono: true },
    { label: '类型', value: fileKindLabel(props.selected.kind) },
    {
      label: '大小',
      value: `${formatBytesDisplay(props.selected.size)} (${formatExactBytes(props.selected.size)})`,
      mono: true,
    },
    { label: '节点 / 路径', value: props.selected.path, mono: true },
    ...(fileTime.value
      ? [
          { label: '显示修改时间', value: fileTime.value.display, mono: true },
          { label: '显示时区与来源', value: fileTime.value.basis },
        ]
      : []),
    { label: '源修改时间（原始值）', value: props.selected.modifiedAt || '未知', mono: true },
    { label: '时间来源', value: modifiedSourceLabel(props.selected) },
    ...(fileTime.value?.reason ? [{ label: '未转换', value: fileTime.value.reason }] : []),
    { label: '删除标记', value: props.selected.deleted ? '已删除' : '正常' },
    { label: '可读性', value: props.selected.readable ? '可读' : '不可读' },
    { label: '来源类型', value: sourceLabel.value },
    { label: '源路径', value: props.source?.sourcePath, mono: true },
    {
      label: '读取偏移 / 字节',
      value: `${props.preview?.offset ?? '0'} / ${props.preview?.bytesRead ?? 0} bytes${props.preview?.truncated ? '（有界预览）' : ''}`,
      mono: true,
    },
  ];
});
</script>

<template>
  <aside class="inspector-pane">
    <UiEmpty
      v-if="!selected"
      title="未选择文件"
      :description="
        narrow
          ? '当前尚未选择文件。返回文件表后，点击或按 Enter 打开文件即可在此检视。'
          : '从左侧列表点击文件，在此处查看文本、十六进制、结构化数据库或原生文件属性。'
      "
      style="flex: 1"
    >
      <template #icon><FileSearch :size="26" :stroke-width="1.4" /></template>
      <template v-if="narrow" #actions>
        <button type="button" class="button primary small" @click="emit('returnToFiles')">
          返回文件表
        </button>
      </template>
    </UiEmpty>

    <section v-else class="preview-panel">
      <div class="preview-header">
        <div class="preview-title-row">
          <strong :title="selected.name">{{ selected.name }}</strong>
          <span v-if="selected.deleted" class="badge error">已删除</span>
          <InvestigationAdd
            v-if="selected.kind === 'file' && selected.readable && !released"
            :target="{ kind: 'file', evidenceId: selectedEvidence, nodeId: selected.path }"
            :disabled="nativeFileBusy || browseBusy"
          />
          <BookmarkButton
            v-if="
              selected.kind === 'file' &&
              selected.readable &&
              selected.native?.view?.kind === 'original'
            "
            :evidence-id="selectedEvidence"
            :target="{ kind: 'file', nodeId: selected.path }"
            :disabled="nativeFileBusy || browseBusy || released"
          />
          <button
            v-if="native && mode !== 'streams' && !released"
            class="button small"
            :disabled="storeLoading || nativeFileBusy || browseBusy"
            @click="openExport"
          >
            导出…
          </button>
        </div>
        <div v-if="searchHit" class="muted" aria-label="命中来源">
          检材 {{ source?.name ?? searchHit.node.native?.evidenceId }} · 卷
          {{ searchHit.volumeKey ?? '未报告' }} · 文件 {{ searchHit.displayPath }} · 偏移
          {{ searchHit.matchOffset }} 字节
        </div>
        <UiTabs
          group="inspector-view"
          :tabs="tabs"
          :model-value="view"
          aria-label="检视器视图"
          @update:model-value="selectView"
        />
        <small v-if="native && nativeFileBusy" class="muted" role="status">
          文件任务运行中，可在任务中心查看或取消。
        </small>
      </div>

      <UiDialog
        v-if="exporting"
        title="导出文件"
        @dismiss="exporting = false"
        confirm-label="导出文件"
        @confirm="confirmExport"
      >
        <template #description>填写绝对路径，或留空后在系统保存框中选择位置。</template>
        <input
          v-model="exportDraft"
          class="input mono inspector-export-path"
          aria-label="导出目标"
          placeholder="目标绝对路径（可留空）"
          @keydown.enter.prevent="confirmExport"
        />
      </UiDialog>

      <div v-bind="tabPanel('inspector-view', view)" class="inspector-view-panel">
        <div class="inspector-subnav">
          <UiTabs
            group="inspector-mode"
            variant="subpill"
            :tabs="subtabs"
            :model-value="mode"
            aria-label="检视器子视图"
            @update:model-value="emit('update:mode', $event)"
          />
        </div>
        <div v-bind="tabPanel('inspector-mode', mode)" class="inspector-mode-panel">
          <div v-if="mode === 'props'" class="preview-body-scroll" style="padding: 12px">
            <div class="inspector-proof-actions">
              <span class="badge">单文件 SHA-256 与导出记录 · 工作区</span>
              <button
                class="button small"
                :disabled="browseBusy || released || (native && (storeLoading || nativeFileBusy))"
                @click="emit('hashFile')"
              >
                <Hash :size="12" />SHA-256
              </button>
            </div>
            <UiKeyValue
              class="inspector-properties"
              :rows="propertyRows"
              :raw="
                selected.native
                  ? { source: selected.native, metadata: selected.raw, read: preview?.raw }
                  : undefined
              "
              raw-label="原生来源与原始元数据"
            />
          </div>
          <div
            v-else-if="
              mode === 'identify' ||
              mode === 'strings' ||
              mode === 'multiHash' ||
              mode === 'tags' ||
              mode === 'textPreview' ||
              mode === 'contentStat'
            "
            class="preview-body-scroll"
          >
            <div v-if="mode === 'multiHash' || mode === 'tags' || mode === 'identify'">
              <span class="badge" :title="mode === 'tags' ? 'case.db' : 'facts.db'">{{
                mode === 'tags' ? '原生分析库' : '保存至原生分析库'
              }}</span>
            </div>
            <FileContentTools
              v-if="selected.native && selected.kind === 'file' && selected.readable && !released"
              :key="
                JSON.stringify([selectionKey, mode, mode === 'tags' ? dockTagsRevision : undefined])
              "
              :evidence-id="selectedEvidence"
              :node-id="selected.path"
              :mode="mode"
              :busy="nativeFileBusy || browseBusy"
              @saved="emit('caseFactsSaved')"
            />
          </div>
          <div v-else-if="mode === 'rangeRead'" class="preview-body-scroll">
            <FileRangePreview
              v-if="readable && selected.native"
              :key="selectionKey"
              :evidence-id="selectedEvidence"
              :node-id="selected.path"
              :busy="nativeFileBusy || browseBusy"
            />
          </div>
          <div v-else-if="mode === 'mediaTools'" class="preview-body-scroll">
            <NativeMediaTools
              v-if="readable && selected.native"
              :key="selectionKey"
              :evidence-id="selectedEvidence"
              :node-id="selected.path"
              :name="selected.name"
              :busy="nativeFileBusy || browseBusy"
            />
          </div>
          <div v-else-if="mode === 'streams'" class="preview-body-scroll">
            <NamedStreamsPanel
              :key="selectionKey"
              v-if="selected.kind === 'file' && selected.native && !released"
              :evidence-id="selectedEvidence"
              :path="selected.path"
              :busy="nativeFileBusy || browseBusy"
            />
          </div>
          <div v-else-if="mode === 'structured'" class="preview-body-scroll">
            <StructuredPreview
              :key="selectionKey"
              v-if="
                source?.kind === 'native' &&
                selected.kind === 'file' &&
                selected.readable &&
                !released
              "
              :evidence-id="selectedEvidence"
              :path="selected.path"
              :name="selected.name"
              :revision="viewRevision"
            />
          </div>
          <div v-else-if="mode === 'rich'" class="preview-body-scroll">
            <RichPreview
              :name="selected?.name"
              :key="selectionKey"
              :evidence-id="selectedEvidence"
              :path="selected.path"
              :revision="viewRevision"
            />
          </div>
          <div v-else-if="mode === 'csv'" class="preview-body-scroll">
            <CsvPreview
              :key="selectionKey"
              :evidence-id="selectedEvidence"
              :path="selected.path"
              :revision="viewRevision"
            />
          </div>
          <div v-else-if="mode === 'realm'" class="preview-body-scroll">
            <RealmPreview
              :key="selectionKey"
              :evidence-id="selectedEvidence"
              :path="selected.path"
              :revision="viewRevision"
            />
          </div>
          <div v-else-if="mode === 'sqlite'" class="preview-body-scroll">
            <SqlitePreview
              :key="selectionKey"
              :evidence-id="selectedEvidence"
              :path="selected.path"
              :revision="viewRevision"
            />
          </div>
          <HexMatchPreview
            v-else-if="match && preview && mode === 'hex'"
            :preview="preview"
            :offset="match.offset"
            :length="match.length"
          />
          <MatchTextPreview
            v-else-if="match && preview && searchEncoding && mode === 'text'"
            :preview="preview"
            :offset="match.offset"
            :length="match.length"
            :encoding="searchEncoding"
          />
          <pre v-else class="plain-file-preview">{{
            preview
              ? mode === 'hex'
                ? hex
                : preview.binary
                  ? '包含二进制数据，请查看十六进制。'
                  : preview.text
              : '正在读取预览…'
          }}</pre>

          <details
            v-if="mode !== 'props'"
            :key="selectionKey + ':' + mode"
            class="preview-meta-bar"
          >
            <summary>
              <ChevronRight :size="14" class="preview-meta-chevron" aria-hidden="true" />
              <span class="preview-meta-label">溯源与元数据</span>
              <span class="preview-meta-time"><FileModifiedTime :file="selected" /></span>
              <span
                v-if="previewZone"
                class="preview-meta-zone"
                :title="fileTime?.basis ?? systemZone"
              >
                {{ previewZone }}
              </span>
              <span
                v-if="showInitialPreviewRange(mode)"
                :title="previewRange"
                class="preview-meta-range mono"
              >
                偏移 {{ preview?.offset ?? '0' }} / {{ preview?.bytesRead ?? 0 }} 字节
              </span>
            </summary>
            <div class="preview-meta-detail">
              <div class="time-provenance muted" aria-label="文件时间溯源">
                <div>显示修改时间：<FileModifiedTime :file="selected" /></div>
                <div>
                  源修改时间（原始值）：<span class="mono">{{
                    selected.modifiedAt || '未知'
                  }}</span>
                </div>
                <div>显示时区与来源：{{ fileTime?.basis ?? `${systemZone} · 工作站时区` }}</div>
                <div>时间来源：{{ modifiedSourceLabel(selected) }}</div>
                <div v-if="fileTime?.reason">未转换：{{ fileTime.reason }}</div>
              </div>
              <div class="preview-source mono">
                来源：{{ source?.sourcePath }} · {{ sourceLabel }} {{ selected.path
                }}<template v-if="showInitialPreviewRange(mode)">
                  · {{ previewRange }}{{ preview?.truncated ? ' · 有界预览' : '' }}
                </template>
              </div>
              <details v-if="selected.native" class="native-details">
                <summary>原生来源与原始元数据</summary>
                <pre>{{
                  JSON.stringify(
                    {
                      source: selected.native,
                      metadata: selected.raw,
                      read:
                        mode === 'rangeRead' || mode === 'mediaTools' ? undefined : preview?.raw,
                    },
                    null,
                    2,
                  )
                }}</pre>
              </details>
            </div>
          </details>
        </div>
      </div>
    </section>
  </aside>
</template>

<style scoped>
.inspector-subnav {
  padding: 4px 12px;
  border-bottom: 1px solid var(--line);
}
.inspector-view-panel,
.inspector-mode-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}
.inspector-proof-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
}
.inspector-export-path {
  width: 100%;
}

.inspector-properties :deep(.ui-kv-grid) {
  grid-template-columns: minmax(100px, 36%) minmax(0, 1fr);
}
.time-provenance {
  display: grid;
  gap: 3px;
  margin-bottom: 8px;
  overflow-wrap: anywhere;
}
</style>
