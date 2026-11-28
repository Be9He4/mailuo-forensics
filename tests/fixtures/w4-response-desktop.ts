import { app } from 'electron';
import { resolve } from 'node:path';
import { startDesktop } from '../../apps/desktop/electron/main';
import { WorkspaceResponseAuditFile } from '@adapters/response-audit-file';
import { fixtureResponseHost, syntheticResponsePort } from './w4-response-fixture';

const path = process.env.MAILUO_DATA_ROOT;
if (!path) throw new Error('Synthetic workspace required');
const file = new WorkspaceResponseAuditFile(resolve(path));
let appends = 0;
void startDesktop({
  responseBackend: { port: syntheticResponsePort(), sha256: fixtureResponseHost.executableSha256 },
  responseAuditFile: {
    source: file.source,
    readText: () => file.readText(),
    appendLine(line) {
      if (++appends === 2) return Promise.reject(new Error('合成审计写失败'));
      return file.appendLine(line);
    },
  },
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
