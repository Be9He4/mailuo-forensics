import { transferRows, type CorrelationOutput, type CorrelationInput } from './correlation-channel';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import type { CorrelationResult, SynthesisEvent } from '@contracts';
import type { CorrelationObject } from '@modules/investigation/src/correlation';
import { AppError } from '@domain/errors';

declare const MAILUO_CORRELATION_WORKER: string;

export function runCorrelation(
  objects: CorrelationObject[],
  events: SynthesisEvent[],
  windowSeconds: number,
  includeNotes: boolean,
  signal: AbortSignal,
): Promise<CorrelationResult[]> {
  signal.throwIfAborted();
  const workerData = { windowSeconds, includeNotes };
  // Embed the built worker in main.cjs so release layouts need no sidecar or TS loader.
  const source =
    typeof MAILUO_CORRELATION_WORKER === 'string'
      ? MAILUO_CORRELATION_WORKER
      : "require('tsx/cjs'); require(" +
        JSON.stringify(fileURLToPath(new URL('./correlation-worker.ts', import.meta.url))) +
        ')';
  const worker = new Worker(source, { eval: true, workerData, execArgv: [] });
  return new Promise((resolve, reject) => {
    const abort = () => {
      void worker.terminate().catch(reject);
    };
    signal.addEventListener('abort', abort, { once: true });
    let oi = 0,
      ei = 0;
    const results: CorrelationResult[] = [];
    const post = (msg: CorrelationInput) => {
      try {
        worker.postMessage(msg);
      } catch (error) {
        reject(error);
        void worker.terminate().catch(reject);
      }
    };
    worker.on('message', (msg: CorrelationOutput) => {
      if (signal.aborted) return;
      switch (msg.kind) {
        case 'ready':
          if (oi < objects.length) {
            post({ kind: 'objects', rows: objects.slice(oi, oi + transferRows) });
            oi += transferRows;
            return;
          }
          if (ei < events.length) {
            post({ kind: 'events', rows: events.slice(ei, ei + transferRows) });
            ei += transferRows;
            return;
          }
          break;
        case 'results':
          results.push(...msg.rows);
          break;
        case 'sources':
          results.at(-1)!.sources.push(...msg.sources);
          break;
        case 'done':
          resolve(results);
          return;
        case 'error':
          reject(new AppError(msg.code, msg.message));
          return;
      }
      post({ kind: 'finish' });
    });
    worker.once('error', reject);
    worker.once('exit', (code) => {
      signal.removeEventListener('abort', abort);
      reject(
        signal.aborted
          ? new AppError('TASK_CANCELLED', '关联计算已中断')
          : new AppError('CORRELATION_EXIT', '关联计算线程退出：' + code),
      );
    });
  });
}
