import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';

export async function linuxProcesses(mainPid: number) {
  const members = new Set([mainPid]);
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      return match ? [{ id: Number(match[1]), parent: Number(match[2]), args: match[3] }] : [];
    });
  while (true) {
    const size = members.size;
    for (const row of rows) if (members.has(row.parent)) members.add(row.id);
    if (members.size === size) break;
  }
  return (
    await Promise.all(
      rows
        .filter(({ id }) => members.has(id))
        .map(async ({ id, args }) => {
          try {
            const maps = await readFile(`/proc/${id}/smaps_rollup`, 'utf8');
            const kb = (key: string) => evidenceField(maps, key);
            const native = /^\S*\/lovelycarve-cli(?:\s|$)/.test(args);
            return {
              id,
              native,
              role:
                id === mainPid
                  ? 'main'
                  : native
                    ? 'native'
                    : (/--type=([\w-]+)/.exec(args)?.[1] ?? 'other'),
              handles: (await readdir(`/proc/${id}/fd`)).length,
              rss: kb('Rss') * 1024,
              privateBytes: (kb('Private_Clean') + kb('Private_Dirty')) * 1024,
            };
          } catch (error) {
            if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? ''))
              return null;
            throw error;
          }
        }),
    )
  ).filter((row) => row !== null);
}

/** Kernel attribution only. Do not assign unnamed mappings to V8 or malloc. */
export async function mainPrivateMappings(pid: number) {
  const bytes = {
    v8Named: 0,
    partitionAllocNamed: 0,
    mallocNamed: 0,
    brk: 0,
    unnamedAnonymous: 0,
    otherNamed: 0,
    sharedMemory: 0,
    files: 0,
  };
  let group: keyof typeof bytes | undefined;
  for (const line of (await readFile(`/proc/${pid}/smaps`, 'utf8')).split('\n')) {
    const header = /^[0-9a-f]+-[0-9a-f]+\s+\S+\s+\S+\s+\S+\s+\d+\s*(.*)$/.exec(line);
    if (header) {
      const name = header[1];
      group = !name
        ? 'unnamedAnonymous'
        : name === '[heap]'
          ? 'brk'
          : /^\[anon:.*v8/i.test(name)
            ? 'v8Named'
            : /^\[anon:.*partition.?alloc/i.test(name)
              ? 'partitionAllocNamed'
              : /^\[anon:.*(?:malloc|scudo)/i.test(name)
                ? 'mallocNamed'
                : /^(?:\/?memfd:|\/dev\/shm\/|\/dev\/zero|\[anon_shmem:)/.test(name)
                  ? 'sharedMemory'
                  : name.startsWith('/')
                    ? 'files'
                    : 'otherNamed';
    } else {
      const field = /^Private_(?:Clean|Dirty):\s+(\d+) kB$/.exec(line);
      if (field) {
        assert(group, 'smaps field without mapping');
        bytes[group] += Number(field[1]) * 1024;
      }
    }
  }
  assert(Object.values(bytes).some(Boolean), 'No main-process private pages');
  return bytes;
}

function evidenceField(maps: string, key: string) {
  const match = new RegExp(`^${key}:\\s+(\\d+) kB$`, 'm').exec(maps);
  assert(match, `No ${key} in smaps_rollup`);
  return Number(match[1]);
}

/** The probe is injected only into the isolated bundle, never exposed via IPC. */
export function instrumentMain(bundle: string, deep = false) {
  const anchors = [
    ...(deep
      ? [
          [
            '  const repository = new SqliteWorkspaceRepository(',
            `  let sqlitePrepares = 0;
      const dbPrototype = process.getBuiltinModule('node:sqlite').DatabaseSync.prototype;
      const prepare = dbPrototype.prepare;
      dbPrototype.prepare = function (...args) { sqlitePrepares++; return prepare.apply(this, args); };
`,
          ],
          [
            '  const scans = /* @__PURE__ */ new Map();',
            '  globalThis.__mailuoWechatSize = () => scans.size;\n',
          ],
        ]
      : []),
    [
      '  const sequentialReads = new SequentialReads(',
      `  globalThis.__mailuoSoakRegistries = () => ({
        ${
          deep
            ? `sqlitePrepares, synthesisStates: synthesis.states.size, wechatScans: globalThis.__mailuoWechatSize(),
        workflowRuns: workflowStore.active.size, memoryRegistrations: memory.registrations.size, memoryRuns: memory.running.size,
        assistantPreviews: assistant.previews.size, assistantRuns: assistant.runs.size, assistantActive: assistant.active.size,`
            : ''
        }
        tasks: tasks.records.size, settledTasks: tasks.settledOrder.size,
        controllers: tasks.controllers.size, runningTasks: tasks.running.size,
        completions: tasks.completions.size, batchDone: tasks.batchDone.size,
        cases: lifecycle.states.size, closedTasks: lifecycle.closedTasks.size,
        admissions: lifecycle.admitted.size,
        admittedRequests: [...lifecycle.admitted.values()].reduce((n, s) => n + s.size, 0),
        nativeSessions: native.sessions.size, retiringSessions: native.retiring.size,
        nativeJobs: native.jobs.size, caseMetadata: native.caseMetadata.size,
        nameRuns: native.searchAdapter.nameRuns.size,
        historySessions: native.searchAdapter.historySessions.size,
        mediaLeases: native.mediaLeases.leases.size,
        richLeases: richPreview.leases.size, richEntries: richPreview.port.entries.size,
        deliverySnapshots: Number(!!delivery.current), sequentialReads: sequentialReads.active.size,
      });
`,
    ],
  ];
  for (const [anchor, probe] of anchors) {
    assert.equal(
      bundle.split(anchor).length,
      2,
      'Soak probe anchor changed; rebuild or update the probe',
    );
    bundle = bundle.replace(anchor, probe + anchor);
  }
  return bundle;
}

export function slope(values: number[], warmup: number) {
  const series = values.slice(warmup);
  const center = (series.length - 1) / 2;
  return (
    series.reduce((sum, value, index) => sum + (index - center) * value, 0) /
    series.reduce((sum, _, index) => sum + (index - center) ** 2, 0)
  );
}

/** Aggregate outside Electron. Shallow bytes, not retained sizes; never copy snapshot strings
 * (which may contain evidence) into the diagnostic receipt. */
export async function heapCensus(file: string) {
  const { snapshot, nodes, strings } = JSON.parse(await readFile(file, 'utf8')) as {
    snapshot: { meta: { node_fields: string[]; node_types: string[][] } };
    nodes: number[];
    strings: string[];
  };
  const fields = snapshot.meta.node_fields;
  const kind = fields.indexOf('type'),
    name = fields.indexOf('name'),
    size = fields.indexOf('self_size');
  assert(kind >= 0 && name >= 0 && size >= 0);
  const groups: Record<string, { count: number; bytes: number }> = {};
  const selected = new Set([
    'StatementSync',
    'DatabaseSync',
    'Array',
    'Map',
    'Set',
    'ArrayBuffer',
    'Buffer',
    'Promise',
  ]);
  for (let i = 0; i < nodes.length; i += fields.length) {
    const type = snapshot.meta.node_types[kind]![nodes[i + kind]!]!;
    const constructor = strings[nodes[i + name]!]!;
    const key = type === 'object' && selected.has(constructor) ? 'object:' + constructor : type;
    const group = (groups[key] ??= { count: 0, bytes: 0 });
    group.count++;
    group.bytes += nodes[i + size]!;
  }
  return groups;
}
