// Local source-tree mode must be explicit; packaged replays never use a CLI override.
import { join, resolve } from 'node:path';

export function ntfsSmokeRuntime(appRoot: string, workspace: string, local: boolean) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  env.MAILUO_REPO_ROOT = appRoot;
  env.MAILUO_DATA_ROOT = workspace;
  for (const key of ['MAILUO_DEV_URL', 'ELECTRON_RUN_AS_NODE']) delete env[key];
  if (!local) delete env.MAILUO_LC_CLI;
  const cli =
    (local && env.MAILUO_LC_CLI ? resolve(env.MAILUO_LC_CLI) : undefined) ??
    join(
      appRoot,
      'third-party/LovelyCarve/src-tauri/target/debug',
      !local || process.platform === 'win32' ? 'lovelycarve-cli.exe' : 'lovelycarve-cli',
    );
  if (local) env.MAILUO_LC_CLI = cli;
  return {
    cli,
    env,
    executablePath: local ? undefined : join(appRoot, 'electron/electron.exe'),
    python: local
      ? (process.env.MAILUO_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'))
      : 'python',
  };
}
