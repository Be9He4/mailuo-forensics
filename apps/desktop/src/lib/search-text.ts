import type { Preview } from '../../../../packages/contracts/src/index';

/** Decode only the verified byte window; absolute offsets never pass through Number. */
export function searchTextParts(
  preview: Preview,
  offset: string,
  length: string,
  encoding: 'UTF-8' | 'UTF-16LE',
) {
  const bytes = Uint8Array.from(preview.hex.match(/.{2}/g) ?? [], (byte) =>
    Number.parseInt(byte, 16),
  );
  const relative = BigInt(offset) - BigInt(preview.offset),
    count = BigInt(length);
  if (relative < 0n || count < 0n || relative + count > BigInt(bytes.length))
    throw new Error('命中不在预览窗口内');
  const start = Number(relative),
    end = Number(relative + count);
  const from = encoding === 'UTF-16LE' ? start % 2 : 0;
  const to = encoding === 'UTF-16LE' ? bytes.length - ((bytes.length - end) % 2) : bytes.length;
  let boundaryAdjusted = from !== 0 || to !== bytes.length;
  const decode = (part: Uint8Array) => {
    try {
      return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(part);
    } catch {
      boundaryAdjusted = true;
      return new TextDecoder(encoding, { ignoreBOM: true }).decode(part);
    }
  };
  const prefix = decode(bytes.subarray(from, start)),
    matched = decode(bytes.subarray(start, end)),
    suffix = decode(bytes.subarray(end, to));
  return { prefix, matched, suffix, boundaryAdjusted };
}
