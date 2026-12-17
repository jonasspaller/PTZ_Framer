const { app, BrowserWindow, ipcMain, Menu, dialog, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('node:path');
const { createDeviceService } = require('../../packages/core/device-service');
const { createHttpServer } = require('../server/http-server');

const deviceService = createDeviceService({
	settingsFile: path.join(app.getPath('userData'), 'settings.json'),
	ndiLibraryDir: app.isPackaged
		? path.join(process.resourcesPath, 'ndi')
		: path.join(__dirname, '..', '..', 'vendor', 'ndi', `${process.platform}-${process.arch}`)
});
app.setAboutPanelOptions({ copyright: 'NDI® is a registered trademark of Vizrt NDI AB · https://ndi.video' });
const apiServer = createHttpServer({
	deviceService,
	host: '127.0.0.1',
	port: app.isPackaged ? 0 : 3100
});
let apiOrigin = '';
let updateCheckInProgress = false;
let updateMenuLabel = 'Nach Updates suchen…';

autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;

function showUpdateDialog(options) {
	const parent = BrowserWindow.getFocusedWindow();
	return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
}

function setUpdateMenuLabel(label) {
	updateMenuLabel = label;
	Menu.setApplicationMenu(createApplicationMenu());
}

async function checkForUpdates() {
	if (updateCheckInProgress) return;
	if (!app.isPackaged) {
		await showUpdateDialog({ type: 'info', title: 'Updates', message: 'Updates können nur in einer installierten Electron-Version gesucht werden.' });
		return;
	}
	updateCheckInProgress = true;
	try {
		const result = await autoUpdater.checkForUpdates();
		if (!result?.isUpdateAvailable) {
			await showUpdateDialog({ type: 'info', title: 'Keine Updates verfügbar', message: `PTZ_Framer ist auf dem neuesten Stand (Version ${app.getVersion()}).` });
			return;
		}
		const { response } = await showUpdateDialog({
			type: 'info',
			title: 'Update verfügbar',
			message: `Version ${result.updateInfo.version} ist verfügbar.`,
			detail: 'Soll das Update jetzt heruntergeladen werden?',
			buttons: ['Herunterladen', 'Später'],
			defaultId: 0,
			cancelId: 1
		});
		if (response === 0) {
			setUpdateMenuLabel('Update wird geladen…');
			await autoUpdater.downloadUpdate();
		}
	} catch (error) {
		setUpdateMenuLabel('Nach Updates suchen…');
		await showUpdateDialog({ type: 'error', title: 'Update fehlgeschlagen', message: 'Das Update konnte nicht geprüft oder heruntergeladen werden.', detail: error.message });
	} finally {
		updateCheckInProgress = false;
	}
}

function createApplicationMenu() {
	return Menu.buildFromTemplate([
		{ role: 'fileMenu' },
		{ role: 'editMenu' },
		{ role: 'viewMenu' },
		{ role: 'windowMenu' },
		{ label: 'Hilfe', submenu: [
			{ label: updateMenuLabel, click: checkForUpdates },
			{ type: 'separator' },
			{ role: 'about' }
		] }
	]);
}

autoUpdater.on('download-progress', (progress) => {
	setUpdateMenuLabel(`Update wird geladen: ${Math.floor(progress.percent)} %`);
});

autoUpdater.on('update-downloaded', async (info) => {
	setUpdateMenuLabel('Update bereit – Neustart zum Installieren');
	const { response } = await showUpdateDialog({
		type: 'info',
		title: 'Update heruntergeladen',
		message: `Version ${info.version} wurde heruntergeladen.`,
		detail: 'Die Installation erfolgt beim Neustart der Anwendung.',
		buttons: ['Jetzt neu starten', 'Später'],
		defaultId: 0,
		cancelId: 1
	});
	if (response === 0) autoUpdater.quitAndInstall(false, true);
});

autoUpdater.on('error', (error) => {
	setUpdateMenuLabel('Nach Updates suchen…');
	console.error('Electron-Update fehlgeschlagen:', error.message);
});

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

ipcMain.handle('api:ndi-frame', async (_event, { cameraId, after } = {}) => {
	if (!apiOrigin) throw new Error('Invalid API request.');
	const response = await fetch(`${apiOrigin}/api/cameras/${encodeURIComponent(cameraId)}/ndi/frame?after=${Number(after) || 0}`);
	if (response.status === 204) return null;
	if (!response.ok) {
		const payload = await response.json().catch(() => ({}));
		throw new Error(payload.error || `API request failed (${response.status}).`);
	}
	return { seq: Number(response.headers.get('x-frame-seq')), data: await response.arrayBuffer() };
});

function createWindow() {
	const window = new BrowserWindow({
		width: 1440,
		height: 920,
		minWidth: 1080,
		minHeight: 700,
		backgroundColor: '#111820',
		title: 'PTZ_Framer',
		webPreferences: {
			preload: path.join(__dirname, 'preload.js'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true
		}
	});

	window.webContents.setWindowOpenHandler(({ url }) => {
		if (url === 'https://ndi.video/') shell.openExternal(url);
		return { action: 'deny' };
	});

	if (!app.isPackaged) {
		window.loadURL('http://127.0.0.1:5173');
		// window.webContents.openDevTools({ mode: 'detach' })
	} else {
		window.loadFile(path.join(__dirname, '..', 'web', 'dist', 'index.html'));
	}
}

app.whenReady().then(async () => {
	Menu.setApplicationMenu(createApplicationMenu());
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
