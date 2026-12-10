import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { AppBridge } from '@contracts';
const expose = vi.hoisted(() => vi.fn());
vi.mock('electron', async () => ({
  contextBridge: { exposeInMainWorld: expose },
  ipcRenderer: new (await import('node:events')).EventEmitter(),
}));
it('filters event names, strips privileged arguments and releases listeners every round', async () => {
  await import('../apps/desktop/electron/preload');
  const { ipcRenderer } = await import('electron');
  const events = ipcRenderer as unknown as EventEmitter;
  const api: AppBridge = expose.mock.calls[0][1];
  for (let i = 0; i < 40; i++) {
    const receive = vi.fn();
    const off = api.onEvent!(receive);
    events.emit('mailuo:event', {}, 'invalid');
    events.emit('mailuo:event', {}, 'task.updated');
    expect(receive.mock.calls).toEqual([['task.updated']]);
    off();
    expect(events.listenerCount('mailuo:event')).toBe(0);
  }
});
