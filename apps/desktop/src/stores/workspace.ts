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
  const counts = ref<Record<string, number>>({});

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

  // Coalesce overlapping reads; an invalidation during a read gets a trailing pass.
  function coalesce(read: () => Promise<void>) {
    let inFlight: Promise<void> | undefined,
      dirty = false;
    return () => {
      dirty = true;
      if (!inFlight) {
        inFlight = (async () => {
          try {
            do {
              dirty = false;
              await read();
            } while (dirty);
          } finally {
            inFlight = undefined;
          }
        })();
      }
      return inFlight;
    };
  }
  let selection = 0,
    dataGeneration = 0;
  async function selectCase(id: string) {
    const version = ++selection;
    if (activeCaseId.value === id) return true;
    try {
      const data = id
        ? await invoke({ operation: 'workspace.caseData', caseId: id })
        : { evidence: [], acquisitions: [] };
      if (version !== selection || !workspace.value) return false;
      dataGeneration++;
      activeCaseId.value = id;
      Object.assign(workspace.value, data);
      return true;
    } catch (reason) {
      if (version === selection) error.value = String(reason);
      return false;
    }
  }
  const refreshData = coalesce(async () => {
    const id = activeCaseId.value;
    if (!id || !workspace.value) return;
    const version = ++dataGeneration;
    try {
      const data = await invoke({ operation: 'workspace.caseData', caseId: id });
      if (id === activeCaseId.value && version === dataGeneration)
        Object.assign(workspace.value, data);
    } catch (reason) {
      if (version === dataGeneration) throw reason;
    }
  });
  const refreshCases = coalesce(async () => {
    const catalog = await invoke({ operation: 'workspace.cases' });
    if (!workspace.value) return;
    counts.value = catalog.counts;
    workspace.value.cases = catalog.cases;
    workspace.value.caseStates = catalog.caseStates;
    if (!catalog.cases.some((item) => item.id === activeCaseId.value))
      await selectCase(catalog.cases.find((item) => !item.archivedAt)?.id ?? '');
  });
  const refreshTasks = coalesce(async () => {
    const tasks = await invoke({ operation: 'tasks.list' });
    if (!workspace.value) return;
    const previous = new Map(workspace.value.tasks.map((t) => [t.id, t.state]));
    workspace.value.tasks = tasks;
    if (
      tasks.some(
        (t) =>
          t.caseId === activeCaseId.value &&
          (t.bundleId || t.collection) &&
          t.finishedAt &&
          previous.get(t.id) !== t.state,
      )
    )
      await refreshData();
    if (Object.values(workspace.value.caseStates ?? {}).some((s) => s.state === 'closing'))
      await refreshCases();
  });
  async function bootstrap() {
    const initial = await invoke({ operation: 'workspace.bootstrap' });
    if (!workspace.value)
      workspace.value = { ...initial, cases: [], evidence: [], acquisitions: [], tasks: [] };
    else Object.assign(workspace.value, initial);
  }
  async function refresh() {
    if (!workspace.value) await bootstrap();
    const prior = activeCaseId.value;
    await refreshCases();
    await Promise.all([
      refreshTasks(),
      ...(prior && prior === activeCaseId.value ? [refreshData()] : []),
    ]);
  }

  async function run<const R extends AppRequest>(
    request: R,
  ): Promise<import('@contracts').OperationResult<R> | undefined> {
    loading.value = true;
    error.value = '';
    try {
      const result = await invoke(request);
      if (request.operation === 'engines.probe') await bootstrap();
      else if (request.operation.startsWith('cases.')) await refreshCases();
      else if (
        ['evidence.addDirectory', 'evidence.addNative', 'evidence.detach'].includes(
          request.operation,
        )
      )
        await Promise.all([refreshCases(), refreshData()]);
      else if (request.operation === 'acquisition.import') await refreshData();
      else await refreshTasks();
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
    if (result) await selectCase(result.id);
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
    counts,
    refreshCases,
    refreshData,
    refreshTasks,
    bootstrap,
    selectCase,
    observeTask,
    run,
    createCase,
    openEvidence,
  };
});
