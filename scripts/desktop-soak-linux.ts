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

function evidenceField(maps: string, key: string) {
  const match = new RegExp(`^${key}:\\s+(\\d+) kB$`, 'm').exec(maps);
  assert(match, `No ${key} in smaps_rollup`);
  return Number(match[1]);
}

/** The probe is injected only into the isolated bundle, never exposed via IPC. */
export function instrumentMain(bundle: string) {
  const anchors = [
    [
      '  const sequentialReads = new SequentialReads(',
      `  globalThis.__mailuoSoakRegistries = () => ({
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
