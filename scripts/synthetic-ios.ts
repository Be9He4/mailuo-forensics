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
      "import sys,pathlib; p=sys.argv[1]; out=sys.argv[2]; s=pathlib.Path(p).read_text(encoding='utf-8').replace('DPIC = 1_000','DPIC = 2_000_000'); sys.argv=[p,out]; exec(compile(s,p,'exec'),{'__name__':'__main__','print':lambda *a,**k:None})",
      generator,
      source,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(made.status, 0, 'synthetic slow fixture generation failed');
}
