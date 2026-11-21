import { effectScope, ref } from 'vue';
import { expect, it } from 'vitest';
import type { SearchLocation } from '@contracts';
import { useBatchSelection } from '../apps/desktop/src/features/useBatchSelection';

function fixture() {
  const caseId = ref('case'),
    evidenceId = ref('evidence'),
    volume = ref<string>(),
    revision = ref(0);
  const scope = effectScope();
  const selection = scope.run(() =>
    useBatchSelection(() => [caseId.value, evidenceId.value, volume.value, revision.value]),
  )!;
  return { scope, selection, caseId, evidenceId, volume, revision };
}
function hit(path: string, displayPath: string): SearchLocation {
  return {
    node: {
      path,
      name: 'same.txt',
      kind: 'file',
      size: '1',
      modifiedAt: '',
      readable: true,
      deleted: false,
    },
    displayPath,
    matchOffset: '0',
    matchLength: '1',
    preview: {
      path,
      size: '1',
      offset: '0',
      bytesRead: 1,
      hex: '61',
      text: 'a',
      binary: false,
      truncated: false,
    },
  };
}

it('merges folder and search selection by node ID, not by file name', () => {
  const { scope, selection } = fixture();
  try {
    const { selectedFiles, selectionEpoch, addSearchFile } = selection;
    selectedFiles.value.set('root-id', { name: 'same.txt', directory: '/root' });
    addSearchFile(hit('root-id', '/alternate/same.txt'), selectionEpoch.value);
    addSearchFile(hit('nested-id', '/root/nested/same.txt'), selectionEpoch.value);
    addSearchFile(hit('nested-id', '/root/nested/same.txt'), selectionEpoch.value);
    expect([...selectedFiles.value]).toEqual([
      ['root-id', { name: 'same.txt', directory: '/root' }],
      ['nested-id', { name: 'same.txt', directory: '/root/nested' }],
    ]);
  } finally {
    scope.stop();
  }
});

it('rejects a late hit after every case, evidence, volume or session change', () => {
  const { scope, selection, caseId, evidenceId, volume, revision } = fixture();
  try {
    const { selectionEpoch, selectedFiles, addSearchFile, clearBatchSelection } = selection;
    for (const change of [
      () => {
        caseId.value = 'other-case';
      },
      () => {
        evidenceId.value = 'other-evidence';
      },
      () => {
        volume.value = 'part:1';
      },
      () => {
        revision.value++;
      },
      clearBatchSelection,
    ]) {
      const oldEpoch = selectionEpoch.value;
      const match = hit('reused-node-id', '/same.txt');
      addSearchFile(match, oldEpoch);
      expect(selectedFiles.value.size).toBe(1);
      change();
      addSearchFile(match, oldEpoch);
      expect(selectedFiles.value.size).toBe(0);
    }
  } finally {
    scope.stop();
  }
});
