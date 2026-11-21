import { it, expect } from 'vitest';
import { searchTextParts } from '../apps/desktop/src/lib/search-text';
import type { Preview } from '@contracts';
const preview = (bytes: Buffer, offset = '0'): Preview => ({
  path: 'synthetic',
  size: (BigInt(offset) + BigInt(bytes.length)).toString(),
  offset,
  bytesRead: bytes.length,
  hex: bytes.toString('hex'),
  text: '',
  binary: true,
  truncated: false,
});
it('decodes UTF-8 Chinese/non-BMP matches from byte offsets without interpreting markup', () => {
  const word = '<b>𠮷🙂中文</b>',
    bytes = Buffer.from('前' + word + '后');
  const view = preview(bytes);
  const parts = searchTextParts(view, '3', String(Buffer.byteLength(word)), 'UTF-8');
  expect(parts).toEqual({ prefix: '前', matched: word, suffix: '后', boundaryAdjusted: false });
  expect(view.hex).toBe(bytes.toString('hex'));
});
it('keeps absolute offsets above 2^53 exact for UTF-16LE surrogate pairs', () => {
  const word = '𠮷🙂',
    bytes = Buffer.from('前' + word + '后', 'utf16le');
  const base = 9007199254740999n;
  const parts = searchTextParts(
    preview(bytes, base.toString()),
    (base + 2n).toString(),
    '8',
    'UTF-16LE',
  );
  expect(parts).toEqual({ prefix: '前', matched: word, suffix: '后', boundaryAdjusted: false });
});
it('aligns odd UTF-16LE window edges to the verified match while preserving raw bytes', () => {
  const bytes = Buffer.concat([
    Buffer.from([0xab]),
    Buffer.from('甲关键词乙', 'utf16le'),
    Buffer.from([0xcd]),
  ]);
  const view = preview(bytes, '100');
  const original = view.hex;
  expect(searchTextParts(view, '103', '6', 'UTF-16LE')).toEqual({
    prefix: '甲',
    matched: '关键词',
    suffix: '乙',
    boundaryAdjusted: true,
  });
  expect(view.hex).toBe(original);
  expect(view.offset).toBe('100');
});
it('flags incomplete UTF-8 context but does not mistake a valid original replacement character for a decode error', () => {
  const prefix = Buffer.from('前').subarray(1);
  const bytes = Buffer.concat([prefix, Buffer.from('词'), Buffer.from([0xf0, 0x9f])]);
  const broken = searchTextParts(preview(bytes), '2', '3', 'UTF-8');
  expect(broken.matched).toBe('词');
  expect(broken.boundaryAdjusted).toBe(true);
  const valid = Buffer.from('前\ufffd词后');
  const result = searchTextParts(
    preview(valid),
    String(valid.indexOf(Buffer.from('词'))),
    '3',
    'UTF-8',
  );
  expect(result.prefix).toBe('前\ufffd');
  expect(result.boundaryAdjusted).toBe(false);
});
