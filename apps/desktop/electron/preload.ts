import { contextBridge, ipcRenderer } from 'electron';
import type { AppBridge, AppRequest } from '@contracts';

const bridge: AppBridge = {
  initialTheme: process.argv.includes('--mailuo-light-theme') ? 'light' : 'dark',
  saveTheme: (value) => ipcRenderer.invoke('mailuo:save-theme', value),
  onEvent(listener) {
    const receive = (_event: Electron.IpcRendererEvent, kind: unknown) => {
      if (kind === 'task.updated' || kind === 'case.runtimeChanged' || kind === 'workflow.updated')
        listener(kind);
    };
    ipcRenderer.on('mailuo:event', receive);
    return () => {
      ipcRenderer.removeListener('mailuo:event', receive);
    };
  },
  invoke: (request: AppRequest) => ipcRenderer.invoke('mailuo:invoke', request),
  chooseDirectory: () => ipcRenderer.invoke('mailuo:choose-directory'),
  chooseReport: () => ipcRenderer.invoke('mailuo:choose-report'),
  choosePluginArchive: () => ipcRenderer.invoke('mailuo:choose-plugin-archive'),
  chooseEvidenceFile: () => ipcRenderer.invoke('mailuo:choose-evidence-file'),
  chooseExportFile: (name) => ipcRenderer.invoke('mailuo:choose-export-file', name),
};
contextBridge.exposeInMainWorld('mailuo', Object.freeze(bridge));
