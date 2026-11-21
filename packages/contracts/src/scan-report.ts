/** Field types from fixed LovelyWinInspect 0.1.1 model.rs; no runtime host access. */
export type ScanFieldSpec = {
  kind: 'text' | 'integer' | 'boolean' | 'time' | 'strings' | 'enum' | 'collection';
  nullable: boolean;
  bits?: number;
  signed?: boolean;
  values?: readonly string[];
};
export const scanReportModels = {
  HostInfo: {
    hostname: {
      kind: 'text',
      nullable: false,
    },
    os_name: {
      kind: 'text',
      nullable: false,
    },
    os_version: {
      kind: 'text',
      nullable: false,
    },
    build: {
      kind: 'text',
      nullable: false,
    },
    arch: {
      kind: 'text',
      nullable: false,
    },
    ip: {
      kind: 'text',
      nullable: false,
    },
    mac: {
      kind: 'text',
      nullable: false,
    },
    domain: {
      kind: 'text',
      nullable: false,
    },
    is_domain: {
      kind: 'boolean',
      nullable: false,
    },
    current_user: {
      kind: 'text',
      nullable: false,
    },
    is_admin: {
      kind: 'boolean',
      nullable: false,
    },
    boot_time: {
      kind: 'time',
      nullable: true,
    },
    uptime_secs: {
      kind: 'integer',
      nullable: false,
      bits: 64,
      signed: false,
    },
    install_date: {
      kind: 'time',
      nullable: true,
    },
    timezone: {
      kind: 'text',
      nullable: false,
    },
    av_product: {
      kind: 'text',
      nullable: false,
    },
    av_realtime: {
      kind: 'boolean',
      nullable: true,
    },
    adapters: {
      kind: 'collection',
      nullable: false,
    },
  },
  AdapterInfo: {
    name: {
      kind: 'text',
      nullable: false,
    },
    description: {
      kind: 'text',
      nullable: false,
    },
    mac: {
      kind: 'text',
      nullable: false,
    },
    ips: {
      kind: 'strings',
      nullable: false,
    },
    gateways: {
      kind: 'strings',
      nullable: false,
    },
    up: {
      kind: 'boolean',
      nullable: false,
    },
    physical: {
      kind: 'boolean',
      nullable: false,
    },
  },
  ProcessInfo: {
    pid: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    ppid: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    name: {
      kind: 'text',
      nullable: false,
    },
    parent_name: {
      kind: 'text',
      nullable: false,
    },
    path: {
      kind: 'text',
      nullable: false,
    },
    cmdline: {
      kind: 'text',
      nullable: false,
    },
    user: {
      kind: 'text',
      nullable: false,
    },
    start_time: {
      kind: 'time',
      nullable: true,
    },
    threads: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    memory_kb: {
      kind: 'integer',
      nullable: false,
      bits: 64,
      signed: false,
    },
    sign: {
      kind: 'enum',
      nullable: false,
      values: ['NotChecked', 'Signed', 'Unsigned', 'Missing'],
    },
    net_conns: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  ConnInfo: {
    proto: {
      kind: 'text',
      nullable: false,
    },
    local_addr: {
      kind: 'text',
      nullable: false,
    },
    local_port: {
      kind: 'integer',
      nullable: false,
      bits: 16,
      signed: false,
    },
    remote_addr: {
      kind: 'text',
      nullable: false,
    },
    remote_port: {
      kind: 'integer',
      nullable: false,
      bits: 16,
      signed: false,
    },
    state: {
      kind: 'text',
      nullable: false,
    },
    pid: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    process: {
      kind: 'text',
      nullable: false,
    },
    path: {
      kind: 'text',
      nullable: false,
    },
    external: {
      kind: 'boolean',
      nullable: false,
    },
    domain: {
      kind: 'text',
      nullable: false,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  DnsCacheEntry: {
    name: {
      kind: 'text',
      nullable: false,
    },
    rtype: {
      kind: 'text',
      nullable: false,
    },
    data: {
      kind: 'text',
      nullable: false,
    },
    ttl: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  NeighborEntry: {
    ip: {
      kind: 'text',
      nullable: false,
    },
    mac: {
      kind: 'text',
      nullable: false,
    },
    interface: {
      kind: 'text',
      nullable: false,
    },
    state: {
      kind: 'text',
      nullable: false,
    },
    is_static: {
      kind: 'boolean',
      nullable: false,
    },
    is_gateway: {
      kind: 'boolean',
      nullable: false,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  PersistItem: {
    kind: {
      kind: 'enum',
      nullable: false,
      values: [
        'RunKey',
        'Service',
        'ScheduledTask',
        'StartupFolder',
        'Ifeo',
        'Winlogon',
        'AppInit',
        'Lsa',
        'Wmi',
        'ComHijack',
        'BootExecute',
        'NetshHelper',
        'Accessibility',
        'FailureCommand',
        'LogonScript',
        'PsProfile',
        'AppCertDlls',
        'KnownDlls',
        'Wow64',
        'PrintMonitor',
        'TimeProvider',
        'ActiveSetup',
        'FileAssoc',
        'ScreenSaver',
        'PortProxy',
        'FirewallRule',
        'RootCert',
      ],
    },
    name: {
      kind: 'text',
      nullable: false,
    },
    location: {
      kind: 'text',
      nullable: false,
    },
    command: {
      kind: 'text',
      nullable: false,
    },
    image: {
      kind: 'text',
      nullable: false,
    },
    sign: {
      kind: 'enum',
      nullable: false,
      values: ['NotChecked', 'Signed', 'Unsigned', 'Missing'],
    },
    enabled: {
      kind: 'boolean',
      nullable: false,
    },
    extra: {
      kind: 'text',
      nullable: false,
    },
    time: {
      kind: 'time',
      nullable: true,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  Account: {
    name: {
      kind: 'text',
      nullable: false,
    },
    full_name: {
      kind: 'text',
      nullable: false,
    },
    comment: {
      kind: 'text',
      nullable: false,
    },
    rid: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    is_admin: {
      kind: 'boolean',
      nullable: false,
    },
    disabled: {
      kind: 'boolean',
      nullable: false,
    },
    locked: {
      kind: 'boolean',
      nullable: false,
    },
    pwd_never_expires: {
      kind: 'boolean',
      nullable: false,
    },
    pwd_not_required: {
      kind: 'boolean',
      nullable: false,
    },
    last_logon: {
      kind: 'time',
      nullable: true,
    },
    num_logons: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    bad_pw_count: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    pwd_age_days: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    groups: {
      kind: 'strings',
      nullable: false,
    },
    created: {
      kind: 'time',
      nullable: true,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  GroupMember: {
    group: {
      kind: 'text',
      nullable: false,
    },
    member: {
      kind: 'text',
      nullable: false,
    },
    kind: {
      kind: 'text',
      nullable: false,
    },
  },
  SessionInfo: {
    kind: {
      kind: 'text',
      nullable: false,
    },
    id: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    user: {
      kind: 'text',
      nullable: false,
    },
    state: {
      kind: 'text',
      nullable: false,
    },
    station: {
      kind: 'text',
      nullable: false,
    },
    client: {
      kind: 'text',
      nullable: false,
    },
    client_ip: {
      kind: 'text',
      nullable: false,
    },
    logon_time: {
      kind: 'time',
      nullable: true,
    },
    active_secs: {
      kind: 'integer',
      nullable: false,
      bits: 64,
      signed: false,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  EventRecord: {
    time: {
      kind: 'time',
      nullable: true,
    },
    channel: {
      kind: 'text',
      nullable: false,
    },
    event_id: {
      kind: 'integer',
      nullable: false,
      bits: 32,
      signed: false,
    },
    title: {
      kind: 'text',
      nullable: false,
    },
    user: {
      kind: 'text',
      nullable: false,
    },
    source_ip: {
      kind: 'text',
      nullable: false,
    },
    logon_type: {
      kind: 'text',
      nullable: false,
    },
    process: {
      kind: 'text',
      nullable: false,
    },
    detail: {
      kind: 'text',
      nullable: false,
    },
    severity: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    tactic: {
      kind: 'enum',
      nullable: true,
      values: [
        'InitialAccess',
        'Execution',
        'Persistence',
        'PrivilegeEscalation',
        'DefenseEvasion',
        'CredentialAccess',
        'Discovery',
        'LateralMovement',
        'CommandAndControl',
        'Impact',
      ],
    },
  },
  FileArtifact: {
    kind: {
      kind: 'enum',
      nullable: false,
      values: [
        'RecentFile',
        'WebChange',
        'Prefetch',
        'RecentDoc',
        'Hosts',
        'PsHistory',
        'Bam',
        'RunMru',
        'RdpOutbound',
        'Software',
        'Usb',
        'AltStream',
      ],
    },
    path: {
      kind: 'text',
      nullable: false,
    },
    name: {
      kind: 'text',
      nullable: false,
    },
    size: {
      kind: 'integer',
      nullable: false,
      bits: 64,
      signed: false,
    },
    created: {
      kind: 'time',
      nullable: true,
    },
    modified: {
      kind: 'time',
      nullable: true,
    },
    sign: {
      kind: 'enum',
      nullable: false,
      values: ['NotChecked', 'Signed', 'Unsigned', 'Missing'],
    },
    sha256: {
      kind: 'text',
      nullable: false,
    },
    note: {
      kind: 'text',
      nullable: false,
    },
    origin: {
      kind: 'text',
      nullable: false,
    },
    streams: {
      kind: 'strings',
      nullable: false,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  RegItem: {
    category: {
      kind: 'enum',
      nullable: false,
      values: [
        'UserAssist',
        'ShimCache',
        'MuiCache',
        'RecentDocs',
        'TypedPaths',
        'SearchTerm',
        'FileDialog',
        'Network',
        'MappedDrive',
        'Office',
        'ToolUsage',
        'Timeline',
      ],
    },
    name: {
      kind: 'text',
      nullable: false,
    },
    value: {
      kind: 'text',
      nullable: false,
    },
    location: {
      kind: 'text',
      nullable: false,
    },
    user: {
      kind: 'text',
      nullable: false,
    },
    time: {
      kind: 'time',
      nullable: true,
    },
    note: {
      kind: 'text',
      nullable: false,
    },
    risk: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    reasons: {
      kind: 'strings',
      nullable: false,
    },
  },
  ShadowCopy: {
    id: {
      kind: 'text',
      nullable: false,
    },
    volume: {
      kind: 'text',
      nullable: false,
    },
    device: {
      kind: 'text',
      nullable: false,
    },
    created: {
      kind: 'time',
      nullable: true,
    },
  },
  BaselineCheck: {
    id: {
      kind: 'text',
      nullable: false,
    },
    group: {
      kind: 'text',
      nullable: false,
    },
    title: {
      kind: 'text',
      nullable: false,
    },
    expected: {
      kind: 'text',
      nullable: false,
    },
    actual: {
      kind: 'text',
      nullable: false,
    },
    status: {
      kind: 'enum',
      nullable: false,
      values: ['Pass', 'Fail', 'Warn', 'Unknown'],
    },
    severity: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    advice: {
      kind: 'text',
      nullable: false,
    },
  },
  Finding: {
    time: {
      kind: 'time',
      nullable: true,
    },
    category: {
      kind: 'enum',
      nullable: false,
      values: ['Process', 'Network', 'Persistence', 'Account', 'EventLog', 'File', 'Baseline'],
    },
    severity: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    object: {
      kind: 'text',
      nullable: false,
    },
    title: {
      kind: 'text',
      nullable: false,
    },
    detail: {
      kind: 'text',
      nullable: false,
    },
    target: {
      kind: 'text',
      nullable: false,
    },
    tactic: {
      kind: 'enum',
      nullable: true,
      values: [
        'InitialAccess',
        'Execution',
        'Persistence',
        'PrivilegeEscalation',
        'DefenseEvasion',
        'CredentialAccess',
        'Discovery',
        'LateralMovement',
        'CommandAndControl',
        'Impact',
      ],
    },
    technique: {
      kind: 'text',
      nullable: false,
    },
    advice: {
      kind: 'text',
      nullable: false,
    },
  },
  TimelineEvent: {
    time: {
      kind: 'time',
      nullable: false,
    },
    source: {
      kind: 'text',
      nullable: false,
    },
    title: {
      kind: 'text',
      nullable: false,
    },
    detail: {
      kind: 'text',
      nullable: false,
    },
    severity: {
      kind: 'enum',
      nullable: false,
      values: ['Info', 'Low', 'Medium', 'High', 'Critical'],
    },
    tactic: {
      kind: 'enum',
      nullable: true,
      values: [
        'InitialAccess',
        'Execution',
        'Persistence',
        'PrivilegeEscalation',
        'DefenseEvasion',
        'CredentialAccess',
        'Discovery',
        'LateralMovement',
        'CommandAndControl',
        'Impact',
      ],
    },
  },
  StageLog: {
    stage: {
      kind: 'enum',
      nullable: false,
      values: [
        'Host',
        'Registry',
        'Process',
        'Network',
        'Persistence',
        'Account',
        'EventLog',
        'File',
        'Baseline',
        'Analysis',
      ],
    },
    status: {
      kind: 'enum',
      nullable: false,
      values: ['Pending', 'Running', 'Done'],
    },
    started: {
      kind: 'time',
      nullable: true,
    },
    elapsed_ms: {
      kind: 'integer',
      nullable: false,
      bits: 64,
      signed: false,
    },
    summary: {
      kind: 'text',
      nullable: false,
    },
  },
  Mark: {
    key: {
      kind: 'text',
      nullable: false,
    },
    category: {
      kind: 'text',
      nullable: false,
    },
    object: {
      kind: 'text',
      nullable: false,
    },
    tag: {
      kind: 'enum',
      nullable: true,
      values: ['Malicious', 'Suspicious', 'FalsePositive', 'Handled'],
    },
    note: {
      kind: 'text',
      nullable: false,
    },
    time: {
      kind: 'time',
      nullable: false,
    },
  },
  Message: {
    message: {
      kind: 'text',
      nullable: false,
    },
  },
} as const satisfies Record<string, Record<string, ScanFieldSpec>>;
export type ScanModel = keyof typeof scanReportModels;
