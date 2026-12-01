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
import { correlate, type CorrelationObject } from '../../investigation/src/correlation';
import { selectEvents, timelineCsv } from './projection';

type Input = {
  events: SynthesisEvent[];
  objects: CorrelationObject[];
  sources: SynthesisSource[];
  warnings: string[];
};
type State = {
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
const serialize = (v: unknown) => JSON.stringify(v) + '\n';

export class SynthesisService {
  // The fixed inputs are session-local. Export is explicit and only creates new artifacts.
  private readonly states = new Map<string, State>();
  constructor(
    private readonly ports: {
      read(caseId: string): Promise<Input>;
      write(
        destination: string,
        id: string,
        artifact: {
          name: 'timeline.csv' | 'timeline.json' | 'correlation.json';
          content: string;
        },
      ): Promise<SynthesisReceipt>;
      id(): string;
      now(): string;
    },
  ) {}
  clear(caseId: string) {
    this.states.delete(caseId);
  }
  async capture(caseId: string) {
    const input = await this.ports.read(caseId);
    const snapshot: SynthesisSnapshot = {
      caseId,
      snapshotId: this.ports.id(),
      capturedAt: this.ports.now(),
      sources: input.sources,
      eventTypes: [...new Set(input.events.map((event) => event.eventType))].sort(),
      objectCount: input.objects.length,
      warnings: input.warnings,
    };
    this.states.delete(caseId);
    // Bound snapshots without indexing evidence or keeping a cache for every previously opened case.
    if (this.states.size >= 2) this.states.delete(this.states.keys().next().value!);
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
  timeline(request: Request<'synthesis.timeline'>) {
    const { input } = this.require(request.caseId, request.snapshotId);
    const { items, unmerged } = selectEvents(input.events, request.filter);
    return {
      items: items.slice(request.page * request.pageSize, (request.page + 1) * request.pageSize),
      total: items.length,
      unmerged,
    };
  }
  export(request: Request<'synthesis.export'>) {
    const { input, snapshot } = this.require(request.caseId, request.snapshotId);
    const { items, unmerged } = selectEvents(input.events, request.filter);
    return this.ports.write(
      request.destination,
      this.ports.id(),
      request.format === 'csv'
        ? { name: 'timeline.csv', content: timelineCsv(items) }
        : {
            name: 'timeline.json',
            content: serialize({
              version: 1,
              snapshot,
              filter: request.filter,
              unmerged,
              events: items,
            }),
          },
    );
  }
  correlate(request: Request<'synthesis.correlate'>) {
    const state = this.require(request.caseId, request.snapshotId);
    const { windowSeconds, includeNotes } = request;
    const results = correlate(
      state.input.objects.filter((x) => includeNotes || !x.human),
      state.input.events.filter((x) => includeNotes || !x.human),
      windowSeconds,
    );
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
      content: serialize({
        version: 1,
        engine: 'ex02/1',
        snapshot: state.snapshot,
        run: run.detail,
        includeNotes: run.includeNotes,
        input: {
          objects: state.input.objects.filter((x) => run.includeNotes || !x.human),
          events: state.input.events.filter((x) => run.includeNotes || !x.human),
        },
        results: run.results,
      }),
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
