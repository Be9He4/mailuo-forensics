<script setup lang="ts">
import { mactimeReceiptTask } from './e2-browse-view';
import { computed, ref } from 'vue';
import type { TaskRecord } from '@contracts';
import { bridge } from '../../lib/bridge';
import { useWorkspace } from '../../stores/workspace';
import NativeExportResult from './NativeExportResult.vue';
import { useScopedAction } from './useScopedAction';

const props = defineProps<{ evidenceId: string; nodeId: string; busy: boolean }>();
const store = useWorkspace();
const { error, pending, act, isActive } = useScopedAction();
const startedId = ref<string>();
const activeExport = computed(() =>
  store.workspace?.tasks.find(
    (t) =>
      t.evidenceId === props.evidenceId &&
      t.journalKind === 'mactime-export' &&
      ['running', 'cancelling'].includes(t.state),
  ),
);
const task = computed(() => mactimeReceiptTask(store.workspace?.tasks, startedId.value));

function start() {
  return act(async () => {
    const { evidenceId, nodeId } = props;
    const destination = await bridge.chooseExportFile('timeline.body');
    if (!destination || !isActive()) return;
    const result = await store.run<TaskRecord>({
      operation: 'files.mactimeExport',
      evidenceId,
      nodeId,
      destination,
    });
    if (!result) throw new Error(store.error);
    if (isActive()) startedId.value = result.id;
  });
}
</script>

<template>
  <div>
    <button class="button small" :disabled="busy || pending || !!activeExport" @click="start">
      导出 mactime bodyfile
    </button>
    <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
    <NativeExportResult :task="task" />
  </div>
</template>
