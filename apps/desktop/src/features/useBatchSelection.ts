import { ref, watch } from 'vue';
import type { SearchLocation } from '@contracts';

export function useBatchSelection(
  scope: () => readonly [
    caseId: string,
    evidenceId: string,
    volume: string | undefined,
    revision: number,
  ],
) {
  const selectedFiles = ref(new Map<string, { name: string; directory: string }>());
  const selectionEpoch = ref(0);

  function clearBatchSelection() {
    selectionEpoch.value++;
    selectedFiles.value = new Map();
  }
  function addSearchFile({ node, displayPath }: SearchLocation, epoch: number) {
    if (epoch !== selectionEpoch.value || selectedFiles.value.has(node.path)) return;
    const separator = Math.max(displayPath.lastIndexOf('/'), displayPath.lastIndexOf('\\'));
    const directory = separator > 0 ? displayPath.slice(0, separator) : '/';
    selectedFiles.value = new Map(selectedFiles.value).set(node.path, {
      name: node.name,
      directory,
    });
  }
  // Node IDs are scoped to a native view, not to the currently displayed folder.
  watch(scope, clearBatchSelection, { flush: 'sync' });
  return { selectedFiles, selectionEpoch, clearBatchSelection, addSearchFile };
}
