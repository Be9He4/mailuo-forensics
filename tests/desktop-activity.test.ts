import { afterEach, expect, it, vi } from 'vitest';
import { activityRefresh } from '../apps/desktop/src/lib/activity-refresh';
import { loadTheme, saveTheme } from '../apps/desktop/src/lib/theme';
import { previewHandler, allowedOfflineRequest } from '../apps/desktop/electron/preview-protocol';
import { matchesParent } from '../apps/desktop/rich/parent-origin';
import { resolve } from 'node:path';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('coalesces bursts, polls only while active and cancels pending reads on teardown', async () => {
  vi.useFakeTimers();
  let active = true;
  const read = vi.fn(async () => {});
  const refresh = activityRefresh(read, () => active);
  refresh.invalidate();
  refresh.invalidate();
  await vi.advanceTimersByTimeAsync(30);
  expect(read).toHaveBeenCalledTimes(1);
  active = false;
  await vi.advanceTimersByTimeAsync(9000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
  refresh.invalidate();
  refresh.stop();
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(2);
});
it('restores the saved theme and tolerates unavailable storage', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: storage.get.bind(storage),
    setItem: storage.set.bind(storage),
  });
  expect(loadTheme()).toBe('dark');
  saveTheme('light');
  expect(loadTheme()).toBe('light');
  vi.stubGlobal('localStorage', undefined);
  expect(loadTheme()).toBe('dark');
  expect(() => saveTheme('light')).not.toThrow();
});
it('serves preview assets only with preview CORS; distinguishes missing files and read failures', async () => {
  const fetchFile = vi.fn(async () => new Response('asset'));
  const serve = previewHandler(resolve('apps/desktop'), vi.fn(), fetchFile, 'file:');
  const request = (name: string) =>
    new Request('mailuo-preview://app/' + name, { headers: { origin: 'https://foreign.invalid' } });
  const ok = await serve(request('rich-preview.html'));
  expect(ok.status).toBe(200);
  expect(ok.headers.get('access-control-allow-origin')).toBe('mailuo-preview://app');
  expect((await serve(request('no-such-file.js'))).status).toBe(404);
  fetchFile.mockRejectedValueOnce(new Error('unreadable'));
  expect((await serve(request('rich-preview.html'))).status).toBe(500);
  expect(allowedOfflineRequest('not a URL')).toBe(false);
  expect(allowedOfflineRequest('https://example.org')).toBe(false);
  expect(allowedOfflineRequest('mailuo-preview://app/frame.js')).toBe(true);
});

it('binds messages to the embedding dev origin and accepts opaque file origins only for the file parent', () => {
  expect(matchesParent('null', 'file://')).toBe(true);
  expect(matchesParent('null', 'null')).toBe(false);
  expect(matchesParent('http://127.0.0.1:5173', 'http://127.0.0.1:5173')).toBe(true);
  expect(matchesParent('https://foreign.invalid', 'http://127.0.0.1:5173')).toBe(false);
});
