import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import type { CaseBookmark, SourceFingerprint } from '@contracts';

export const handoffNote = '第一行：复核文件\n第二行：<img src=x onerror=alert(1)> & 原样保留';
export async function seedBookmarkHandoff(root: string) {
  const dataRoot = join(root, 'workspace');
  const sourcePath = join(root, 'evidence');
  const activeSourcePath = join(root, 'evidence-active');
  await mkdir(sourcePath);
  await mkdir(activeSourcePath);
  await writeFile(join(sourcePath, 'sample.txt'), 'synthetic source');
  const now = '2026-11-18T01:23:45.000Z';
  const repository = new SqliteWorkspaceRepository(dataRoot);
  const caseId = randomUUID(),
    otherCaseId = randomUUID();
  const sourceFingerprint: SourceFingerprint = {
    path: sourcePath,
    kind: 'directory',
    device: 'demo-device',
    fileId: 'demo-file',
    capturedAt: now,
    origin: 'registered',
  };
  const add = (caseId: string, name: string, note: string, detached: boolean) => {
    const evidenceId = randomUUID();
    const path = detached ? sourcePath : activeSourcePath;
    const fingerprint = { ...sourceFingerprint, path, fileId: evidenceId };
    repository.insertEvidence({
      id: evidenceId,
      caseId,
      name: '合成检材',
      sourcePath: path,
      kind: 'native',
      createdAt: now,
      sourceFingerprint: fingerprint,
    });
    if (detached) repository.setEvidenceDetachedAt(evidenceId, now);
    return repository.insertBookmark({
      id: randomUUID(),
      caseId,
      evidenceId,
      evidenceName: '合成检材',
      detached,
      createdAt: now,
      updatedAt: now,
      note,
      sourceFingerprint: fingerprint,
      file: {
        nodeId: name,
        name,
        displayPath: '/' + name,
        modifiedAt: '',
        size: '0',
        deleted: false,
      },
    } satisfies CaseBookmark);
  };
  try {
    repository.insertCase({ id: caseId, name: '交接演示 <案件>', createdAt: now });
    repository.insertCase({ id: otherCaseId, name: '另一案件', createdAt: now });
    const selected = add(caseId, '待复核.txt', handoffNote, true);
    const omitted = add(caseId, '未勾选.txt', '不应出现在清单中', false);
    const foreign = add(otherCaseId, '他案.txt', '不应跨案', false);
    return { dataRoot, sourcePath, caseId, otherCaseId, selected, omitted, foreign };
  } finally {
    repository.close();
  }
}
