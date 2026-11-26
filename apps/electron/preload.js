const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ptzControl', {
  getStatus: () => ipcRenderer.invoke('api:request', { path: '/api/status' }),
  getSettings: () => ipcRenderer.invoke('api:request', { path: '/api/settings' }),
  saveSettings: (config) => ipcRenderer.invoke('api:request', { path: '/api/settings', method: 'PUT', body: config }),
  setAutomationEnabled: (enabled) => ipcRenderer.invoke('api:request', { path: '/api/automation', method: 'PUT', body: { enabled } }),
  connect: () => ipcRenderer.invoke('api:request', { path: '/api/connect', method: 'POST' }),
  setMicrophoneStatus: (systemId, seatNumber, active) => ipcRenderer.invoke('api:request', {
    path: `/api/microphones/${encodeURIComponent(systemId)}/seats/${encodeURIComponent(seatNumber)}`, method: 'PUT', body: { active }
  }),
  controlCamera: (cameraId, action, value) => ipcRenderer.invoke('api:request', {
    path: `/api/cameras/${encodeURIComponent(cameraId)}/control`, method: 'POST', body: { action, value }
  }),
  setAtemProgramInput: (switcherId, inputNumber) => ipcRenderer.invoke('api:request', {
    path: `/api/atem/${encodeURIComponent(switcherId)}/program`, method: 'POST', body: { inputNumber }
  })
});
