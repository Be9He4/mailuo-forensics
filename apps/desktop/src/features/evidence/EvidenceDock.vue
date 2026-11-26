<script setup lang="ts">
import RaidCryptoPanel from './RaidCryptoPanel.vue';
import EvidenceInspectPanel from './EvidenceInspectPanel.vue';
import CaseFactsPanel from './CaseFactsPanel.vue';
import FlatFilesPanel from './FlatFilesPanel.vue';
import ImageExportPanel from './ImageExportPanel.vue';
import PluginAnalysisPanel from './PluginAnalysisPanel.vue';
import Ext4JournalPanel from './Ext4JournalPanel.vue';
import { computed, ref } from 'vue';
import { ChevronDown } from '@lucide/vue';
import type {
  BrowseLocation,
  EvidenceRecord,
  FileRecord,
  Preview,
  SearchLocation,
} from '@contracts';
import SearchPanel from '../SearchPanel.vue';
import TimelinePanel from '../TimelinePanel.vue';
import RecoveryPanel from '../RecoveryPanel.vue';
import BcpPanel from '../BcpPanel.vue';
import UiTabs, { type UiTabItem } from '../../ui/UiTabs.vue';
import EvidenceHistoryStrip from './EvidenceHistoryStrip.vue';

export type DockTab =
  | 'search'
  | 'flat-files'
  | 'plugin-analysis'
  | 'timeline'
  | 'ext4-journal'
  | 'recovery'
  | 'bcp'
  | 'evidence-history'
  | 'file-history'
  | 'image-export'
  | 'case-facts'
  | 'inspect'
  | 'derived';

const props = defineProps<{
  dockTab: DockTab;
  caseFactsRevision: number;
  directoryPath: string;
  directoryLabel: string;
  directoryEntries: FileRecord[];
  source: EvidenceRecord;
  selectedEvidence: string;
  viewRevision: number;
  selectedVolume?: string;
  released: boolean;
  busy: boolean;
  nativeFileBusy: boolean;
  selectedFile?: FileRecord | null;
  selectedNodeIds: ReadonlySet<string>;
  selectionEpoch: number;
  quickQuery?: { query: string; nonce: number };
  showTimeline: boolean;
  showRecovery: boolean;
  recoveryOpened: boolean;
}>();

const emit = defineEmits<{
  'update:dockTab': [tab: DockTab];
  collapse: [];
  located: [value: SearchLocation];
  prepared: [];
  nativeCaseOpened: [];
  viewChanged: [volume?: string];
  tagsSaved: [];
  addToBatch: [value: SearchLocation, epoch: number];
  flatSelect: [file: FileRecord];
  flatLocate: [value: BrowseLocation, frame?: string, file?: FileRecord];
  timelineLocate: [node: FileRecord, preview?: Preview];
  bcpToggled: [open: boolean];
  error: [message: string];
}>();

const evidenceHistoryRequested = ref(0);
const fileHistoryRequested = ref(0);

const tabs = computed<UiTabItem[]>(() => {
  const list: UiTabItem[] = [{ id: 'search', label: '检材搜索' }];
  if (!props.released)
    list.push(
      { id: 'case-facts', label: '案件事实与标签' },
      { id: 'inspect', label: '检材与索引' },
      { id: 'flat-files', label: '递归平铺' },
      { id: 'plugin-analysis', label: '分析与插件' },
      { id: 'ext4-journal', label: 'ext4 日志' },
    );
  if (!props.released && props.source.sourceFingerprint?.kind !== 'directory')
    list.push(
      { id: 'derived', label: '派生镜像' },
      { id: 'image-export', label: '坏区与镜像导出' },
    );
  if (props.showTimeline) list.push({ id: 'timeline', label: 'NTFS 时间线' });
  if (
    props.recoveryOpened &&
    props.showRecovery &&
    props.source.sourceFingerprint?.kind !== 'directory'
  ) {
    list.push({ id: 'recovery', label: '文件恢复' });
  }
  list.push(
    { id: 'evidence-history', label: '检材记录' },
    { id: 'file-history', label: '文件记录' },
  );
  return list;
});

function selectTab(tab: string) {
  const next = tab as DockTab;
  emit('update:dockTab', next);
  if (next === 'evidence-history') evidenceHistoryRequested.value++;
  else if (next === 'file-history') fileHistoryRequested.value++;
}
</script>

<template>
  <section class="evidence-dock" aria-label="检材工具面板">
    <div class="evidence-dock-header">
      <UiTabs
        :tabs="tabs"
        :model-value="dockTab === 'bcp' ? 'search' : dockTab"
        aria-label="检材工具标签"
        @update:model-value="selectTab"
      />
      <button
        class="icon-button"
        style="margin-left: auto"
        title="收起工具面板"
        aria-label="收起工具面板"
        @click="emit('collapse')"
      >
        <ChevronDown :size="15" />
      </button>
    </div>

    <div class="evidence-dock-body">
      <SearchPanel
        v-show="dockTab === 'search'"
        :key="selectedEvidence + ':' + viewRevision"
        :volume-key="selectedVolume"
        :evidence-id="selectedEvidence"
        :busy="busy"
        :native-active="!released && dockTab === 'search'"
        :selected-node-ids="selectedNodeIds"
        :selection-epoch="selectionEpoch"
        :batch-available="!released"
        :quick-query="quickQuery"
        @located="emit('located', $event)"
        @prepared="emit('prepared')"
        @add-to-batch="(loc, epoch) => emit('addToBatch', loc, epoch)"
      />

      <FlatFilesPanel
        v-if="dockTab === 'flat-files' && !released && !busy"
        :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision, directoryPath])"
        :evidence-id="selectedEvidence"
        :case-id="source.caseId"
        :parent-id="directoryPath"
        :directory-label="directoryLabel"
        :directories="directoryEntries"
        :selected-volume="selectedVolume"
        :selected-file="selectedFile"
        :busy="busy"
        @select="emit('flatSelect', $event)"
        @locate="(result, frame, file) => emit('flatLocate', result, frame, file)"
        @case-opened="emit('nativeCaseOpened')"
      />
      <PluginAnalysisPanel
        v-if="dockTab === 'plugin-analysis' && !released && !busy"
        :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision, directoryPath])"
        :evidence-id="selectedEvidence"
        :case-id="source.caseId"
        :selected-file="selectedFile"
        @native-case-opened="emit('nativeCaseOpened')"
      />

      <RaidCryptoPanel
        v-if="dockTab === 'derived' && !released && source.sourceFingerprint?.kind === 'file'"
        :key="selectedEvidence"
        :source="source"
        :busy="busy || nativeFileBusy"
        :view-revision="viewRevision"
        :selected-node="selectedFile?.path"
        @changed="emit('viewChanged', $event)"
      />
      <EvidenceInspectPanel
        v-if="dockTab === 'inspect' && !released"
        :key="JSON.stringify([selectedEvidence, selectedVolume])"
        :view-revision="viewRevision"
        :source="source"
        :directory-path="directoryPath"
        :directory-label="directoryLabel"
        :selected-file="selectedFile"
        :selected-volume="selectedVolume"
        :busy="busy || nativeFileBusy"
        @case-opened="emit('nativeCaseOpened')"
      />
      <CaseFactsPanel
        v-if="dockTab === 'case-facts' && !released"
        :key="JSON.stringify([selectedEvidence, selectedVolume])"
        :view-revision="viewRevision"
        :evidence-id="selectedEvidence"
        :case-id="source.caseId"
        :facts-revision="caseFactsRevision"
        :directory-entries="directoryEntries"
        :selected-file="selectedFile"
        :busy="busy"
        @case-opened="emit('nativeCaseOpened')"
        @tags-saved="emit('tagsSaved')"
      />

      <ImageExportPanel
        v-if="
          dockTab === 'image-export' && !released && source.sourceFingerprint?.kind !== 'directory'
        "
        :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision])"
        :evidence-id="selectedEvidence"
        :busy="busy"
      />

      <Ext4JournalPanel
        v-if="dockTab === 'ext4-journal' && !released"
        :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision, directoryPath])"
        :evidence-id="selectedEvidence"
        :path="directoryPath || selectedVolume || ''"
      />

      <TimelinePanel
        v-if="showTimeline && !released"
        v-show="dockTab === 'timeline'"
        :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision])"
        :active="dockTab === 'timeline'"
        :evidence-id="selectedEvidence"
        @locate="(node, preview) => emit('timelineLocate', node, preview)"
      />

      <RecoveryPanel
        v-if="recoveryOpened && source.sourceFingerprint?.kind !== 'directory' && !released"
        v-show="dockTab === 'recovery'"
        :key="selectedEvidence + ':recovery:' + viewRevision"
        :evidence-id="selectedEvidence"
      />

      <BcpPanel
        v-if="source.sourceFingerprint?.kind === 'directory' && !released"
        v-show="dockTab === 'search' || dockTab === 'bcp'"
        :key="selectedEvidence + ':bcp:' + viewRevision"
        :evidence-id="selectedEvidence"
        :revision="viewRevision"
        @toggled="emit('bcpToggled', $event)"
      />

      <EvidenceHistoryStrip
        v-show="
          dockTab === 'search' || dockTab === 'evidence-history' || dockTab === 'file-history'
        "
        :evidence-id="selectedEvidence"
        :active-dock-tab="dockTab"
        :evidence-history-requested="evidenceHistoryRequested"
        :file-history-requested="fileHistoryRequested"
        @activate-tab="emit('update:dockTab', $event)"
        @error="emit('error', $event)"
      />
    </div>
  </section>
</template>
