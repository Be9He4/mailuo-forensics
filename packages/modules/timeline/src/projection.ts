import type { SynthesisEvent, SynthesisFilter } from '@contracts';

const billion = 1_000_000_000n;
const day = 86400n * billion;
type Time = Pick<
  SynthesisEvent,
  'rawTimestamp' | 'timezoneBasis' | 'precision' | 'convertible' | 'sortEpochNs'
>;

export function projectTime(raw: unknown, nativeSeconds?: number): Time {
  if ((raw === undefined || raw === null) && Number.isSafeInteger(nativeSeconds)) {
    return {
      rawTimestamp: String(nativeSeconds),
      timezoneBasis: 'native-unix',
      precision: 'second',
      convertible: true,
      sortEpochNs: (BigInt(nativeSeconds!) * billion).toString(),
    };
  }
  const timestamp =
    typeof raw === 'string' ||
    typeof raw === 'number' ||
    typeof raw === 'boolean' ||
    (raw !== null && typeof raw === 'object')
      ? raw
      : null;
  const unmerged = (basis: Time['timezoneBasis']): Time => ({
    rawTimestamp: timestamp,
    timezoneBasis: basis,
    precision: 'unknown',
    convertible: false,
    sortEpochNs: null,
  });
  if (typeof timestamp !== 'string') return unmerged('unconvertible');
  const m =
    /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?([Zz]|[+-]\d{2}:\d{2})?$/.exec(
      timestamp,
    );
  if (!m || (m[5]?.length ?? 0) > 9) return unmerged('unconvertible');
  const [, date, h, min, sec, fraction, zone] = m;
  const base = Date.parse(date + 'T00:00:00Z');
  if (
    !Number.isFinite(base) ||
    new Date(base).toISOString().slice(0, 10) !== date ||
    +h > 23 ||
    +min > 59 ||
    +sec > 59
  )
    return unmerged('unconvertible');
  // -00:00 denotes an unknown local offset in this projection; do not infer a local time basis.
  if (!zone || zone === '-00:00') return unmerged('unknown-local');
  const utc = zone.toUpperCase() === 'Z';
  const hours = utc ? 0 : +zone.slice(1, 3);
  const minutes = utc ? 0 : +zone.slice(4, 6);
  if (hours > 23 || minutes > 59) return unmerged('unconvertible');
  const offset = (hours * 60 + minutes) * (zone[0] === '-' ? -1 : 1);
  const seconds = BigInt(base / 1000 + +h * 3600 + +min * 60 + +sec - offset * 60);
  return {
    rawTimestamp: timestamp,
    timezoneBasis: utc ? 'explicit-utc' : 'explicit-offset',
    precision: fraction ? `fraction-${fraction.length}` : 'second',
    convertible: true,
    sortEpochNs: (seconds * billion + BigInt((fraction ?? '').padEnd(9, '0'))).toString(),
  };
}

export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const compareEvents = (a: SynthesisEvent, b: SynthesisEvent) => {
  if (a.sortEpochNs !== null && b.sortEpochNs !== null) {
    const aa = BigInt(a.sortEpochNs),
      bb = BigInt(b.sortEpochNs);
    if (aa !== bb) return aa < bb ? -1 : 1;
  } else if (a.sortEpochNs !== b.sortEpochNs) return a.sortEpochNs === null ? 1 : -1;
  return compareText(a.sourceKey, b.sourceKey) || compareText(a.id, b.id);
};

export function selectEvents(events: readonly SynthesisEvent[], filter: SynthesisFilter) {
  const selected = new Set(filter.sources),
    types = new Set(filter.types);
  const start = filter.start ? BigInt(Date.parse(filter.start + 'T00:00:00Z')) * 1000000n : null;
  const end = filter.end ? BigInt(Date.parse(filter.end + 'T00:00:00Z')) * 1000000n + day : null;
  const term = filter.keyword.trim().toLowerCase();
  const merged: SynthesisEvent[] = [],
    unmerged: SynthesisEvent[] = [];
  for (const event of events) {
    if (!selected.has(event.sourceKey) || (types.size && !types.has(event.eventType))) continue;
    if (
      term &&
      ![event.original, event.label, event.timeRole, event.rawTimestamp].some((value) =>
        String(value ?? '')
          .toLowerCase()
          .includes(term),
      )
    )
      continue;
    if (event.sortEpochNs === null) unmerged.push(event);
    else {
      const t = BigInt(event.sortEpochNs);
      if ((start === null || t >= start) && (end === null || t < end)) merged.push(event);
    }
  }
  return { items: filter.group === 'merged' ? merged : unmerged, unmerged: unmerged.length };
}

const columns = [
  'id',
  'sourceKind',
  'sourceKey',
  'label',
  'evidenceId',
  'reportId',
  'reportSha256',
  'artifactSha256',
  'noteId',
  'eventType',
  'rawTimestamp',
  'timeRole',
  'timezoneBasis',
  'precision',
  'convertible',
  'sortEpochNs',
  'original',
  'ref',
] as const;
const csvCell = (v: unknown) => {
  const text =
    v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Protect spreadsheet imports from formula execution; JSON preserves exact cell values.
  return (
    '"' +
    (/^[\s]*[=+@-]|^[\t\r\n]/.test(text) && !/^-?\d+$/.test(text) ? "'" + text : text).replaceAll(
      '"',
      '""',
    ) +
    '"'
  );
};
export function timelineCsv(events: readonly SynthesisEvent[]) {
  return (
    [
      columns.join(','),
      ...events.map((event) => columns.map((key) => csvCell(event[key])).join(',')),
    ].join('\r\n') + '\r\n'
  );
}
