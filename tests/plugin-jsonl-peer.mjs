// Test-only peer for inspecting the actual JSONL request envelope.
import { createInterface } from 'node:readline';
for await (const line of createInterface({ input: process.stdin })) {
  const wire = JSON.parse(line);
  const result =
    wire.command === 'system get' ? { session: { protocol: 'jsonl', protocolVersion: 3 } } : wire;
  process.stdout.write(JSON.stringify({ id: wire.id, result }) + '\n');
}
