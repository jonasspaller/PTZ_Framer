const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const { createDeviceService } = require('../../packages/core/device-service');
const { createHttpServer } = require('../server/http-server');

const deviceService = createDeviceService({ settingsFile: path.join(app.getPath('userData'), 'settings.json') });
const apiServer = createHttpServer({
  deviceService,
  host: '127.0.0.1',
  port: app.isPackaged ? 0 : 3100
});
let apiOrigin = '';

ipcMain.handle('api:request', async (_event, { path: requestPath, method = 'GET', body } = {}) => {
  if (!apiOrigin || typeof requestPath !== 'string' || !requestPath.startsWith('/api/')) {
    throw new Error('Invalid API request.');
  }
  const response = await fetch(`${apiOrigin}${requestPath}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `API request failed (${response.status}).`);
  return payload;
});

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
    window.loadFile(path.join(__dirname, '..', 'web', 'dist', 'index.html'));
  }
}

app.whenReady().then(async () => {
  const address = await apiServer.listen();
  apiOrigin = address.origin;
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
	Promise.all([apiServer.close(), deviceService.disconnect()]).finally(() => app.exit(0));
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
