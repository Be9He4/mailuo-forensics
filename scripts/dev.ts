import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const token = randomBytes(32).toString('hex');
process.env.MAILUO_DEV_TOKEN = token;
const backend = spawn(process.execPath, ['--import', 'tsx', 'scripts/dev-server.ts'], {
  stdio: 'inherit',
  env: { ...process.env, MAILUO_DEV_TOKEN: token },
});
const vite = await createServer();
let electron: ChildProcess | undefined;
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  electron?.kill();
  backend.kill('SIGTERM');
  await vite.close();
}
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
backend.on('exit', (code) => {
  if (!closing) {
    console.error(`Application bridge exited: ${code}`);
    void close();
    process.exitCode = code ?? 1;
  }
});
await vite.listen();
vite.printUrls();
if (!process.argv.includes('--web')) {
  await import('./build-electron.ts');
  const require = createRequire(import.meta.url);
  electron = spawn(require('electron') as string, ['.'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      MAILUO_DEV_URL: 'http://127.0.0.1:5173',
      MAILUO_REPO_ROOT: resolve('.'),
    },
  });
  electron.on('exit', () => void close());
}
