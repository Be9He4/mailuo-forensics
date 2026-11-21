/** Public synthetic report, never derived from host data. */
export function syntheticReport() {
  return {
    tool: 'LovelyWinInspect SYNTHETIC',
    started: '2026-10-28T01:00:00+08:00',
    finished: '2026-10-28T01:01:00+08:00',
    lookback_days: 1,
    host: {
      hostname: 'SYNTHETIC-081',
      is_admin: false,
      boot_time: null,
      adapters: [{ name: 'Synthetic adapter', ips: ['192.0.2.1'], up: true, physical: false }],
    },
    processes: Array.from({ length: 130 }, (_, pid) => ({
      pid,
      name: `合成进程-${pid}`,
      path: 'C:\\合成样本\\process.exe',
      risk: pid % 2 ? 'High' : 'Low',
      cmdline: 'display only',
      memory_kb: '18446744073709551615',
    })),
    connections: [],
    dns_cache: [null, { name: 'future', risk: 'FutureRisk', ttl: 'wrong', unknown: 'retained' }],
    neighbors: [],
    persistence: [],
    accounts: [],
    group_members: [],
    sessions: [],
    events: [],
    files: [
      {
        name: 'large',
        size: '18446744073709551615',
        modified: '2026-10-28T00:01:02.123456789+08:00',
      },
    ],
    registry: { unexpected: true },
    shadow_copies: null,
    baseline: [{ title: 'synthetic baseline', status: 'Warn', severity: 'Medium' }],
    findings: [],
    timeline: [],
    stages: [{ stage: 'synthetic stage', status: 'Done' }],
    marks: [],
    errors: ['SYNTHETIC ERROR'],
    log_gaps: ['SYNTHETIC GAP'],
    future_root: { retained: true },
  };
}
