const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ptzControl', {
  getStatus: () => ipcRenderer.invoke('devices:get-status'),
  getSettings: () => ipcRenderer.invoke('devices:get-settings'),
  saveSettings: (config) => ipcRenderer.invoke('devices:save-settings', config),
  connect: (config) => ipcRenderer.invoke('devices:connect', config),
  setMicrophoneStatus: (systemId, seatNumber, active) => ipcRenderer.invoke('microphones:set-status', systemId, seatNumber, active),
  controlCamera: (cameraId, action, value) => ipcRenderer.invoke('cameras:control', cameraId, action, value),
  setAtemProgramInput: (switcherId, inputNumber) => ipcRenderer.invoke('atem:set-program-input', switcherId, inputNumber)
});
