const path = require('node:path');
const { createDeviceService } = require('../../packages/core/device-service');
const { createHttpServer } = require('./http-server');

const deviceService = createDeviceService({
  settingsFile: process.env.PTZ_SETTINGS_FILE || path.join(process.cwd(), 'data', 'settings.json'),
  ndiLibraryDir: path.join(__dirname, '..', '..', 'vendor', 'ndi', `${process.platform}-${process.arch}`)
});
const apiServer = createHttpServer({
  deviceService,
  host: process.env.PTZ_HOST || '127.0.0.1',
  port: Number(process.env.PTZ_PORT) || 3000,
  auth: process.env.PTZ_AUTH_USER || process.env.PTZ_AUTH_PASSWORD ? {
    username: process.env.PTZ_AUTH_USER || '',
    password: process.env.PTZ_AUTH_PASSWORD || ''
  } : null,
  staticDir: path.join(__dirname, '..', 'web', 'dist')
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down.`);
  await apiServer.close();
  await deviceService.disconnect();
}

process.once('SIGINT', () => shutdown('SIGINT').then(() => process.exit(0)));
process.once('SIGTERM', () => shutdown('SIGTERM').then(() => process.exit(0)));

apiServer.listen().then((address) => {
  console.log(`PTZ_Framer listening at ${address.origin}`);
  deviceService.connect().catch((error) => console.error('Automatic device connection failed:', error));
}).catch((error) => {
  console.error('Could not start PTZ_Framer server:', error);
  process.exitCode = 1;
});
