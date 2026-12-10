import type { CorrelationResult, SynthesisEvent } from '@contracts';
import type { CorrelationObject } from '@modules/investigation/src/correlation';

export type CorrelationInput =
  | { kind: 'objects'; rows: CorrelationObject[] }
  | { kind: 'events'; rows: SynthesisEvent[] }
  | { kind: 'finish' };
export type CorrelationOutput =
  | { kind: 'ready' }
  | { kind: 'results'; rows: CorrelationResult[] }
  | { kind: 'sources'; sources: CorrelationResult['sources'] }
  | { kind: 'done' }
  | { kind: 'error'; code: string; message: string };
export const transferRows = 256;
