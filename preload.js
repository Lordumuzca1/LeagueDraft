const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ld', {
  status: () => ipcRenderer.invoke('status'),
  toggleAuto: () => ipcRenderer.invoke('toggle-auto'),
  toggleStartup: () => ipcRenderer.invoke('toggle-startup'),
  renew: () => ipcRenderer.invoke('renew'),
  checkConnection: () => ipcRenderer.invoke('check-connection'),
  selectLanAddress: (address) => ipcRenderer.invoke('select-lan-address', address),
  buildCatalog: () => ipcRenderer.invoke('build-catalog'),
  buildGuide: (id, role) => ipcRenderer.invoke('build-guide', id, role),
  favorite: (id, value) => ipcRenderer.invoke('favorite', id, value),
  openBuildGuide: (url) => ipcRenderer.invoke('open-build-guide', url),
  saveRemote: (address, token) => ipcRenderer.invoke('remote-save', address, token),
  renewRemote: () => ipcRenderer.invoke('remote-renew'),
  disableRemote: () => ipcRenderer.invoke('remote-disable'),
  onStatus: (cb) => ipcRenderer.on('status', (_e, s) => cb(s)),
})
