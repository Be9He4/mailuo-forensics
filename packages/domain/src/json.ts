/** Keep unsafe JSON integer literals exact when crossing a JavaScript boundary. */
export function parseLosslessJson(text: string, integerLiteralsOnly = false): unknown {
  // Without an exponent or a 16-digit integer part a JSON number cannot
  // overflow the safe-integer range. Matches inside strings only cost a slow parse.
  // Strict inputs still check the spelling of *every* numeric literal.
  if (!integerLiteralsOnly && !/(?:^|[[,:])\s*-?(?:\d{16}|\d+(?:\.\d+)?[Ee])/.test(text))
    return JSON.parse(text);
  return JSON.parse(
    text,
    (_key: string, value: unknown, context?: { source?: string }): unknown => {
      if (typeof value !== 'number') return value;
      if (integerLiteralsOnly && (!context?.source || !/^-?[0-9]+$/.test(context.source)))
        throw new Error('Expected an integer JSON number literal');
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
        if (!context?.source) throw new Error('This runtime cannot preserve unsafe JSON numbers');
        return context.source;
      }
      return value;
    },
  );
}

/** Encode native u64 arguments as exact JSON numbers; reject already-rounded JS integers. */
export function stringifyLosslessJson(value: unknown): string {
  return JSON.stringify(value, (_key: string, item: unknown) => {
    if (typeof item === 'bigint') {
      const api = JSON as unknown as { rawJSON?: (text: string) => unknown };
      if (!api.rawJSON) throw new Error('This runtime cannot encode exact JSON integers');
      return api.rawJSON(item.toString());
    }
    if (
      typeof item === 'number' &&
      (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item)))
    ) {
      throw new Error('Unsafe numeric argument: use bigint for exact native integer parameters');
    }
    return item;
  });
}

/** Text for displaying or searching a JSON field; structured values retain their fields. */
export function jsonFieldText(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}
