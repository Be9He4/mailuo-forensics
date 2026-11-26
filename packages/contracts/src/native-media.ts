import { z } from 'zod';
import { sourceU64 } from './source-ref';

export const mediaExtension = z.string().regex(/^[a-zA-Z0-9]{1,5}(?![\s\S])/);
export const nativeMediaLease = z.object({
  leaseId: z.uuid(),
  path: z.string().min(1),
  size: sourceU64,
});
export type NativeMediaLease = z.output<typeof nativeMediaLease>;

const u32 = z.number().int().min(0).max(0xffffffff);
const imageDimensions = { width: u32.positive(), height: u32.positive() };
const points = z.array(z.tuple([z.number(), z.number()]));
export const qrScanResult = z
  .object({
    ...imageDimensions,
    attempts: u32,
    cancelled: z.boolean(),
    detector: z.enum(['wechat', 'standard']),
    codes: z.array(z.object({ text: z.string(), points, transform: z.string() }).passthrough()),
  })
  .passthrough();
export const ocrScanResult = z
  .object({
    ...imageDimensions,
    count: u32,
    regions: z.array(
      z.object({ text: z.string(), confidence: z.number().min(0).max(1), points }).passthrough(),
    ),
  })
  .passthrough()
  .refine(({ count, regions }) => count === regions.length, 'OCR 回执 count 与 regions 不一致');
export type QrScanResult = z.output<typeof qrScanResult>;
export type OcrScanResult = z.output<typeof ocrScanResult>;

// Missing descriptor fields mean unknown, not an uncompiled feature.
export const recognitionBuild = z.object({
  qrcode: z
    .boolean()
    .nullish()
    .transform((value) => value ?? null),
  ocr: z
    .boolean()
    .nullish()
    .transform((value) => value ?? null),
  ocrCuda: z
    .boolean()
    .nullish()
    .transform((value) => value ?? null),
});
export type RecognitionBuild = z.output<typeof recognitionBuild>;
export const recognitionInputMaxBytes = 64 * 1024 * 1024;
