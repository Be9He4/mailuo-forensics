<script setup lang="ts">
import { ref } from 'vue';
import type { FileRecord } from '@contracts';
import { tabPanel } from '../../ui/tab-panel';
import UiTabs from '../../ui/UiTabs.vue';
import CaseFactsSection from './CaseFactsSection.vue';

defineProps<{
  evidenceId: string;
  caseId: string;
  factsRevision: number;
  directoryEntries: FileRecord[];
  selectedFile?: FileRecord | null;
  busy: boolean;
  viewRevision: number;
}>();
const emit = defineEmits<{ caseOpened: []; tagsSaved: [] }>();
const tabs = [
  { id: 'digests', label: '文件哈希' },
  { id: 'types', label: '文件类型' },
  { id: 'tags', label: '原生文件标签' },
  { id: 'options', label: '原生案件选项' },
] as const;
type Section = (typeof tabs)[number]['id'];
const section = ref<Section>('digests');
const select = (id: string) => {
  if (tabs.some((tab) => tab.id === id)) section.value = id as Section;
};
</script>

<template>
  <section class="case-facts-panel" aria-label="案件事实与标签">
    <UiTabs
      group="facts"
      :tabs="[...tabs]"
      :model-value="section"
      aria-label="案件事实分类"
      @update:model-value="select"
    />
    <div v-bind="tabPanel('facts', section)">
      <CaseFactsSection
        :key="JSON.stringify([section, factsRevision, viewRevision])"
        :section="section"
        :evidence-id="evidenceId"
        :case-id="caseId"
        :directory-entries="directoryEntries"
        :selected-file="selectedFile"
        :busy="busy"
        @case-opened="emit('caseOpened')"
        @tags-saved="emit('tagsSaved')"
      />
    </div>
  </section>
</template>

<style scoped>
.case-facts-panel {
  padding: 10px 14px;
}
</style>
