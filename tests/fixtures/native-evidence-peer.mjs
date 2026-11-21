// Synthetic fixed-baseline session peer. No production fallback uses this file.
import { createInterface } from 'node:readline';
import { readFile, readdir, stat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
let root;
const lines = createInterface({ input: process.stdin });
const queue = [];
let running = false;
lines.on('line', (line) => {
  queue.push(
    JSON.parse(line, (_key, value, context) =>
      typeof value === 'number' && !Number.isSafeInteger(value) ? context.source : value,
    ),
  );
  void drain();
});
async function drain() {
  if (running) return;
  running = true;
  while (queue.length) {
    const request = queue.shift();
    try {
      const { command, args } = request;
      let result;
      if (command === 'system get') result = { fixture: true, protocol: 3 };
      else if (command === 'images open') {
        root = args.path;
        if (root.endsWith('bad.img')) throw new Error('synthetic unsupported image');
        const metadata = await stat(root, { bigint: true });
        result = {
          id: 'synthetic-image',
          format: 'synthetic-directory',
          sourceIdentity: {
            path: await realpath(root),
            device: String(metadata.dev),
            fileId: String(metadata.ino),
          },
        };
      } else if (command === 'files list') {
        const names = (await readdir(root)).sort();
        const start = args.cursor ? Number(args.cursor) : 0;
        const selected = names.slice(start, start + args.pageSize);
        result = {
          items: await Promise.all(
            selected.map(async (name) => ({
              id: `opaque:${name}`,
              name,
              kind: 'file',
              size:
                name === 'huge.bin'
                  ? JSON.rawJSON('9007199254740999')
                  : (await readFile(join(root, name))).length,
              timestamps: { modified: null },
              deleted: name === 'deleted.txt',
              future_field: 'preserved',
            })),
          ),
          nextCursor: start + args.pageSize < names.length ? String(start + args.pageSize) : null,
          truncated: false,
        }; // Total intentionally unknown, as allowed by the native schema.
      } else if (command === 'files read') {
        const name = args.nodeId.slice('opaque:'.length);
        const bytes = await readFile(join(root, name));
        if (name === 'huge.bin') {
          result = {
            encoding: 'hex',
            data: Buffer.from('ranges').toString('hex'),
            receivedOffset: String(args.offset),
          };
        } else {
          result = {
            encoding: 'hex',
            data: bytes.subarray(args.offset, args.offset + args.length).toString('hex'),
          };
          if (name === 'short.bin') result.data = result.data.slice(0, -2);
          if (name === 'malformed.bin') result.data = 'a';
        }
      } else throw new Error('unmapped command');
      process.stdout.write(JSON.stringify({ id: request.id, result }) + '\n');
    } catch (error) {
      process.stdout.write(
        JSON.stringify({
          id: request.id,
          error: { code: 'syntheticError', message: error.message },
        }) + '\n',
      );
    }
  }
  running = false;
}
