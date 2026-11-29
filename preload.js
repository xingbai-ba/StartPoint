// preload.js — 只暴露必要的接口给界面
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  isAdmin: () => ipcRenderer.invoke('isAdmin'),
  scan: () => ipcRenderer.invoke('scan'),
  publisher: (filePath) => ipcRenderer.invoke('publisher', filePath),
  setEnabled: (item, enabled) => ipcRenderer.invoke('setEnabled', item, enabled),
  remove: (item) => ipcRenderer.invoke('remove', item),
  openLocation: (item) => ipcRenderer.invoke('openLocation', item),
  openTaskScheduler: () => ipcRenderer.invoke('openTaskScheduler'),
  openServices: () => ipcRenderer.invoke('openServices'),
  backups: () => ipcRenderer.invoke('backups'),
  exportItems: (items) => ipcRenderer.invoke('export', items),
  backupPath: () => ipcRenderer.invoke('backupPath'),
  onSigUpdate: (cb) => ipcRenderer.on('sigUpdate', (_e, payload) => cb(payload)),
});
