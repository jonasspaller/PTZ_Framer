const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const { createDeviceService } = require('./services/device-service');

const deviceService = createDeviceService();

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#111820',
    title: 'PTZ Mic Control',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  if (!app.isPackaged) {
    window.loadURL('http://127.0.0.1:5173');
	//window.webContents.openDevTools()
  } else {
    window.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

ipcMain.handle('devices:get-status', () => deviceService.getStatus());
ipcMain.handle('devices:get-settings', () => deviceService.getSettings());
ipcMain.handle('devices:save-settings', (_event, config) => deviceService.saveSettings(config));
ipcMain.handle('devices:connect', (_event, config) => deviceService.connect(config));
ipcMain.handle('microphones:set-status', (_event, systemId, seatNumber, active) => deviceService.setMicrophoneStatus(systemId, seatNumber, active));
ipcMain.handle('cameras:control', (_event, cameraId, action, value) => deviceService.controlCamera(cameraId, action, value));
ipcMain.handle('atem:set-program-input', (_event, switcherId, inputNumber) => deviceService.setAtemProgramInput(switcherId, inputNumber));

app.whenReady().then(() => {
  createWindow();
  deviceService.connect().catch((error) => console.error('Automatische Geräteverbindung fehlgeschlagen:', error));
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let isQuitting = false;
app.on('before-quit', (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  deviceService.disconnect().finally(() => app.exit(0));
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
