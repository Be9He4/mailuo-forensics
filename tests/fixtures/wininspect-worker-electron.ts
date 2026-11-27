import { strict as assert } from 'node:assert';
import { appendFile, mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { checkWin32ReparsePoints, win32AttributesAsset } from '@adapters/wininspect-worker-reparse';

// This staged main process has no collection entry point.
async function verify() {
  await app.whenReady();
  const root = join(app.getPath('userData'), '中文 目录');
  await mkdir(join(root, '实际 目录'), { recursive: true });
  await checkWin32ReparsePoints(root, ['实际 目录']);
  await symlink(join(root, '实际 目录'), join(root, '目录 接合点'), 'junction');
  await assert.rejects(checkWin32ReparsePoints(root, ['目录 接合点']), {
    code: 'WI_WORKER_PATH',
    message: /GetFileAttributesW.*0x400/,
  });

  // Only mutate the staging copy, never the build output or pinned source binary.
  await appendFile(join(__dirname, win32AttributesAsset), 'modified smoke fixture');
  await assert.rejects(checkWin32ReparsePoints(root, ['实际 目录']), {
    code: 'WI_WORKER_PATH',
    message: /SHA-256/,
  });
  console.log(
    JSON.stringify({
      electron: process.versions.electron,
      normalPath: 'passed',
      junction: 'WI_WORKER_PATH (0x400)',
      tamperedHelper: 'WI_WORKER_PATH (SHA-256)',
    }),
  );
}

void verify().then(
  () => app.exit(0),
  (error: unknown) => {
    console.error(error);
    app.exit(1);
  },
);
