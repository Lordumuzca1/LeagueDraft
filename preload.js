const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ld', {
  status: () => ipcRenderer.invoke('status'),
  toggleAuto: () => ipcRenderer.invoke('toggle-auto'),
  toggleStartup: () => ipcRenderer.invoke('toggle-startup'),
  renew: () => ipcRenderer.invoke('renew'),
  saveRemote: (address, token) => ipcRenderer.invoke('remote-save', address, token),
  renewRemote: () => ipcRenderer.invoke('remote-renew'),
  disableRemote: () => ipcRenderer.invoke('remote-disable'),
  onStatus: (cb) => ipcRenderer.on('status', (_e, s) => cb(s)),
})
