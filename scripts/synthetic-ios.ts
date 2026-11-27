import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
export function mintSlowIos(source: string) {
  const generator = resolve(
    'third-party/LovelyCarve/src-tauri/vendor/ios-backup/tools/mint_encrypted_backup.py',
  );
  const made = spawnSync(
    'python',
    [
      '-c',
      "import sys,pathlib; p,out,dpic=sys.argv[1:]; s=pathlib.Path(p).read_text(encoding='utf-8').replace('DPIC = 1_000','DPIC = '+dpic); sys.argv=[p,out]; exec(compile(s,p,'exec'),{'__name__':'__main__','print':lambda *a,**k:None})",
      generator,
      source,
      // A fast Windows Release job can finish the smaller fixture before the UI sends cancellation.
      process.platform === 'win32' ? '12_000_000' : '2_000_000',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(made.status, 0, 'synthetic slow fixture generation failed');
}
