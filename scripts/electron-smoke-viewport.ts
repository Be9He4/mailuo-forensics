import { expect, type ElectronApplication, type Page } from 'playwright/test';

export async function resizeSmokeViewport(
  app: ElectronApplication,
  page: Page,
  width: number,
  height: number,
) {
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),
    [width, height] as [number, number],
  );
  // Win32 window chrome/DPI rounding can change the renderer's CSS viewport
  // even with an explicit content size. Pin the CSS layout under test.
  if (process.platform === 'win32') await page.setViewportSize({ width, height });
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}
