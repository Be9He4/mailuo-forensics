import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fixturePython } from './fixture-python';

export async function makeRaidCryptoFixtures(mode: 'native' | 'desktop') {
  await mkdir('.work', { recursive: true });
  const root = await mkdtemp(resolve('.work', `lc-raid-crypto-e5-${mode}-`));
  execFileSync(fixturePython(), [resolve('scripts/make-lc-raid-crypto-e5.py'), root], {
    stdio: 'inherit',
  });
  const workspace = join(root, 'workspace');
  await mkdir(workspace);
  return { root, workspace, sources: join(root, 'sources'), oracle: join(root, 'oracle') };
}
