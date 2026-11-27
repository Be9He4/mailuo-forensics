import type { ElectronApplication } from 'playwright';

/** Test-only rows to exercise SMB controls without creating a mount or share.
 * Synthetic IDs still pass through the real application ownership guard. */
export async function installE6cSafeIpc(app: ElectronApplication, mountId: string) {
  await app.evaluate(({ ipcMain }, id) => {
    const original = (ipcMain as any)._invokeHandlers.get('mailuo:invoke');
    const state = { requests: [] as { operation: string; confirmed?: boolean }[], rows: '' };
    (globalThis as any).e6c = state;
    ipcMain.removeHandler('mailuo:invoke');
    ipcMain.handle('mailuo:invoke', (event, request) => {
      const { operation, confirmed } = request;
      if (operation.startsWith('mounts.') || operation === 'disks.list')
        state.requests.push({ operation, confirmed });
      if (operation === 'disks.list' || operation === 'mounts.create')
        throw new Error('E6-C smoke safety guard: no raw devices or real mount');
      if (
        ['mounts.delete', 'mounts.share', 'mounts.unshare'].includes(operation) &&
        request.mountId !== id
      )
        throw new Error('E6-C smoke safety guard: only the unowned synthetic ID is permitted');
      if (operation === 'mounts.list' && state.rows) {
        const share =
          state.rows === 'shared'
            ? {
                mount_id: id,
                share_name: 'fixture',
                local_path: 'X:\\',
                unc_path: '\\\\fixture.invalid\\fixture',
                running: true,
              }
            : null;
        return {
          ok: true,
          data: [
            {
              id,
              image_id: 'fixture',
              root_node_id: 'root',
              mount_point: 'X:\\',
              running: true,
              share,
            },
          ],
        };
      }
      return original(event, request);
    });
  }, mountId);
}

export function e6cRows(app: ElectronApplication, mode: '' | 'local' | 'shared') {
  return app.evaluate((_, state) => {
    (globalThis as any).e6c.rows = state;
  }, mode);
}

export function e6cRequests(
  app: ElectronApplication,
): Promise<{ operation: string; confirmed?: boolean }[]> {
  return app.evaluate(() => (globalThis as any).e6c.requests);
}
