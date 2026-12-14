<script setup lang="ts">
import DirectoryStatsButton from './DirectoryStatsButton.vue';
import { computed, onScopeDispose, ref, watch } from 'vue';
import {
  ArrowLeft,
  ChevronRight,
  File,
  FileCode2,
  Folder,
  FolderPlus,
  HardDrive,
  Search,
  Ellipsis,
  ShieldCheck,
  X,
} from '@lucide/vue';
import type { EvidenceRecord, FilePage, FileRecord, TaskRecord } from '@contracts';
import { fileKindLabel } from '../../lib/evidence-display';
import { formatBytesDisplay, formatExactBytes } from '../../lib/format';
import FileModifiedTime from '../FileModifiedTime.vue';
import IosUnlockPanel from '../IosUnlockPanel.vue';
import BitlockerPanel from '../BitlockerPanel.vue';
import SelectionBar from './SelectionBar.vue';
import UiCallout from '../../ui/UiCallout.vue';
import UiDataTable from '../../ui/UiDataTable.vue';
import UiMenu from '../../ui/UiMenu.vue';
import { filePreviewDelay, nextFileRow } from './file-table-keyboard';
import { buildFileRowMenuItems, type FileRowMenuAction } from './context-menu';

const props = defineProps<{
  source?: EvidenceRecord;
  selectedEvidence: string;
  path: string;
  displayDirectory: string;
  anchoredPage: boolean;
  directoryCrumbs: { path: string; label: string }[];
  viewRevision: number;
  selectedVolume?: string;
  filter: string;
  listing: FilePage | null;
  entries: FileRecord[];
  selected: FileRecord | null;
  page: number;
  hasNext: boolean;
  tzLabel: string;
  busy: boolean;
  browseBusy: boolean;
  nativeFileBusy: boolean;
  unlockBusy: boolean;
  searchBusy: boolean;
  released: boolean;
  loading: boolean;
  error: string;
  notice: string;
  selectedFiles: ReadonlyMap<string, { name: string; directory: string }>;
  batchExportRoot: string;
  legacyManifest: boolean;
  exportTask?: TaskRecord;
  allPageSelected: boolean;
  somePageSelected: boolean;
  pageFileCount: number;
}>();

const emit = defineEmits<{
  'update:filter': [value: string];
  'update:batchExportRoot': [value: string];
  'update:legacyManifest': [value: boolean];
  parent: [];
  goToDirectory: [path: string];
  open: [item: FileRecord, targetMode?: string];
  activateRow: [item: FileRecord];
  hashEvidence: [scope: 'source-file' | 'logical-disk'];
  exportDirectory: [dirPath?: string];
  viewChanged: [volumeKey?: string];
  indexReady: [volumeKey: string];
  selectVolume: [volumeKey: string | undefined];
  selectBatchPage: [checked: boolean];
  toggleBatch: [item: FileRecord];
  clearBatch: [];
  runBatch: [exporting: boolean];
  removeBatchFile: [nodeId: string];
  prevPage: [];
  nextPage: [];
  hashFile: [item: FileRecord];
  exportFile: [item: FileRecord];
  bookmarkFile: [item: FileRecord];
  copyText: [value: string, label: string];
  addNative: [opener: HTMLElement];
  addFolder: [opener: HTMLElement];
}>();

const menuRef = ref<InstanceType<typeof UiMenu> | null>(null);
const menuTarget = ref<FileRecord | null>(null);

const menuItems = computed(() => {
  if (!menuTarget.value) return [];
  return buildFileRowMenuItems(menuTarget.value, {
    isNative: props.source?.kind === 'native',
    released: props.released,
    browseBusy: props.browseBusy,
    nativeFileBusy: props.nativeFileBusy,
    loading: props.loading,
    inBatch: props.selectedFiles.has(menuTarget.value.path),
  });
});

const cursor = ref<string>();
const pageFilter = ref<HTMLInputElement>();
const tableFocus = ref<HTMLElement>();
const isFilterZeroMatch = computed(() =>
  Boolean(
    props.selectedEvidence &&
      !props.busy &&
      props.filter.trim() &&
      (props.listing?.items.length ?? 0) > 0 &&
      !props.entries.length,
  ),
);

function clearFilterAndFocus() {
  emit('update:filter', '');
  pageFilter.value?.focus();
}

function onTableKeydown(event: KeyboardEvent) {
  if (
    event.key !== 'Backspace' ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !(event.target instanceof HTMLElement) ||
    (event.target !== tableFocus.value && event.target.tagName !== 'TR') ||
    document.querySelector('dialog:modal, :popover-open') ||
    !props.path ||
    props.browseBusy ||
    props.released
  )
    return;
  event.preventDefault();
  cancelWalk();
  tableFocus.value?.focus({ preventScroll: true });
  emit('parent');
}

watch(
  () => props.browseBusy,
  (busy) => {
    if (!busy && document.activeElement === tableFocus.value) {
      tableFocus.value
        ?.querySelector<HTMLElement>('tbody tr[tabindex="0"]')
        ?.focus({ preventScroll: true });
    }
  },
  { flush: 'post' },
);
const tabStop = computed(() => {
  const current = cursor.value ?? props.selected?.path;
  return props.entries.some(({ path }) => path === current) ? current : props.entries[0]?.path;
});
let previewTimer: ReturnType<typeof setTimeout> | undefined;
function cancelWalk() {
  clearTimeout(previewTimer);
  cursor.value = undefined;
}
watch(
  () => [
    props.listing,
    props.filter,
    props.selectedEvidence,
    props.viewRevision,
    props.selectedVolume,
    props.released,
  ],
  cancelWalk,
  { flush: 'sync' },
);
onScopeDispose(cancelWalk);

function openRow(item: FileRecord) {
  cancelWalk();
  emit('open', item);
}
function walk(event: KeyboardEvent, item: FileRecord, key: 'ArrowUp' | 'ArrowDown') {
  const row = event.currentTarget as HTMLTableRowElement;
  const index = props.entries.findIndex(({ path }) => path === item.path);
  const next = nextFileRow(index, props.entries.length, key);
  event.preventDefault();
  if (index === next || next < 0) return;
  cancelWalk();
  const target = props.entries[next]!;
  const nextRow = row.parentElement?.querySelectorAll<HTMLTableRowElement>('tr')[next];
  cursor.value = target.path;
  nextRow?.focus({ preventScroll: true });
  nextRow?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (target.kind === 'file' && target.readable) {
    previewTimer = setTimeout(() => {
      if (cursor.value === target.path && !props.browseBusy && !props.released)
        emit('open', target);
    }, filePreviewDelay);
  }
}

function openContextMenu(event: MouseEvent, item: FileRecord) {
  cancelWalk();
  menuTarget.value = item;
  void menuRef.value?.openAt(event.clientX, event.clientY, {
    source: event.currentTarget as HTMLElement | null,
    fromKeyboard: false,
  });
}

function onRowKeydown(event: KeyboardEvent, item: FileRecord) {
  if (
    event.target !== event.currentTarget ||
    event.defaultPrevented ||
    document.querySelector('dialog:modal, :popover-open')
  )
    return;
  if (!props.browseBusy && !event.altKey && !event.ctrlKey && !event.metaKey) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      walk(event, item, event.key);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      cancelWalk();
      if (item.readable) emit('activateRow', item);
      else emit('open', item);
      return;
    }
  }
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    const targetEl = event.currentTarget as HTMLElement | null;
    cancelWalk();
    const rect = targetEl?.getBoundingClientRect();
    menuTarget.value = item;
    void menuRef.value?.openAt(rect ? rect.left + 28 : 48, rect ? rect.bottom - 2 : 48, {
      source: targetEl,
      fromKeyboard: true,
    });
  }
}

function handleMenuAction(actionId: string) {
  const item = menuTarget.value;
  if (!item) return;
  const action = actionId as FileRowMenuAction;
  switch (action) {
    case 'open':
    case 'preview':
      emit('open', item);
      break;
    case 'hex':
      emit('open', item, 'hex');
      break;
    case 'props':
      emit('open', item, 'props');
      break;
    case 'export-dir':
      emit('exportDirectory', item.path);
      break;
    case 'toggle-batch':
      emit('toggleBatch', item);
      break;
    case 'hash-file':
      emit('hashFile', item);
      break;
    case 'export-file':
      emit('exportFile', item);
      break;
    case 'bookmark':
      emit('bookmarkFile', item);
      break;
    case 'copy-name':
      emit('copyText', item.name, '名称');
      break;
    case 'copy-path':
      emit('copyText', item.path, '节点 / 路径');
      break;
  }
}
</script>

<template>
  <div class="browser-content">
    <div class="browser-toolbar directory-location">
      <slot name="panes" />
      <button
        class="icon-button"
        :disabled="!path || browseBusy || released"
        @click="emit('parent')"
        aria-label="上级目录"
        title="上级目录"
      >
        <ArrowLeft :size="15" />
      </button>
      <nav class="path-breadcrumb" aria-label="目录路径">
        <Folder :size="14" aria-hidden="true" />
        <span class="path-source-name" :title="source?.name">{{ source?.name ?? '选择检材' }}</span>
        <template v-for="(crumb, index) in directoryCrumbs" :key="index">
          <ChevronRight :size="12" aria-hidden="true" />
          <span
            v-if="index === directoryCrumbs.length - 1"
            class="crumb-current"
            aria-current="location"
            :title="displayDirectory"
            >{{ crumb.label }}</span
          >
          <button
            v-else
            type="button"
            class="text-button crumb-link"
            :title="crumb.label"
            :disabled="browseBusy || released"
            @click="emit('goToDirectory', crumb.path)"
          >
            {{ crumb.label }}
          </button>
        </template>
      </nav>
      <div class="table-search">
        <Search :size="13" />
        <input
          ref="pageFilter"
          :value="filter"
          placeholder="筛选当前页"
          aria-label="筛选当前页"
          @input="emit('update:filter', ($event.target as HTMLInputElement).value)"
        />
        <button
          v-if="filter"
          type="button"
          class="search-clear"
          aria-label="清空当前页筛选"
          title="清空当前页筛选"
          @click="
            emit('update:filter', '');
            pageFilter?.focus();
          "
        >
          <X :size="14" />
        </button>
      </div>
    </div>

    <div
      v-if="source?.kind === 'native'"
      :class="['browser-toolbar', 'directory-tools', { 'is-secondary': Boolean(selected) }]"
    >
      <button
        class="button small"
        :disabled="
          nativeFileBusy || browseBusy || loading || source.sourceFingerprint?.kind !== 'file'
        "
        @click="emit('hashEvidence', 'source-file')"
      >
        源文件 SHA-256
      </button>
      <button
        class="button small"
        :disabled="browseBusy || nativeFileBusy || loading || released"
        @click="emit('exportDirectory')"
      >
        导出当前目录
      </button>
      <DirectoryStatsButton
        v-if="!released"
        :key="JSON.stringify([selectedEvidence, path, selectedVolume, viewRevision])"
        :evidence-id="selectedEvidence"
        :path="path"
        :disabled="browseBusy || loading"
      />
      <button type="button" class="button small" popovertarget="directory-extra-tools">
        <Ellipsis :size="14" />更多目录操作
      </button>
      <section
        id="directory-extra-tools"
        class="toolbar-popover directory-extra-tools"
        popover
        aria-label="更多目录操作"
      >
        <button
          class="button small"
          :disabled="
            nativeFileBusy || browseBusy || loading || source.sourceFingerprint?.kind !== 'file'
          "
          title="整个原始磁盘；加密分区保留密文"
          aria-description="计算整个原始磁盘的哈希；加密分区保留密文。"
          @click="emit('hashEvidence', 'logical-disk')"
        >
          逻辑磁盘 SHA-256
        </button>
        <div v-if="!released" class="directory-export-settings">
          <label
            ><input
              type="checkbox"
              :checked="legacyManifest"
              @change="emit('update:legacyManifest', ($event.target as HTMLInputElement).checked)"
            />
            批量与目录导出使用旧版清单（逐文件附基线）</label
          >
          <label for="directory-export-root">目录导出父目录</label>
          <input
            id="directory-export-root"
            class="input mono"
            :value="batchExportRoot"
            placeholder="可留空，导出时选择"
            @input="emit('update:batchExportRoot', ($event.target as HTMLInputElement).value)"
          />
        </div>
      </section>
      <slot v-if="!released" name="timezone" />
    </div>

    <template v-if="source?.kind === 'native' && !released">
      <IosUnlockPanel :evidence-id="selectedEvidence" :busy="busy" @changed="emit('viewChanged')" />
      <BitlockerPanel
        :key="JSON.stringify([selectedEvidence, viewRevision])"
        :evidence-id="selectedEvidence"
        :busy="busy"
        @index-ready="emit('indexReady', $event)"
        @scope="emit('selectVolume', $event)"
        @changed="emit('viewChanged', $event)"
      />
    </template>

    <div
      v-if="error || notice || unlockBusy || searchBusy || listing?.truncated"
      class="center-alerts"
    >
      <div v-if="error" class="inline-error" role="alert">{{ error }}</div>
      <UiCallout v-if="notice" tone="ok" role="status">{{ notice }}</UiCallout>
      <UiCallout v-if="unlockBusy" tone="info">
        正在解锁 iOS 备份，暂时暂停浏览；可切换检材或取消任务。
      </UiCallout>
      <UiCallout v-if="searchBusy" tone="info">
        正在刷新目录或搜索，暂时暂停浏览；可切换检材或取消任务。
      </UiCallout>
      <UiCallout v-if="listing?.truncated" tone="warn">
        引擎标记当前目录结果不完整；不能据此判断其他文件不存在。
      </UiCallout>
    </div>

    <div
      ref="tableFocus"
      class="file-table-region"
      role="region"
      aria-label="文件表"
      :tabindex="selectedEvidence && !entries.length && !browseBusy ? 0 : -1"
      @keydown="onTableKeydown"
    >
      <UiDataTable :bordered="false" wrap-class="file-table-wrap">
        <template #head>
          <tr>
            <th>
              <input
                v-if="source?.kind === 'native'"
                type="checkbox"
                aria-label="全选当前页文件"
                :checked="allPageSelected"
                :indeterminate="somePageSelected && !allPageSelected"
                :disabled="browseBusy || nativeFileBusy || loading || !pageFileCount"
                @change="emit('selectBatchPage', ($event.target as HTMLInputElement).checked)"
              />名称
            </th>
            <th style="width: 72px">类型</th>
            <th style="width: 96px" class="align-right">大小</th>
            <th style="width: 170px">
              {{ source?.kind === 'native' ? '显示修改时间' : `修改时间 (${tzLabel})` }}
            </th>
          </tr>
        </template>
        <template #body>
          <tr
            v-for="item in entries"
            :key="item.path"
            :class="{
              selected: selected?.path === item.path,
              'deleted-entry': item.deleted,
              'context-target': menuTarget?.path === item.path,
            }"
            @click="openRow(item)"
            @contextmenu.prevent="openContextMenu($event, item)"
            :aria-disabled="browseBusy"
            :aria-selected="selected?.path === item.path"
            :tabindex="!browseBusy && tabStop === item.path ? 0 : -1"
            @keydown="onRowKeydown($event, item)"
          >
            <td :aria-label="item.deleted ? item.name + ' 已删除' : item.name">
              <input
                v-if="source?.kind === 'native' && item.kind === 'file'"
                type="checkbox"
                :aria-label="'勾选 ' + item.name"
                :checked="selectedFiles.has(item.path)"
                :disabled="!item.readable || browseBusy || nativeFileBusy || loading"
                @click.stop
                @change="emit('toggleBatch', item)"
              />
              <Folder v-if="item.kind === 'directory'" :size="15" class="folder-color" />
              <FileCode2 v-else-if="/\.(json|md|ts|rs|txt)$/.test(item.name)" :size="15" />
              <File v-else :size="15" />
              <span>{{ item.name }}</span>
              <span v-if="item.deleted" class="badge error" style="margin-left: 6px">已删除</span>
            </td>
            <td>
              {{ fileKindLabel(item.kind) }}
            </td>
            <td class="num" :title="item.kind === 'file' ? formatExactBytes(item.size) : undefined">
              {{ item.kind === 'file' ? formatBytesDisplay(item.size) : '—' }}
            </td>
            <td class="mono"><FileModifiedTime :file="item" compact /></td>
          </tr>
        </template>
        <template #empty>
          <div v-if="!entries.length" class="table-empty">
            <template v-if="busy">正在读取目录…</template>
            <div v-else-if="!selectedEvidence" class="evidence-empty-canvas">
              <h2>开始登记本案检材</h2>
              <p class="muted">
                <ShieldCheck :size="14" aria-hidden="true" style="vertical-align: -2px" />
                原始检材只读保护，不复制或修改源文件；工作目录与检材目录保持隔离。
              </p>
              <div class="empty-entry-grid">
                <div class="empty-entry-card">
                  <button
                    type="button"
                    class="button primary"
                    @click="emit('addNative', $event.currentTarget as HTMLElement)"
                  >
                    <HardDrive :size="14" />打开原生检材
                  </button>
                  <small class="muted">
                    适用于磁盘镜像（E01 / RAW / VHDX）、压缩包、iOS / Android
                    备份或逻辑目录，支持全文检索、时间线、恢复与结构化解析。
                  </small>
                </div>
                <div class="empty-entry-card">
                  <button
                    type="button"
                    class="button"
                    @click="emit('addFolder', $event.currentTarget as HTMLElement)"
                  >
                    <FolderPlus :size="14" />登记文件夹
                  </button>
                  <small class="muted">
                    适用于本机普通文件夹快速只读浏览与基础预览，无需建立原生镜像会话。
                  </small>
                </div>
              </div>
            </div>
            <div v-else-if="isFilterZeroMatch" class="table-empty-actions">
              <p>
                当前页筛选「{{ filter.trim() }}」无匹配项（本页原有
                {{ listing?.items.length ?? 0 }} 项）。
              </p>
              <button type="button" class="button small" @click="clearFilterAndFocus">
                清空当前页筛选
              </button>
            </div>
            <div v-else class="table-empty-actions">
              <p>当前目录为空（物理目录无条目）。</p>
              <button
                v-if="path && !released"
                type="button"
                class="button small"
                @click="emit('parent')"
              >
                返回上级目录
              </button>
            </div>
          </div>
        </template>
      </UiDataTable>
    </div>

    <SelectionBar
      v-if="source?.kind === 'native' && !released && (selectedFiles.size || exportTask)"
      :selected-files="selectedFiles"
      :batch-export-root="batchExportRoot"
      :export-task="exportTask"
      :browse-busy="browseBusy"
      :native-file-busy="nativeFileBusy"
      :loading="loading"
      @update:batch-export-root="emit('update:batchExportRoot', $event)"
      @clear="emit('clearBatch')"
      @run-batch="emit('runBatch', $event)"
      @remove-file="emit('removeBatchFile', $event)"
    />

    <div class="table-footer">
      <span class="mono">
        <template v-if="anchoredPage">命中定位窗口 · 第 {{ page + 1 }} 页</template>
        <template v-else-if="filter.trim() && listing">
          筛选命中 {{ entries.length }} / 本页 {{ listing.items.length }} 项 · 总计
          {{ listing.total ?? '总数未知' }} 项 · 第 {{ page + 1 }} 页
        </template>
        <template v-else>
          {{ listing ? (listing.total ?? '总数未知') : '—' }} 项 · 第 {{ page + 1 }} 页
        </template>
      </span>
      <button
        v-if="listing?.engine"
        type="button"
        class="text-button table-engine-trigger"
        popovertarget="directory-engine-details"
      >
        原生引擎详情
      </button>
      <section
        v-if="listing?.engine"
        id="directory-engine-details"
        class="toolbar-popover table-engine-popover"
        popover
        aria-label="原生引擎与检材打开结果"
      >
        <pre class="mono">{{ JSON.stringify(listing.engine, null, 2) }}</pre>
      </section>
      <div class="table-footer-actions">
        <slot name="analysis" />
        <button
          v-if="anchoredPage"
          class="button small"
          :disabled="browseBusy"
          @click="emit('goToDirectory', path)"
        >
          目录首页
        </button>
        <button class="button small" :disabled="!page || browseBusy" @click="emit('prevPage')">
          上一页
        </button>
        <button class="button small" :disabled="!hasNext || browseBusy" @click="emit('nextPage')">
          下一页
        </button>
      </div>
    </div>

    <UiMenu
      ref="menuRef"
      :items="menuItems"
      :aria-label="menuTarget ? `${menuTarget.name} 操作菜单` : '文件操作菜单'"
      @select="handleMenuAction"
      @close="menuTarget = null"
    />
  </div>
</template>
