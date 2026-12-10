const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const tls = require('node:tls');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 4 * 1024 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;

function buildFrame(opcode, payload = Buffer.alloc(0)) {
	const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
	const length = data.length;
	let headerLength = 2;
	if (length >= 126 && length <= 65535) headerLength = 4;
	else if (length > 65535) headerLength = 10;

	const frame = Buffer.allocUnsafe(headerLength + 4 + length);
	frame[0] = 0x80 | (opcode & 0x0f);
	if (length < 126) {
		frame[1] = 0x80 | length;
	} else if (length <= 65535) {
		frame[1] = 0x80 | 126;
		frame.writeUInt16BE(length, 2);
	} else {
		frame[1] = 0x80 | 127;
		frame.writeBigUInt64BE(BigInt(length), 2);
	}

	const maskOffset = headerLength;
	const mask = crypto.randomBytes(4);
	mask.copy(frame, maskOffset);

	const payloadOffset = maskOffset + 4;
	for (let index = 0; index < length; index += 1) {
		frame[payloadOffset + index] = data[index] ^ mask[index % 4];
	}
	return frame;
}

function parseHttpHeaders(headerText) {
	const lines = headerText.split('\r\n');
	const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})(?:\s+(.*))?$/i.exec(lines[0] || '');
	if (!statusMatch) return null;
	const headers = {};
	for (const line of lines.slice(1)) {
		const separator = line.indexOf(':');
		if (separator <= 0) continue;
		const key = line.slice(0, separator).trim().toLowerCase();
		const value = line.slice(separator + 1).trim();
		headers[key] = value;
	}
	return { statusCode: Number(statusMatch[1]), statusText: statusMatch[2] || '', headers };
}

class XapiWebSocketClient extends EventEmitter {
	constructor({
		host,
		port = 443,
		path = '/ws',
		username = '',
		password = '',
		tlsEnabled = true,
		rejectUnauthorized = false,
		connectTimeoutMs = 5000,
		requestTimeoutMs = 8000,
		pingIntervalMs = 15000
	} = {}) {
		super();
		this.host = String(host || '').trim();
		this.port = Number(port) || (tlsEnabled ? 443 : 80);
		this.path = path;
		this.username = String(username || '');
		this.password = String(password || '');
		this.tlsEnabled = Boolean(tlsEnabled);
		this.rejectUnauthorized = Boolean(rejectUnauthorized);
		this.connectTimeoutMs = connectTimeoutMs;
		this.requestTimeoutMs = requestTimeoutMs;
		this.pingIntervalMs = pingIntervalMs;

		this.socket = null;
		this.connected = false;
		this.buffer = Buffer.alloc(0);
		this.fragmentOpcode = null;
		this.fragmentChunks = [];
		this.fragmentLength = 0;
		this.nextRequestId = 0;
		this.pendingRequests = new Map();
		this.pingTimer = null;
		this.awaitingPong = false;
	}

	connect() {
		if (!this.host) return Promise.reject(new Error('IP-Adresse oder Hostname fehlt.'));
		if (this.connected) return Promise.resolve();

		return new Promise((resolve, reject) => {
			let settled = false;
			let handshakeDone = false;
			const key = crypto.randomBytes(16).toString('base64');
			const expectedAccept = crypto.createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');

			const socket = this.tlsEnabled
				? tls.connect({
					host: this.host,
					port: this.port,
					rejectUnauthorized: this.rejectUnauthorized,
					...(net.isIP(this.host) === 0 ? { servername: this.host } : {})
				})
				: net.createConnection({ host: this.host, port: this.port });

			this.socket = socket;
			const handshakeTimeout = setTimeout(() => {
				fail(new Error(`Zeitüberschreitung bei der WebSocket-Verbindung zu ${this.host}:${this.port}.`));
			}, this.connectTimeoutMs);

			const fail = (error) => {
				clearTimeout(handshakeTimeout);
				this.stopPing();
				this.connected = false;
				this.rejectAllPending(error);
				if (socket && !socket.destroyed) socket.destroy();
				if (this.socket === socket) this.socket = null;
				if (!settled) {
					settled = true;
					reject(error);
				}
			};

			const onReady = () => {
				const hostHeader = net.isIPv6(this.host) ? `[${this.host}]:${this.port}` : `${this.host}:${this.port}`;
				const headers = [
					`GET ${this.path} HTTP/1.1`,
					`Host: ${hostHeader}`,
					'Upgrade: websocket',
					'Connection: Upgrade',
					`Sec-WebSocket-Key: ${key}`,
					'Sec-WebSocket-Version: 13'
				];
				if (this.username || this.password) {
					const token = Buffer.from(`${this.username}:${this.password}`, 'utf8').toString('base64');
					headers.push(`Authorization: Basic ${token}`);
				}
				socket.write(`${headers.join('\r\n')}\r\n\r\n`);
			};

			if (this.tlsEnabled) socket.once('secureConnect', onReady);
			else socket.once('connect', onReady);

			socket.on('data', (chunk) => {
				if (!handshakeDone) {
					this.buffer = Buffer.concat([this.buffer, chunk]);
					const headerEnd = this.buffer.indexOf('\r\n\r\n');
					if (headerEnd < 0) {
						if (this.buffer.length > MAX_HEADER_BYTES) fail(new Error('Ungültige HTTP-Handshake-Antwort vom Cisco-Codec.'));
						return;
					}
					const headerText = this.buffer.slice(0, headerEnd).toString('latin1');
					this.buffer = this.buffer.slice(headerEnd + 4);
					const parsed = parseHttpHeaders(headerText);
					if (!parsed) {
						fail(new Error('Ungültige HTTP-Handshake-Antwort vom Cisco-Codec.'));
						return;
					}
					if (parsed.statusCode === 401 || parsed.statusCode === 403) {
						fail(new Error('Cisco-Anmeldung fehlgeschlagen (Benutzername oder Passwort prüfen).'));
						return;
					}
					if (parsed.statusCode !== 101 || parsed.headers['sec-websocket-accept'] !== expectedAccept) {
						fail(new Error(`WebSocket-Handshake fehlgeschlagen (HTTP ${parsed.statusCode}).`));
						return;
					}
					handshakeDone = true;
					clearTimeout(handshakeTimeout);
					this.connected = true;
					this.startPing();
					if (!settled) {
						settled = true;
						resolve();
					}
					if (this.buffer.length) this.consumeFrames();
					return;
				}
				this.buffer = Buffer.concat([this.buffer, chunk]);
				this.consumeFrames();
			});

			socket.on('error', (error) => {
				const message = `${this.host}:${this.port} – ${error.message}`;
				const wrapped = new Error(message);
				if (!settled) fail(wrapped);
				else {
					this.stopPing();
					this.connected = false;
					this.rejectAllPending(wrapped);
					this.emit('error', wrapped);
				}
			});

			socket.on('close', () => {
				clearTimeout(handshakeTimeout);
				this.stopPing();
				const wasConnected = this.connected;
				this.connected = false;
				if (this.socket === socket) this.socket = null;
				const closeError = new Error('Die WebSocket-Verbindung zum Cisco-Codec wurde geschlossen.');
				this.rejectAllPending(closeError);
				if (!settled) {
					settled = true;
					reject(closeError);
				} else if (wasConnected) {
					this.emit('close');
				}
			});
		});
	}

	startPing() {
		this.stopPing();
		if (!this.pingIntervalMs || this.pingIntervalMs <= 0) return;
		this.awaitingPong = false;
		this.pingTimer = setInterval(() => {
			if (!this.connected || !this.socket || this.socket.destroyed) return;
			if (this.awaitingPong) {
				this.socket.destroy(new Error('Keine Antwort vom Cisco-Codec (Ping-Timeout).'));
				return;
			}
			this.awaitingPong = true;
			this.socket.write(buildFrame(0x9));
		}, this.pingIntervalMs);
		this.pingTimer.unref?.();
	}

	stopPing() {
		clearInterval(this.pingTimer);
		this.pingTimer = null;
		this.awaitingPong = false;
	}

	consumeFrames() {
		while (this.buffer.length >= 2) {
			const firstByte = this.buffer[0];
			const secondByte = this.buffer[1];
			const fin = (firstByte & 0x80) !== 0;
			const opcode = firstByte & 0x0f;
			const masked = (secondByte & 0x80) !== 0;
			let payloadLength = secondByte & 0x7f;
			let offset = 2;

			if (payloadLength === 126) {
				if (this.buffer.length < 4) return;
				payloadLength = this.buffer.readUInt16BE(2);
				offset = 4;
			} else if (payloadLength === 127) {
				if (this.buffer.length < 10) return;
				const bigLength = this.buffer.readBigUInt64BE(2);
				if (bigLength > BigInt(MAX_FRAME_BYTES)) {
					this.socket?.destroy(new Error('WebSocket-Frame überschreitet die maximale Größe.'));
					return;
				}
				payloadLength = Number(bigLength);
				offset = 10;
			}

			if (payloadLength > MAX_FRAME_BYTES) {
				this.socket?.destroy(new Error('WebSocket-Frame überschreitet die maximale Größe.'));
				return;
			}

			const maskSize = masked ? 4 : 0;
			if (this.buffer.length < offset + maskSize + payloadLength) return;

			let payload = this.buffer.slice(offset + maskSize, offset + maskSize + payloadLength);
			if (masked) {
				const mask = this.buffer.slice(offset, offset + 4);
				const unmasked = Buffer.allocUnsafe(payloadLength);
				for (let index = 0; index < payloadLength; index += 1) {
					unmasked[index] = payload[index] ^ mask[index % 4];
				}
				payload = unmasked;
			}
			this.buffer = this.buffer.slice(offset + maskSize + payloadLength);

			if (opcode === 0x8) {
				if (this.socket && !this.socket.destroyed) {
					this.socket.write(buildFrame(0x8));
					this.socket.end();
				}
				return;
			}
			if (opcode === 0x9) {
				if (this.socket && !this.socket.destroyed) this.socket.write(buildFrame(0xA, payload));
				continue;
			}
			if (opcode === 0xA) {
				this.awaitingPong = false;
				continue;
			}
			if (opcode === 0x0) {
				if (this.fragmentOpcode === null) continue;
				this.fragmentLength += payload.length;
				if (this.fragmentLength > MAX_FRAME_BYTES) {
					this.socket?.destroy(new Error('WebSocket-Nachricht überschreitet die maximale Größe.'));
					return;
				}
				this.fragmentChunks.push(payload);
				if (fin) {
					const fullPayload = Buffer.concat(this.fragmentChunks);
					const completedOpcode = this.fragmentOpcode;
					this.fragmentOpcode = null;
					this.fragmentChunks = [];
					this.fragmentLength = 0;
					if (completedOpcode === 0x1) this.handleTextMessage(fullPayload.toString('utf8'));
				}
				continue;
			}
			if (opcode === 0x1 || opcode === 0x2) {
				if (!fin) {
					this.fragmentOpcode = opcode;
					this.fragmentChunks = [payload];
					this.fragmentLength = payload.length;
				} else if (opcode === 0x1) {
					this.handleTextMessage(payload.toString('utf8'));
				}
			}
		}
	}

	handleTextMessage(text) {
		let message;
		try {
			message = JSON.parse(text);
		} catch {
			return;
		}
		if (Array.isArray(message)) {
			for (const entry of message) this.dispatchJsonRpc(entry);
			return;
		}
		this.dispatchJsonRpc(message);
	}

	dispatchJsonRpc(message) {
		if (!message || typeof message !== 'object') return;
		if (Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== null) {
			const pending = this.pendingRequests.get(message.id);
			if (!pending) return;
			clearTimeout(pending.timeout);
			this.pendingRequests.delete(message.id);
			if (message.error) {
				const detail = message.error.data?.Cause || message.error.data?.Message || message.error.message || 'Unbekannter xAPI-Fehler';
				pending.reject(new Error(String(detail)));
			} else {
				pending.resolve(message.result);
			}
			return;
		}
		if (message.method === 'xFeedback/Event') {
			this.emit('feedback', message.params || {});
		}
	}

	rejectAllPending(error) {
		for (const pending of this.pendingRequests.values()) {
			clearTimeout(pending.timeout);
			pending.reject(error);
		}
		this.pendingRequests.clear();
	}

	call(method, params) {
		if (!this.connected || !this.socket || this.socket.destroyed) {
			return Promise.reject(new Error('Cisco-WebSocket ist nicht verbunden.'));
		}
		const id = ++this.nextRequestId;
		const payload = JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) });
		return new Promise((resolve, reject) => {
			const timeout = setTimeout(() => {
				this.pendingRequests.delete(id);
				reject(new Error(`Zeitüberschreitung bei Cisco-xAPI-Anfrage (${method}).`));
			}, this.requestTimeoutMs);
			this.pendingRequests.set(id, { resolve, reject, timeout });
			this.socket.write(buildFrame(0x1, Buffer.from(payload, 'utf8')));
		});
	}

	xCommand(commandPath, params = {}) {
		return this.call(`xCommand/${commandPath}`, params);
	}

	xGet(path) {
		return this.call('xGet', { Path: path });
	}

	xSet(path, value) {
		return this.call('xSet', { Path: path, Value: String(value) });
	}

	subscribe(query, notifyCurrentValue = true) {
		return this.call('xFeedback/Subscribe', { Query: query, NotifyCurrentValue: notifyCurrentValue });
	}

	async close() {
		this.stopPing();
		const socket = this.socket;
		this.connected = false;
		this.socket = null;
		this.rejectAllPending(new Error('Cisco-WebSocket wurde getrennt.'));
		if (!socket || socket.destroyed) return;
		await new Promise((resolve) => {
			socket.once('close', resolve);
			try {
				socket.write(buildFrame(0x8));
				socket.end();
			} catch {
				socket.destroy();
			}
			setTimeout(() => {
				if (!socket.destroyed) socket.destroy();
				resolve();
			}, 300).unref?.();
		});
	}
}

module.exports = { XapiWebSocketClient };
