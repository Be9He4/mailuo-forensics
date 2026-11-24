import { invariant } from '@domain/errors';

/** Count logical rows in the fixed UTF-8 BOM CSV, including multiline cells. */
export function csvOutputCheck(expected: () => string) {
  const bom = [0xef, 0xbb, 0xbf];
  let prefix = 0;
  let quoted = false;
  let rows = 0n;
  let lastByte = 0;
  return {
    chunk(chunk: Buffer) {
      for (const byte of chunk) {
        if (prefix < bom.length) {
          invariant(byte === bom[prefix++], 'OUTPUT_VERIFICATION', '原生 CSV 缺少 UTF-8 BOM');
          continue;
        }
        // Adjacent escaped quotes toggle twice, including across stream chunks.
        if (byte === 0x22) quoted = !quoted;
        if (!quoted && byte === 0x0a && lastByte === 0x0d) rows++;
        lastByte = byte;
      }
    },
    finish() {
      invariant(
        !quoted && lastByte === 0x0a && rows === BigInt(expected()) + 1n,
        'OUTPUT_VERIFICATION',
        'CSV 的表头或记录数与原生导出报告不符',
      );
    },
  };
}
