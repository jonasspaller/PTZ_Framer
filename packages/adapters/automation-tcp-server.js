const net = require('node:net');
const { timingSafeEqual } = require('node:crypto');

function isLoopback(host) {
	return ['127.0.0.1', '::1', 'localhost'].includes(host);
}

class AutomationTcpServer {
	constructor() {
		this.server = null;
		this.host = null;
		this.port = null;
		this.state = 'stopped';
		this.error = '';
		this.clients = new Set();
	}

	getStatus() {
		return { state: this.state, host: this.host, port: this.port, error: this.error };
	}

	async start({ host = '127.0.0.1', port = 9999, token = '', onCommand } = {}) {
		if (this.server) return this.getStatus();
		const fail = (message) => {
			this.error = message;
			this.state = 'error';
			throw new Error(message);
		};
		const numericPort = Number(port);
		if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) fail('TCP-Steuerport muss zwischen 1 und 65535 liegen.');
		if (!isLoopback(host) && (String(token).length < 16 || /\s/.test(String(token)))) fail('Für einen TCP-Endpunkt im Netzwerk muss PTZ_CONTROL_TOKEN mindestens 16 Zeichen lang sein und darf keine Leerzeichen enthalten.');
		if (typeof onCommand !== 'function') fail('TCP-Steuerendpoint benötigt einen Command-Handler.');

		this.host = host;
		this.port = numericPort;
		this.error = '';
		this.state = 'starting';
		const server = net.createServer((socket) => this.handleClient(socket, String(token), onCommand));
		this.server = server;
		server.on('error', (error) => {
			this.error = error.message;
			this.state = 'error';
			if (this.server === server && !server.listening) this.server = null;
		});

		try {
			await new Promise((resolve, reject) => {
				const onError = (error) => { server.off('listening', onListening); reject(error); };
				const onListening = () => { server.off('error', onError); resolve(); };
				server.once('error', onError);
				server.once('listening', onListening);
				server.listen(numericPort, host);
			});
			this.state = 'listening';
			return this.getStatus();
		} catch (error) {
			this.error = error.message;
			this.state = 'error';
			this.server = null;
			throw error;
		}
	}

	handleClient(socket, token, onCommand) {
		socket.setEncoding('utf8');
		socket.setTimeout(30000, () => socket.destroy());
		this.clients.add(socket);
		socket.on('close', () => this.clients.delete(socket));
		socket.on('error', () => this.clients.delete(socket));

		let buffer = '';
		let commandQueue = Promise.resolve();
		let authenticated = !token;
		socket.write('READY PTZ-CONTROL/1\n');
		const enqueueLine = (line) => {
			const normalized = line.trim();
			if (!normalized) return;
			commandQueue = commandQueue.then(() => handleLine(normalized)).catch(() => socket.destroy());
		};
		const isStandaloneCommand = (line) => /^(?:STATUS|ON|OFF|ENABLE|DISABLE|AUTOMATION ON|AUTOMATION OFF)$/i.test(line.trim());

		const handleLine = async (line) => {
			if (!socket.writable) return;
			if (token && !authenticated) {
				const match = /^AUTH\s+(.+)$/i.exec(line);
				const candidate = Buffer.from(match?.[1] || '');
				const expected = Buffer.from(token);
				authenticated = candidate.length === expected.length && timingSafeEqual(candidate, expected);
				socket.write(authenticated ? 'OK AUTHENTICATED\n' : 'ERROR AUTH_FAILED\n');
				if (!authenticated) socket.end();
				return;
			}

			try {
				const response = await onCommand(line);
				socket.write(`${response || 'OK'}\n`);
			} catch (error) {
				socket.write(`ERROR ${String(error.message || error).replace(/[\r\n]+/g, ' ')}\n`);
			}
		};

		socket.on('data', (chunk) => {
			buffer += chunk;
			if (buffer.length > 4096) {
				socket.end('ERROR command line too long\n');
				return;
			}
			let delimiter;
			while ((delimiter = buffer.search(/[\r\n]/)) !== -1) {
				enqueueLine(buffer.slice(0, delimiter));
				const consumed = buffer[delimiter] === '\r' && buffer[delimiter + 1] === '\n' ? 2 : 1;
				buffer = buffer.slice(delimiter + consumed);
			}
			// Universe Control can send a single raw command without a line ending.
			if (isStandaloneCommand(buffer)) {
				enqueueLine(buffer);
				buffer = '';
			}
		});
		socket.on('end', () => {
			if (buffer.trim()) enqueueLine(buffer);
		});
	}

	async stop() {
		const server = this.server;
		this.server = null;
		for (const socket of this.clients) socket.destroy();
		this.clients.clear();
		if (server?.listening) await new Promise((resolve) => server.close(() => resolve()));
		this.state = 'stopped';
		this.host = null;
		this.port = null;
		this.error = '';
	}
}

module.exports = { AutomationTcpServer };
