import type { z } from 'zod';
import { AppError } from '@domain/errors';

export function checkedNativeReply<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new AppError('ENGINE_SCHEMA', `原生返回不符合固定版本契约：${parsed.error.message}`);
  return parsed.data;
}
