import { parentPort, workerData } from 'node:worker_threads';
import { correlate, type CorrelationObject } from '@modules/investigation/src/correlation';
import type { SynthesisEvent } from '@contracts';
import { AppError } from '@domain/errors';
import { transferRows, type CorrelationInput, type CorrelationOutput } from './correlation-channel';

const { includeNotes, windowSeconds } = workerData;
const objects: CorrelationObject[] = [],
  events: SynthesisEvent[] = [];
const post = (message: CorrelationOutput) => parentPort!.postMessage(message);
function* output(): Generator<CorrelationOutput> {
  const results = correlate(objects, events, windowSeconds);
  let batch: typeof results = [],
    count = 0;
  for (const row of results) {
    const size = row.sources.length + 1;
    if (count + size > transferRows && batch.length) {
      yield { kind: 'results', rows: batch };
      batch = [];
      count = 0;
    }
    if (size > transferRows) {
      yield { kind: 'results', rows: [{ ...row, sources: [] }] };
      for (let at = 0; at < row.sources.length; at += transferRows)
        yield { kind: 'sources', sources: row.sources.slice(at, at + transferRows) };
    } else {
      batch.push(row);
      count += size;
    }
  }
  if (batch.length) yield { kind: 'results', rows: batch };
}
let sending: ReturnType<typeof output> | undefined;
parentPort!.on('message', (message: CorrelationInput) => {
  try {
    if (message.kind === 'finish') {
      sending ??= output();
      const result = sending.next();
      if (result.done) {
        post({ kind: 'done' });
        parentPort!.close();
      } else post(result.value);
    } else {
      if (message.kind === 'objects')
        objects.push(...message.rows.filter((x) => includeNotes || !x.human));
      else events.push(...message.rows.filter((x) => includeNotes || !x.human));
      post({ kind: 'ready' });
    }
  } catch (error) {
    post({
      kind: 'error',
      message: error instanceof Error ? error.message : String(error),
      code: error instanceof AppError ? error.code : 'CORRELATION_FAILED',
    });
    parentPort!.close();
  }
});
post({ kind: 'ready' });
