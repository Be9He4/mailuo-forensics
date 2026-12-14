import { analyze } from './boundary-analysis';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
async function files(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map(async (entry) =>
        entry.isDirectory() ? files(join(root, entry.name)) : [join(root, entry.name)],
      ),
    )
  )
    .flat()
    .filter((file) => /\.(ts|vue)$/.test(file));
}
const sources = new Map<string, string>();
for (const root of [
  'apps/desktop/src',
  'packages/modules',
  'packages/adapters/src',
  'packages/domain',
  'packages/contracts',
])
  for (const file of await files(root))
    sources.set(file.replaceAll('\\', '/'), await readFile(file, 'utf8'));
const errors = analyze(sources);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else console.log('Module boundaries verified');
