import type {
  CorrelationResult,
  CorrelationRun,
  SynthesisEvent,
  SynthesisReceipt,
  SynthesisRequest,
  SynthesisSnapshot,
  SynthesisSource,
  SynthesisLink,
} from '@contracts';
import { invariant } from '@domain/errors';
import type { CorrelationObject } from '@domain/correlation-object';
import { selectEvents, timelineCsv } from './projection';

type Input = {
  events: SynthesisEvent[];
  objects: CorrelationObject[];
  sources: SynthesisSource[];
  warnings: string[];
};
type State = {
  filtered?: { key: string; value: ReturnType<typeof selectEvents> };
  calculating?: AbortController;
  snapshot: SynthesisSnapshot;
  input: Input;
  run?: {
    detail: CorrelationRun;
    includeNotes: boolean;
    results: CorrelationResult[];
    index: Map<string, CorrelationResult>;
  };
  index: Map<string, SynthesisEvent>;
};
type Request<O extends SynthesisRequest['operation']> = Extract<SynthesisRequest, { operation: O }>;
// Only collections grow with the snapshot. Stream their elements (including result sources).
function* jsonArray<T>(
  items: Iterable<T>,
  encode: (item: T) => Iterable<string> = (item) => [JSON.stringify(item)],
) {
  yield '[';
  let first = true;
  for (const item of items) {
    if (!first) yield ',';
    first = false;
    yield* encode(item);
  }
  yield ']';
}
function* timelineJson(
  snapshot: SynthesisSnapshot,
  filter: Request<'synthesis.export'>['filter'],
  unmerged: number,
  items: SynthesisEvent[],
) {
  yield JSON.stringify({ version: 1, snapshot, filter, unmerged }).slice(0, -1) + ',"events":';
  yield* jsonArray(items);
  yield '}\n';
}
function* correlationJson(state: State, run: NonNullable<State['run']>) {
  yield JSON.stringify({
    version: 1,
    engine: 'ex02/1',
    snapshot: state.snapshot,
    run: run.detail,
    includeNotes: run.includeNotes,
  }).slice(0, -1) + ',"input":{"objects":';
  function* included<T extends { human?: boolean }>(xs: T[]) {
    for (const x of xs) if (run.includeNotes || !x.human) yield x;
  }
  yield* jsonArray(included(state.input.objects));
  yield ',"events":';
  yield* jsonArray(included(state.input.events));
  yield '},"results":';
  yield* jsonArray(run.results, function* (result) {
    yield '{';
    let first = true;
    for (const [key, value] of Object.entries(result)) {
      if (value === undefined) continue;
      yield (first ? '' : ',') + JSON.stringify(key) + ':';
      first = false;
      if (key === 'sources') yield* jsonArray(result.sources);
      else yield JSON.stringify(value);
    }
    yield '}';
  });
  yield '}\n';
}

export class SynthesisService {
  // The fixed inputs are session-local. Export is explicit and only creates new artifacts.
  private readonly captures = new Map<string, symbol>();
  private readonly states = new Map<string, State>();
  constructor(
    private readonly ports: {
      correlate(
        objects: CorrelationObject[],
        events: SynthesisEvent[],
        seconds: number,
        notes: boolean,
        signal: AbortSignal,
      ): Promise<CorrelationResult[]>;
      read(caseId: string): Promise<Input>;
      write(
        destination: string,
        id: string,
        artifact: {
          name: 'timeline.csv' | 'timeline.json' | 'correlation.json';
          content: Iterable<string>;
        },
      ): Promise<SynthesisReceipt>;
      id(): string;
      now(): string;
    },
  ) {}
  clear(caseId?: string) {
    if (caseId === undefined) {
      this.captures.clear();
      for (const key of this.states.keys()) this.clear(key);
      return;
    }
    this.captures.delete(caseId);
    this.states.get(caseId)?.calculating?.abort();
    this.states.delete(caseId);
  }
  async capture(caseId: string) {
    const token = Symbol();
    this.captures.set(caseId, token);
    let input: Input;
    try {
      input = await this.ports.read(caseId);
      invariant(this.captures.get(caseId) === token, 'SYNTHESIS_STALE', '读取期间快照已失效');
    } finally {
      if (this.captures.get(caseId) === token) this.captures.delete(caseId);
    }
    const snapshot: SynthesisSnapshot = {
      caseId,
      snapshotId: this.ports.id(),
      capturedAt: this.ports.now(),
      sources: input.sources,
      eventTypes: [...new Set(input.events.map((event) => event.eventType))].sort(),
      objectCount: input.objects.length,
      warnings: input.warnings,
    };
    this.clear(caseId);
    // Bound snapshots without indexing evidence or keeping a cache for every previously opened case.
    if (this.states.size >= 2) this.clear(this.states.keys().next().value!);
    this.states.set(caseId, {
      input,
      snapshot,
      index: new Map(input.events.map((e) => [e.id, e])),
    });
    return snapshot;
  }
  private require(caseId: string, snapshotId: string) {
    const state = this.states.get(caseId);
    invariant(
      state?.snapshot.snapshotId === snapshotId,
      'SYNTHESIS_STALE',
      '此快照不属于当前案件或已失效，请重新读取',
    );
    return state;
  }
  private run(state: State, id: string) {
    invariant(state.run?.detail.runId === id, 'SYNTHESIS_STALE', '此关联运行已失效，请重新计算');
    return state.run;
  }
  private selected(state: State, filter: Request<'synthesis.timeline'>['filter']) {
    const key = JSON.stringify(filter);
    if (state.filtered?.key !== key)
      state.filtered = { key, value: selectEvents(state.input.events, filter) };
    return state.filtered.value;
  }
  timeline(request: Request<'synthesis.timeline'>) {
    const state = this.require(request.caseId, request.snapshotId);
    const { items, unmerged } = this.selected(state, request.filter);
    return {
      items: items.slice(request.page * request.pageSize, (request.page + 1) * request.pageSize),
      total: items.length,
      unmerged,
    };
  }
  export(request: Request<'synthesis.export'>) {
    const state = this.require(request.caseId, request.snapshotId);
    const { items, unmerged } = this.selected(state, request.filter);
    return this.ports.write(
      request.destination,
      this.ports.id(),
      request.format === 'csv'
        ? { name: 'timeline.csv', content: timelineCsv(items) }
        : {
            name: 'timeline.json',
            content: timelineJson(state.snapshot, request.filter, unmerged, items),
          },
    );
  }
  async correlate(request: Request<'synthesis.correlate'>, signal?: AbortSignal) {
    const state = this.require(request.caseId, request.snapshotId);
    const { windowSeconds, includeNotes } = request;
    state.calculating?.abort();
    const controller = (state.calculating = new AbortController());
    const active = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let results: CorrelationResult[];
    try {
      results = await this.ports.correlate(
        state.input.objects,
        state.input.events,
        windowSeconds,
        includeNotes,
        active,
      );
      active.throwIfAborted();
      this.require(request.caseId, request.snapshotId);
    } finally {
      if (state.calculating === controller) state.calculating = undefined;
    }
    const detail: CorrelationRun = {
      runId: this.ports.id(),
      windowSeconds,
      counts: { hash: 0, path: 0, account: 0, network: 0, process: 0, time: 0 },
    };
    for (const result of results) detail.counts[result.dimension]++;
    state.run = { detail, results, includeNotes, index: new Map(results.map((e) => [e.id, e])) };
    return detail;
  }
  results(request: Request<'synthesis.results'>) {
    const run = this.run(this.require(request.caseId, request.snapshotId), request.runId);
    const items = request.dimension
      ? run.results.filter((x) => x.dimension === request.dimension)
      : run.results;
    return {
      items: items.slice(request.page * request.pageSize, (request.page + 1) * request.pageSize),
      total: items.length,
    };
  }
  save(request: Request<'synthesis.save'>) {
    const state = this.require(request.caseId, request.snapshotId);
    const run = this.run(state, request.runId);
    return this.ports.write(request.destination, this.ports.id(), {
      name: 'correlation.json',
      content: correlationJson(state, run),
    });
  }
  item(request: Request<'synthesis.add' | 'synthesis.locate'>): {
    entry: string;
    title: string;
    basis: string;
    flags: string[];
    sources: SynthesisLink[];
    event?: SynthesisEvent;
  } {
    const state = this.require(request.caseId, request.snapshotId);
    const selection = request.selection;
    if (selection.kind === 'event') {
      const event = state.index.get(selection.itemId);
      invariant(event, 'SYNTHESIS_ITEM', '该事件不在固定快照中');
      return {
        entry: 'event:' + event.id,
        title: event.original || event.timeRole,
        basis: event.timeRole,
        flags: event.human ? ['人工记录'] : [],
        sources: [event],
        event,
      };
    }
    const result = this.run(state, selection.runId).index.get(selection.itemId);
    invariant(result, 'SYNTHESIS_ITEM', '该关联不在固定运行中');
    return {
      entry: selection.runId + ':' + result.id,
      title: result.key,
      basis: result.basis,
      flags: [
        result.conflict ? '冲突' : result.ambiguous ? '有歧义' : '无已知歧义',
        { strong: '强', moderate: '中', weak: '弱' }[result.confidence],
        ...result.flags,
      ],
      sources: result.sources,
    };
  }
}
