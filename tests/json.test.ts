import { expect, it } from 'vitest';
import { parseLosslessJson, stringifyLosslessJson } from '@domain/json';

it('preserves exact upstream u64 integer literals and ordinary JSON types', () => {
  expect(
    parseLosslessJson(
      '{"offset":9007199254740993,"size":18446744073709551615,"small":17,"ratio":0.5,"missing":null,"text":"中文"}',
    ),
  ).toEqual({
    offset: '9007199254740993',
    size: '18446744073709551615',
    small: 17,
    ratio: 0.5,
    missing: null,
    text: '中文',
  });
});

it('encodes exact native u64 parameters and rejects unsafe JS number arguments', () => {
  expect(stringifyLosslessJson({ offset: 18446744073709551615n, small: 17 })).toBe(
    '{"offset":18446744073709551615,"small":17}',
  );
  expect(() => stringifyLosslessJson({ offset: Number('9007199254740993') })).toThrow(
    'Unsafe numeric argument',
  );
});
