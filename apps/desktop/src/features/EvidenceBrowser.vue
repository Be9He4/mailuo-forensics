<script setup lang="ts">
import {
  defineAsyncComponent,
  computed,
  nextTick,
  onMounted,
  onScopeDispose,
  ref,
  watch,
} from 'vue';
import { ChevronUp, FolderOpen, PanelLeft, PanelRight, X } from '@lucide/vue';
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
import { isWorkbenchTextInput } from './evidence/file-table-keyboard';
import type { FileRecord, SearchLocation } from '@contracts';

const MemoryWorkspace = defineAsyncComponent(() => import('./MemoryWorkspace.vue'));
const WechatWorkspace = defineAsyncComponent(() => import('./WechatWorkspace.vue'));
const PhysicalDisksDialog = defineAsyncComponent(
  () => import('./evidence/PhysicalDisksDialog.vue'),
);
const EvidenceMountsDialog = defineAsyncComponent(
  () => import('./evidence/EvidenceMountsDialog.vue'),
);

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

async function returnFromInspector() {
  if (drawer.value !== 'inspector') return;
  drawer.value = undefined;
  await nextTick();
  const target =
    document.querySelector<HTMLElement>('.file-table-wrap tbody tr[tabindex="0"]') ??
    document.querySelector<HTMLElement>('.file-table-region[tabindex="0"]') ??
    inspectorToggle.value;
  target?.focus({ preventScroll: true });
}

const wechatOpen = ref(false);
const memoryOpen = ref(false);
const addModal = ref<InstanceType<typeof AddEvidenceModal> | null>(null);
const diskOpener = ref<HTMLElement>();
const mountOpener = ref<HTMLElement>();
const caseFactsRevision = ref(0);
const dockTagsRevision = ref(0);
const tzLabel = localTimeZoneLabel();
const {
  store,
  selectedEvidence,
  detachTarget,
  dockTab,
  dockOpen,
  released,
  viewRevision,
  selectedVolume,
  browsedVolume,
  timezone,
  timezoneError,
  timezoneReading,
  saveTimezone,
  openTimezoneCase,
  readTimezone,
  path,
  page,
  listing,
  opened,
  selected,
  inspected,
  inspectedPreview,
  searchHit,
  filter,
  mode,
  selectMode,
  busy,
  error,
  notice,
  exportPath,
  batchExportRoot,
  legacyManifest,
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
  directoryCrumbs,
  anchoredPage,
  goToDirectory,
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
  viewSearchHit,
  locateSearchHit,
  timelineLocated,
  timelineLanding,
  flatLocated,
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
  openTimelineFor,
  openRecoveryFor,
  onBcpToggled,
} = useEvidenceWorkspace();
const drawerActive = computed(() => narrow.value && !!drawer.value);
// Explicit navigation to a Dock tool leaves the drawer; ordinary closure keeps the last tool.
const memoryLanding = computed(() =>
  store.investigationLanding?.kind === 'memory-artifact' ? store.investigationLanding : undefined,
);
watch(
  memoryLanding,
  (landing) => {
    if (landing) memoryOpen.value = true;
  },
  { immediate: true },
);
function closeMemory() {
  memoryOpen.value = false;
  if (memoryLanding.value) store.investigationLanding = undefined;
  void nextTick(() => document.getElementById('open-memory-workspace')?.focus());
}
const wechatLanding = computed(() =>
  store.investigationLanding?.kind === 'wechat-record' ? store.investigationLanding : undefined,
);
watch(
  wechatLanding,
  (landing) => {
    if (landing) wechatOpen.value = true;
  },
  { immediate: true },
);
const wechatSource = computed(() =>
  wechatLanding.value
    ? store.evidence.find((item) => item.id === wechatLanding.value?.evidenceId)
    : source.value,
);
function closeWechat() {
  wechatOpen.value = false;
  if (wechatLanding.value) store.investigationLanding = undefined;
  void nextTick(() => document.getElementById('open-wechat-workspace')?.focus());
}
async function openDockFromSidebar(openTool: (id: string) => Promise<void>, id: string) {
  await openTool(id);
  if (drawer.value === 'sidebar') await closePane();
}

const openInvestigationInspector = ['file', 'search-hit'].includes(
  store.investigationLanding?.kind ?? '',
);
if (openInvestigationInspector) {
  watch(
    inspected,
    (item) => {
      if (item && narrow.value) void openPane('inspector');
    },
    { once: true },
  );
}

watch(
  () => store.quickSearch,
  (request) => {
    if (request?.evidenceId === selectedEvidence.value && drawerActive.value) void closePane();
  },
);

const shortcut = /Mac/i.test(navigator.platform) ? 'Cmd+J' : 'Ctrl+J';
const ariaShortcut = shortcut === 'Cmd+J' ? 'Meta+J' : 'Control+J';
const expandButton = ref<HTMLButtonElement>();

async function toggleDock() {
  const dock = document.getElementById('evidence-dock-pane');
  const fromDock = dock?.contains(document.activeElement);
  const fromButton = document.activeElement === expandButton.value;
  dockOpen.value = !dockOpen.value;
  await nextTick();
  if (!dockOpen.value && fromDock) expandButton.value?.focus();
  if (dockOpen.value && fromButton)
    document
      .getElementById('evidence-dock-pane')
      ?.querySelector<HTMLElement>('[aria-label="收起工具面板"]')
      ?.focus();
}

function onDockShortcut(event: KeyboardEvent) {
  if (store.page !== 'evidence') return;
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== 'j' ||
    !(shortcut === 'Cmd+J' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) ||
    source.value?.kind !== 'native' ||
    !store.activeCase ||
    drawerActive.value ||
    isWorkbenchTextInput(event.target) ||
    document.querySelector('dialog:modal, :popover-open[role="menu"]')
  )
    return;
  event.preventDefault();
  void toggleDock();
}

watch(
  [selectedEvidence, viewRevision, selectedVolume, path, released, () => store.activeCaseId],
  () => {
    mountOpener.value = undefined;
  },
  { flush: 'sync' },
);
watch(
  () => store.activeCaseId,
  () => {
    diskOpener.value = undefined;
  },
  { flush: 'sync' },
);

onMounted(() => window.addEventListener('keydown', onDockShortcut));
onScopeDispose(() => window.removeEventListener('keydown', onDockShortcut));

function showHit(location: SearchLocation) {
  if (viewSearchHit(location) && narrow.value) void openPane('inspector');
}
async function showHitInDirectory(location: SearchLocation) {
  if (!(await locateSearchHit(location))) return;
  await nextTick();
  const row = document.querySelector<HTMLElement>(
    '.file-table-wrap tbody tr[aria-selected="true"]',
  );
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
async function activateRow(item: FileRecord) {
  if (item.kind === 'directory') {
    const evidenceId = selectedEvidence.value;
    const revision = viewRevision.value;
    await open(item);
    await nextTick();
    if (
      evidenceId !== selectedEvidence.value ||
      revision !== viewRevision.value ||
      path.value !== item.path
    )
      return;
    // Keep keyboard browsing in the new directory rather than losing focus with the old row.
    (
      document.querySelector<HTMLElement>('.file-table-wrap tbody tr[tabindex="0"]') ??
      document.querySelector<HTMLElement>('.directory-location [aria-label="上级目录"]')
    )?.focus();
    return;
  }
  void open(item);
  if (narrow.value) await openPane('inspector');
  else await nextTick();
  document
    .querySelector<HTMLElement>('.inspector-pane [aria-label="检视器视图"] [aria-selected="true"]')
    ?.focus();
}
</script>

<template>
  <div class="page page-flush files-page">
    <h1 class="sr-only">检材分析</h1>
    <div v-if="!store.activeCase" class="panel large-empty">
      <FolderOpen :size="36" :stroke-width="1.3" />
      <h2>请先创建或选择案件</h2>
      <p>每份检材都归入明确的案件上下文。</p>
    </div>

    <MemoryWorkspace
      v-else-if="memoryOpen"
      :key="store.activeCaseId"
      :case-id="store.activeCaseId"
      :landing="memoryLanding"
      :disks="store.evidence.filter((item) => item.sourceFingerprint?.kind === 'file')"
      @back="closeMemory"
    />
    <WechatWorkspace
      v-else-if="wechatOpen && wechatSource"
      :key="wechatSource.id"
      :case-id="store.activeCaseId"
      :evidence-id="wechatSource.id"
      :evidence-name="wechatSource.name"
      :landing="wechatLanding"
      @back="closeWechat"
    />
    <div v-else class="evidence-workbench" @keydown="closePane">
      <UiSplitPane
        direction="vertical"
        :second-side="true"
        storage-key="mailuo:evidence-dock-height"
        pane-id="evidence-dock-pane"
        label="调整检材工具面板高度"
        :fit="true"
        :collapsed="!(source?.kind === 'native' && dockOpen && !drawerActive)"
        :retain-fixed="source?.kind === 'native' && dockOpen && drawerActive"
        :initial-size="344"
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
                  @add-native="addModal?.open(true, $event)"
                  @add-folder="addModal?.open(false, $event)"
                  @physical-disks="diskOpener = $event"
                  @mounts="mountOpener = $event"
                  @select="
                    selectedEvidence = $event;
                    if (drawer === 'sidebar') closePane();
                  "
                  @close-native="closeNative"
                  @reopen-native="reopenNative"
                  @hash-evidence="hashEvidence"
                  @open-timeline="openDockFromSidebar(openTimelineFor, $event)"
                  @open-recovery="openDockFromSidebar(openRecoveryFor, $event)"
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
                      :directory-crumbs="directoryCrumbs"
                      :anchored-page="anchoredPage"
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
                      v-model:legacy-manifest="legacyManifest"
                      :export-task="exportTask"
                      :all-page-selected="allPageSelected"
                      :some-page-selected="somePageSelected"
                      :page-file-count="pageFiles.length"
                      @update:filter="filter = $event"
                      @update:batch-export-root="batchExportRoot = $event"
                      @parent="parent"
                      @go-to-directory="goToDirectory"
                      @open="open"
                      @activate-row="activateRow"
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
                      @add-native="addModal?.open(true, $event)"
                      @add-folder="addModal?.open(false, $event)"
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
                          <PanelLeft :size="14" />检材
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
                          <PanelRight :size="14" />检视器
                        </button>
                      </template>
                      <template #analysis>
                        <button
                          id="open-memory-workspace"
                          class="button small"
                          @click="memoryOpen = true"
                        >
                          内存分析
                        </button>
                        <button
                          v-if="source"
                          id="open-wechat-workspace"
                          class="button small"
                          @click="wechatOpen = true"
                        >
                          微信专项分析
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
                      :selected="inspected"
                      :preview="inspectedPreview"
                      :mode="mode"
                      :source="source"
                      :selected-evidence="selectedEvidence"
                      :view-revision="viewRevision"
                      :selected-volume="selectedVolume"
                      :export-path="inspected?.path === selected?.path ? exportPath : ''"
                      :hex="hex"
                      :search-hit="searchHit"
                      :native-file-busy="nativeFileBusy"
                      :browse-busy="browseBusy"
                      :released="released"
                      :store-loading="store.loading"
                      :dock-tags-revision="dockTagsRevision"
                      :narrow="narrow"
                      @update:mode="selectMode"
                      @hash-file="inspected && hashFile(inspected)"
                      @export-file="exportFile(undefined, $event)"
                      @case-facts-saved="caseFactsRevision++"
                      @return-to-files="returnFromInspector"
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
            :timeline-landing="timelineLanding"
            :case-facts-revision="caseFactsRevision"
            :directory-path="path"
            :directory-label="displayDirectory"
            :directory-entries="listing?.items ?? []"
            :source="source"
            :selected-evidence="selectedEvidence"
            :view-revision="viewRevision"
            :selected-volume="selectedVolume"
            :browsed-volume="browsedVolume"
            :released="released"
            :busy="busy"
            :native-file-busy="nativeFileBusy"
            :selected-node-ids="selectedNodeIds"
            :selected-file="selected"
            :selection-epoch="selectionEpoch"
            :quick-query="store.quickSearch"
            :active="dockOpen"
            :opened="opened"
            :shortcut="shortcut"
            :shortcut-key="ariaShortcut"
            @update:dock-tab="dockTab = $event"
            @collapse="toggleDock"
            @view-hit="showHit"
            @directory-hit="showHitInDirectory"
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

      <div
        v-if="source?.kind === 'native' && !dockOpen && !drawerActive"
        class="dock-collapsed-bar"
      >
        <button
          ref="expandButton"
          class="dock-tab"
          :title="`展开检材工具面板（${shortcut}）`"
          :aria-keyshortcuts="ariaShortcut"
          aria-controls="evidence-dock-pane"
          @click="toggleDock"
        >
          <ChevronUp :size="14" />展开检材工具面板
        </button>
      </div>
    </div>

    <AddEvidenceModal ref="addModal" @added="onEvidenceAdded" />
    <PhysicalDisksDialog v-if="diskOpener" :opener="diskOpener" @dismiss="diskOpener = undefined" />
    <EvidenceMountsDialog
      v-if="mountOpener && source?.kind === 'native' && !released"
      :opener="mountOpener"
      :evidence-id="source.id"
      :node-id="path || selectedVolume"
      :target-label="source.name + ' · ' + displayDirectory"
      @dismiss="mountOpener = undefined"
    />
  </div>
</template>
