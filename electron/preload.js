const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ptzControl', {
  getStatus: () => ipcRenderer.invoke('devices:get-status'),
  getSettings: () => ipcRenderer.invoke('devices:get-settings'),
  saveSettings: (config) => ipcRenderer.invoke('devices:save-settings', config),
  connect: (config) => ipcRenderer.invoke('devices:connect', config)
});
