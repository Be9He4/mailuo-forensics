import { app } from 'electron';
import { startDesktop } from '../../apps/desktop/electron/main';
import type { WiLiveResult } from '@contracts';

const path = 'C:\\SYNTHETIC\\sample.exe';
const host = 'SYNTHETIC-LIVE';
const entry = {
  path,
  name: 'sample.exe',
  directory: false,
  sizeBytes: '4096',
  attributes: 32,
  label: '',
};
const section = {
  name: '.test',
  virtualBytes: '2048',
  rawBytes: '2048',
  entropy: 8,
  executable: true,
  writable: false,
};
const version = '1.0.0';
void startDesktop({
  liveInspectPort: {
    async run(request): Promise<WiLiveResult> {
      switch (request.kind) {
        case 'probe':
          return { kind: 'probe', available: true, detail: '合成检视 Worker', host };
        case 'fs-roots':
          return {
            kind: request.kind,
            version,
            entries: [
              {
                ...entry,
                path: 'C:\\SYNTHETIC',
                name: 'SYNTHETIC',
                label: '合成根',
                directory: true,
                sizeBytes: '0',
                attributes: 16,
              },
            ],
            limitReached: false,
            skipped: 0,
          };
        case 'fs-list':
        case 'fs-search':
          return { kind: request.kind, version, entries: [entry], limitReached: false, skipped: 0 };
        case 'fs-preview':
          return {
            kind: request.kind,
            version,
            path: request.path,
            sizeBytes: '4096',
            text: null,
            hex: '4d5a0000',
            peStatus: 'parsed',
            truncated: false,
            pe: {
              machine: 'x64',
              is64: true,
              dll: false,
              driver: false,
              dotnet: false,
              subsystem: 'Windows CUI',
              timestamp: '2026-11-30T01:00:00Z',
              entryPoint: '4096',
              imageBase: '18446744073709551615',
              overlayBytes: '0',
              hasSignatureBlob: false,
              sections: [section],
              highEntropySections: [section],
              imports: [{ library: 'kernel32.dll', functions: ['WriteProcessMemory'] }],
              sensitiveImports: ['WriteProcessMemory'],
              importsTruncated: false,
            },
          };
        case 'process-modules':
          return {
            ...request,
            version,
            limitReached: false,
            modules: [
              {
                path,
                baseAddress: '18446744073709551615',
                imageBytes: '9007199254740993',
                fileBytes: null,
              },
            ],
          };
      }
    },
  },
  reportOfflinePort: {
    async run(_raw, sourceReportSha256, action) {
      if (action.kind !== 'export') throw new Error('unexpected action');
      if (action.caseMarks && action.caseMarks.marks[0]?.note !== '已复核的合成备注')
        throw new Error('派生端口未收到工作区当前标注');
      return {
        version,
        kind: 'export',
        directory: 'snapshot-export',
        sourceReportSha256,
        outputDirectory: action.destination,
        ...(action.caseMarks ? { marksSha256: 'a'.repeat(64) } : {}),
        artifacts: [
          {
            relativePath: action.caseMarks ? 'report-with-case-marks.json' : 'report.json',
            sizeBytes: '10',
            sha256: 'b'.repeat(64),
          },
        ],
      };
    },
  },
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
