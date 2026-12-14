import { previewHandler, allowedOfflineRequest } from './preview-protocol';
import { app, BrowserWindow, dialog, ipcMain, protocol, net, session } from 'electron';
import { dirname, join, resolve } from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createApplication, type Application } from '@application';

let application: Application;
let window: BrowserWindow | undefined;
let quitting = false;
const root = resolve(process.env.MAILUO_REPO_ROOT ?? app.getAppPath());
const entryUrl = new URL(
  ((!app.isPackaged && process.env.MAILUO_DEV_URL) || undefined) ??
    pathToFileURL(join(root, 'dist/renderer/index.html')).href,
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
    onEvent(kind) {
      if (!window || window.isDestroyed()) return;
      const frame = window.webContents.mainFrame;
      if (frame.url.split('#', 1)[0] === entryDocument) frame.send('mailuo:event', kind);
    },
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
  runtimeSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  runtimeSession.setPermissionCheckHandler(() => false);
  if (entryUrl.protocol === 'file:') {
    runtimeSession.webRequest.onBeforeRequest((request, done) => {
      done({ cancel: !allowedOfflineRequest(request.url) });
    });
  }
  runtimeSession.protocol.handle(
    'mailuo-preview',
    previewHandler(
      assetRoot,
      application.richAsset,
      (url) => net.fetch(url),
      entryUrl.protocol === 'file:' ? 'file:' : entryUrl.origin,
    ),
  );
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
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openDirectory', 'dontAddToRecent'],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle('mailuo:choose-report', async (event) => {
    guard(event);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile', 'dontAddToRecent'],
      filters: [{ name: 'ScanReport JSON', extensions: ['json'] }],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle('mailuo:choose-plugin-archive', async (event) => {
    guard(event);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile', 'dontAddToRecent'],
      filters: [{ name: 'LovelyCarve 插件包', extensions: ['lcpkg'] }],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle('mailuo:choose-evidence-file', async (event) => {
    guard(event);
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile', 'dontAddToRecent'],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle('mailuo:choose-export-file', async (event, name: unknown) => {
    guard(event);
    const result = await dialog.showSaveDialog(window!, {
      properties: ['dontAddToRecent'],
      defaultPath: typeof name === 'string' ? name : 'export.bin',
    });
    return result.canceled ? null : (result.filePath ?? null);
  });
  // Keep the forensic renderer's session ephemeral. Only the shell colour preference survives exit.
  const themePath = join(app.getPath('userData'), 'workspace-theme');
  const light = await readFile(themePath, 'utf8').then(
    (value) => value === 'light',
    () => false,
  );
  ipcMain.handle('mailuo:save-theme', (event, value: unknown) => {
    guard(event);
    if (value !== 'dark' && value !== 'light') throw new Error('未知主题');
    writeFileSync(themePath, value, { mode: 0o600 });
  });
  window = new BrowserWindow({
    width: 1520,
    height: 980,
    minWidth: 960,
    minHeight: 720,
    backgroundColor: light ? '#f5f6f8' : '#18191c',
    title: '脉络智证',
    webPreferences: {
      session: runtimeSession,
      additionalArguments: light ? ['--mailuo-light-theme'] : [],
      preload: join(root, 'dist/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('will-frame-navigate', (event) => {
    const top = window!.webContents.mainFrame;
    const parent = event.frame?.parent;
    let url: URL;
    try {
      url = new URL(event.url);
    } catch {
      event.preventDefault();
      return;
    }
    const richEntry =
      url.protocol === 'mailuo-preview:' &&
      url.host === 'app' &&
      url.pathname === '/rich-preview.html';
    const viewerChild =
      parent?.url.startsWith('mailuo-preview://app/') &&
      (url.protocol === 'blob:' ||
        url.protocol === 'data:' ||
        url.href === 'about:blank' ||
        (url.protocol === 'mailuo-preview:' && url.host === 'app'));
    if (
      event.isMainFrame ||
      !((parent === top && top.url.split('#', 1)[0] === entryDocument && richEntry) || viewerChild)
    )
      event.preventDefault();
  });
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
