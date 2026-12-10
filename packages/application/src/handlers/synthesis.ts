import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { createHash } from 'node:crypto';
import { type InvestigationCapture } from '@contracts';
import { invariant } from '@domain/errors';

export const isSynthesisRequest = operationGroup(
  'synthesis.capture',
  'synthesis.timeline',
  'synthesis.export',
  'synthesis.correlate',
  'synthesis.results',
  'synthesis.save',
  'synthesis.add',
  'synthesis.locate',
  'synthesis.locateCitation',
);

export async function handleSynthesis(
  ctx: OperationContext,
  request: GroupRequest<typeof isSynthesisRequest>,
) {
  const { investigation, locateSynthesisLink, response, synthesis } = ctx;
  let data;
  switch (request.operation) {
    case 'synthesis.capture':
      invariant(
        response.mode === 'read-only-case',
        'SYNTHESIS_MODE',
        '请在只读案件模式使用综合研判',
      );
      data = (await synthesis.capture(
        request.caseId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'synthesis.timeline':
      data = synthesis.timeline(request) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'synthesis.export':
      data = (await synthesis.export(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'synthesis.correlate':
      data = (await synthesis.correlate(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'synthesis.results':
      data = synthesis.results(request) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'synthesis.save':
      data = (await synthesis.save(request)) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'synthesis.add': {
      const item = synthesis.item(request);
      const { event } = item;
      // Persistent derived citation; never substitute a live analysis for a fixed result.
      const citation = {
        title: item.title,
        basis: item.basis,
        flags: item.flags,
        sources: item.sources.map((source) => {
          const {
            ref,
            label,
            original,
            evidenceId,
            reportId,
            reportSha256,
            artifactSha256,
            noteId,
            human,
            observations,
            nativeLocator,
            target,
          } = source;
          return {
            ref,
            label,
            original,
            evidenceId,
            reportId,
            reportSha256,
            artifactSha256,
            noteId,
            human,
            observations,
            nativeLocator,
            target,
          };
        }),
      };
      const raw = event?.rawTimestamp;
      const original =
        raw == null
          ? null
          : (typeof raw === 'object' ? JSON.stringify(raw) : String(raw)).slice(0, 8192);
      const capture: InvestigationCapture = {
        evidenceId: null,
        evidenceLabel: '综合研判 · ' + (event ? '统一时间线' : '跨检材关联'),
        volumeId: null,
        volumeLabel: null,
        size: null,
        ref: {
          basis: 'logical-only',
          origin: request.snapshotId,
          link: item.entry,
          limitation: '综合研判快照；各原始来源见快照引用',
        },
        sourceDigest: createHash('sha256')
          .update(JSON.stringify([citation, event]))
          .digest('hex'),
        title: item.title.slice(0, 4096),
        summary: [item.basis, ...item.flags, `${item.sources.length} 条来源`].join(' · '),
        synthesis: citation,
        times: event
          ? [
              {
                role: event.timeRole,
                original,
                display: event.sortEpochNs !== null ? event.sortEpochNs + ' ns (Unix UTC)' : null,
                basis: event.timezoneBasis + ' · ' + event.precision,
                unit: event.timezoneBasis === 'native-unix' ? 'unix-seconds' : 'source-text',
              },
            ]
          : [],
      };
      await investigation.addSynthesis(
        request.caseId,
        { kind: 'synthesis', snapshotId: request.snapshotId, entry: item.entry },
        capture,
      );
      data = { added: true } satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'synthesis.locate': {
      const item = synthesis.item(request);
      const link = item.sources[request.refIndex];
      invariant(link, 'SYNTHESIS_ITEM', '快照中没有该来源');
      data = (await locateSynthesisLink(
        request.caseId,
        link,
        item.event,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'synthesis.locateCitation': {
      const saved = await investigation.locate(request.caseId, request.itemId);
      invariant(saved.kind === 'synthesis', 'SYNTHESIS_ITEM', '该条目不是综合研判快照');
      const link = saved.citation.sources[request.refIndex];
      invariant(link, 'SYNTHESIS_ITEM', '快照中没有该来源');
      data = (await locateSynthesisLink(
        request.caseId,
        link,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    }
    default:
      request satisfies never;
  }
  return data;
}
