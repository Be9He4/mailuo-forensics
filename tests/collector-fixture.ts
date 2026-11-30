import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { digest } from './bundle-fixture';

const exec = promisify(execFile);
const goEnv = {
  ...process.env,
  GOTOOLCHAIN: 'local',
  GOWORK: 'off',
  GOFLAGS: '',
  GOPROXY: 'off',
  GOSUMDB: 'off',
  CGO_ENABLED: '0',
};
delete (goEnv as NodeJS.ProcessEnv).GOOS;
delete (goEnv as NodeJS.ProcessEnv).GOARCH;

export async function buildSyntheticCollector(dir: string) {
  await mkdir(dir, { recursive: true });
  const executable = join(
    dir,
    process.platform === 'win32' ? 'MailuoCollector.exe' : 'MailuoCollector',
  );
  const worker = join(dir, 'LovelyWinInspectWorker.exe');
  const manifest = join(dir, 'collector-manifest.json');
  await Promise.all([
    exec('go', ['build', '-buildvcs=false', '-o', executable, '.'], {
      cwd: resolve('apps/collector'),
      env: goEnv,
      timeout: 120_000,
    }),
    exec(
      'go',
      ['build', '-buildvcs=false', '-o', worker, resolve('tests/fixtures/collector-worker.go')],
      {
        env: goEnv,
        timeout: 120_000,
      },
    ),
  ]);
  const pin = {
    version: '1.0.0',
    collectorVersion: '0.10.0',
    worker: {
      file: 'LovelyWinInspectWorker.exe',
      sha256: digest(await readFile(worker)),
      upstreamCommit: '525087c48a96967705936ed2de3c736385e69931',
    },
  };
  await writeFile(manifest, JSON.stringify(pin));
  return {
    executable,
    worker,
    manifest,
    pin,
    async invoke(args: string[], scenario = 'complete') {
      try {
        const p = await exec(executable, args, {
          env: { ...process.env, MAILUO_SYNTHETIC_COLLECTOR: scenario },
          timeout: 45_000,
        });
        return { code: 0, stdout: p.stdout, stderr: p.stderr };
      } catch (error) {
        const e = error as { code?: number; stderr?: string; stdout?: string };
        if (typeof e.code !== 'number') throw error;
        return { code: e.code, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
      }
    },
  };
}
