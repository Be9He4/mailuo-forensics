const [kind, ...args] = process.argv.slice(2);
const field = (name) => args[args.indexOf(name) + 1];
const host = 'SYNTHETIC-LIVE';
const version = '1.0.0';
let output;
switch (kind) {
  case 'live-host':
    output = { kind: 'probe', available: true, host, detail: '合成本机 Worker' };
    break;
  case 'process-modules':
    output = {
      kind,
      version,
      host,
      pid: Number(field('--pid')),
      startTime:
        field('--pid') === '404' ? '2026-11-30T01:00:00.1234568Z' : '2026-11-30T01:00:00.1234567Z',
      limitReached: false,
      modules: [
        {
          path: 'C:\\synthetic\\large.dll',
          baseAddress: '18446744073709551615',
          imageBytes: '9007199254740993',
          fileBytes: '9007199254740995',
        },
      ],
    };
    break;
  case 'fs-list':
  case 'fs-search':
  case 'fs-roots':
    output = { kind, version, entries: [], limitReached: false, skipped: 0 };
    break;
  case 'fs-preview':
    output = {
      kind,
      version,
      path: field('--path'),
      sizeBytes: '1000',
      text: null,
      hex: '66697874757265',
      pe: {
        machine: 'x64',
        is64: true,
        dll: false,
        driver: false,
        dotnet: false,
        subsystem: 'Windows CUI',
        timestamp: null,
        entryPoint: '4096',
        imageBase: '18446744073709551615',
        overlayBytes: '0',
        hasSignatureBlob: false,
        sections: [
          {
            name: '.text',
            rawBytes: '1000',
            virtualBytes: '1000',
            entropy: 7.674,
            executable: true,
            writable: false,
          },
        ],
        highEntropySections: [],
        imports: [],
        sensitiveImports: [],
        importsTruncated: false,
      },
      peStatus: 'parsed',
      truncated: false,
    };
    break;
  default:
    process.exit(2);
}
process.stdout.write(JSON.stringify(output) + '\n');
