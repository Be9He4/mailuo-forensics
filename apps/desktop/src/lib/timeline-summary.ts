import type { TimelineTypes } from '@contracts';

export function timelineSummary(types: TimelineTypes) {
  let eventCount = 0n;
  let typeCount = 0;
  for (const group of types) {
    for (const type of group.types) {
      eventCount += BigInt(type.count);
      typeCount++;
    }
  }
  return { eventCount: eventCount.toString(), typeCount };
}

/** Convert only inside the Date range; retain the original decimal representation separately. */
export function timelineSpan(start: number | string, end: number | string) {
  function utc(value: number | string) {
    const seconds = BigInt(value);
    if (seconds < -8640000000000n || seconds > 8640000000000n) return '超出 UTC 显示范围';
    return new Date(Number(seconds) * 1000).toISOString().replace('T', ' ').replace('.000Z', 'Z');
  }
  return { display: `${utc(start)} → ${utc(end)}`, raw: `${start} → ${end}` };
}
