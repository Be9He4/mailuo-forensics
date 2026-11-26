import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type {
  BrowseLocation,
  CaseBookmark,
  EvidenceRecord,
  FilePage,
  FileRecord,
  Preview,
  SearchLocation,
  TimezoneScope,
  TimezoneState,
} from '@contracts';
import { directoryTrail, type DirectoryAncestor } from '../../lib/evidence-display';
import { bridge, invoke } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import { useBatchSelection } from '../useBatchSelection';
import type { DockTab } from './dock-views';
import { inspectorViewFor, structuredMode } from './inspector-views';

export function useEvidenceWorkspace() {
  const store = useWorkspace();
  const selectedEvidence = ref('');
  const detachTarget = ref('');
  const dockTab = ref<DockTab>('search');
  const dockOpen = ref(true);

  const released = ref(false);
  const viewRevision = ref(0);
  const selectedVolume = ref<string>();
  const timezone = ref<TimezoneState | null>(null);
  const timezoneBusy = ref(false);
  const timezoneReading = ref(false);
  const timezoneError = ref('');
  let timezoneEpoch = 0;

  const path = ref('');
  const page = ref(0);
  const listing = ref<FilePage | null>(null);
  const opened = ref<unknown>();
  const selected = ref<FileRecord | null>(null);
  const preview = ref<Preview | null>(null);
  const match = ref<{ offset: string; length: string } | null>(null);
  const searchEncoding = ref<'UTF-8' | 'UTF-16LE' | null>(null);

  const filter = ref('');
  const mode = ref('text');
  const ancestors = ref<DirectoryAncestor[]>([]);
  const cursors = ref<(string | null)[]>([null]);
  const busy = ref(false);
  const error = ref('');
  const notice = ref('');
  const exportPath = ref('');
  const batchExportRoot = ref('');
  const exportTask = computed(() =>
    store.workspace?.tasks.find(
      (task) =>
        task.evidenceId === selectedEvidence.value &&
        (task.journalKind === 'batch-export' || task.journalKind === 'directory-export') &&
        (task.state === 'running' || task.state === 'cancelling'),
    ),
  );

  let generation = 0;
  let previewGeneration = 0;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function flashNotice(message: string) {
    notice.value = message;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice.value = '';
    }, 3200);
  }

  const source = computed(() => store.evidence.find((item) => item.id === selectedEvidence.value));
  const entries = computed(
    () =>
      listing.value?.items.filter((item) =>
        item.name.toLowerCase().includes(filter.value.toLowerCase()),
      ) ?? [],
  );
  const busyEvidenceIds = computed(() => {
    const ids = new Set<string>();
    for (const task of store.workspace?.tasks ?? []) {
      if (task.evidenceId && (task.state === 'running' || task.state === 'cancelling')) {
        ids.add(task.evidenceId);
      }
    }
    return ids;
  });
  const nativeFileBusy = computed(() => busyEvidenceIds.value.has(selectedEvidence.value));
  const searchBusy = computed(
    () =>
      store.workspace?.tasks.some(
        (task) =>
          task.evidenceId === selectedEvidence.value &&
          task.searchId &&
          ['running', 'cancelling'].includes(task.state),
      ) ?? false,
  );
  const unlockBusy = computed(
    () =>
      store.workspace?.tasks.some(
        (task) =>
          task.evidenceId === selectedEvidence.value &&
          task.unlock &&
          ['running', 'cancelling'].includes(task.state),
      ) ?? false,
  );
  const browseBusy = computed(
    () => busy.value || searchBusy.value || unlockBusy.value || timezoneBusy.value,
  );

  const { selectedFiles, selectionEpoch, clearBatchSelection, addSearchFile } = useBatchSelection(
    () => [store.activeCaseId, selectedEvidence.value, selectedVolume.value, viewRevision.value],
  );
  const selectedNodeIds = computed(() => new Set(selectedFiles.value.keys()));
  const displayDirectory = computed(() =>
    source.value?.kind === 'native'
      ? '/' + ancestors.value.map((item) => item.name).join('/')
      : path.value || '/',
  );
  const directoryCrumbs = computed(() => directoryTrail(path.value, ancestors.value));
  const pageFiles = computed(() =>
    entries.value.filter((item) => item.kind === 'file' && item.readable),
  );
  const allPageSelected = computed(
    () =>
      pageFiles.value.length > 0 &&
      pageFiles.value.every((item) => selectedFiles.value.has(item.path)),
  );
  const somePageSelected = computed(() =>
    pageFiles.value.some((item) => selectedFiles.value.has(item.path)),
  );
  const hasNext = computed(() =>
    Boolean(
      listing.value &&
        ('nextCursor' in listing.value
          ? Boolean(listing.value.nextCursor)
          : (page.value + 1) * 100 < (listing.value.total ?? 0)),
    ),
  );
  const hex = computed(() => {
    if (!preview.value) return '';
    return (
      preview.value.hex
        .match(/.{1,32}/g)
        ?.map(
          (line, i) =>
            `${(BigInt(preview.value!.offset) + BigInt(i * 16)).toString(16).padStart(8, '0')}  ${line.match(/.{2}/g)?.join(' ')}`,
        )
        .join('\n') ?? ''
    );
  });

  async function detachEvidence() {
    const evidenceId = detachTarget.value;
    if (!evidenceId || !store.evidence.some((entry) => entry.id === evidenceId)) return;
    const caseId = store.activeCaseId;
    const result = await store.run<EvidenceRecord>({
      operation: 'evidence.detach',
      caseId,
      evidenceId,
    });
    if (result && caseId === store.activeCaseId) {
      detachTarget.value = '';
      if (selectedEvidence.value === evidenceId)
        selectedEvidence.value = store.evidence[0]?.id ?? '';
    }
  }

  async function restoreEvidence(entry: EvidenceRecord) {
    if (entry.caseId !== store.activeCaseId) return;
    const restored = await store.run<EvidenceRecord>({
      operation: entry.kind === 'native' ? 'evidence.addNative' : 'evidence.addDirectory',
      caseId: entry.caseId,
      path: entry.sourcePath,
    });
    if (restored && restored.caseId === store.activeCaseId) selectedEvidence.value = restored.id;
  }

  function viewChanged(volumeKey?: string) {
    selectedVolume.value = volumeKey;
    viewRevision.value++;
    searchPrepared();
  }
  function indexReady(volumeKey: string) {
    if (released.value || selectedVolume.value !== volumeKey) return;
    clearBatchSelection();
    page.value = 0;
    cursors.value = [null];
    void load();
  }
  function located(value: SearchLocation) {
    generation++;
    selected.value = value.node;
    preview.value = value.preview;
    match.value = { offset: value.matchOffset, length: value.matchLength };
    searchEncoding.value = value.encoding ?? null;
    mode.value = 'hex';
  }
  function timelineLocated(node: FileRecord, value?: Preview) {
    if (node.kind === 'directory') {
      void open(node);
      return;
    }
    generation++;
    selected.value = node;
    preview.value = value ?? null;
    match.value = null;
    searchEncoding.value = null;
    mode.value = 'hex';
    void nextTick(() =>
      document.querySelector('.preview-panel')?.scrollIntoView({ block: 'nearest' }),
    );
  }
  async function flatLocated(value: BrowseLocation, frame?: string, file?: FileRecord) {
    if (browseBusy.value || released.value) return;
    const frames = value.frames.filter(
      (node) => node.kind === 'dir' && node.id !== 'root' && node.id !== selectedVolume.value,
    );
    const target = frame ?? (value.fileId ? frames.at(-1)?.id : value.nodeId);
    const index = frames.findIndex((node) => node.id === target);
    path.value = !target || target === 'root' || target === selectedVolume.value ? '' : target;
    ancestors.value =
      path.value && index >= 0
        ? frames
            .slice(0, index + 1)
            .map((node, i) => ({ path: frames[i - 1]?.id ?? '', name: node.name }))
        : [];
    page.value = 0;
    cursors.value = [null];
    const pending = load();
    const current = generation;
    await pending;
    if (file && current === generation && !error.value) await open(file, 'props');
  }
  function searchPrepared() {
    resetTimezone();
    clearBatchSelection();
    path.value = '';
    page.value = 0;
    ancestors.value = [];
    cursors.value = [null];
    void load();
  }

  async function hashEvidence(scope: 'source-file' | 'logical-disk', evidenceId?: string) {
    const id = evidenceId ?? selectedEvidence.value;
    if (!id) return;
    await store.run({ operation: 'evidence.hash', evidenceId: id, scope });
  }

  async function exportDirectory(dirPath?: string) {
    const id = selectedEvidence.value;
    const current = generation;
    const directory = dirPath ?? path.value;
    const destinationRoot = batchExportRoot.value || (await bridge.chooseDirectory());
    if (!destinationRoot || current !== generation || id !== selectedEvidence.value) return;
    batchExportRoot.value = destinationRoot;
    await store.run({
      operation: 'files.exportDirectory',
      evidenceId: id,
      path: directory,
      destinationRoot,
    });
  }

  async function hashFile(item: FileRecord) {
    if (!selectedEvidence.value) return;
    await store.run({
      operation: 'files.hash',
      evidenceId: selectedEvidence.value,
      path: item.path,
    });
  }

  async function exportFile(target?: FileRecord, pathOverride?: string) {
    const file = target ?? selected.value;
    const id = selectedEvidence.value;
    if (!file || !id) return;
    const current = generation;
    const reusePath = !target || file.path === selected.value?.path;
    try {
      const destination =
        (pathOverride ?? (reusePath ? exportPath.value : '')) ||
        (await bridge.chooseExportFile(file.name));
      if (!destination || current !== generation || id !== selectedEvidence.value) return;
      if (reusePath) exportPath.value = destination;
      await store.run({
        operation: 'files.export',
        evidenceId: id,
        path: file.path,
        destination,
      });
    } catch (reason) {
      if (current === generation && id === selectedEvidence.value) error.value = String(reason);
    }
  }

  async function bookmarkFile(item: FileRecord) {
    const caseId = store.activeCaseId;
    const evidenceId = selectedEvidence.value;
    if (!caseId || !evidenceId) return;
    error.value = '';
    try {
      await invoke<CaseBookmark>({
        operation: 'bookmarks.save',
        caseId,
        evidenceId,
        target: { kind: 'file', nodeId: item.path },
        note: '',
      });
      if (caseId === store.activeCaseId && evidenceId === selectedEvidence.value) {
        flashNotice(`已将「${item.name}」添加到案件书签，可在案件概览查看或编辑备注。`);
      }
    } catch (reason) {
      if (caseId === store.activeCaseId && evidenceId === selectedEvidence.value) {
        error.value = reason instanceof Error ? reason.message : String(reason);
      }
    }
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      flashNotice(`已复制${label}`);
    } catch (reason) {
      error.value = String(reason);
    }
  }

  function removeBatchFile(nodeId: string) {
    const next = new Map(selectedFiles.value);
    next.delete(nodeId);
    selectedFiles.value = next;
  }
  function toggleBatch(item: FileRecord) {
    if (item.kind !== 'file' || !item.readable || nativeFileBusy.value || browseBusy.value) return;
    if (selectedFiles.value.has(item.path)) {
      removeBatchFile(item.path);
      return;
    }
    const next = new Map(selectedFiles.value);
    next.set(item.path, { name: item.name, directory: displayDirectory.value });
    selectedFiles.value = next;
  }
  function selectBatchPage(checked: boolean) {
    const next = new Map(selectedFiles.value);
    for (const item of pageFiles.value) {
      if (checked) next.set(item.path, { name: item.name, directory: displayDirectory.value });
      else next.delete(item.path);
    }
    selectedFiles.value = next;
  }
  async function runBatch(exporting = false) {
    const evidenceId = selectedEvidence.value;
    const current = generation;
    const selection = selectedFiles.value;
    const paths = [...selection.keys()];
    if (!paths.length) return;
    const destinationRoot = exporting
      ? batchExportRoot.value || (await bridge.chooseDirectory())
      : undefined;
    if (
      current !== generation ||
      evidenceId !== selectedEvidence.value ||
      selection !== selectedFiles.value ||
      (exporting && !destinationRoot)
    )
      return;
    if (destinationRoot) batchExportRoot.value = destinationRoot;
    await store.run(
      exporting
        ? { operation: 'files.batchExport', evidenceId, paths, destinationRoot: destinationRoot! }
        : { operation: 'files.batchHash', evidenceId, paths },
    );
  }

  function resetTimezone() {
    timezoneEpoch++;
    timezone.value = null;
    timezoneError.value = '';
    timezoneBusy.value = false;
    timezoneReading.value = false;
  }
  watch([() => store.activeCaseId, selectedEvidence, released, selectedVolume], resetTimezone, {
    flush: 'sync',
  });

  // Directory/page loading clears the rows, not the opened image inventory.
  watch(
    [() => store.activeCaseId, selectedEvidence, released, selectedVolume, viewRevision],
    () => {
      opened.value = undefined;
    },
    { flush: 'sync' },
  );
  watch(
    listing,
    (value) => {
      if (value) opened.value = value.engine?.opened;
    },
    { flush: 'sync' },
  );

  function timezoneView() {
    return source.value?.kind === 'native' && !released.value
      ? { evidenceId: source.value.id, epoch: timezoneEpoch }
      : null;
  }

  async function readTimezone() {
    const view = timezoneView();
    if (!view || timezoneBusy.value || timezoneReading.value) return;
    timezoneReading.value = true;
    timezoneError.value = '';
    try {
      const result = await invoke<TimezoneState>({
        operation: 'timezones.get',
        evidenceId: view.evidenceId,
      });
      if (view.epoch === timezoneEpoch) timezone.value = result;
    } catch (reason) {
      if (view.epoch === timezoneEpoch) timezoneError.value = String(reason);
    } finally {
      if (view.epoch === timezoneEpoch) timezoneReading.value = false;
    }
  }

  function listDirectory(evidenceId: string) {
    return invoke<FilePage>({
      operation: 'files.list',
      evidenceId,
      path: path.value,
      page: page.value,
      pageSize: 100,
      cursor: cursors.value[page.value] ?? null,
    });
  }

  async function saveTimezone(zone: string, scope: TimezoneScope) {
    const view = timezoneView();
    if (!view || browseBusy.value || nativeFileBusy.value || timezoneReading.value) return;
    const { evidenceId, epoch } = view;
    timezoneBusy.value = true;
    timezoneError.value = '';
    let saved = false;
    try {
      await invoke({ operation: 'timezones.set', evidenceId, zone, scope });
      if (epoch !== timezoneEpoch) return;
      saved = true;
      const current = generation;
      const selectedPath = selected.value?.kind === 'file' ? selected.value.path : undefined;
      const [state, result, file] = await Promise.all([
        invoke<TimezoneState>({ operation: 'timezones.get', evidenceId }),
        listDirectory(evidenceId),
        selectedPath
          ? invoke<FileRecord>({ operation: 'files.get', evidenceId, path: selectedPath })
          : null,
      ]);
      if (epoch !== timezoneEpoch) return;
      timezone.value = state;
      if (generation === current) {
        listing.value = result;
        cursors.value[page.value + 1] = result.nextCursor ?? null;
        if (file && selected.value?.path === selectedPath) selected.value = file;
      }
    } catch (reason) {
      if (epoch === timezoneEpoch)
        timezoneError.value = saved ? `已保存时区，但未能刷新显示：${reason}` : String(reason);
    } finally {
      if (epoch === timezoneEpoch) timezoneBusy.value = false;
    }
  }

  async function openTimezoneCase() {
    const view = timezoneView();
    if (!view || browseBusy.value || nativeFileBusy.value || timezoneReading.value) return;
    timezoneBusy.value = true;
    timezoneError.value = '';
    try {
      await invoke({
        operation: 'cases.nativeOpen',
        caseId: store.activeCaseId,
        evidenceId: view.evidenceId,
      });
      if (view.epoch !== timezoneEpoch) return;
      viewChanged(selectedVolume.value);
    } catch (reason) {
      if (view.epoch === timezoneEpoch) timezoneError.value = String(reason);
    } finally {
      if (view.epoch === timezoneEpoch) timezoneBusy.value = false;
    }
  }

  async function load() {
    match.value = null;
    searchEncoding.value = null;
    const current = ++generation;
    selected.value = null;
    preview.value = null;
    listing.value = null;
    error.value = '';
    if (!selectedEvidence.value) {
      listing.value = null;
      return;
    }
    busy.value = true;
    try {
      const result = await listDirectory(selectedEvidence.value);
      if (current === generation) {
        listing.value = result;
        cursors.value[page.value + 1] = result.nextCursor ?? null;
        if (!timezone.value) void readTimezone();
        if (source.value?.kind === 'native' && !source.value.sourceFingerprint)
          await store.refresh();
      }
    } catch (reason) {
      if (current === generation) {
        error.value = String(reason);
        listing.value = null;
      }
    } finally {
      if (current === generation) busy.value = false;
    }
  }

  async function readInitialPreview(autoBinary = false) {
    const item = selected.value;
    if (!item || released.value) return;
    const current = generation;
    const ticket = ++previewGeneration;
    const volume = selectedVolume.value;
    const evidenceId = selectedEvidence.value;
    const caseId = store.activeCaseId;
    const isCurrent = () =>
      ticket === previewGeneration &&
      current === generation &&
      evidenceId === selectedEvidence.value &&
      caseId === store.activeCaseId &&
      volume === selectedVolume.value &&
      !released.value;
    try {
      const result = await invoke<Preview>({
        operation: 'files.preview',
        evidenceId,
        path: item.path,
        offset: '0',
        length: 16384,
      });
      if (!isCurrent()) return;
      preview.value = result;
      if (autoBinary && (mode.value === 'text' || mode.value === 'hex'))
        mode.value = result.binary ? 'hex' : 'text';
    } catch (reason) {
      if (isCurrent()) error.value = String(reason);
    }
  }

  function selectMode(value: string) {
    if (mode.value === value) return;
    previewGeneration++;
    mode.value = value;
    if (!preview.value && ['text', 'hex', 'props'].includes(value)) void readInitialPreview();
  }

  async function open(item: FileRecord, targetMode?: string) {
    if (browseBusy.value || released.value) return;
    if (!item.readable) {
      error.value = '此对象不可读取，符号链接不会跟随';
      return;
    }
    if (item.kind === 'directory') {
      ancestors.value.push({ path: path.value, name: item.name });
      path.value = item.path;
      page.value = 0;
      cursors.value = [null];
      await load();
      return;
    }
    error.value = '';
    if (selected.value?.path === item.path && !match.value && preview.value) {
      if (targetMode) selectMode(targetMode);
      return;
    }
    match.value = null;
    searchEncoding.value = null;
    selected.value = item;
    preview.value = null;
    exportPath.value = '';
    generation++;
    if (targetMode) mode.value = targetMode;
    else if (inspectorViewFor(mode.value) === 'structure')
      mode.value = structuredMode(item.name) ?? mode.value;
    await readInitialPreview(!targetMode);
  }

  function goToDirectory(target: string) {
    if (browseBusy.value || released.value || path.value === target) return;
    const depth = directoryCrumbs.value.findIndex((crumb) => crumb.path === target);
    if (depth < 0) return;
    path.value = target;
    ancestors.value = ancestors.value.slice(0, depth);
    page.value = 0;
    cursors.value = [null];
    void load();
  }

  function parent() {
    if (path.value) goToDirectory(ancestors.value.at(-1)?.path ?? '');
  }

  function prevPage() {
    page.value--;
    void load();
  }

  function nextPage() {
    page.value++;
    void load();
  }

  async function onEvidenceAdded(record: EvidenceRecord) {
    if (selectedEvidence.value === record.id) {
      await load();
      return;
    }
    selectedEvidence.value = record.id;
  }

  async function closeNative(targetId?: string) {
    const id = targetId ?? selectedEvidence.value;
    if (!id) return;
    if (id !== selectedEvidence.value) {
      try {
        await invoke({ operation: 'evidence.closeNative', evidenceId: id });
        flashNotice('已释放目标检材的原生会话');
      } catch (reason) {
        error.value = String(reason);
      }
      return;
    }
    clearBatchSelection();
    const current = ++generation;
    released.value = true;
    selectedVolume.value = undefined;
    busy.value = true;
    error.value = '';
    listing.value = null;
    selected.value = null;
    preview.value = null;
    try {
      await invoke({ operation: 'evidence.closeNative', evidenceId: id });
      if (current !== generation || selectedEvidence.value !== id) return;
      path.value = '';
      page.value = 0;
      ancestors.value = [];
      cursors.value = [null];
      listing.value = null;
      selected.value = null;
      preview.value = null;
      error.value = '原生会话已释放，点击重新打开恢复浏览；检材登记保留。';
    } catch (reason) {
      if (current === generation && selectedEvidence.value === id) error.value = String(reason);
    } finally {
      if (current === generation && selectedEvidence.value === id) busy.value = false;
    }
  }

  async function reopenNative(targetId?: string) {
    const id = targetId ?? selectedEvidence.value;
    if (!id) return;
    if (id !== selectedEvidence.value) {
      try {
        await invoke({ operation: 'evidence.closeNative', evidenceId: id });
        selectedEvidence.value = id;
      } catch (reason) {
        error.value = String(reason);
      }
      return;
    }
    clearBatchSelection();
    const current = ++generation;
    released.value = true;
    selectedVolume.value = undefined;
    path.value = '';
    page.value = 0;
    ancestors.value = [];
    cursors.value = [null];
    selected.value = null;
    preview.value = null;
    listing.value = null;
    error.value = '';
    busy.value = true;
    try {
      await invoke({ operation: 'evidence.closeNative', evidenceId: id });
      if (current !== generation || selectedEvidence.value !== id) return;
      released.value = false;
      await load();
    } catch (reason) {
      if (current === generation) error.value = String(reason);
    } finally {
      if (current === generation) busy.value = false;
    }
  }

  async function openTimelineFor(id: string) {
    if (id !== selectedEvidence.value) {
      selectedEvidence.value = id;
      await nextTick();
      if (selectedEvidence.value !== id) return;
    }
    dockOpen.value = true;
    dockTab.value = 'timeline';
  }

  async function openRecoveryFor(id: string) {
    if (id !== selectedEvidence.value) {
      selectedEvidence.value = id;
      await nextTick();
      if (selectedEvidence.value !== id) return;
    }
    dockOpen.value = true;
    dockTab.value = 'recovery';
  }

  function onBcpToggled(openState: boolean) {
    if (openState) {
      dockOpen.value = true;
      dockTab.value = 'bcp';
    } else if (dockTab.value === 'bcp') {
      dockTab.value = 'search';
    }
  }

  watch(
    () => store.activeCaseId,
    () => {
      detachTarget.value = '';
      dockTab.value = 'search';
      selectedEvidence.value = store.evidence[0]?.id ?? '';
      path.value = '';
      page.value = 0;
      ancestors.value = [];
      cursors.value = [null];
      void load();
    },
  );
  watch(
    () => store.selectedEvidenceId,
    (id) => {
      if (id && store.evidence.some((e) => e.id === id)) selectedEvidence.value = id;
    },
  );
  watch(
    () => store.quickSearch?.nonce,
    () => {
      if (store.quickSearch?.query) {
        dockOpen.value = true;
        dockTab.value = 'search';
      }
    },
  );
  watch(selectedEvidence, () => {
    store.selectedEvidenceId = selectedEvidence.value;
    selectedVolume.value = undefined;
    released.value = false;
    if (dockTab.value !== 'timeline' && dockTab.value !== 'recovery') dockTab.value = 'search';
    mode.value = 'text';
    exportPath.value = '';
    notice.value = '';
    path.value = '';
    page.value = 0;
    ancestors.value = [];
    cursors.value = [null];
    const landing = store.bookmarkLocation;
    store.bookmarkLocation = undefined;
    const request = load();
    const current = generation;
    void request.then(async () => {
      if (
        !landing ||
        current !== generation ||
        landing.caseId !== store.activeCaseId ||
        landing.evidenceId !== selectedEvidence.value
      )
        return;
      selected.value = landing.node;
      preview.value = landing.preview;
      mode.value = landing.preview.binary ? 'hex' : 'text';
      await nextTick();
      if (current === generation)
        document.querySelector('.preview-panel')?.scrollIntoView({ block: 'nearest' });
    });
  });

  onMounted(() => {
    const landing = store.bookmarkLocation;
    selectedEvidence.value =
      landing?.caseId === store.activeCaseId &&
      store.evidence.some(({ id }) => id === landing.evidenceId)
        ? landing.evidenceId
        : store.selectedEvidenceId &&
            store.evidence.some(({ id }) => id === store.selectedEvidenceId)
          ? store.selectedEvidenceId
          : (store.evidence[0]?.id ?? '');
  });

  onBeforeUnmount(() => {
    clearTimeout(noticeTimer);
    timezoneEpoch++;
    generation++;
    selectionEpoch.value++;
  });

  return {
    store,
    selectedEvidence,
    detachTarget,
    dockTab,
    dockOpen,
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
    opened,
    selected,
    preview,
    match,
    searchEncoding,
    filter,
    mode,
    selectMode,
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
    directoryCrumbs,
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
    openTimelineFor,
    openRecoveryFor,
    onBcpToggled,
  };
}
