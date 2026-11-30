<script setup lang="ts">
import RaidCryptoPanel from './RaidCryptoPanel.vue';
import EvidenceInspectPanel from './EvidenceInspectPanel.vue';
import CaseFactsPanel from './CaseFactsPanel.vue';
import FlatFilesPanel from './FlatFilesPanel.vue';
import ImageExportPanel from './ImageExportPanel.vue';
import PluginAnalysisPanel from './PluginAnalysisPanel.vue';
import Ext4JournalPanel from './Ext4JournalPanel.vue';
import { computed, ref, watch } from 'vue';
import { ChevronDown } from '@lucide/vue';
import type {
  BrowseLocation,
  EvidenceRecord,
  FileRecord,
  Preview,
  SearchLocation,
  SynthesisNativeEvent,
} from '@contracts';
import type { QuickSearch } from '../../lib/search-state';
import SearchPanel from '../SearchPanel.vue';
import TimelinePanel from '../TimelinePanel.vue';
import RecoveryPanel from '../RecoveryPanel.vue';
import BcpPanel from '../BcpPanel.vue';
import UiTabs from '../../ui/UiTabs.vue';
import EvidenceHistoryStrip from './EvidenceHistoryStrip.vue';

import { tabPanel } from '../../ui/tab-panel';
import { dockViews, dockViewFor, dockTabs, type DockTab, type DockView } from './dock-views';

const props = defineProps<{
  dockTab: DockTab;
  timelineLanding?: SynthesisNativeEvent;
  caseFactsRevision: number;
  directoryPath: string;
  directoryLabel: string;
  directoryEntries: FileRecord[];
  source: EvidenceRecord;
  selectedEvidence: string;
  viewRevision: number;
  selectedVolume?: string;
  browsedVolume?: string;
  released: boolean;
  busy: boolean;
  nativeFileBusy: boolean;
  selectedFile?: FileRecord | null;
  selectedNodeIds: ReadonlySet<string>;
  selectionEpoch: number;
  quickQuery?: QuickSearch;
  opened?: unknown;
  active: boolean;
  shortcut: string;
  shortcutKey: string;
}>();

const emit = defineEmits<{
  'update:dockTab': [tab: DockTab];
  collapse: [];
  viewHit: [value: SearchLocation];
  directoryHit: [value: SearchLocation];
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

const domain = computed(() => dockViewFor(props.dockTab).id);
const context = computed(() => ({
  directory: props.source.sourceFingerprint?.kind === 'directory',
  released: props.released,
  opened: props.opened,
}));
const subtabs = computed(() => dockTabs(domain.value, context.value));
const activeTab = computed(() => {
  const id = props.dockTab === 'bcp' ? 'search' : props.dockTab;
  return (
    subtabs.value.find((tab) => tab.id === id && !tab.disabled)?.id ??
    subtabs.value.find((tab) => !tab.disabled)?.id ??
    ''
  );
});

const visits = ref(new Set<string>());
const lastPage = new Map<DockView, DockTab>();
watch(activeTab, (tab) => {
  if (tab) lastPage.set(domain.value, tab);
});
watch(
  () => [props.selectedEvidence, props.selectedVolume, props.viewRevision, props.released],
  () => {
    visits.value = new Set();
  },
  { flush: 'sync' },
);
watch(
  [
    activeTab,
    () => props.active,
    () => props.viewRevision,
    () => props.selectedEvidence,
    () => props.selectedVolume,
    () => props.released,
    () => props.busy || props.nativeFileBusy,
  ],
  ([tab, active, , , , , busy]) => {
    if (!busy && active && (tab === 'timeline' || tab === 'recovery')) visits.value.add(tab);
  },
  { immediate: true },
);

function selectDomain(id: string) {
  if (id === domain.value) return;
  const options = dockTabs(id as DockView, context.value);
  const remembered = lastPage.get(id as DockView);
  const next =
    options.find((tab) => tab.id === remembered && !tab.disabled) ??
    options.find((tab) => !tab.disabled) ??
    options[0]!;
  emit('update:dockTab', next.id);
}
function selectTab(tab: string) {
  if (subtabs.value.some(({ id, disabled }) => id === tab && !disabled))
    emit('update:dockTab', tab as DockTab);
}
</script>

<template>
  <section class="evidence-dock" aria-label="检材工具面板">
    <div class="evidence-dock-header">
      <UiTabs
        group="dock-domain"
        :tabs="[...dockViews]"
        :model-value="domain"
        aria-label="检材工具领域"
        @update:model-value="selectDomain"
      />
      <UiTabs
        class="dock-subnav"
        group="dock-page"
        variant="subpill"
        :tabs="subtabs"
        :model-value="activeTab"
        aria-label="检材工具子页"
        @update:model-value="selectTab"
      />
      <button
        class="icon-button"
        style="margin-left: auto"
        :title="`收起工具面板（${shortcut}）`"
        :aria-keyshortcuts="shortcutKey"
        aria-label="收起工具面板"
        @click="emit('collapse')"
      >
        <ChevronDown :size="15" />
      </button>
    </div>

    <div class="dock-domain-panel" v-bind="tabPanel('dock-domain', domain)">
      <p v-if="!activeTab" class="dock-unavailable muted" role="status">{{ subtabs[0]?.reason }}</p>
      <div
        v-else
        class="evidence-dock-body"
        :class="{ 'timeline-active': activeTab === 'timeline' }"
        v-bind="tabPanel('dock-page', activeTab)"
      >
        <SearchPanel
          v-show="activeTab === 'search' && dockTab !== 'bcp'"
          :key="selectedEvidence + ':' + viewRevision"
          :volume-key="selectedVolume"
          :browsed-volume="browsedVolume"
          :evidence-id="selectedEvidence"
          :evidence-name="source.name"
          :view-revision="viewRevision"
          :released="released"
          :busy="busy"
          :native-active="!released && active && activeTab === 'search' && dockTab !== 'bcp'"
          :selected-node-ids="selectedNodeIds"
          :selection-epoch="selectionEpoch"
          :batch-available="!released"
          :quick-query="quickQuery"
          @view-hit="emit('viewHit', $event)"
          @directory-hit="emit('directoryHit', $event)"
          @add-to-batch="(loc, epoch) => emit('addToBatch', loc, epoch)"
        />

        <FlatFilesPanel
          v-if="activeTab === 'flat-files' && !released && !busy"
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
          v-if="activeTab === 'plugin-analysis' && !released && !busy"
          :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision, directoryPath])"
          :evidence-id="selectedEvidence"
          :case-id="source.caseId"
          :selected-file="selectedFile"
          @native-case-opened="emit('nativeCaseOpened')"
        />

        <RaidCryptoPanel
          v-if="activeTab === 'derived' && !released"
          :key="selectedEvidence"
          :source="source"
          :busy="busy || nativeFileBusy"
          :view-revision="viewRevision"
          :selected-node="selectedFile?.path"
          @changed="emit('viewChanged', $event)"
        />
        <EvidenceInspectPanel
          v-if="activeTab === 'inspect' && !released"
          :key="JSON.stringify([selectedEvidence, selectedVolume])"
          :view-revision="viewRevision"
          :source="source"
          :directory-path="directoryPath"
          :directory-label="directoryLabel"
          :selected-volume="selectedVolume"
          :busy="busy || nativeFileBusy"
          :selected-file="selectedFile"
          @case-opened="emit('nativeCaseOpened')"
        />
        <CaseFactsPanel
          v-if="activeTab === 'case-facts' && !released"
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
            activeTab === 'image-export' &&
            !released &&
            source.sourceFingerprint?.kind !== 'directory'
          "
          :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision])"
          :evidence-id="selectedEvidence"
          :busy="busy"
        />

        <Ext4JournalPanel
          v-if="activeTab === 'ext4-journal' && !released"
          :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision, directoryPath])"
          :evidence-id="selectedEvidence"
          :path="directoryPath || selectedVolume || ''"
        />

        <TimelinePanel
          :landing="timelineLanding"
          v-if="visits.has('timeline') && !released"
          v-show="activeTab === 'timeline'"
          :key="JSON.stringify([selectedEvidence, selectedVolume, viewRevision])"
          :active="active && activeTab === 'timeline'"
          :evidence-id="selectedEvidence"
          @locate="(node, preview) => emit('timelineLocate', node, preview)"
        />

        <RecoveryPanel
          v-if="visits.has('recovery') && !released"
          v-show="activeTab === 'recovery'"
          :key="selectedEvidence + ':recovery:' + viewRevision"
          :evidence-id="selectedEvidence"
        />

        <BcpPanel
          v-if="source.sourceFingerprint?.kind === 'directory' && !released"
          v-show="activeTab === 'search'"
          :key="selectedEvidence + ':bcp:' + viewRevision"
          :evidence-id="selectedEvidence"
          :revision="viewRevision"
          @toggled="emit('bcpToggled', $event)"
        />

        <EvidenceHistoryStrip
          v-if="active && (activeTab === 'evidence-history' || activeTab === 'file-history')"
          :key="selectedEvidence + ':' + activeTab"
          :evidence-id="selectedEvidence"
          :active-dock-tab="activeTab"
          @error="emit('error', $event)"
        />
      </div>
    </div>
  </section>
</template>
