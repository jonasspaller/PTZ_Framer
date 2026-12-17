const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ptzControl', {
  getStatus: () => ipcRenderer.invoke('api:request', { path: '/api/status' }),
  getSettings: () => ipcRenderer.invoke('api:request', { path: '/api/settings' }),
  getPlugins: () => ipcRenderer.invoke('api:request', { path: '/api/plugins' }),
  installPlugin: (pluginId) => ipcRenderer.invoke('api:request', { path: `/api/plugins/${encodeURIComponent(pluginId)}/install`, method: 'POST' }),
  uninstallPlugin: (pluginId) => ipcRenderer.invoke('api:request', { path: `/api/plugins/${encodeURIComponent(pluginId)}/uninstall`, method: 'POST' }),
  saveSettings: (config) => ipcRenderer.invoke('api:request', { path: '/api/settings', method: 'PUT', body: config }),
  setAutomationEnabled: (enabled) => ipcRenderer.invoke('api:request', { path: '/api/automation', method: 'PUT', body: { enabled } }),
  connect: () => ipcRenderer.invoke('api:request', { path: '/api/connect', method: 'POST' }),
  setMicrophoneStatus: (systemId, seatNumber, active) => ipcRenderer.invoke('api:request', {
    path: `/api/microphones/${encodeURIComponent(systemId)}/seats/${encodeURIComponent(seatNumber)}`, method: 'PUT', body: { active }
  }),
  controlCamera: (cameraId, action, value) => ipcRenderer.invoke('api:request', {
    path: `/api/cameras/${encodeURIComponent(cameraId)}/control`, method: 'POST', body: { action, value }
  }),
  getCameraNdiStatus: (cameraId) => ipcRenderer.invoke('api:request', { path: `/api/cameras/${encodeURIComponent(cameraId)}/ndi` }),
  getCameraNdiFrame: (cameraId, after) => ipcRenderer.invoke('api:ndi-frame', { cameraId, after }),
  setAtemProgramInput: (switcherId, inputNumber) => ipcRenderer.invoke('api:request', {
    path: `/api/atem/${encodeURIComponent(switcherId)}/program`, method: 'POST', body: { inputNumber }
  })
});
