<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ListPlus } from '@lucide/vue';
import type { InvestigationSource } from '@contracts';
import { invoke } from '../lib/bridge';
import { useWorkspace } from '../stores/workspace';

const props = defineProps<{ target: InvestigationSource; disabled?: boolean; compact?: boolean }>();
const store = useWorkspace();
const busy = ref(false);
const added = ref(false);
const label = computed(() => (added.value ? '已加入调查篮' : '加入调查篮'));
let revision = 0;
watch(
  () => [store.activeCaseId, JSON.stringify(props.target)],
  () => {
    revision++;
    added.value = false;
    busy.value = false;
  },
);
async function add() {
  const caseId = store.activeCaseId,
    current = revision;
  busy.value = true;
  try {
    await invoke({
      operation: 'investigation.change',
      caseId,
      change: { kind: 'add', target: props.target },
    });
    if (current === revision) added.value = true;
  } catch (error) {
    if (caseId === store.activeCaseId)
      store.error = error instanceof Error ? error.message : String(error);
  } finally {
    if (current === revision) busy.value = false;
  }
}
</script>

<template>
  <button
    type="button"
    class="button small"
    :disabled="
      disabled || busy || added || !store.activeCaseId || Boolean(store.activeCase?.archivedAt)
    "
    :title="label"
    :aria-label="label"
    @click="add"
  >
    <ListPlus :size="14" aria-hidden="true" />
    <span v-if="!compact">{{ busy ? '正在加入…' : label }}</span>
  </button>
</template>
