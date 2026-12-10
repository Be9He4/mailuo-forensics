import type { SynthesisEvent } from '@contracts';

export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const compareEvents = (a: SynthesisEvent, b: SynthesisEvent) => {
  if (a.sortEpochNs !== null && b.sortEpochNs !== null) {
    const aa = BigInt(a.sortEpochNs),
      bb = BigInt(b.sortEpochNs);
    if (aa !== bb) return aa < bb ? -1 : 1;
  } else if (a.sortEpochNs !== b.sortEpochNs) return a.sortEpochNs === null ? 1 : -1;
  return compareText(a.sourceKey, b.sourceKey) || compareText(a.id, b.id);
};
