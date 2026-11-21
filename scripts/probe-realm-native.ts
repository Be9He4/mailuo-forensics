/** Read-only fixed CLI preflight against unchanged official Realm test files. */
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root = resolve('.work/realm-fixtures-core-f8752e1');
const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
const session = new LovelyCarveSession(
  resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
  { timeoutMs: 60000 },
);
const result = [];
try {
  const opened = (await session.request('images open', { path: root })) as any;
  const queue = [''];
  const nodes: any[] = [];
  for (let i = 0; i < 10 && queue.length; i++) {
    const p = (await session.request('files list', {
      imageId: opened.id,
      parentId: queue.shift(),
      pageSize: 100,
    })) as any;
    nodes.push(...p.items);
    queue.push(...p.items.filter((n: any) => n.kind === 'dir').map((n: any) => n.id));
  }
  for (const f of manifest.files) {
    const n = nodes.find((n) => n.name === f.name);
    if (!n) throw new Error('Fixture missing');
    try {
      const schema = (await session.request('files realm get', {
        imageId: opened.id,
        nodeId: n.id,
      })) as any;
      const sample = [];
      for (const t of schema.tables) {
        if (t.rowCount && !t.error) {
          try {
            sample.push({
              table: t.name,
              data: await session.request('files realm rows list', {
                imageId: opened.id,
                nodeId: n.id,
                tableNumber: t.tableNumber,
                offset: 0,
                limit: 2,
              }),
            });
          } catch (e) {
            sample.push({ table: t.name, error: String(e) });
          }
        }
      }
      result.push({ name: f.name, schema, sample });
    } catch (e) {
      result.push({ name: f.name, error: String(e) });
    }
  }
  await writeFile(join(root, 'native-preflight.json'), JSON.stringify(result, null, 2));
  console.log(
    JSON.stringify(
      result.map((r: any) => ({
        name: r.name,
        error: r.error,
        tables: r.schema?.tables,
        samples: r.sample?.map((s: any) => ({
          table: s.table,
          returned: s.data?.returned,
          error: s.error,
        })),
      })),
    ),
  );
} finally {
  await session.close();
}
