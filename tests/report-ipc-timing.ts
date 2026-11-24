/** Test-only Electron IPC observer: production handler still executes every request. */
import type { AppRequest } from '@contracts';
import type { ElectronApplication } from 'playwright';
export async function observeReportIpc(
  app: ElectronApplication,
  additionalOperations: string[] = [],
) {
  await app.evaluate(({ ipcMain }, operations) => {
    const state = { requests: [] as any[], held: [] as (() => void)[], hold: '' };
    (globalThis as any).reportTest = state;
    const original = (ipcMain as any)._invokeHandlers.get('mailuo:invoke');
    ipcMain.removeHandler('mailuo:invoke');
    ipcMain.handle('mailuo:invoke', async (event, request) => {
      if (request.operation.startsWith('acquisition.') || operations.includes(request.operation))
        state.requests.push({ ...request });
      const result = await original(event, request);
      if (request.operation === state.hold)
        await new Promise<void>((resolve) => state.held.push(resolve));
      return result;
    });
  }, additionalOperations);
}
export async function hold(app: ElectronApplication, operation: string) {
  await app.evaluate((_, value) => {
    (globalThis as any).reportTest.hold = value;
  }, operation);
}
export async function release(app: ElectronApplication) {
  await app.evaluate(() => {
    const s = (globalThis as any).reportTest;
    s.hold = '';
    for (const done of s.held.splice(0)) done();
  });
}
export async function requests(app: ElectronApplication): Promise<AppRequest[]> {
  return app.evaluate(() => (globalThis as any).reportTest.requests);
}
export async function waitHeld(app: ElectronApplication) {
  for (let i = 0; i < 100; i++) {
    if (await app.evaluate(() => (globalThis as any).reportTest.held.length)) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Expected held IPC reply');
}
