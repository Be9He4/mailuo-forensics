<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronDown, Folder, FolderPlus, HardDrive, Plus, Smartphone } from '@lucide/vue';
import type { EvidenceRecord } from '../../../../../packages/contracts/src/index';
import UiDisclosure from '../../ui/UiDisclosure.vue';
import UiMenu from '../../ui/UiMenu.vue';
import UiStatus from '../../ui/UiStatus.vue';
import {
  buildDetachedEvidenceMenuItems,
  buildEvidenceMenuItems,
  type DetachedEvidenceMenuAction,
  type EvidenceMenuAction,
} from './context-menu';

const props = defineProps<{
  evidence: EvidenceRecord[];
  detachedEvidence: EvidenceRecord[];
  selectedEvidence: string;
  source?: EvidenceRecord;
  detachTarget: string;
  busy: boolean;
  released: boolean;
  busyEvidenceIds: ReadonlySet<string>;
  loading: boolean;
}>();

const emit = defineEmits<{
  select: [id: string];
  addNative: [opener: HTMLElement];
  addFolder: [opener: HTMLElement];
  physicalDisks: [opener: HTMLElement];
  mounts: [opener: HTMLElement];
  closeNative: [id?: string];
  reopenNative: [id?: string];
  hashEvidence: [scope: 'source-file' | 'logical-disk', id: string];
  openTimeline: [id: string];
  openRecovery: [id: string];
  copyPath: [path: string];
  setDetachTarget: [id: string];
  confirmDetach: [];
  restoreEvidence: [entry: EvidenceRecord];
}>();

const addTrigger = ref<HTMLButtonElement>();
const addOptions = ref<HTMLElement>();
function chooseEvidence(native: boolean) {
  addOptions.value?.hidePopover();
  if (!addTrigger.value) return;
  if (native) emit('addNative', addTrigger.value);
  else emit('addFolder', addTrigger.value);
}

function evidenceIcon(item: EvidenceRecord) {
  if (item.kind === 'directory') return Folder;
  if (item.sourceFingerprint?.kind !== 'directory') return HardDrive;
  const path = item.sourcePath.replaceAll('\\', '/').replace(/\/+$/, '');
  return /(?:^|\/)MobileSync\/Backup(?:\/|$)/i.test(path) ||
    /\/(?:[a-f\d]{40}|[a-f\d]{8}-[a-f\d]{16})$/i.test(path)
    ? Smartphone
    : Folder;
}

const menuRef = ref<InstanceType<typeof UiMenu> | null>(null);
const menuTarget = ref<
  { kind: 'active'; item: EvidenceRecord } | { kind: 'detached'; item: EvidenceRecord } | null
>(null);

const menuItems = computed(() => {
  if (!menuTarget.value) return [];
  if (menuTarget.value.kind === 'detached') {
    return buildDetachedEvidenceMenuItems({ loading: props.loading });
  }
  const item = menuTarget.value.item;
  return buildEvidenceMenuItems(item, {
    selectedEvidence: props.selectedEvidence,
    released: props.released,
    busy: props.busy && item.id === props.selectedEvidence,
    nativeBusy: props.busyEvidenceIds.has(item.id),
    loading: props.loading,
  });
});

function openActiveMenu(event: MouseEvent, item: EvidenceRecord) {
  menuTarget.value = { kind: 'active', item };
  void menuRef.value?.openAt(event.clientX, event.clientY, {
    source: (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('.tree-item'),
    fromKeyboard: false,
  });
}

function openDetachedMenu(event: MouseEvent, item: EvidenceRecord) {
  menuTarget.value = { kind: 'detached', item };
  void menuRef.value?.openAt(event.clientX, event.clientY, {
    source: event.currentTarget as HTMLElement | null,
    fromKeyboard: false,
  });
}

function onTreeKeydown(event: KeyboardEvent, item: EvidenceRecord) {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    const targetEl = event.currentTarget as HTMLElement | null;
    const rect = targetEl?.getBoundingClientRect();
    menuTarget.value = { kind: 'active', item };
    void menuRef.value?.openAt(rect ? rect.left + 20 : 20, rect ? rect.bottom - 2 : 20, {
      source: targetEl,
      fromKeyboard: true,
    });
  }
}

function handleMenuAction(actionId: string) {
  const target = menuTarget.value;
  if (!target) return;
  if (target.kind === 'detached') {
    const action = actionId as DetachedEvidenceMenuAction;
    if (action === 'restore') emit('restoreEvidence', target.item);
    else if (action === 'copy-path') emit('copyPath', target.item.sourcePath);
    return;
  }

  const item = target.item;
  const action = actionId as EvidenceMenuAction;
  switch (action) {
    case 'select':
      emit('select', item.id);
      break;
    case 'reopen':
      emit('reopenNative', item.id);
      break;
    case 'close':
      emit('closeNative', item.id);
      break;
    case 'hash-source':
      emit('hashEvidence', 'source-file', item.id);
      break;
    case 'hash-logical':
      emit('hashEvidence', 'logical-disk', item.id);
      break;
    case 'open-timeline':
      emit('openTimeline', item.id);
      break;
    case 'open-recovery':
      emit('openRecovery', item.id);
      break;
    case 'copy-path':
      emit('copyPath', item.sourcePath);
      break;
    case 'detach':
      if (item.id !== props.selectedEvidence) emit('select', item.id);
      emit('setDetachTarget', item.id);
      break;
  }
}
</script>

<template>
  <aside class="browser-sidebar">
    <div class="sidebar-section-head">
      <strong>案件检材</strong>
      <span>{{ evidence.length }}</span>
      <button
        ref="addTrigger"
        type="button"
        class="button small sidebar-add-actions"
        popovertarget="add-evidence-options"
      >
        <Plus :size="14" />添加检材<ChevronDown :size="12" />
      </button>
      <div
        ref="addOptions"
        id="add-evidence-options"
        class="toolbar-popover evidence-add-popover"
        popover
        aria-label="添加检材"
      >
        <div class="add-option-item">
          <button type="button" class="button small" @click="chooseEvidence(true)">
            <HardDrive :size="14" />打开原生检材
          </button>
          <small class="muted">镜像、备份或逻辑目录（支持检索／时间线／恢复）</small>
        </div>
        <div class="add-option-item">
          <button type="button" class="button small" @click="chooseEvidence(false)">
            <FolderPlus :size="14" />登记文件夹
          </button>
          <small class="muted">本机普通文件夹快速只读浏览</small>
        </div>
        <div class="add-option-item">
          <button
            type="button"
            class="button small"
            @click="
              addOptions?.hidePopover();
              addTrigger && emit('physicalDisks', addTrigger);
            "
          >
            <HardDrive :size="14" />物理磁盘枚举
          </button>
          <small class="muted">按需查看本机物理盘只读清单（Windows）</small>
        </div>
      </div>
    </div>

    <div class="sidebar-list">
      <div
        v-for="item in evidence"
        :key="item.id"
        :class="[
          'tree-item-row',
          {
            active: selectedEvidence === item.id,
            'context-target': menuTarget?.kind === 'active' && menuTarget.item.id === item.id,
          },
        ]"
        @contextmenu.prevent="openActiveMenu($event, item)"
      >
        <button
          :class="['tree-item', { active: selectedEvidence === item.id }]"
          :aria-label="item.name"
          :title="item.sourcePath"
          @click="emit('select', item.id)"
          @keydown="onTreeKeydown($event, item)"
        >
          <component :is="evidenceIcon(item)" :size="15" aria-hidden="true" />
          <span class="tree-item-name">{{ item.name }}</span>
        </button>
        <span class="tree-item-kind">{{ item.kind === 'native' ? '原生' : '目录' }}</span>
      </div>
      <p v-if="!evidence.length" class="muted" style="padding: 8px 6px">
        尚未登记检材。通过「添加检材」打开原生检材或登记文件夹。
      </p>
    </div>

    <div v-if="source" class="source-note">
      <div class="source-note-label">源位置</div>
      <p class="mono" :title="source.sourcePath">{{ source.sourcePath }}</p>
      <div class="source-note-badges">
        <UiStatus tone="ok">只读保护</UiStatus>
        <span class="badge">{{ source.kind === 'native' ? 'LovelyCarve' : 'Node.js' }}</span>
      </div>
      <button
        v-if="source.kind === 'native'"
        type="button"
        class="button small"
        :disabled="released || busy || loading || busyEvidenceIds.has(source.id)"
        @click="emit('mounts', $event.currentTarget as HTMLElement)"
      >
        只读挂载与共享
      </button>
      <p v-if="source.sourceFingerprint?.origin === 'legacy'" class="muted">
        首次建立指纹，历史一致性未验证
      </p>
      <div class="source-note-actions">
        <template v-if="source.kind === 'native'">
          <button class="button small" :disabled="busy" @click="emit('closeNative')">
            释放会话
          </button>
          <button class="button small" :disabled="busy" @click="emit('reopenNative')">
            重新打开
          </button>
        </template>
        <template v-if="detachTarget === source.id">
          <span class="muted" style="width: 100%">
            移除「{{ source.name }}」的活动登记，原文件和历史记录保留。
          </span>
          <button class="button small danger" :disabled="loading" @click="emit('confirmDetach')">
            确认移除登记
          </button>
          <button class="button small" :disabled="loading" @click="emit('setDetachTarget', '')">
            取消
          </button>
        </template>
        <button
          v-else
          class="button small"
          :disabled="loading"
          @click="emit('setDetachTarget', source.id)"
        >
          移除检材登记
        </button>
      </div>
    </div>

    <div v-if="detachedEvidence.length" class="sidebar-detached">
      <UiDisclosure :title="`已移除登记（${detachedEvidence.length}）`">
        <div
          v-for="entry in detachedEvidence"
          :key="entry.id"
          :class="[
            'detached-row',
            {
              'context-target': menuTarget?.kind === 'detached' && menuTarget.item.id === entry.id,
            },
          ]"
          @contextmenu.prevent="openDetachedMenu($event, entry)"
        >
          <strong>{{ entry.name }}</strong>
          <p class="mono muted">{{ entry.sourcePath }}</p>
          <button class="button small" :disabled="loading" @click="emit('restoreEvidence', entry)">
            恢复原登记
          </button>
        </div>
      </UiDisclosure>
    </div>

    <UiMenu
      ref="menuRef"
      :items="menuItems"
      :aria-label="menuTarget ? `${menuTarget.item.name} 检材菜单` : '检材操作菜单'"
      @select="handleMenuAction"
      @close="menuTarget = null"
    />
  </aside>
</template>

<style scoped>
.detached-row {
  padding: 6px 4px;
  border-top: 1px solid var(--line-soft);
  border-radius: var(--radius-sm);
}
.detached-row strong {
  font-size: var(--fs-sm);
  display: block;
}
.detached-row p {
  font-size: var(--fs-xs);
  margin: 2px 0 6px;
  overflow-wrap: anywhere;
}
</style>
