// Use the same explicit, sorted file list on NTFS and Linux. Never glob the checkout.
import { createPackageFromFiles, listPackage, statFile } from '@electron/asar';
import { readFile, readdir } from 'node:fs/promises';
import { join, normalize } from 'node:path';

const [source, archive, config] = process.argv.slice(2);
const {
  asarUnpack: [dir],
} = JSON.parse(await readFile(config, 'utf8'));
const names = (await readdir(source, { recursive: true }))
  .map((n) => n.replaceAll('\\', '/'))
  .sort();
await createPackageFromFiles(
  source,
  archive,
  names.map((n) => join(source, n)),
  {},
  { unpackDir: normalize(dir) },
);
const stored = listPackage(archive)
  .map((n) => n.replaceAll('\\', '/').replace(/^\//, ''))
  .sort();
if (JSON.stringify(stored) !== JSON.stringify(names))
  throw new Error('Incomplete ASAR file inventory');
for (const name of stored) {
  const entry = statFile(archive, normalize(name), false);
  if (entry.files) continue;
  const expected = name.startsWith(dir + '/');
  if (
    entry.link ||
    Boolean(entry.unpacked) !== expected ||
    (/\.(exe|dll|node)$/i.test(name) && !expected)
  )
    throw new Error('Invalid ASAR entry: ' + name);
}
