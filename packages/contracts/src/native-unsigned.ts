import { z } from 'zod';
import { sourceU64 } from './source-ref';

/** The lossless JSONL decoder keeps unsafe integers as strings. */
export const nativeUnsigned = z
  .union([z.number().int().nonnegative().refine(Number.isSafeInteger), z.string()])
  .transform(String)
  .pipe(sourceU64);
