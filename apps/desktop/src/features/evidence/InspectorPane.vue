<script setup lang="ts">
import { showInitialPreviewRange } from './e2-browse-view';
import FileContentTools from './FileContentTools.vue';
import NamedStreamsPanel from './NamedStreamsPanel.vue';
import { computed } from 'vue';
import { FileSearch, Hash } from '@lucide/vue';
import type {
  EvidenceRecord,
  FileRecord,
  Preview,
} from '@contracts';
import { formatBytesDisplay, formatExactBytes } from '../../lib/format';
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
  match: { offset: string; length: string } | null;
  searchEncoding: 'UTF-8' | 'UTF-16LE' | null;
  nativeFileBusy: boolean;
  browseBusy: boolean;
  released: boolean;
  storeLoading: boolean;
  dockTagsRevision: number;
}>();

const emit = defineEmits<{
  'update:mode': [mode: string];
  'update:exportPath': [path: string];
  hashFile: [];
  exportFile: [];
  caseFactsSaved: [];
}>();

const sourceLabel = computed(() => {
  if (!props.selected) return '';
  if (props.selected.native?.view?.kind === 'ios-unlocked') return 'iOS 解锁逻辑文件';
  if (props.selected.native?.view?.kind === 'bitlocker-unlocked')
    return 'BitLocker 解锁文件 · ' + props.selected.native.view.partition?.volumeKey;
  return props.selected.native ? '原生节点' : '相对路径';
});

const fileTime = computed(() => (props.selected?.native ? nativeFileTime(props.selected) : null));

const propertyRows = computed(() => {
  if (!props.selected) return [];
  return [
    { label: '文件名', value: props.selected.name, mono: true },
    { label: '类型', value: props.selected.kind },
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
      description="从左侧列表点击文件，在此处查看文本、十六进制、结构化数据库或原生文件属性。"
      style="flex: 1"
    >
      <template #icon><FileSearch :size="26" :stroke-width="1.4" /></template>
    </UiEmpty>

    <section v-else class="preview-panel">
      <div class="preview-header">
        <div class="preview-title-row">
          <strong :title="selected.name">{{ selected.name }}</strong>
          <span v-if="selected.deleted" class="badge error">已删除</span>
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
            class="button small"
            :disabled="source?.kind === 'native' && (storeLoading || nativeFileBusy)"
            @click="emit('hashFile')"
          >
            <Hash :size="12" />SHA-256
          </button>
        </div>

        <div class="preview-toolbar">
          <div class="segmented" role="group" aria-label="文件预览">
            <button :class="{ active: mode === 'text' }" @click="emit('update:mode', 'text')">
              文本
            </button>
            <button :class="{ active: mode === 'hex' }" @click="emit('update:mode', 'hex')">
              十六进制
            </button>
            <button
              v-if="source?.kind === 'native'"
              :class="{ active: mode === 'rich' }"
              @click="emit('update:mode', 'rich')"
            >
              原类型
            </button>
            <button :class="{ active: mode === 'props' }" @click="emit('update:mode', 'props')">
              属性
            </button>
          </div>
          <div
            v-if="source?.kind === 'native'"
            class="segmented"
            role="group"
            aria-label="结构化格式"
          >
            <button :class="{ active: mode === 'sqlite' }" @click="emit('update:mode', 'sqlite')">
              SQLite
            </button>
            <button :class="{ active: mode === 'realm' }" @click="emit('update:mode', 'realm')">
              Realm
            </button>
            <button :class="{ active: mode === 'csv' }" @click="emit('update:mode', 'csv')">
              CSV／TSV
            </button>
            <button
              v-if="source?.kind === 'native' && selected.kind === 'file' && selected.readable"
              :disabled="released"
              :class="{ active: mode === 'structured' }"
              :aria-pressed="mode === 'structured'"
              @click="emit('update:mode', 'structured')"
            >
              结构化
            </button>
            <button
              v-if="selected.kind === 'file' && selected.readable"
              :disabled="released"
              :class="{ active: mode === 'streams' }"
              :aria-pressed="mode === 'streams'"
              @click="emit('update:mode', 'streams')"
            >
              数据流
            </button>
            <template v-if="selected.kind === 'file' && selected.readable && !released">
              <button
                :class="{ active: mode === 'textPreview' }"
                :aria-pressed="mode === 'textPreview'"
                @click="emit('update:mode', 'textPreview')"
              >
                智能文本
              </button>
              <button
                :class="{ active: mode === 'contentStat' }"
                :aria-pressed="mode === 'contentStat'"
                @click="emit('update:mode', 'contentStat')"
              >
                内容探针
              </button>
              <button
                :class="{ active: mode === 'multiHash' }"
                :aria-pressed="mode === 'multiHash'"
                @click="emit('update:mode', 'multiHash')"
              >
                多算法哈希
              </button>
              <button
                :class="{ active: mode === 'tags' }"
                :aria-pressed="mode === 'tags'"
                @click="emit('update:mode', 'tags')"
              >
                原生标签
              </button>
              <button
                :class="{ active: mode === 'identify' }"
                :aria-pressed="mode === 'identify'"
                @click="emit('update:mode', 'identify')"
              >
                类型识别
              </button>
              <button
                :class="{ active: mode === 'strings' }"
                :aria-pressed="mode === 'strings'"
                @click="emit('update:mode', 'strings')"
              >
                字符串
              </button>
            </template>
          </div>
        </div>

        <div v-if="source?.kind === 'native' && mode !== 'streams'" class="preview-export-row">
          <input
            :value="exportPath"
            class="input mono"
            aria-label="导出目标"
            placeholder="导出目标绝对路径（可留空选择）"
            @input="emit('update:exportPath', ($event.target as HTMLInputElement).value)"
          />
          <button
            class="button small primary"
            :disabled="storeLoading || nativeFileBusy"
            @click="emit('exportFile')"
          >
            导出文件
          </button>
        </div>
        <small
          v-if="source?.kind === 'native' && nativeFileBusy && mode !== 'streams'"
          class="muted"
        >
          文件任务运行中，可在任务中心查看或取消。
        </small>
      </div>

      <!-- Keep direct child <pre> for plain text/hex preview to preserve .preview-panel > pre contract -->
      <div v-if="mode === 'props'" class="preview-body-scroll" style="padding: 12px">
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
        <FileContentTools
          v-if="selected.native && selected.kind === 'file' && selected.readable && !released"
          :key="
            JSON.stringify([
              selectedEvidence,
              selectedVolume,
              selected.path,
              selected.native.imageId,
              viewRevision,
              mode,
              mode === 'tags' ? dockTagsRevision : undefined,
            ])
          "
          :evidence-id="selectedEvidence"
          :node-id="selected.path"
          :mode="mode"
          :busy="nativeFileBusy || browseBusy"
          @saved="emit('caseFactsSaved')"
        />
      </div>
      <div v-else-if="mode === 'streams'" class="preview-body-scroll">
        <NamedStreamsPanel
          v-if="selected.kind === 'file' && selected.native && !released"
          :key="
            JSON.stringify([selectedEvidence, selected.path, selected.native.imageId, viewRevision])
          "
          :evidence-id="selectedEvidence"
          :path="selected.path"
          :busy="nativeFileBusy || browseBusy"
        />
      </div>
      <div v-else-if="mode === 'structured'" class="preview-body-scroll">
        <StructuredPreview
          v-if="
            source?.kind === 'native' && selected.kind === 'file' && selected.readable && !released
          "
          :evidence-id="selectedEvidence"
          :path="selected.path"
          :name="selected.name"
          :revision="viewRevision"
        />
      </div>
      <div v-else-if="mode === 'rich'" class="preview-body-scroll">
        <RichPreview
          :evidence-id="selectedEvidence"
          :path="selected.path"
          :revision="viewRevision"
        />
      </div>
      <div v-else-if="mode === 'csv'" class="preview-body-scroll">
        <CsvPreview
          :evidence-id="selectedEvidence"
          :path="selected.path"
          :revision="viewRevision"
        />
      </div>
      <div v-else-if="mode === 'realm'" class="preview-body-scroll">
        <RealmPreview
          :evidence-id="selectedEvidence"
          :path="selected.path"
          :revision="viewRevision"
        />
      </div>
      <div v-else-if="mode === 'sqlite'" class="preview-body-scroll">
        <SqlitePreview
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
      <pre v-else>{{
        preview
          ? mode === 'hex'
            ? hex
            : preview.binary
              ? '包含二进制数据，请查看十六进制。'
              : preview.text
          : '正在读取预览…'
      }}</pre>

      <div class="preview-meta-footer">
        <div v-if="fileTime" class="time-provenance muted" aria-label="文件时间溯源">
          <div>显示修改时间：<FileModifiedTime :file="selected" /></div>
          <div>
            源修改时间（原始值）：<span class="mono">{{ selected.modifiedAt || '未知' }}</span>
          </div>
          <div>显示时区与来源：{{ fileTime.basis }}</div>
          <div>时间来源：{{ modifiedSourceLabel(selected) }}</div>
          <div v-if="fileTime.reason">未转换：{{ fileTime.reason }}</div>
        </div>
        <div class="preview-source mono">
          来源：{{ source?.sourcePath }} · {{ sourceLabel }} {{ selected.path
          }}<template v-if="showInitialPreviewRange(mode)">
            · 偏移 {{ preview?.offset ?? '0' }} · 读取 {{ preview?.bytesRead ?? 0 }} 字节{{
              preview?.truncated ? ' · 有界预览' : ''
            }}
          </template>
        </div>
        <details v-if="selected.native && mode !== 'props'" class="native-details">
          <summary>原生来源与原始元数据</summary>
          <pre>{{
            JSON.stringify(
              { source: selected.native, metadata: selected.raw, read: preview?.raw },
              null,
              2,
            )
          }}</pre>
        </details>
      </div>
    </section>
  </aside>
</template>

<style scoped>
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
