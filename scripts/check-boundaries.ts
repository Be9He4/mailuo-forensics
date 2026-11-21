import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
async function files(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.isDirectory() ? files(join(root, entry.name)) : [join(root, entry.name)],
      ),
    )
  )
    .flat()
    .filter((file) => /\.(ts|vue)$/.test(file));
}
const errors: string[] = [];
for (const file of await files('apps/desktop/src')) {
  const source = await readFile(file, 'utf8');
  if (/from\s+['"](?:node:|electron|@application|@adapters|@modules)/.test(source))
    errors.push(`${file}: renderer imports privileged code`);
  if (/\bwindow\.mailuo\b/.test(source) && !file.replaceAll('\\', '/').endsWith('lib/bridge.ts'))
    errors.push(`${file}: bridge access must be centralized`);
}
for (const file of await files('packages/modules')) {
  const source = await readFile(file, 'utf8');
  if (/from\s+['"](?:node:|electron|vue|@adapters|@application)/.test(source))
    errors.push(`${file}: business module imports infrastructure`);
}
for (const file of await files('packages/domain')) {
  if (
    /from\s+['"](?:node:|electron|vue|@adapters|@modules|@application)/.test(
      await readFile(file, 'utf8'),
    )
  )
    errors.push(`${file}: domain imports infrastructure`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else console.log('Module boundaries verified');
