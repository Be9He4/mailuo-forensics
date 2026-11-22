import { contextBridge, ipcRenderer } from 'electron';
import type { AppBridge, AppRequest } from '@contracts';

const bridge: AppBridge = {
  invoke: (request: AppRequest) => ipcRenderer.invoke('mailuo:invoke', request),
  chooseDirectory: () => ipcRenderer.invoke('mailuo:choose-directory'),
  chooseReport: () => ipcRenderer.invoke('mailuo:choose-report'),
  choosePluginArchive: () => ipcRenderer.invoke('mailuo:choose-plugin-archive'),
  chooseEvidenceFile: () => ipcRenderer.invoke('mailuo:choose-evidence-file'),
  chooseExportFile: (name) => ipcRenderer.invoke('mailuo:choose-export-file', name),
};
contextBridge.exposeInMainWorld('mailuo', Object.freeze(bridge));
