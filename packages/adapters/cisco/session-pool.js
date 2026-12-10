const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { XapiWebSocketClient } = require('./xapi-websocket');

function parseMainVideoSource(value) {
	if (value === null || value === undefined) return null;
	const parsed = Number(value);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function readNestedValue(root, path) {
	let current = root;
	for (const segment of path) {
		if (current === null || current === undefined || typeof current !== 'object') return undefined;
		current = current[segment];
	}
	return current;
}

function extractMainVideoSource(payload) {
	if (!payload || typeof payload !== 'object') return undefined;
	const direct = readNestedValue(payload, ['Status', 'Video', 'Input', 'MainVideoSource']);
	if (direct !== undefined) return direct;
	return readNestedValue(payload, ['Video', 'Input', 'MainVideoSource']);
}

function extractProductId(payload) {
	if (!payload || typeof payload !== 'object') return '';
	const value = readNestedValue(payload, ['Status', 'SystemUnit', 'ProductId'])
		?? readNestedValue(payload, ['SystemUnit', 'ProductId']);
	return value ? String(value).trim() : '';
}

function buildSessionKey({ host, port, username, password, tlsMode }) {
	const passwordHash = crypto.createHash('sha256').update(String(password || '')).digest('hex').slice(0, 16);
	return `${String(host || '').trim()}:${Number(port) || 443}:${String(username || '')}:${passwordHash}:${tlsMode || 'self-signed'}`;
}

class CiscoCodecSession extends EventEmitter {
	constructor(pool, key, config) {
		super();
		this.pool = pool;
		this.key = key;
		this.host = String(config.host || '').trim();
		this.port = Number(config.port) || 443;
		this.username = String(config.username || '');
		this.password = String(config.password || '');
		this.tlsMode = config.tlsMode || 'self-signed';
		this.consumers = new Set();
		this.client = null;
		this.connectPromise = null;
		this.state = 'disconnected';
		this.error = '';
		this.productIdentifier = '';
		this.mainVideoSource = null;
	}

	acquire(consumer) {
		this.consumers.add(consumer);
		return this;
	}

	async release(consumer) {
		this.consumers.delete(consumer);
		if (this.consumers.size === 0) {
			await this.disconnect();
			this.pool.deleteSession(this.key, this);
		}
	}

	isConnected() {
		return Boolean(this.client && this.client.connected && this.state === 'connected');
	}

	setState(state, error = '') {
		this.state = state;
		this.error = error;
		this.emit('state-change', { state, error });
	}

	async connect() {
		if (this.isConnected()) return this;
		if (this.connectPromise) return this.connectPromise;

		this.connectPromise = (async () => {
			await this.closeClientOnly();
			this.setState('connecting', '');

			const tlsEnabled = this.tlsMode !== 'plain';
			const rejectUnauthorized = this.tlsMode === 'strict';
			const client = new XapiWebSocketClient({
				host: this.host,
				port: this.port,
				path: '/ws',
				username: this.username,
				password: this.password,
				tlsEnabled,
				rejectUnauthorized
			});
			this.client = client;

			client.on('feedback', (params) => {
				const rawSource = extractMainVideoSource(params);
				if (rawSource !== undefined) {
					const nextSource = parseMainVideoSource(rawSource);
					if (nextSource !== this.mainVideoSource) {
						this.mainVideoSource = nextSource;
						this.emit('main-video-source', nextSource);
					}
				}
			});

			client.on('error', (error) => {
				if (this.client !== client) return;
				this.setState('error', error.message);
			});

			client.on('close', () => {
				if (this.client !== client) return;
				if (this.state === 'connected') {
					this.setState('disconnected', 'Die Cisco-Verbindung wurde beendet.');
				}
			});

			try {
				await client.connect();
				try {
					const productResult = await client.xGet(['Status', 'SystemUnit', 'ProductId']);
					const detected = extractProductId(productResult);
					if (detected) this.productIdentifier = detected;
				} catch {
					// ProductId discovery is optional on restricted user roles.
				}

				try {
					const mainSourceResult = await client.xGet(['Status', 'Video', 'Input', 'MainVideoSource']);
					const rawSource = extractMainVideoSource(mainSourceResult);
					if (rawSource !== undefined) this.mainVideoSource = parseMainVideoSource(rawSource);
				} catch {
					// MainVideoSource status is optional for camera-only roles.
				}

				try {
					await client.subscribe(['Status', 'Video', 'Input', 'MainVideoSource'], true);
				} catch {
					// Feedback subscription is optional; explicit changes still update state.
				}

				this.setState('connected', '');
				return this;
			} catch (error) {
				await this.closeClientOnly();
				this.setState('error', error.message);
				throw error;
			} finally {
				this.connectPromise = null;
			}
		})();

		return this.connectPromise;
	}

	async closeClientOnly() {
		const client = this.client;
		this.client = null;
		if (client) await client.close().catch(() => {});
	}

	async disconnect() {
		this.connectPromise = null;
		await this.closeClientOnly();
		this.mainVideoSource = null;
		this.setState('disconnected', '');
	}

	xCommand(commandPath, params = {}) {
		if (!this.isConnected()) return Promise.reject(new Error('Cisco-Codec ist nicht verbunden.'));
		return this.client.xCommand(commandPath, params);
	}

	xGet(path) {
		if (!this.isConnected()) return Promise.reject(new Error('Cisco-Codec ist nicht verbunden.'));
		return this.client.xGet(path);
	}

	xSet(path, value) {
		if (!this.isConnected()) return Promise.reject(new Error('Cisco-Codec ist nicht verbunden.'));
		return this.client.xSet(path, value);
	}
}

class CiscoCodecSessionPool {
	constructor() {
		this.sessions = new Map();
	}

	acquire(config, consumer) {
		const key = buildSessionKey(config);
		let session = this.sessions.get(key);
		if (!session) {
			session = new CiscoCodecSession(this, key, config);
			this.sessions.set(key, session);
		}
		return session.acquire(consumer);
	}

	deleteSession(key, session) {
		if (this.sessions.get(key) === session) this.sessions.delete(key);
	}
}

class CiscoSessionConsumer {
	constructor(name, sessionPool = defaultSessionPool) {
		this.name = name;
		this.sessionPool = sessionPool;
		this.host = '';
		this.port = 443;
		this.username = '';
		this.password = '';
		this.tlsMode = 'self-signed';
		this.state = 'disconnected';
		this.error = '';
		this.session = null;
		this.sessionSubscriptions = [];
	}

	updateConnectionConfig(config = {}) {
		const previousKey = this.session?.key || '';
		if (config.name) this.name = config.name;
		if (config.host !== undefined) this.host = String(config.host || '').trim();
		if (config.port !== undefined) this.port = Number(config.port) || 443;
		if (config.username !== undefined) this.username = String(config.username || '');
		if (config.password !== undefined) this.password = String(config.password || '');
		if (config.tlsMode !== undefined) this.tlsMode = String(config.tlsMode || 'self-signed');

		const nextKey = buildSessionKey(this);
		if (this.session && previousKey && previousKey !== nextKey) {
			this.state = 'disconnected';
			this.error = '';
			this.releaseSession().catch(() => {});
		}
	}

	subscribeSessionEvent(session, event, handler) {
		session.on(event, handler);
		this.sessionSubscriptions.push({ event, handler });
	}

	detachSessionListeners(session) {
		if (session) {
			for (const { event, handler } of this.sessionSubscriptions) {
				session.off(event, handler);
			}
		}
		this.sessionSubscriptions = [];
	}

	async releaseSession() {
		const session = this.session;
		this.session = null;
		if (session) {
			this.detachSessionListeners(session);
			await session.release(this);
		}
	}

	onSessionStateChange({ state, error }) {
		this.state = state;
		this.error = error || '';
	}

	async openSession({ host, port = 443 } = {}) {
		await this.releaseSession();
		this.host = String(host || '').trim();
		this.port = Number(port) || 443;
		this.error = '';

		if (!this.host) {
			this.state = 'disconnected';
			throw new Error('IP-Adresse oder Hostname fehlt.');
		}
		if (!this.username) {
			this.state = 'error';
			this.error = 'Benutzername für Cisco-Codec fehlt.';
			throw new Error(this.error);
		}

		this.state = 'connecting';
		const session = this.sessionPool.acquire({
			host: this.host,
			port: this.port,
			username: this.username,
			password: this.password,
			tlsMode: this.tlsMode
		}, this);
		this.session = session;
		this.subscribeSessionEvent(session, 'state-change', (payload) => this.onSessionStateChange(payload));
		await session.connect();
		return session;
	}

	checkConnection() {
		if (!this.host) {
			this.state = 'disconnected';
			this.error = '';
			return false;
		}
		if (!this.session) return false;
		const connected = this.session.isConnected();
		this.state = this.session.state;
		this.error = this.session.error || '';
		return connected;
	}

	async disconnect() {
		this.state = 'disconnected';
		this.error = '';
		await this.releaseSession();
	}

	ensureConnected() {
		if (!this.session || !this.session.isConnected()) {
			throw new Error(`${this.name} ist nicht verbunden.`);
		}
	}
}

const defaultSessionPool = new CiscoCodecSessionPool();

module.exports = {
	CiscoCodecSession,
	CiscoCodecSessionPool,
	CiscoSessionConsumer,
	defaultSessionPool,
	buildSessionKey,
	parseMainVideoSource,
	readNestedValue
};
