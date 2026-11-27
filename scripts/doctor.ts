import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createWindowsCollection } from '@adapters/wininspect-collection';
const baseline = JSON.parse(await readFile('baseline.lock.json', 'utf8'));
console.log('脉络智证环境检查');
console.log(
  JSON.stringify(
    {
      platform: process.platform,
      node: process.versions.node,
      sqlite: process.versions.sqlite,
      baseline: baseline.counts,
    },
    null,
    2,
  ),
);
for (const source of baseline.sources) {
  const result = spawnSync('git', ['-C', `third-party/${source.name}`, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  });
  console.log(
    `${source.name}: ${result.stdout?.trim() === source.commit ? 'baseline matches' : 'baseline missing or mismatched'}`,
  );
}
const cli =
  process.env.MAILUO_LC_CLI ??
  resolve(
    'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' +
      (process.platform === 'win32' ? '.exe' : ''),
  );
try {
  await access(cli);
  console.log('CLI binary: found (run engine probe to validate protocol)');
} catch {
  console.log('CLI binary: unavailable');
}
const collector = createWindowsCollection({
  repoRoot: resolve('.'),
  dataRoot: resolve('.'),
  baseline,
  sources: () => [],
});
console.log(JSON.stringify(await collector.probe(), null, 2));
