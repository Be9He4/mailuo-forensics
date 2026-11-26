<script setup lang="ts">
import { ref } from 'vue';
import type { EvidenceRecord, FileRecord } from '@contracts';
import { tabPanel } from '../../ui/tab-panel';
import UiTabs from '../../ui/UiTabs.vue';
import EvidenceInspectSection from './EvidenceInspectSection.vue';

defineProps<{
  source: EvidenceRecord;
  directoryPath: string;
  directoryLabel: string;
  busy: boolean;
  viewRevision: number;
  selectedFile?: FileRecord | null;
  selectedVolume?: string;
}>();
const emit = defineEmits<{ caseOpened: [] }>();
const tabs = [
  { id: 'overview', label: '检材概览' },
  { id: 'tree', label: '有界目录树' },
  { id: 'indexes', label: '卷索引' },
  { id: 'views', label: 'Docker 与 iOS' },
] as const;
type InspectTab = (typeof tabs)[number]['id'];
const current = ref<InspectTab>('overview');
function select(next: string) {
  if (tabs.some((tab) => tab.id === next)) current.value = next as InspectTab;
}
</script>

<template>
  <section class="inspect-panel" aria-label="检材与索引">
    <UiTabs
      group="inspect"
      :tabs="[...tabs]"
      :model-value="current"
      aria-label="检材检视分类"
      @update:model-value="select"
    />
    <div v-bind="tabPanel('inspect', current)">
      <EvidenceInspectSection
        :key="
          JSON.stringify([
            current,
            viewRevision,
            ['tree', 'views'].includes(current) ? directoryPath : '',
          ])
        "
        :section="current"
        :source="source"
        :directory-path="directoryPath"
        :directory-label="directoryLabel"
        :selected-file="selectedFile"
        :selected-volume="selectedVolume"
        :busy="busy"
        @case-opened="emit('caseOpened')"
      />
    </div>
  </section>
</template>

<style scoped>
.inspect-panel {
  padding: 10px 14px;
}
</style>
