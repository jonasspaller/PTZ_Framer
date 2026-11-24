const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');

function parseDigestChallenge(header) {
  const match = /^Digest\s+(.+)$/i.exec(header || '');
  if (!match) return null;
  const values = {};
  for (const part of match[1].matchAll(/([a-z0-9_-]+)=(?:"((?:\\.|[^"])*)"|([^,\s]+))/gi)) {
    values[part[1].toLowerCase()] = (part[2] ?? part[3]).replace(/\\(.)/g, '$1');
  }
  return values.realm && values.nonce ? values : null;
}

function md5(value) {
  return crypto.createHash('md5').update(value).digest('hex');
}

function digestAuthorization(challenge, username, password, method, path) {
  const algorithm = (challenge.algorithm || 'MD5').toUpperCase();
  if (!['MD5', 'MD5-SESS'].includes(algorithm)) throw new Error(`Digest-Authentifizierung ${algorithm} wird nicht unterstützt.`);
  const qopOptions = String(challenge.qop || '').split(',').map((value) => value.trim());
  const qop = qopOptions.includes('auth') ? 'auth' : '';
  if (challenge.qop && !qop) throw new Error('Die Kamera verlangt eine nicht unterstützte Digest-Authentifizierung.');
  const cnonce = crypto.randomBytes(16).toString('hex');
  const nc = '00000001';
  let ha1 = md5(`${username}:${challenge.realm}:${password}`);
  if (algorithm === 'MD5-SESS') ha1 = md5(`${ha1}:${challenge.nonce}:${cnonce}`);
  const ha2 = md5(`${method}:${path}`);
  const response = qop
    ? md5(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : md5(`${ha1}:${challenge.nonce}:${ha2}`);
  const fields = [
    `username="${username.replace(/["\\]/g, '\\$&')}"`, `realm="${challenge.realm}"`,
    `nonce="${challenge.nonce}"`, `uri="${path}"`, `response="${response}"`, `algorithm=${algorithm}`
  ];
  if (challenge.opaque) fields.push(`opaque="${challenge.opaque}"`);
  if (qop) fields.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  return `Digest ${fields.join(', ')}`;
}

class PanasonicCameraAdapter {
  constructor(name) {
    this.name = name;
    this.host = '';
    this.port = 80;
    this.state = 'disconnected';
    this.error = '';
    this.username = '';
    this.password = '';
  }

  getStatus() {
    return { name: this.name, model: 'AW-UE80', host: this.host, port: this.port, state: this.state, error: this.error };
  }

  connect({ host, port = 80 } = {}) {
    this.host = host || '';
    this.port = Number(port) || 80;
    this.error = '';
    if (!this.host) {
      this.state = 'disconnected';
      return Promise.reject(new Error('IP-Adresse fehlt.'));
    }

    this.state = 'connecting';
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      const timeout = setTimeout(() => socket.destroy(new Error('Zeitüberschreitung beim Verbindungsversuch.')), 3000);
      socket.once('connect', () => {
        clearTimeout(timeout);
        socket.end();
        this.state = 'reachable';
        resolve({ message: `Kamera unter ${this.host}:${this.port} erreichbar.` });
      });
      socket.once('error', (error) => {
        clearTimeout(timeout);
        this.state = 'error';
        this.error = error.message;
        reject(new Error(`${this.host}:${this.port} – ${error.message}`));
      });
    });
  }

  async recallPreset(preset) {
    const value = Number(preset);
    if (!Number.isSafeInteger(value) || value < 1 || value > 100) throw new Error('Preset muss zwischen 1 und 100 liegen.');
    if (!this.host) throw new Error(`${this.name}: Kamera-IP-Adresse fehlt.`);
    const command = `#R${String(value - 1).padStart(2, '0')}`;
    const requestPath = `/cgi-bin/aw_ptz?cmd=${encodeURIComponent(command)}&res=1`;
    const client = this.protocol === 'https' ? https : http;
    const request = (authorization = '') => new Promise((resolve, reject) => {
      const req = client.request({ hostname: this.host, port: this.port, path: requestPath, method: 'GET',
        headers: authorization ? { Authorization: authorization } : {}, timeout: 5000 }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { body += chunk; });
        response.on('end', () => resolve({ statusCode: response.statusCode, headers: response.headers, body: body.trim() }));
      });
      req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung beim Preset-Abruf.')));
      req.on('error', reject);
      req.end();
    });

    let result = await request();
    if (result.statusCode === 401) {
      const challengeHeader = result.headers['www-authenticate'];
      const challenges = Array.isArray(challengeHeader) ? challengeHeader : [challengeHeader];
      const digestHeader = challenges.find((header) => /^Digest\s/i.test(header || ''));
      const basicHeader = challenges.find((header) => /^Basic\s/i.test(header || ''));
      if (!this.username || !this.password) throw new Error(`${this.name}: Kamera verlangt Zugangsdaten. Bitte Benutzername und Passwort in den Geräteeinstellungen eintragen.`);
      if (digestHeader) {
        const challenge = parseDigestChallenge(digestHeader);
        if (!challenge) throw new Error(`${this.name}: Ungültige Digest-Challenge von der Kamera.`);
        result = await request(digestAuthorization(challenge, this.username, this.password, 'GET', requestPath));
      } else if (basicHeader) {
        result = await request(`Basic ${Buffer.from(`${this.username}:${this.password}`).toString('base64')}`);
      } else {
        throw new Error(`${this.name}: Die Kamera verwendet ein nicht unterstütztes Authentifizierungsverfahren.`);
      }
    }

    if (result.statusCode === 401) throw new Error(`${this.name}: Anmeldung fehlgeschlagen (HTTP 401).`);
    if (result.statusCode < 200 || result.statusCode >= 300) throw new Error(`${this.name}: Preset-Abruf fehlgeschlagen (HTTP ${result.statusCode}).`);
    if (!new RegExp(`^s${String(value - 1).padStart(2, '0')}$`, 'i').test(result.body)) {
      throw new Error(`${this.name}: Unerwartete Kameraantwort beim Preset-Abruf: ${result.body.slice(0, 120) || '(leer)'}`);
    }
    return { message: `${this.name}: Preset ${value} wird abgerufen.` };
  }

  disconnect() {
    this.state = 'disconnected';
  }
}

module.exports = { PanasonicCameraAdapter };
