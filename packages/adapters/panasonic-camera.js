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

function parseKeyValueResponse(body) {
	const values = {};
	for (const line of String(body).split(/\r?\n/)) {
		const match = /^\s*([a-z0-9_]+)\s*=\s*(.*?)\s*$/i.exec(line);
		if (match) values[match[1].toLowerCase()] = match[2];
	}
	return values;
}

class PanasonicCameraAdapter {
	constructor(name, model = 'AW-UE80') {
		this.name = name;
		this.model = model || 'Panasonic PTZ';
		this.host = '';
		this.port = 80;
		this.state = 'disconnected';
		this.error = '';
		this.username = '';
		this.password = '';
		this.commandQueue = Promise.resolve();
		this.tallyQueue = Promise.resolve();
		this.tallyState = null;
		this.tallyControlEnabled = false;
		this.lastRecalledPreset = null;
	}

	getStatus() {
		return { name: this.name, model: this.model, host: this.host, port: this.port, state: this.state, error: this.error };
	}

	connect({ host, port = 80 } = {}) {
		this.host = host || '';
		this.port = Number(port) || 80;
		this.error = '';
		this.tallyState = null;
		this.tallyControlEnabled = false;
		if (!this.host) {
			this.state = 'disconnected';
			this.lastRecalledPreset = null;
			return Promise.reject(new Error('IP-Adresse fehlt.'));
		}

		this.state = 'connecting';
		return new Promise((resolve, reject) => {
			const socket = net.createConnection({ host: this.host, port: this.port });
			const timeout = setTimeout(() => socket.destroy(new Error('Zeitüberschreitung beim Verbindungsversuch.')), 3000);
			socket.once('connect', async () => {
				clearTimeout(timeout);
				socket.end();
				this.state = 'reachable';
				let detectedModel = '';
				try {
					const response = await this.sendCgi('aw_cam', 'QID', /^OID:[A-Z0-9._-]+$/i);
					const match = /^OID:([A-Z0-9._-]+)$/i.exec(response);
					if (match) {
						detectedModel = match[1].toUpperCase();
						this.model = detectedModel;
					}
				} catch {
					// Model discovery is optional; keep the configured model when this firmware does not support QID.
				}
				resolve({
					model: this.model,
					detectedModel,
					message: detectedModel
						? `Kamera unter ${this.host}:${this.port} erreichbar. Modell ${detectedModel} erkannt.`
						: `Kamera unter ${this.host}:${this.port} erreichbar. Modell nicht automatisch erkannt; verwende ${this.model || 'Panasonic PTZ'}.`
				});
			});
			socket.once('error', (error) => {
				clearTimeout(timeout);
				this.state = 'error';
				this.error = error.message;
				this.lastRecalledPreset = null;
				reject(new Error(`${this.host}:${this.port} – ${error.message}`));
			});
		});
	}

	checkConnection() {
		if (!this.host) {
			this.state = 'disconnected';
			this.lastRecalledPreset = null;
			return Promise.resolve(false);
		}
		return new Promise((resolve) => {
			let settled = false;
			const finish = (reachable, error = '') => {
				if (settled) return;
				settled = true;
				clearTimeout(timeout);
				if (reachable) {
					this.state = 'reachable';
					this.error = '';
				} else {
					this.state = 'error';
					this.error = error || 'Kamera ist nicht erreichbar.';
					this.lastRecalledPreset = null;
				}
				socket.destroy();
				resolve(reachable);
			};
			const socket = net.createConnection({ host: this.host, port: this.port });
			const timeout = setTimeout(() => finish(false, 'Zeitüberschreitung beim Verbindungstest.'), 900);
			socket.once('connect', () => finish(true));
			socket.once('error', (error) => finish(false, error.message));
		});
	}

	sendCgi(endpoint, command, expectedResponse = null) {
		return this.requestPath(`/cgi-bin/${endpoint}?cmd=${encodeURIComponent(command)}&res=1`, expectedResponse);
	}

	requestPath(requestPath, expectedResponse = null) {
		const execute = async () => {
			if (!this.host) throw new Error(`${this.name}: Kamera-IP-Adresse fehlt.`);
			const client = this.protocol === 'https' ? https : http;
			const request = (authorization = '') => new Promise((resolve, reject) => {
				const req = client.request({
					hostname: this.host, port: this.port, path: requestPath, method: 'GET',
					headers: authorization ? { Authorization: authorization } : {}, timeout: 5000
				}, (response) => {
					let body = '';
					response.setEncoding('utf8');
					response.on('data', (chunk) => { body += chunk; });
					response.on('end', () => resolve({ statusCode: response.statusCode, headers: response.headers, body: body.trim() }));
				});
				req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung beim Kamerabefehl.')));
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
			if (result.statusCode < 200 || result.statusCode >= 300) {
				throw Object.assign(new Error(`${this.name}: Kamerabefehl fehlgeschlagen (HTTP ${result.statusCode}).`), { statusCode: result.statusCode });
			}
			if (expectedResponse && !expectedResponse.test(result.body)) {
				throw new Error(`${this.name}: Unerwartete Kameraantwort: ${result.body.slice(0, 120) || '(leer)'}`);
			}
			return result.body;
		};

		const queued = this.commandQueue.then(execute, execute);
		this.commandQueue = queued.catch(() => { });
		return queued;
	}

	/**
	 * Prüft per Web-CGI, ob die Kamera NDI bereitstellen kann. Wirft bei Kamera- oder Netzwerkfehlern nicht.
	 *
	 * `supported`: true = NDI-Endpunkte vorhanden oder NDI-Modus aktiv, false = weder Endpunkte noch Streaming-Modus abfragbar (HTTP 404), null = nicht feststellbar.
	 * `active`: true = NDI ist der aktuelle Streaming-Modus, null = Modus nicht lesbar.
	 * Panasonic dokumentiert keine Abfrage für den Lizenzstatus. Nur `active: true` belegt eine nutzbare Lizenz.
	 */
	async checkNdiSupport() {
		const result = { supported: null, active: null, streamMode: '', variants: [], reason: '' };
		const endpoints = [
			{ variant: 'ndi', path: '/cgi-bin/get_ndi_info' },
			{ variant: 'ndi_hx_v2', path: '/cgi-bin/get_ndi_hx_info' }
		];
		let notFound = 0;
		for (const { variant, path } of endpoints) {
			try {
				const values = parseKeyValueResponse(await this.requestPath(path));
				if ('source_name' in values || 'unicast_protocol' in values) {
					result.variants.push({ type: variant, sourceName: values.source_name || '', groupName: values.group_uses === '1' ? values.group_name || '' : '' });
				} else {
					result.reason = `${this.name}: Unerwartete Antwort von ${path}.`;
				}
			} catch (error) {
				if (!error.statusCode) {
					// Netzwerk- oder Anmeldefehler: nicht weiter prüfen, sonst blockiert die Befehlswarteschlange die PTZ-Steuerung.
					result.reason = error.message;
					return result;
				}
				if (error.statusCode === 404) notFound += 1;
				else result.reason = error.message;
			}
		}

		// Spezifikation und Firmware weichen voneinander ab: dokumentiert ist "strean_mode=ndi_hx_v2",
		// eine AW-UE80 antwortet mit "priority_mode=ndi_hx" und kennt die get_ndi_*-Endpunkte gar nicht (404).
		for (const path of ['/cgi-bin/get_priority_mode', '/cgi-bin/get_stream_mode']) {
			try {
				const values = parseKeyValueResponse(await this.requestPath(path));
				const mode = (values.priority_mode || values.strean_mode || values.stream_mode || values.mode || '').toLowerCase();
				if (!mode) continue;
				result.streamMode = mode;
				result.active = /^ndi(_|$)/.test(mode);
				break;
			} catch (error) {
				if (error.statusCode !== 404) {
					result.reason = error.message;
					return result;
				}
			}
		}

		if (result.variants.length || result.active) result.supported = true;
		else if (notFound === endpoints.length && !result.streamMode) result.supported = false;

		if (result.supported === false) {
			result.reason = `${this.name}: Die Kamera stellt keine NDI-Schnittstelle bereit.`;
			return result;
		}
		if (!result.supported && result.active === null) return result;

		if (result.active) result.reason = `${this.name}: NDI ist aktiv (${result.streamMode}).`;
		else if (result.active === false) result.reason = `${this.name}: Der Streaming-Modus der Kamera ist ${result.streamMode}. Für die Vorschau bitte NDI oder NDI|HX einstellen.`;
		else result.reason = `${this.name}: NDI-Schnittstelle vorhanden, Streaming-Modus und Lizenzstatus nicht feststellbar.`;
		return result;
	}

	validatePreset(preset) {
		const value = Number(preset);
		if (!Number.isSafeInteger(value) || value < 1 || value > 100) throw new Error('Preset muss zwischen 1 und 100 liegen.');
		return value;
	}

	async recallPreset(preset) {
		const value = this.validatePreset(preset);
		if (this.lastRecalledPreset === value) {
			return { message: `${this.name}: Preset ${value} ist bereits aktiv.`, skipped: true };
		}
		const cameraIndex = String(value - 1).padStart(2, '0');
		await this.sendCgi('aw_ptz', `#R${cameraIndex}`, new RegExp(`^s${cameraIndex}$`, 'i'));
		this.lastRecalledPreset = value;
		return { message: `${this.name}: Preset ${value} wird abgerufen.` };
	}

	async savePreset(preset) {
		const value = this.validatePreset(preset);
		const cameraIndex = String(value - 1).padStart(2, '0');
		await this.sendCgi('aw_ptz', `#M${cameraIndex}`, new RegExp(`^s${cameraIndex}$`, 'i'));
		return { message: `${this.name}: Preset ${value} gespeichert.` };
	}

	setTally(active) {
		const enabled = Boolean(active);
		const execute = async () => {
			if (this.tallyState === enabled) return;
			if (enabled && !this.tallyControlEnabled) {
				await this.sendCgi('aw_ptz', '#TAE1', /^tAE1$/i);
				this.tallyControlEnabled = true;
			}
			await this.sendCgi('aw_ptz', `#DA${enabled ? 1 : 0}`, new RegExp(`^dA${enabled ? 1 : 0}$`, 'i'));
			this.tallyState = enabled;
		};
		const queued = this.tallyQueue.then(execute, execute);
		this.tallyQueue = queued.catch(() => { });
		return queued;
	}

	async control(action) {
		const ptzCommands = {
			panLeft: '#P25', panRight: '#P75', stopPan: '#P50',
			tiltDown: '#T25', tiltUp: '#T75', stopTilt: '#T50',
			zoomWide: '#Z25', zoomTele: '#Z75', stopZoom: '#Z50',
			focusNear: '#F25', focusFar: '#F75', stopFocus: '#F50'
		};
		if (action === 'autofocusOn') {
			await this.sendCgi('aw_cam', '0AF:1');
			return { message: `${this.name}: Autofokus eingeschaltet.` };
		}
		if (action === 'autofocusOff') {
			await this.sendCgi('aw_cam', '0AF:0');
			return { message: `${this.name}: Autofokus ausgeschaltet.` };
		}
		if (action === 'stopAll') {
			this.lastRecalledPreset = null;
			const results = await Promise.allSettled(['#P50', '#T50', '#Z50', '#F50'].map((command) => this.sendCgi('aw_ptz', command)));
			const failures = results.filter((result) => result.status === 'rejected');
			if (failures.length) throw failures[0].reason;
			return { message: `${this.name}: Bewegung gestoppt.` };
		}
		const command = ptzCommands[action];
		if (!command) throw new Error('Unbekannter Kamerabefehl.');
		this.lastRecalledPreset = null;
		await this.sendCgi('aw_ptz', command);
		return { message: `${this.name}: Steuerbefehl gesendet.` };
	}

	disconnect() {
		this.state = 'disconnected';
		this.lastRecalledPreset = null;
	}
}

module.exports = { PanasonicCameraAdapter };
