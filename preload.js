'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  open: () => ipcRenderer.invoke('open'),
  startFile: () => ipcRenderer.invoke('startfile'),
  save: o => ipcRenderer.invoke('save', o),
  settings: change => ipcRenderer.invoke('settings', change),
  versions: () => ipcRenderer.invoke('versions'),
  install: v => ipcRenderer.invoke('install', v),
  onProgress: fn => ipcRenderer.on('progress', (_e, p) => fn(p)),
  dirty: v => ipcRenderer.send('dirty', v),
});
