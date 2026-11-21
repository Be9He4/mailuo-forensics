// Synthetic protocol peer for adapter failure/framing tests only. Never used by application code.
import { createInterface } from 'node:readline';
const lines = createInterface({ input: process.stdin });
const received = [];
lines.on('line', (line) => {
  const request = JSON.parse(line);
  received.push(request.command);
  if (request.command === 'hang') return;
  if (request.command === 'exit') process.exit(19);
  if (request.command === 'oversize') {
    process.stdout.write(Buffer.alloc(16 * 1024 * 1024 + 1, 'x'));
    return;
  }
  if (request.command === 'system get' || request.command === 'history') {
    const result =
      request.command === 'history'
        ? received
        : { session: { protocol: 'jsonl', protocolVersion: Number(process.argv[2]) } };
    process.stdout.write(JSON.stringify({ id: request.id, result }) + '\n');
    return;
  }
  if (request.command === 'forged-id') {
    process.stdout.write(JSON.stringify({ id: 'not-the-request-id', result: true }) + '\n');
    return;
  }
  if (request.command === 'bad-json') {
    process.stdout.write('not-json\n');
    return;
  }
  if (request.command === 'error') {
    process.stdout.write(
      JSON.stringify({
        id: request.id,
        error: { code: 'notFound', message: 'synthetic missing' },
      }) + '\n',
    );
    return;
  }
  process.stderr.write('{"event":"test-only","payload":{}}\n');
  const bytes = Buffer.from(
    JSON.stringify({ id: request.id, result: { text: '中文取证', args: request.args } }) + '\n',
  );
  const split = bytes.indexOf(Buffer.from('中')) + 1;
  process.stdout.write(bytes.subarray(0, split));
  setTimeout(() => process.stdout.write(bytes.subarray(split)), 5);
});
