const fs = require('node:fs');
const { timingSafeEqual } = require('node:crypto');
const http = require('node:http');
const path = require('node:path');

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(payload));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(Object.assign(new Error('Request body exceeds 1 MB.'), { statusCode: 413 }));
        request.destroy();
      }
    });
    request.on('end', () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); }
      catch { reject(Object.assign(new Error('Request body must be valid JSON.'), { statusCode: 400 })); }
    });
    request.on('error', reject);
  });
}

function authorized(request, auth) {
  if (!auth) return true;
  const match = /^Basic\s+(.+)$/i.exec(request.headers.authorization || '');
  if (!match) return false;
  let credentials;
  try { credentials = Buffer.from(match[1], 'base64').toString('utf8'); }
  catch { return false; }
  const separator = credentials.indexOf(':');
  if (separator < 0) return false;
  const username = Buffer.from(credentials.slice(0, separator));
  const password = Buffer.from(credentials.slice(separator + 1));
  const expectedUsername = Buffer.from(auth.username);
  const expectedPassword = Buffer.from(auth.password);
  return username.length === expectedUsername.length && password.length === expectedPassword.length
    && timingSafeEqual(username, expectedUsername) && timingSafeEqual(password, expectedPassword);
}

function createHttpServer({ deviceService, host = '127.0.0.1', port = 3000, staticDir = null, auth = null } = {}) {
  if (!deviceService) throw new Error('createHttpServer requires a deviceService.');
  if ((auth?.username && !auth?.password) || (!auth?.username && auth?.password)) throw new Error('Set both PTZ_AUTH_USER and PTZ_AUTH_PASSWORD, or neither.');
  if (auth?.username && auth.password.length < 12) throw new Error('PTZ_AUTH_PASSWORD must contain at least 12 characters.');
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && !auth?.username) {
    throw new Error('Authentication is required when binding the server outside localhost.');
  }
  const eventClients = new Set();

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (pathname === '/healthz' && request.method === 'GET') return sendJson(response, 200, { ok: true });
    if (pathname.startsWith('/api/') && !authorized(request, auth)) {
      response.writeHead(401, { 'www-authenticate': 'Basic realm="PTZ_Framer", charset="UTF-8"', 'cache-control': 'no-store' });
      response.end('Authentication required.');
      return;
    }

    if (pathname === '/api/events' && request.method === 'GET') {
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no'
      });
      response.write(`event: status\ndata: ${JSON.stringify(deviceService.getStatus())}\n\n`);
      const client = { response, timer: null };
      client.timer = setInterval(() => {
        if (response.destroyed || response.writableEnded) return;
        response.write(`event: status\ndata: ${JSON.stringify(deviceService.getStatus())}\n\n`);
      }, 500);
      eventClients.add(client);
      response.on('close', () => {
        clearInterval(client.timer);
        eventClients.delete(client);
      });
      return;
    }

    if (pathname.startsWith('/api/')) {
      try {
        const segments = pathname.split('/').filter(Boolean).slice(1).map((segment) => decodeURIComponent(segment));
        const [resource, id, action, parameter] = segments;
        let result;

        if (request.method === 'GET' && resource === 'cameras' && action === 'ndi' && parameter === 'frame' && segments.length === 4) {
          const frame = await deviceService.getCameraNdiFrame(id, Number(url.searchParams.get('after')) || 0);
          if (!frame) return response.writeHead(204, { 'cache-control': 'no-store' }).end();
          response.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'x-frame-seq': String(frame.seq) });
          return response.end(frame.data);
        }

        if (request.method === 'GET' && resource === 'status' && segments.length === 1) result = deviceService.getStatus();
        else if (request.method === 'GET' && resource === 'settings' && segments.length === 1) result = deviceService.getSettings();
        else if (request.method === 'GET' && resource === 'plugins' && segments.length === 1) result = deviceService.getPlugins();
        else if (request.method === 'POST' && resource === 'plugins' && action === 'install' && segments.length === 3) result = deviceService.installPlugin(id);
        else if (request.method === 'POST' && resource === 'plugins' && action === 'uninstall' && segments.length === 3) result = deviceService.uninstallPlugin(id);
        else if (request.method === 'PUT' && resource === 'settings' && segments.length === 1) result = deviceService.saveSettings(await readJson(request));
        else if (request.method === 'PUT' && resource === 'automation' && segments.length === 1) {
          const body = await readJson(request);
          if (typeof body.enabled !== 'boolean') throw Object.assign(new Error('enabled must be a boolean.'), { statusCode: 400 });
          result = deviceService.setAutomationEnabled(body.enabled);
        }
        else if (request.method === 'GET' && resource === 'cameras' && action === 'ndi' && segments.length === 3) result = await deviceService.getCameraNdiStatus(id);
        else if (request.method === 'POST' && resource === 'connect' && segments.length === 1) result = await deviceService.connect();
        else if (request.method === 'PUT' && resource === 'microphones' && action === 'seats' && parameter && segments.length === 4) {
          const body = await readJson(request);
          result = await deviceService.setMicrophoneStatus(id, Number(parameter), body.active);
        } else if (request.method === 'POST' && resource === 'cameras' && action === 'control' && segments.length === 3) {
          const body = await readJson(request);
          result = await deviceService.controlCamera(id, body.action, body.value);
        } else if (request.method === 'POST' && resource === 'atem' && action === 'program' && segments.length === 3) {
          const body = await readJson(request);
          result = await deviceService.setAtemProgramInput(id, body.inputNumber);
        } else {
          return sendJson(response, 404, { error: 'API route not found.' });
        }
        sendJson(response, 200, result ?? { ok: true });
      } catch (error) {
        if (!response.headersSent) sendJson(response, error.statusCode || 400, { error: error.message || 'Request failed.' });
        else response.destroy(error);
      }
      return;
    }

    if (staticDir && ['GET', 'HEAD'].includes(request.method)) {
      let requestedPath;
      try { requestedPath = decodeURIComponent(pathname === '/' ? '/index.html' : pathname); }
      catch {
        response.writeHead(400).end('Invalid path.');
        return;
      }
      const resolvedPath = path.resolve(staticDir, `.${requestedPath}`);
      const root = path.resolve(staticDir);
      if (resolvedPath !== root && !resolvedPath.startsWith(`${root}${path.sep}`)) {
        response.writeHead(400).end('Invalid path.');
        return;
      }
      const filePath = fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()
        ? resolvedPath : path.join(root, 'index.html');
      if (!fs.existsSync(filePath)) {
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Web interface is not built.');
        return;
      }
      response.writeHead(200, { 'content-type': MIME_TYPES[path.extname(filePath)] || 'application/octet-stream' });
      if (request.method === 'HEAD') response.end();
      else fs.createReadStream(filePath).pipe(response);
      return;
    }

    sendJson(response, 404, { error: 'Not found.' });
  });

  return {
    server,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      const address = server.address();
      return { host, port: address.port, origin: `http://${host}:${address.port}` };
    },
    async close() {
      for (const client of eventClients) {
        clearInterval(client.timer);
        client.response.end();
      }
      eventClients.clear();
      if (!server.listening) return;
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        // The NDI preview polls continuously over keep-alive; without this, close() would never finish.
        server.closeAllConnections();
      });
    }
  };
}

module.exports = { createHttpServer };
