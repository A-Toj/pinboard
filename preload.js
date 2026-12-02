const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  save: (text, saveAs) => ipcRenderer.invoke('save', text, saveAs),
  open: () => ipcRenderer.invoke('open'),
  acceptOpen: () => ipcRenderer.invoke('accept-open'),
  reset: () => ipcRenderer.invoke('reset'),
  exportFile: (ext, data) => ipcRenderer.invoke('export', ext, data),
  sources: () => ipcRenderer.invoke('sources'),
  confirmDiscard: () => ipcRenderer.invoke('confirm-discard'),
  closeNow: () => ipcRenderer.invoke('close-now'),
  openLink: url => ipcRenderer.invoke('open-link', url),
  setDirty: d => ipcRenderer.send('dirty', d),
  onCommand: fn => ipcRenderer.on('command', (_e, c) => fn(c))
});
