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
