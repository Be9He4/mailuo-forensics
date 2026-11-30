import { app, BrowserWindow, dialog, ipcMain, protocol, net, session } from 'electron';
import { dirname, join, resolve, relative, isAbsolute, extname } from 'node:path';
import { realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createApplication, type Application } from '@application';

let application: Application;
let window: BrowserWindow | undefined;
let quitting = false;
const root = resolve(process.env.MAILUO_REPO_ROOT ?? app.getAppPath());
const entryUrl = new URL(
  process.env.MAILUO_DEV_URL ?? pathToFileURL(join(root, 'dist/renderer/index.html')).href,
);
const entryDocument = entryUrl.href.split('#', 1)[0];
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mailuo-preview',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function trusted(event: Electron.IpcMainInvokeEvent): boolean {
  if (
    !window ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame
  )
    return false;
  return event.senderFrame.url.split('#', 1)[0] === entryDocument;
}
function guard(event: Electron.IpcMainInvokeEvent): void {
  if (!trusted(event)) throw new Error('Untrusted bridge caller');
}

export async function startDesktop(
  responseOptions: Pick<
    Parameters<typeof createApplication>[0],
    'responseBackend' | 'responseAuditFile' | 'liveInspectPort' | 'reportOfflinePort'
  > = {},
): Promise<void> {
  await app.whenReady();
  application = await createApplication({
    ...responseOptions,
    dataRoot: process.env.MAILUO_DATA_ROOT ?? join(app.getPath('userData'), 'workspace'),
    desktopProfileRoot: app.getPath('userData'),
    desktopProgramRoot: dirname(app.getPath('exe')),
    repoRoot: root,
    desktopReveal: !app.commandLine.hasSwitch('headless'),
    responsePickFile: async () => {
      if (!window) return;
      const result = await dialog.showOpenDialog(window, {
        title: '选择本机处置文件',
        properties: ['openFile', 'dontAddToRecent'],
      });
      return result.canceled ? undefined : result.filePaths[0];
    },
  });
  const assetRoot = await realpath(join(root, 'dist/renderer'));
  const runtimeSession = session.fromPartition(`mailuo-runtime-${process.pid}`, { cache: false });
  runtimeSession.protocol.handle('mailuo-preview', async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname === 'content') {
        const id = url.pathname.split('/')[1];
        if (!/^[a-f0-9-]{36}$/i.test(id)) return new Response(null, { status: 404 });
        const asset = await application.richAsset(id, request.headers.get('range'), request.method);
        return new Response(asset.body as BodyInit | null, {
          status: asset.status,
          headers: asset.headers,
        });
      }
      if (url.hostname !== 'app' || (request.method !== 'GET' && request.method !== 'HEAD'))
        return new Response(null, { status: 404 });
      const path = await realpath(resolve(assetRoot, '.' + decodeURIComponent(url.pathname))),
        rel = relative(assetRoot, path);
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('..\\') || rel.startsWith('../'))
        return new Response(null, { status: 404 });
      const file = await net.fetch(pathToFileURL(path).href),
        headers = new Headers(file.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      const types: Record<string, string> = {
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
        '.html': 'text/html',
        '.css': 'text/css',
        '.wasm': 'application/wasm',
        '.json': 'application/json',
        '.svg': 'image/svg+xml',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
      };
      if (types[extname(path)]) headers.set('Content-Type', types[extname(path)]);
      return new Response(request.method === 'HEAD' ? null : file.body, {
        status: file.status,
        headers,
      });
    } catch (error) {
      return new Response('预览资源不可用', {
        status: 500,
        headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' },
      });
    }
  });
  ipcMain.handle('mailuo:invoke', (event, request: unknown) => {
    guard(event);
    return (
      application.responseBoundary(request) ??
      application.acquisitionBoundary(request) ??
      application.invoke(request)
    );
  });
  ipcMain.handle('mailuo:choose-directory', async (event) => {
    guard(event);
    const result = await dialog.showOpenDialog(window!, { properties: ['openDirectory'] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle('mailuo:choose-report', async (event) => {
    guard(event);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile'],
      filters: [{ name: 'ScanReport JSON', extensions: ['json'] }],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle('mailuo:choose-plugin-archive', async (event) => {
    guard(event);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile'],
      filters: [{ name: 'LovelyCarve 插件包', extensions: ['lcpkg'] }],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle('mailuo:choose-evidence-file', async (event) => {
    guard(event);
    const result = await dialog.showOpenDialog(window!, { properties: ['openFile'] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle('mailuo:choose-export-file', async (event, name: unknown) => {
    guard(event);
    const result = await dialog.showSaveDialog(window!, {
      defaultPath: typeof name === 'string' ? name : 'export.bin',
    });
    return result.canceled ? null : (result.filePath ?? null);
  });
  window = new BrowserWindow({
    width: 1520,
    height: 980,
    minWidth: 960,
    minHeight: 720,
    backgroundColor: '#18191c',
    title: '脉络智证',
    webPreferences: {
      session: runtimeSession,
      preload: join(root, 'dist/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  await window.loadURL(entryUrl.href);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    void application
      .close()
      .catch((error) => console.error('退出时释放工作区资源失败', error))
      .finally(() => app.quit());
  });
}
