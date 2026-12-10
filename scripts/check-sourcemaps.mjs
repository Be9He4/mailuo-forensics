// Build diagnostics stay beside the CJS files, outside the release ASAR allowlist.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
for (const [name, entry] of [
  ['main', 'entry'],
  ['preload', 'preload'],
]) {
  const map = JSON.parse(await readFile(`dist/${name}.cjs.map`, 'utf8'));
  assert.equal(map.version, 3);
  assert.ok(
    map.mappings.length &&
      map.sources.some((source) => source.endsWith('/electron/' + entry + '.ts')),
    `Invalid ${name} sourcemap`,
  );
}
