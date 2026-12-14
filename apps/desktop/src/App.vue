<script setup lang="ts">
import {
  defineAsyncComponent,
  computed,
  nextTick,
  provide,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import {
  Activity,
  Boxes,
  CheckCircle2,
  ChevronDown,
  FileSearch,
  Fingerprint,
  Folder,
  FolderPlus,
  Info,
  GitFork,
  NotebookPen,
  MonitorDown,
  Moon,
  PanelBottom,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  X,
  XCircle,
} from '@lucide/vue';
import type { CaseRecord, InvestigationLanding, TaskRecord } from '@contracts';
import { useWorkspace } from './stores/workspace';
import Overview from './features/Overview.vue';
import WorkflowPanel from './features/WorkflowPanel.vue';
import { loadTheme, saveTheme } from './lib/theme';
import { activityRefresh } from './lib/activity-refresh';
import { bridge, onEvent, invoke } from './lib/bridge';
import UiDialog from './ui/UiDialog.vue';
import UiDisclosure from './ui/UiDisclosure.vue';
import { searchScopeLabel } from './lib/search-state';
import { describeTaskOutcome, taskStateText } from './lib/task-state';
import { useMediaQuery } from './lib/useMediaQuery';
import { compactSearchQuery } from './lib/split-pane';
import { formatExactBytes } from './lib/format';
import InvestigatorHelp from './features/InvestigatorHelp.vue';

const EvidenceBrowser = defineAsyncComponent(() => import('./features/EvidenceBrowser.vue'));
const CapabilityMatrix = defineAsyncComponent(() => import('./features/CapabilityMatrix.vue'));
const Acquisition = defineAsyncComponent(() => import('./features/Acquisition.vue'));
const ResponsePanel = defineAsyncComponent(() => import('./features/ResponsePanel.vue'));
const InvestigationWorkspace = defineAsyncComponent(
  () => import('./features/InvestigationWorkspace.vue'),
);
const SynthesisWorkspace = defineAsyncComponent(() => import('./features/SynthesisWorkspace.vue'));

const store = useWorkspace();
const caseRuntime = computed(() => store.workspace?.caseStates?.[store.activeCaseId]);
const caseViewKey = computed(() => `${store.activeCaseId}:${caseRuntime.value?.generation ?? 0}`);
const showCreate = ref(false);
const caseName = ref('');
const renameCaseId = ref('');
const activeCases = computed(() => store.workspace?.cases.filter((item) => !item.archivedAt) ?? []);
const archivedCases = computed(
  () => store.workspace?.cases.filter((item) => item.archivedAt) ?? [],
);
const theme = ref(loadTheme(bridge.initialTheme));
document.documentElement.dataset.theme = theme.value;
provide('workspaceTheme', theme);
const blocked = computed(() =>
  Boolean(
    store.activeCase?.archivedAt || (caseRuntime.value && caseRuntime.value.state !== 'open'),
  ),
);
const cacheKey = computed(() => caseViewKey.value + ':' + blocked.value);
const quickQuery = ref('');
watch(
  cacheKey,
  () => {
    quickQuery.value = '';
    store.investigationLanding = undefined;
    store.quickSearch = undefined;
    store.bookmarkLocation = undefined;
    store.browserSearchView = undefined;
    store.selectedEvidenceId = '';
  },
  { flush: 'sync' },
);
// An explicit source jump must consume its landing even when the same evidence is cached.
const evidenceVisit = ref(0);
watch(
  () => store.page,
  (page) => {
    if (page === 'evidence' && (store.investigationLanding || store.bookmarkLocation))
      evidenceVisit.value++;
  },
  { flush: 'sync' },
);
const dialogOpener = shallowRef<HTMLElement>();
const taskToggle = ref<HTMLButtonElement>();

const taskDrawer = ref<HTMLElement>();
const taskCloseButton = ref<HTMLButtonElement>();

function toggleTasks() {
  if (store.showTasks) {
    closeTasks();
    return;
  }
  store.showTasks = true;
  void nextTick(() => taskCloseButton.value?.focus());
}

function closeTasks(restoreFocus = true) {
  store.showTasks = false;
  if (restoreFocus) taskToggle.value?.focus();
}
const caseMenu = ref(false);
const caseMenuWrap = ref<HTMLElement | null>(null);
const quickSearchError = ref('');
watch([quickQuery, () => store.activeCaseId], () => {
  quickSearchError.value = '';
});
const quickSearchInput = ref<HTMLInputElement | null>(null);
const quickEvidence = computed(() => {
  const selected = store.evidence.find(({ id }) => id === store.selectedEvidenceId);
  if (selected?.kind === 'native') return selected;
  // Starting outside the workbench may choose the first native source; a
  // query from within the workbench must not replace the browsed evidence.
  return store.page === 'evidence' ? undefined : store.evidence.find((e) => e.kind === 'native');
});
const quickVolume = computed(() => {
  const view = store.browserSearchView;
  return view && view.evidenceId === quickEvidence.value?.id ? view.volumeKey : undefined;
});
const quickScope = computed(() =>
  quickEvidence.value
    ? searchScopeLabel(quickEvidence.value.name, quickVolume.value)
    : '请先选择可搜索的原生检材。',
);

const compactSearch = useMediaQuery(compactSearchQuery);
const searchOpen = ref(false);
const searchToggle = ref<HTMLButtonElement>();
const searchForm = ref<HTMLFormElement>();
let searchOpener: HTMLElement | null = null;

function openSearch(opener: HTMLElement | null) {
  if (compactSearch.value && !searchOpen.value) {
    searchOpener = opener;
    searchOpen.value = true;
  }
  void nextTick(() => {
    quickSearchInput.value?.focus();
    quickSearchInput.value?.select();
  });
}

function closeSearch(restoreFocus = true) {
  if (!searchOpen.value) return;
  searchOpen.value = false;
  if (restoreFocus) {
    const opener = searchOpener;
    if (opener?.isConnected && opener.getClientRects().length) opener.focus();
    else searchToggle.value?.focus();
  }
  searchOpener = null;
}

watch(compactSearch, (compact) => {
  if (!compact) closeSearch(false);
});

const duplicateCaseLabels = computed(() => {
  const groups = new Map<string, string[]>();
  for (const { name, id } of store.workspace?.cases ?? []) {
    const ids = groups.get(name);
    if (ids) ids.push(id);
    else groups.set(name, [id]);
  }
  const labels = new Map<string, string>();
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    const prefixes = new Set(ids.map((id) => id.slice(0, 8)));
    for (const id of ids) labels.set(id, prefixes.size === ids.length ? id.slice(0, 8) : id);
  }
  return labels;
});

function handleKey(event: KeyboardEvent) {
  if (event.defaultPrevented || document.querySelector('dialog:modal')) return;
  if (event.key === 'Escape' && document.querySelector(':popover-open')) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openSearch(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  } else if (event.key === 'Escape') {
    if (compactSearch.value && searchOpen.value) closeSearch();
    else if (caseMenu.value) caseMenu.value = false;
    else if (store.showTasks) closeTasks();
  }
}

function handleDocumentClick(event: MouseEvent) {
  if (caseMenu.value && caseMenuWrap.value && !caseMenuWrap.value.contains(event.target as Node))
    caseMenu.value = false;
}

let taskOutsidePress = false;
function recordOutsidePress(event: PointerEvent) {
  taskOutsidePress = Boolean(
    store.showTasks &&
      !document.querySelector('dialog:modal') &&
      event.target instanceof Node &&
      !taskDrawer.value?.contains(event.target) &&
      !taskToggle.value?.contains(event.target),
  );
}
function dismissOutside(event: MouseEvent) {
  const outsideTask = taskOutsidePress;
  taskOutsidePress = false;
  if (document.querySelector('dialog:modal') || !(event.target instanceof Node)) return;
  if (
    outsideTask &&
    !taskDrawer.value?.contains(event.target) &&
    !taskToggle.value?.contains(event.target)
  ) {
    // Allow a click that opens a modal to take focus before dismissing background surfaces.
    void nextTick(() => {
      if (!document.querySelector('dialog:modal')) closeTasks(false);
    });
  }
  if (
    compactSearch.value &&
    searchOpen.value &&
    !searchForm.value?.contains(event.target) &&
    !searchToggle.value?.contains(event.target)
  ) {
    closeSearch(false);
  }
}

const navigation = [
  { id: 'overview', label: '案件概览', short: '概览', icon: Boxes },
  { id: 'evidence', label: '检材分析', short: '检材', icon: FileSearch },
  { id: 'synthesis', label: '综合研判', short: '研判', icon: GitFork },
  { id: 'investigation', label: '调查与报告', short: '调查', icon: NotebookPen },
  { id: 'acquisition', label: '现场采集', short: '采集', icon: MonitorDown },
  { id: 'response', label: '现场处置', short: '处置', icon: ShieldCheck },
];

const switchingMode = ref(false);
async function goTo(page: string, offlineReport = false) {
  if (store.page === page) return true;
  if (switchingMode.value) return false;
  if (['response', 'acquisition'].some((special) => [store.page, page].includes(special))) {
    switchingMode.value = true;
    try {
      await invoke({
        operation: 'wiMode.select',
        mode: page === 'acquisition' && !offlineReport ? 'live-collection' : 'read-only-case',
      });
    } catch (error) {
      store.error = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      switchingMode.value = false;
    }
  }
  store.page = page;
  return true;
}

async function chooseReviewedWorkflow() {
  if (!(await goTo('overview'))) return;
  await nextTick();
  document.querySelector<HTMLSelectElement>('main [aria-label="自动工作流"] select')?.focus();
}

async function openInvestigationSource(landing: InvestigationLanding) {
  const caseId = store.activeCaseId;
  store.investigationLanding = landing;
  if (landing.kind === 'wi-record' || landing.kind === 'wi-derived') {
    if (!(await goTo('acquisition', true)) || caseId !== store.activeCaseId)
      store.investigationLanding = undefined;
  } else if (landing.kind === 'memory-artifact') {
    if (!(await goTo('evidence')) || caseId !== store.activeCaseId)
      store.investigationLanding = undefined;
  } else if (landing.kind === 'note') {
    await goTo('investigation');
  } else if (landing.kind === 'synthesis') {
    await goTo('synthesis');
  } else {
    store.openEvidence(landing.evidenceId);
  }
}

const taskActivity = computed(() => {
  let queued = 0;
  let running = 0;
  let cancelling = 0;
  let lead: TaskRecord | undefined;
  for (const task of store.workspace?.tasks ?? []) {
    if (task.state === 'running') running++;
    else if (task.state === 'queued') queued++;
    else if (task.state === 'cancelling') cancelling++;
    else continue;
    lead ??= task;
  }
  const count = queued + running + cancelling;
  return {
    lead,
    label: count
      ? `${count} 项进行中${queued ? ` · ${queued} 项排队中` : ''}${cancelling ? ` · ${cancelling} 项正在取消` : ''}`
      : '无进行中任务',
  };
});
const leadTask = computed(() => taskActivity.value.lead);

const engineStats = computed(() => {
  const list = store.workspace?.engines ?? [];
  return {
    total: list.length,
    available: list.filter((e) => e.state === 'available').length,
  };
});

function taskPercent(task: TaskRecord): number | null {
  if (task.journalKind === 'image-multi-hash') return null;
  if (task.batch && task.batch.total > 0)
    return Math.min(100, Math.round((task.batch.completed / task.batch.total) * 100));
  if (!task.total || task.total === '0') return null;
  const p = Number(task.progress);
  const t = Number(task.total);
  if (!Number.isFinite(p) || !Number.isFinite(t) || t <= 0) return null;
  return Math.min(100, Math.round((p / t) * 100));
}

function taskOutcome(task: TaskRecord) {
  return describeTaskOutcome(task);
}

function submitQuickSearch() {
  const text = quickQuery.value.trim();
  if (!text) return;
  if (!store.activeCase) {
    quickSearchError.value = '请先创建或打开案件。';
    return;
  }
  if (store.activeCase.archivedAt || (caseRuntime.value && caseRuntime.value.state !== 'open')) {
    quickSearchError.value = '请先打开活动案件。';
    return;
  }
  const source = quickEvidence.value;
  if (!source) {
    quickSearchError.value = '请先打开要搜索的原生检材。';
    return;
  }
  if (store.browserSearchView?.evidenceId === source.id && store.browserSearchView.released) {
    quickSearchError.value = '请重新打开当前检材后再搜索。';
    return;
  }
  const request = {
    caseId: store.activeCaseId,
    evidenceId: source.id,
    volumeKey: quickVolume.value,
    browseVolume: store.browserSearchView?.browseVolume,
    query: text,
  };
  quickSearchError.value = '';
  store.error = '';
  closeSearch();
  if (store.page !== 'evidence') store.openEvidence(source.id);
  store.quickSearch = request;
}

const updates = activityRefresh(
  async () => {
    try {
      await store.refreshTasks();
    } catch (reason) {
      store.error = String(reason);
    }
  },
  () => Boolean(leadTask.value),
);
const runtimeUpdates = activityRefresh(
  async () => {
    try {
      await store.refreshCases();
    } catch (reason) {
      store.error = String(reason);
    }
  },
  () => false,
);
const unsubscribe = onEvent((kind) => {
  if (kind === 'task.updated') updates.invalidate();
  if (kind === 'case.runtimeChanged') runtimeUpdates.invalidate();
});
watch(
  () => Boolean(leadTask.value),
  (running) => {
    if (running) updates.invalidate();
  },
);
onMounted(async () => {
  window.addEventListener('keydown', handleKey);
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('pointerdown', recordOutsidePress);
  document.addEventListener('click', dismissOutside);
  try {
    await store.refresh();
  } catch (reason) {
    store.error = String(reason);
  }
});
onUnmounted(() => {
  updates.stop();
  runtimeUpdates.stop();
  unsubscribe();
  window.removeEventListener('keydown', handleKey);
  document.removeEventListener('click', handleDocumentClick);
  document.removeEventListener('pointerdown', recordOutsidePress);
  document.removeEventListener('click', dismissOutside);
});

function editCase(event: MouseEvent, record?: CaseRecord) {
  dialogOpener.value = caseMenu.value
    ? (caseMenuWrap.value?.querySelector<HTMLButtonElement>('.case-switch') ?? undefined)
    : (event.currentTarget as HTMLElement);
  caseMenu.value = false;
  store.error = '';
  renameCaseId.value = record?.id ?? '';
  caseName.value = record?.name ?? '';
  showCreate.value = true;
}
async function selectCase(id: string, archived = false) {
  if ((archived || store.page === 'response') && !(await goTo('overview'))) return;
  if (store.activeCaseId !== id) store.investigationLanding = undefined;
  await store.selectCase(id);
  caseMenu.value = false;
}
async function saveCase() {
  if (store.loading) return;
  const renamed = renameCaseId.value;
  const result = renamed
    ? await store.run({
        operation: 'cases.rename',
        caseId: renamed,
        name: caseName.value,
      })
    : await store.createCase(caseName.value);
  if (result) {
    caseName.value = '';
    showCreate.value = false;
    await nextTick();
    if (!dialogOpener.value?.isConnected) caseMenuWrap.value?.querySelector('button')?.focus();
  }
}
function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  saveTheme(theme.value);
  void bridge.saveTheme?.(theme.value).catch(() => {
    store.error = '主题已切换，但无法保存到下次启动。';
  });
  document.documentElement.dataset.theme = theme.value;
}
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <a class="brand" href="#" @click.prevent="goTo('overview')" aria-label="脉络智证首页">
        <span class="brand-icon"><Fingerprint :size="16" /></span>
        <span>脉络<span class="brand-light">智证</span></span>
      </a>
      <span class="topbar-divider" aria-hidden="true"></span>
      <div ref="caseMenuWrap" class="case-menu-wrap">
        <button
          class="case-switch"
          :aria-expanded="caseMenu"
          :aria-controls="caseMenu ? 'case-picker' : undefined"
          :title="store.activeCase ? `案件：${store.activeCase.name}` : '创建或选择案件'"
          @click="store.workspace?.cases.length ? (caseMenu = !caseMenu) : editCase($event)"
        >
          <span class="case-symbol"><Folder :size="14" /></span>
          <span class="case-switch-name">{{ store.activeCase?.name ?? '尚未打开案件' }}</span>
          <small
            v-if="duplicateCaseLabels.has(store.activeCaseId)"
            class="case-option-id"
            :title="store.activeCaseId"
            >ID {{ duplicateCaseLabels.get(store.activeCaseId) }}</small
          >
          <span v-else-if="store.activeCase?.archivedAt" class="case-switch-tag">已归档</span>
          <ChevronDown :size="13" />
        </button>
        <div v-if="caseMenu" id="case-picker" class="case-picker">
          <button
            v-for="item in activeCases"
            :key="item.id"
            class="case-option"
            :aria-current="item.id === store.activeCaseId ? 'true' : undefined"
            @click="selectCase(item.id)"
          >
            <span>{{ item.name }}</span>
            <small v-if="duplicateCaseLabels.has(item.id)" class="case-option-id" :title="item.id">
              ID {{ duplicateCaseLabels.get(item.id) }}
            </small>
          </button>
          <div v-if="activeCases.length" class="case-picker-divider"></div>
          <button
            v-if="
              store.activeCase &&
              !store.activeCase.archivedAt &&
              (!caseRuntime || caseRuntime.state === 'open')
            "
            @click="editCase($event, store.activeCase)"
          >
            <Pencil :size="13" />重命名当前案件
          </button>
          <button @click="editCase($event)"><Plus :size="13" />创建案件</button>
          <template v-if="archivedCases.length">
            <div class="case-picker-divider"></div>
            <div class="case-picker-label">已归档</div>
            <button
              v-for="item in archivedCases"
              :key="item.id"
              class="case-option"
              :aria-current="item.id === store.activeCaseId ? 'true' : undefined"
              @click="selectCase(item.id, true)"
            >
              <span>{{ item.name }}</span>
              <small
                v-if="duplicateCaseLabels.has(item.id)"
                class="case-option-id"
                :title="item.id"
              >
                ID {{ duplicateCaseLabels.get(item.id) }}
              </small>
            </button>
          </template>
        </div>
      </div>

      <button
        v-if="compactSearch"
        ref="searchToggle"
        class="icon-button topbar-search-toggle"
        aria-label="全局文件名搜索"
        aria-controls="quick-search"
        :aria-expanded="searchOpen"
        title="全局文件名搜索（Ctrl+K）"
        @click="searchOpen ? closeSearch() : openSearch(searchToggle ?? null)"
      >
        <Search :size="16" />
      </button>
      <form
        v-show="!compactSearch || searchOpen"
        id="quick-search"
        ref="searchForm"
        :class="['topbar-search', { 'search-popover': compactSearch }]"
        @submit.prevent="submitQuickSearch"
      >
        <Search :size="14" />
        <input
          ref="quickSearchInput"
          v-model="quickQuery"
          aria-label="全局文件名搜索"
          aria-describedby="quick-search-scope"
          placeholder="在当前原生检材搜索文件名…"
          maxlength="256"
        />
        <button
          v-if="quickQuery"
          type="button"
          class="search-clear"
          aria-label="清空全局搜索"
          title="清空全局搜索"
          @click="
            quickQuery = '';
            quickSearchInput?.focus();
          "
        >
          <X :size="14" />
        </button>
        <span
          v-show="!quickSearchError"
          id="quick-search-scope"
          class="quick-search-scope"
          :title="quickScope"
        >
          <template v-if="quickEvidence">
            <span>{{ quickEvidence.name }}</span>
            <span>· {{ quickVolume ? '卷 ' + quickVolume : '全部可搜索卷' }}</span>
          </template>
          <span v-else>{{ quickScope }}</span>
        </span>
        <kbd v-if="!compactSearch">Ctrl K</kbd>
        <p v-if="quickSearchError" class="quick-search-error" role="alert">
          {{ quickSearchError }}
        </p>
      </form>

      <div class="top-actions">
        <InvestigatorHelp />
        <button
          v-if="store.activeCase || store.page !== 'overview'"
          class="button small"
          @click="editCase($event)"
        >
          <FolderPlus :size="14" />创建案件
        </button>
        <button
          class="icon-button"
          :title="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"
          aria-label="切换主题"
          @click="toggleTheme"
        >
          <Sun v-if="theme === 'dark'" :size="16" /><Moon v-else :size="16" />
        </button>
      </div>
    </header>

    <div class="shell-body">
      <aside class="rail">
        <nav aria-label="主导航">
          <button
            v-for="item in navigation"
            :key="item.id"
            :class="['nav-item', { active: store.page === item.id }]"
            :aria-label="item.label"
            :title="item.label"
            :disabled="
              switchingMode ||
              (Boolean(store.activeCase?.archivedAt) &&
                ['evidence', 'acquisition'].includes(item.id))
            "
            @click="goTo(item.id)"
          >
            <component :is="item.icon" :size="18" />
            <span class="nav-item-text">{{ item.short }}</span>
          </button>
        </nav>
        <div class="rail-bottom">
          <div class="rail-divider"></div>
          <button
            :class="['nav-item', { active: store.page === 'capabilities' }]"
            aria-label="能力矩阵与引擎状态"
            title="引擎状态、能力矩阵与上游基线"
            @click="goTo('capabilities')"
          >
            <Info :size="18" />
            <span class="nav-item-text">关于</span>
          </button>
        </div>
      </aside>

      <div class="main-shell">
        <div v-if="store.error" class="error-banner" role="alert">
          <span>{{ store.error }}</span>
          <button class="icon-button" @click="store.error = ''" aria-label="关闭错误">
            <X :size="15" />
          </button>
        </div>
        <main>
          <KeepAlive :key="cacheKey + evidenceVisit">
            <EvidenceBrowser
              v-if="store.page === 'evidence' && !blocked"
              :key="'evidence:' + evidenceVisit"
            />
          </KeepAlive>
          <KeepAlive :key="cacheKey">
            <SynthesisWorkspace
              v-if="store.page === 'synthesis'"
              :case-id="store.activeCaseId"
              :blocked="blocked"
              :citation="
                store.investigationLanding?.kind === 'synthesis'
                  ? store.investigationLanding
                  : undefined
              "
              @close-citation="store.investigationLanding = undefined"
              @locate="openInvestigationSource"
            />
          </KeepAlive>
          <Overview
            v-if="store.page === 'overview'"
            :key="caseViewKey"
            @create="editCase($event)"
          />
          <div class="page case-closed-notice" v-else-if="store.page === 'evidence' && blocked">
            <div class="notice warn">
              案件当前为
              {{
                store.activeCase?.archivedAt ? '已归档' : caseRuntime?.state
              }}。请到案件概览完成资源释放并打开案件。
            </div>
          </div>
          <InvestigationWorkspace
            v-else-if="store.page === 'investigation'"
            :key="caseViewKey"
            :case-id="store.activeCaseId"
            :read-only="
              Boolean(store.activeCase?.archivedAt || (caseRuntime && caseRuntime.state !== 'open'))
            "
            :note-id="
              store.investigationLanding?.kind === 'note'
                ? store.investigationLanding.noteId
                : undefined
            "
            @workflows="chooseReviewedWorkflow"
            @note-opened="store.investigationLanding = undefined"
            @locate="openInvestigationSource"
          />
          <Acquisition v-else-if="store.page === 'acquisition'" :key="caseViewKey" />
          <ResponsePanel v-else-if="store.page === 'response'" />
          <CapabilityMatrix v-else-if="store.page === 'capabilities'" />
        </main>
      </div>
    </div>

    <footer class="statusbar">
      <span class="statusbar-item statusbar-readonly"><ShieldCheck :size="13" /> 原始检材只读</span>
      <span class="status-divider"></span>
      <span class="statusbar-item">
        引擎
        {{ engineStats.total ? `${engineStats.available}/${engineStats.total} 可用` : '—' }}
        <button
          aria-label="探测引擎"
          title="重新探测引擎"
          :disabled="store.loading"
          @click="store.run({ operation: 'engines.probe' })"
        >
          <RefreshCw :size="11" />
        </button>
      </span>
      <template v-if="leadTask">
        <span class="status-divider"></span>
        <span class="statusbar-task-pill" :title="formatExactBytes(leadTask.progress)">
          <span class="statusbar-task-text">任务：{{ leadTask.title }}</span>
          <span v-if="taskPercent(leadTask) !== null" class="statusbar-meter">
            <span :style="{ width: `${taskPercent(leadTask)}%` }"></span>
          </span>
          <span v-if="taskPercent(leadTask) !== null" class="mono"
            >{{ taskPercent(leadTask) }}%</span
          >
        </span>
      </template>
      <div class="statusbar-right">
        <button
          aria-label="任务中心"
          :aria-description="taskActivity.label"
          ref="taskToggle"
          :aria-expanded="store.showTasks"
          :aria-controls="store.showTasks ? 'task-center' : undefined"
          @click="toggleTasks()"
        >
          <PanelBottom :size="13" />任务中心<span v-if="leadTask" class="running-count">{{
            taskActivity.label
          }}</span>
        </button>
        <section
          v-if="store.showTasks"
          id="task-center"
          ref="taskDrawer"
          class="task-drawer"
          role="region"
          aria-label="任务中心"
        >
          <div class="task-drawer-header">
            <h2>
              任务中心 <span>{{ store.workspace?.tasks.length ?? 0 }}</span>
            </h2>
            <span class="task-drawer-hint">浮层 · Esc 返回工作台</span>
            <button
              ref="taskCloseButton"
              class="icon-button"
              @click="closeTasks()"
              aria-label="关闭任务中心"
            >
              <X :size="15" />
            </button>
          </div>
          <div class="task-drawer-body">
            <WorkflowPanel
              v-if="store.activeCaseId"
              :key="cacheKey"
              :case-id="store.activeCaseId"
              compact
            />
            <div v-if="!store.workspace?.tasks.length" class="muted">
              当前没有任务。文件校验、搜索、导出和解锁会在这里显示真实进度与结果。
            </div>
            <div v-for="task in store.workspace?.tasks" :key="task.id" class="task-row">
              <CheckCircle2 v-if="task.state === 'succeeded'" :size="15" style="color: var(--ok)" />
              <XCircle
                v-else-if="task.state === 'failed' || task.state === 'interrupted'"
                :size="15"
                style="color: var(--error)"
              />
              <Activity v-else :size="15" />
              <div>
                <strong>{{ task.title }}</strong>
                <small v-if="!task.error">{{ taskOutcome(task).summary }}</small>
                <UiDisclosure v-if="taskOutcome(task).rawDetail" title="原始结果详情">
                  <pre class="mono task-raw-detail">{{ taskOutcome(task).rawDetail }}</pre>
                </UiDisclosure>
                <div
                  v-if="task.state === 'running' && taskPercent(task) !== null"
                  class="task-progress-bar"
                >
                  <div class="task-progress-fill" :style="{ width: `${taskPercent(task)}%` }"></div>
                </div>
                <small v-if="task.error" class="task-error">{{ task.error }}</small>
                <small v-if="task.state === 'unknown' && task.sourceState"
                  >源状态：{{ task.sourceState }}</small
                >
                <small v-if="task.fileDestination ?? task.fileOperation?.destination" class="mono"
                  >导出目标：{{ task.fileDestination ?? task.fileOperation?.destination }}</small
                >
                <small v-if="task.batch?.destination" class="mono"
                  >导出目录：{{ task.batch.destination }}</small
                >
                <small v-if="task.batch?.manifest" class="mono"
                  >清单：{{ task.batch.manifest }}</small
                >
              </div>
              <span
                :class="[
                  'badge',
                  task.state === 'succeeded'
                    ? 'teal'
                    : task.state === 'failed' || task.state === 'interrupted'
                      ? 'error'
                      : task.state === 'partial'
                        ? 'amber'
                        : '',
                ]"
                >{{ taskStateText(task) }}</span
              >
              <button
                v-if="
                  task.state === 'queued' ||
                  (task.state === 'running' && task.cancellable !== false)
                "
                class="button small"
                @click="store.run({ operation: 'tasks.cancel', taskId: task.id })"
              >
                取消
              </button>
            </div>
          </div>
        </section>
        <span class="status-version">0.10.0</span>
      </div>
    </footer>

    <UiDialog
      v-if="showCreate"
      :title="renameCaseId ? '重命名案件' : '创建案件'"
      :busy="store.loading"
      :return-focus="dialogOpener"
      @dismiss="showCreate = false"
    >
      <template #icon><FolderPlus :size="22" /></template>
      <template #description>
        {{
          renameCaseId
            ? '只修改显示名称，检材和历史记录保持原样。'
            : '建立独立案件记录，再登记只读检材。'
        }}
      </template>
      <template #default="{ dismiss }">
        <form @submit.prevent="saveCase">
          <label for="case-name">案件名称</label>
          <input
            id="case-name"
            v-model="caseName"
            class="input"
            required
            maxlength="120"
            placeholder="输入案件名称"
            autofocus
          />
          <p v-if="store.error" class="inline-error" role="alert">{{ store.error }}</p>
          <div class="modal-actions">
            <button type="button" class="button" @click="dismiss" :disabled="store.loading">
              取消
            </button>
            <button class="button primary" :disabled="store.loading || !caseName.trim()">
              {{ renameCaseId ? '保存名称' : '创建案件' }}
            </button>
          </div>
        </form>
      </template>
    </UiDialog>
  </div>
</template>
