<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { EvidenceRecord } from '@contracts';
import { tabPanel } from '../../ui/tab-panel';
import UiTabs from '../../ui/UiTabs.vue';
import RaidCryptoSection from './RaidCryptoSection.vue';

const props = defineProps<{
  source: EvidenceRecord;
  busy: boolean;
  viewRevision: number;
  selectedNode?: string;
}>();
const emit = defineEmits<{ changed: [volumeKey?: string] }>();
const tabs = [
  { id: 'encrypted', label: '加密容器' },
  { id: 'shadow', label: 'NTFS 卷影副本' },
  { id: 'bitlocker', label: 'BitLocker 进阶' },
  { id: 'raid', label: '多盘 RAID' },
];
const tab = ref('encrypted');
const recovery = ref<{ value: string; revision: number }>();
watch(
  [() => props.viewRevision, () => props.selectedNode],
  ([revision, node]) => {
    if (recovery.value && (node || revision !== recovery.value.revision))
      recovery.value = undefined;
  },
  { flush: 'post' },
);
const visibleRecovery = computed(() => (tab.value === 'bitlocker' ? recovery.value : undefined));
function change(volume: string | undefined, revision: number, key?: string) {
  recovery.value = key ? { value: key, revision: revision + 1 } : undefined;
  emit('changed', volume);
}
</script>

<template>
  <section class="raid-crypto-panel" aria-label="派生镜像">
    <UiTabs
      group="derived"
      variant="subpill"
      :tabs="tabs"
      v-model="tab"
      aria-label="派生镜像分类"
      @update:model-value="recovery = undefined"
    />
    <div v-bind="tabPanel('derived', tab)">
      <RaidCryptoSection
        :key="JSON.stringify([source.id, tab, viewRevision, selectedNode])"
        :source="source"
        :category="tab"
        :busy="busy"
        @changed="(volume, key) => change(volume, viewRevision, key)"
      />
      <p v-if="visibleRecovery?.revision === viewRevision && !selectedNode" role="status">
        本次恢复密钥：<code>{{ visibleRecovery.value }}</code>
        <button class="button small" @click="recovery = undefined">清除</button>
      </p>
    </div>
  </section>
</template>
