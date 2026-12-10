import { afterEach, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { LovelyCarveSession } from '@adapters/lovelycarve';

const sessions: LovelyCarveSession[] = [];
function session(timeoutMs = 2000, version?: number, requireScopedCaseHome = false) {
  const instance = new LovelyCarveSession(process.execPath, {
    prefixArgs: [
      resolve('tests/fixtures/protocol-peer.mjs'),
      ...(version === undefined ? [] : [String(version)]),
    ],
    timeoutMs,
    requireV3: version !== undefined,
    requireScopedCaseHome,
  });
  sessions.push(instance);
  return instance;
}
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((item) => item.close()));
});
describe('CLI v3 adapter using an explicitly synthetic test peer', () => {
  it('reassembles split UTF-8, ignores stderr diagnostics, and keeps requests associated', async () => {
    const peer = session();
    expect(
      await Promise.all([peer.request('one', { n: 1 }), peer.request('two', { n: 2 })]),
    ).toEqual([
      { text: '中文取证', args: { n: 1 } },
      { text: '中文取证', args: { n: 2 } },
    ]);
  });
  it('retains backend errors without breaking subsequent valid requests', async () => {
    const peer = session();
    await expect(peer.request('error')).rejects.toMatchObject({ code: 'notFound' });
    await expect(peer.request('next')).resolves.toMatchObject({ text: '中文取证' });
  });
  it('invalidates a malformed session rather than publishing a fake result', async () => {
    const peer = session();
    await expect(peer.request('bad-json')).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL' });
    await expect(peer.request('next')).rejects.toMatchObject({ code: 'ENGINE_SESSION_CLOSED' });
  });
  it('times out and invalidates the session so a late response cannot corrupt later requests', async () => {
    const peer = session(400);
    await expect(peer.request('hang')).rejects.toMatchObject({ code: 'ENGINE_TIMEOUT' });
    await expect(peer.request('next')).rejects.toMatchObject({ code: 'ENGINE_SESSION_CLOSED' });
  });
  it('reports a missing executable as a real startup failure', async () => {
    const peer = new LovelyCarveSession(resolve('tests/fixtures/nonexistent-engine'));
    sessions.push(peer);
    await expect(peer.request('system get')).rejects.toMatchObject({ code: 'ENGINE_START' });
  });
  it('verifies JSONL v3 once before forwarding operations', async () => {
    const peer = session(2000, 3);
    await peer.request('one');
    await expect(peer.request('history')).resolves.toEqual(['system get', 'one', 'history']);
  });
  it('rejects an incompatible protocol before forwarding the operation', async () => {
    const peer = session(2000, 2);
    await expect(peer.request('one')).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL_VERSION' });
    await expect(peer.request('history')).rejects.toMatchObject({ code: 'ENGINE_SESSION_CLOSED' });
  });
  it('keeps registry commands off the wire when the CLI cannot isolate its data home', async () => {
    const peer = session(2000, 3, true);
    for (const command of [
      'cases create',
      'cases open',
      'cases list',
      'cases edit',
      'cases delete',
    ])
      await expect(peer.request(command)).rejects.toMatchObject({
        code: 'CASE_REGISTRY_UNSUPPORTED',
      });
    await expect(peer.request('history')).resolves.toEqual(['system get', 'history']);
  });
  it('rejects a forged correlation ID and retires the session', async () => {
    const peer = session(2000, 3);
    await expect(peer.request('forged-id')).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL' });
    await expect(peer.request('history')).rejects.toMatchObject({ code: 'ENGINE_SESSION_CLOSED' });
  });
  it('keeps oversized requests off the wire and rejects oversized responses', async () => {
    const peer = session(8000, 3);
    await expect(peer.request('one', { text: 'x'.repeat(16 * 1024 * 1024) })).rejects.toMatchObject(
      {
        code: 'REQUEST_SIZE',
      },
    );
    await expect(peer.request('history')).resolves.toEqual(['system get', 'history']);
    await expect(peer.request('oversize')).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL' });
    await expect(peer.request('history')).rejects.toMatchObject({ code: 'ENGINE_SESSION_CLOSED' });
  }, 10000);
  it('reports an abnormal child exit and prevents reuse', async () => {
    const peer = session(2000, 3);
    await expect(peer.request('exit')).rejects.toMatchObject({ code: 'ENGINE_EXIT' });
    await expect(peer.request('history')).rejects.toMatchObject({ code: 'ENGINE_SESSION_CLOSED' });
  });
});
it('rejects a line on the first excess byte even if no delimiter has arrived', async () => {
  const peer = session();
  const pending = new Promise<void>((resolve, reject) => {
    Reflect.get(peer, 'pending').set('test', {
      resolve,
      reject,
      timer: setTimeout(() => reject(new Error('no rejection')), 500),
    });
  });
  const push = (b: Buffer) => Reflect.get(peer, 'consume').call(peer, b);
  const block = Buffer.alloc(65536, 97);
  for (let i = 0; i < 256; i++) push(block);
  expect(Reflect.get(peer, 'invalid')).toBe(false);
  push(Buffer.from([0xe4])); // incomplete UTF-8 still counts as a wire byte
  await expect(pending).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL' });
  expect(Reflect.get(peer, 'fragments')).toEqual([]);
});
