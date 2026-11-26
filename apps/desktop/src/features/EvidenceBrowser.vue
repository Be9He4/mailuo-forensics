<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { ChevronUp, FolderOpen, PanelLeft, PanelRight, Plus, X } from '@lucide/vue';
import { localTimeZoneLabel } from '../lib/format';
import AddEvidenceModal from './evidence/AddEvidenceModal.vue';
import EvidenceDock from './evidence/EvidenceDock.vue';
import EvidenceSidebar from './evidence/EvidenceSidebar.vue';
import FileListPane from './evidence/FileListPane.vue';
import TimezonePanel from './evidence/TimezonePanel.vue';
import InspectorPane from './evidence/InspectorPane.vue';
import { useEvidenceWorkspace } from './evidence/useEvidenceWorkspace';
import UiSplitPane from '../ui/UiSplitPane.vue';
import { narrowPaneQuery } from '../lib/split-pane';
import { useMediaQuery } from '../lib/useMediaQuery';

const narrow = useMediaQuery(narrowPaneQuery);
const drawer = ref<'sidebar' | 'inspector'>();
const sidebarToggle = ref<HTMLButtonElement>();
const inspectorToggle = ref<HTMLButtonElement>();
const closeButton = ref<HTMLButtonElement>();
watch(narrow, (value) => {
  if (!value) drawer.value = undefined;
});

async function openPane(pane: 'sidebar' | 'inspector') {
  drawer.value = pane;
  await nextTick();
  closeButton.value?.focus();
}

async function closePane(event?: KeyboardEvent) {
  if (
    !drawer.value ||
    (event &&
      (event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('dialog:modal, :popover-open')))
  )
    return;
  event?.preventDefault();
  const toggle = drawer.value === 'sidebar' ? sidebarToggle : inspectorToggle;
  drawer.value = undefined;
  await nextTick();
  toggle.value?.focus();
}

const addModal = ref<InstanceType<typeof AddEvidenceModal> | null>(null);
const caseFactsRevision = ref(0);
const dockTagsRevision = ref(0);
const tzLabel = localTimeZoneLabel();
const {
  store,
  selectedEvidence,
  detachTarget,
  dockTab,
  dockOpen,
  showTimeline,
  showRecovery,
  recoveryOpened,
  released,
  viewRevision,
  selectedVolume,
  timezone,
  timezoneError,
  timezoneReading,
  saveTimezone,
  openTimezoneCase,
  readTimezone,
  path,
  page,
  listing,
  selected,
  preview,
  match,
  searchEncoding,
  filter,
  mode,
  busy,
  error,
  notice,
  exportPath,
  batchExportRoot,
  exportTask,
  source,
  entries,
  busyEvidenceIds,
  nativeFileBusy,
  searchBusy,
  unlockBusy,
  browseBusy,
  selectedFiles,
  selectionEpoch,
  selectedNodeIds,
  displayDirectory,
  pageFiles,
  allPageSelected,
  somePageSelected,
  hasNext,
  hex,
  clearBatchSelection,
  addSearchFile,
  detachEvidence,
  restoreEvidence,
  viewChanged,
  indexReady,
  located,
  timelineLocated,
  flatLocated,
  searchPrepared,
  hashEvidence,
  exportDirectory,
  hashFile,
  exportFile,
  bookmarkFile,
  copyText,
  removeBatchFile,
  toggleBatch,
  selectBatchPage,
  runBatch,
  open,
  parent,
  prevPage,
  nextPage,
  onEvidenceAdded,
  closeNative,
  reopenNative,
  toggleTimeline,
  toggleRecovery,
  openTimelineFor,
  openRecoveryFor,
  onBcpToggled,
} = useEvidenceWorkspace();
</script>

<template>
  <div class="page page-flush files-page">
    <header class="evidence-header">
      <div class="evidence-header-left">
        <h1>检材分析</h1>
        <span class="muted">只读浏览逻辑目录或原生检材</span>
      </div>
      <div class="evidence-actions">
        <button
          v-if="source?.kind === 'native' && !released"
          class="button small"
          :aria-expanded="showTimeline"
          @click="toggleTimeline"
        >
          {{ showTimeline ? '收起时间线' : '打开 NTFS 时间线' }}
        </button>
        <button
          v-if="
            source?.kind === 'native' && source.sourceFingerprint?.kind !== 'directory' && !released
          "
          class="button small"
          :aria-expanded="showRecovery"
          @click="toggleRecovery"
        >
          {{ showRecovery ? '收起文件恢复' : '打开文件恢复' }}
        </button>
        <button
          class="button small"
          :disabled="!store.activeCase"
          @click="addModal?.open(true, $event)"
        >
          打开原生检材
        </button>
        <button
          class="button small primary"
          :disabled="!store.activeCase"
          @click="addModal?.open(false, $event)"
        >
          <Plus :size="14" />登记文件夹
        </button>
      </div>
    </header>

    <div v-if="!store.activeCase" class="panel large-empty">
      <FolderOpen :size="36" :stroke-width="1.3" />
      <h2>请先创建或选择案件</h2>
      <p>每份检材都归入明确的案件上下文。</p>
    </div>

    <div v-else class="evidence-workbench" @keydown="closePane">
      <UiSplitPane
        direction="vertical"
        :second-side="true"
        storage-key="mailuo:evidence-dock-height"
        pane-id="evidence-dock-pane"
        label="调整检材工具面板高度"
        :fit="true"
        :collapsed="!(source?.kind === 'native' && dockOpen)"
        :initial-size="320"
        :min-size="140"
        :max-size="480"
      >
        <template #flex>
          <div class="browser-shell">
            <UiSplitPane
              direction="horizontal"
              storage-key="mailuo:evidence-sidebar-width"
              pane-id="evidence-sidebar-pane"
              label="调整案件检材宽度"
              :narrow="narrow"
              :drawer-open="drawer === 'sidebar'"
              :initial-size="225"
              :min-size="170"
              :max-size="360"
            >
              <template #fixed>
                <div v-if="drawer === 'sidebar'" class="narrow-pane-close">
                  <button ref="closeButton" class="button small" @click="closePane()">
                    <X :size="14" />关闭案件检材
                  </button>
                </div>
                <EvidenceSidebar
                  :evidence="store.evidence"
                  :detached-evidence="store.detachedEvidence"
                  :selected-evidence="selectedEvidence"
                  :source="source"
                  :detach-target="detachTarget"
                  :busy="busy"
                  :released="released"
                  :busy-evidence-ids="busyEvidenceIds"
                  :loading="store.loading"
                  @select="
                    selectedEvidence = $event;
                    if (drawer === 'sidebar') closePane();
                  "
                  @close-native="closeNative"
                  @reopen-native="reopenNative"
                  @hash-evidence="hashEvidence"
                  @open-timeline="openTimelineFor"
                  @open-recovery="openRecoveryFor"
                  @copy-path="copyText($event, '源路径')"
                  @set-detach-target="detachTarget = $event"
                  @confirm-detach="detachEvidence"
                  @restore-evidence="restoreEvidence"
                />
              </template>

              <template #flex>
                <UiSplitPane
                  direction="horizontal"
                  :second-side="true"
                  storage-key="mailuo:evidence-inspector-width"
                  pane-id="evidence-inspector-pane"
                  label="调整文件检视器宽度"
                  :narrow="narrow"
                  :drawer-open="drawer === 'inspector'"
                  :initial-size="390"
                  :min-size="260"
                  :max-size="680"
                >
                  <template #flex>
                    <FileListPane
                      :source="source"
                      :selected-evidence="selectedEvidence"
                      :path="path"
                      :display-directory="displayDirectory"
                      :view-revision="viewRevision"
                      :selected-volume="selectedVolume"
                      :filter="filter"
                      :listing="listing"
                      :entries="entries"
                      :selected="selected"
                      :page="page"
                      :has-next="hasNext"
                      :tz-label="tzLabel"
                      :busy="busy"
                      :browse-busy="browseBusy"
                      :native-file-busy="nativeFileBusy"
                      :unlock-busy="unlockBusy"
                      :search-busy="searchBusy"
                      :released="released"
                      :loading="store.loading"
                      :error="error"
                      :notice="notice"
                      :selected-files="selectedFiles"
                      :batch-export-root="batchExportRoot"
                      :export-task="exportTask"
                      :all-page-selected="allPageSelected"
                      :some-page-selected="somePageSelected"
                      :page-file-count="pageFiles.length"
                      @update:filter="filter = $event"
                      @update:batch-export-root="batchExportRoot = $event"
                      @parent="parent"
                      @open="open"
                      @hash-evidence="hashEvidence"
                      @export-directory="exportDirectory"
                      @view-changed="viewChanged"
                      @index-ready="indexReady"
                      @select-volume="selectedVolume = $event"
                      @select-batch-page="selectBatchPage"
                      @toggle-batch="toggleBatch"
                      @clear-batch="clearBatchSelection"
                      @run-batch="runBatch"
                      @remove-batch-file="removeBatchFile"
                      @prev-page="prevPage"
                      @next-page="nextPage"
                      @hash-file="hashFile"
                      @export-file="exportFile"
                      @bookmark-file="bookmarkFile"
                      @copy-text="copyText"
                    >
                      <template #panes v-if="narrow">
                        <button
                          ref="sidebarToggle"
                          class="button small pane-toggle"
                          aria-label="展开案件检材"
                          title="案件检材"
                          aria-controls="evidence-sidebar-pane"
                          :aria-expanded="drawer === 'sidebar'"
                          @click="openPane('sidebar')"
                        >
                          <PanelLeft :size="14" />
                        </button>
                        <button
                          ref="inspectorToggle"
                          class="button small pane-toggle"
                          aria-label="展开文件检视器"
                          title="文件检视器"
                          aria-controls="evidence-inspector-pane"
                          :aria-expanded="drawer === 'inspector'"
                          @click="openPane('inspector')"
                        >
                          <PanelRight :size="14" />
                        </button>
                      </template>
                      <template #timezone>
                        <TimezonePanel
                          :key="selectedEvidence"
                          :state="timezone"
                          :busy="browseBusy || nativeFileBusy || timezoneReading"
                          :error="timezoneError"
                          @save="saveTimezone"
                          @open-case="openTimezoneCase"
                          @refresh="readTimezone"
                        />
                      </template>
                    </FileListPane>
                  </template>

                  <template #fixed>
                    <div v-if="drawer === 'inspector'" class="narrow-pane-close">
                      <button ref="closeButton" class="button small" @click="closePane()">
                        <X :size="14" />关闭文件检视器
                      </button>
                    </div>
                    <InspectorPane
                      :selected="selected"
                      :preview="preview"
                      :mode="mode"
                      :source="source"
                      :selected-evidence="selectedEvidence"
                      :view-revision="viewRevision"
                      :selected-volume="selectedVolume"
                      :export-path="exportPath"
                      :hex="hex"
                      :match="match"
                      :search-encoding="searchEncoding"
                      :native-file-busy="nativeFileBusy"
                      :browse-busy="browseBusy"
                      :released="released"
                      :store-loading="store.loading"
                      :dock-tags-revision="dockTagsRevision"
                      @update:mode="mode = $event"
                      @update:export-path="exportPath = $event"
                      @hash-file="selected && hashFile(selected)"
                      @export-file="exportFile()"
                      @case-facts-saved="caseFactsRevision++"
                    />
                  </template>
                </UiSplitPane>
              </template>
            </UiSplitPane>
          </div>
        </template>

        <template #fixed>
          <EvidenceDock
            v-if="source?.kind === 'native'"
            :dock-tab="dockTab"
            :case-facts-revision="caseFactsRevision"
            :directory-path="path"
            :directory-label="displayDirectory"
            :directory-entries="listing?.items ?? []"
            :source="source"
            :selected-evidence="selectedEvidence"
            :view-revision="viewRevision"
            :selected-volume="selectedVolume"
            :released="released"
            :busy="busy"
            :native-file-busy="nativeFileBusy"
            :selected-node-ids="selectedNodeIds"
            :selected-file="selected"
            :selection-epoch="selectionEpoch"
            :quick-query="store.quickSearch"
            :show-timeline="showTimeline"
            :show-recovery="showRecovery"
            :recovery-opened="recoveryOpened"
            @update:dock-tab="dockTab = $event"
            @collapse="dockOpen = false"
            @located="located"
            @prepared="searchPrepared"
            @native-case-opened="viewChanged(selectedVolume)"
            @view-changed="viewChanged($event)"
            @tags-saved="dockTagsRevision++"
            @add-to-batch="addSearchFile"
            @timeline-locate="timelineLocated"
            @flat-select="(file) => open(file, 'props')"
            @flat-locate="flatLocated"
            @bcp-toggled="onBcpToggled"
            @error="error = $event"
          />
        </template>
      </UiSplitPane>

      <div v-if="source?.kind === 'native' && !dockOpen" class="dock-collapsed-bar">
        <button
          class="dock-tab"
          @click="
            dockOpen = true;
            dockTab = 'search';
          "
        >
          <ChevronUp :size="14" />展开检材工具面板（搜索 / 时间线 / 恢复 / 操作记录）
        </button>
      </div>
    </div>

    <AddEvidenceModal ref="addModal" @added="onEvidenceAdded" />
  </div>
</template>
