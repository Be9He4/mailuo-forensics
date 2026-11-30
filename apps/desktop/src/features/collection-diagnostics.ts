import {
  wiWorkerSourceHasIssue,
  type WiWorkerDiagnostics,
} from '../../../../packages/contracts/src/wininspect-worker';

type Source = WiWorkerDiagnostics['sources'][number];
export type DiagnosticStageFilter = 'all' | Source['stage'];
export type DiagnosticStatusFilter = 'all' | 'issues' | Source['status'];

export function filterCollectionSources(
  sources: readonly Source[],
  stage: DiagnosticStageFilter,
  status: DiagnosticStatusFilter,
) {
  if (stage === 'all' && status === 'all') return sources;
  return sources.filter(
    (row) =>
      (stage === 'all' || row.stage === stage) &&
      (status === 'all' ||
        (status === 'issues' ? wiWorkerSourceHasIssue(row) : row.status === status)),
  );
}

export function collectionDetailPage<T>(rows: readonly T[], requestedPage: number, size = 24) {
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const index = Math.min(pageCount - 1, Math.max(0, requestedPage));
  const start = index * size;
  return { index, pageCount, rows: rows.slice(start, start + size) };
}
