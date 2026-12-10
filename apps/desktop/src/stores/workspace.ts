import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type {
  AppRequest,
  BookmarkLocation,
  InvestigationLanding,
  TaskRecord,
  Workspace,
} from '@contracts';
import { invoke } from '../lib/bridge';
import type { QuickSearch, SearchView } from '../lib/search-state';

export const useWorkspace = defineStore('workspace', () => {
  const workspace = ref<Workspace | null>(null);
  const activeCaseId = ref('');
  const selectedEvidenceId = ref('');
  const page = ref('overview');
  const showTasks = ref(false);
  const error = ref('');
  const loading = ref(false);
  const investigationLanding = ref<InvestigationLanding>();
  const bookmarkLocation = ref<BookmarkLocation>();
  const quickSearch = ref<QuickSearch>();
  const browserSearchView = ref<SearchView>();
  let cachedCapabilities: Workspace['capabilities'] | null = null;
  let cachedBaseline: Workspace['baseline'] | null = null;

  const activeCase = computed(() =>
    workspace.value?.cases.find((item) => item.id === activeCaseId.value),
  );
  const evidence = computed(
    () =>
      workspace.value?.evidence.filter(
        (item) => item.caseId === activeCaseId.value && !item.detachedAt,
      ) ?? [],
  );
  const detachedEvidence = computed(
    () =>
      workspace.value?.evidence.filter(
        (item) => item.caseId === activeCaseId.value && item.detachedAt,
      ) ?? [],
  );
  const acquisitions = computed(
    () => workspace.value?.acquisitions.filter((item) => item.caseId === activeCaseId.value) ?? [],
  );

  let refreshVersion = 0;
  async function refresh() {
    const version = ++refreshVersion;
    const includeStatic = cachedCapabilities === null || cachedBaseline === null;
    const result = await invoke({
      operation: 'workspace.get',
      includeStatic,
      taskDetails: false,
    });
    if (version !== refreshVersion) return;
    if (includeStatic) {
      cachedCapabilities = result.capabilities;
      cachedBaseline = result.baseline;
    } else {
      result.capabilities = cachedCapabilities!;
      result.baseline = cachedBaseline!;
    }
    workspace.value = result;
    if (!result.cases.some((item) => item.id === activeCaseId.value))
      activeCaseId.value = result.cases.find((item) => !item.archivedAt)?.id ?? '';
  }

  async function run<const R extends AppRequest>(
    request: R,
  ): Promise<import('@contracts').OperationResult<R> | undefined> {
    loading.value = true;
    error.value = '';
    try {
      const result = await invoke(request);
      await refresh();
      return result;
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason);
      return undefined;
    } finally {
      loading.value = false;
    }
  }

  function observeTask(task: TaskRecord) {
    const tasks = workspace.value?.tasks;
    if (!tasks) return;
    const index = tasks.findIndex(({ id }) => id === task.id);
    if (index === -1) tasks.unshift(task);
    else if (tasks[index].finishedAt === undefined) tasks[index] = task;
  }

  async function createCase(name: string) {
    const result = await run({ operation: 'cases.create', name });
    if (result) activeCaseId.value = result.id;
    return result;
  }

  function openEvidence(evidenceId: string) {
    selectedEvidenceId.value = evidenceId;
    page.value = 'evidence';
  }

  return {
    workspace,
    activeCaseId,
    selectedEvidenceId,
    activeCase,
    page,
    showTasks,
    evidence,
    detachedEvidence,
    acquisitions,
    error,
    loading,
    bookmarkLocation,
    investigationLanding,
    quickSearch,
    browserSearchView,
    refresh,
    observeTask,
    run,
    createCase,
    openEvidence,
  };
});
