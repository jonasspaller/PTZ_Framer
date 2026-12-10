const net = require('node:net');
const { EventEmitter } = require('node:events');

// Shure MXC (Microflex Complete), formerly DIS DCS 6000 / DIS-CCU.
// Protocol: "MXC Command Strings" (TPCI), raw TCP on port 3142.
// Commands to the CCU: `<command> <data>` terminated by CR and/or LF, case-insensitive.
// Messages from the CCU: `<command> <data>` terminated by CR LF.
const DEFAULT_PORT = 3142;
const CONNECT_TIMEOUT_MS = 3000;
const SNAPSHOT_TIMEOUT_MS = 5000;
const COMMAND_TIMEOUT_MS = 3000;
const MAX_BUFFER_LENGTH = 64 * 1024;

function parseSeatNumber(value) {
	const seatNumber = Number(value);
	return Number.isSafeInteger(seatNumber) && seatNumber >= 1 && seatNumber <= 65535 ? seatNumber : null;
}

function cleanName(value) {
	return String(value || '').trim().replace(/^["“”](.*)["“”]$/, '$1').trim().slice(0, 128);
}

class ShureMxcConnector extends EventEmitter {
	constructor(name = 'Shure MXC', nextActivationOrder = null) {
		super();
		this.name = name;
		this.host = '';
		this.port = DEFAULT_PORT;
		this.state = 'disconnected';
		this.error = '';
		this.socket = null;
		this.buffer = '';
		this.speakerStates = new Map();
		this.speakerNames = new Map();
		this.activeOrder = [];
		this.activationCounter = 0;
		this.nextActivationOrder = nextActivationOrder;
		this.initializingSnapshot = false;
		this.snapshotTimer = null;
		this.deviceInfo = {};
	}

	getStatus() {
		const activeSpeakers = this.activeOrder.map((seatNumber) => ({
			seatNumber,
			name: this.speakerNames.get(seatNumber) || `Sprechstelle ${seatNumber}`,
			activatedAt: this.speakerStates.get(seatNumber)?.activatedAt || 0
		}));
		return {
			name: this.name,
			host: this.host,
			port: this.port,
			state: this.state,
			error: this.error,
			deviceType: this.deviceInfo.deviceType || '',
			firmwareVersion: this.deviceInfo.firmwareVersion || '',
			activeSpeakers,
			currentSpeaker: activeSpeakers.filter((speaker) => speaker.activatedAt > 0).at(-1) || activeSpeakers.at(-1) || null
		};
	}

	checkConnection() {
		// The CCU streams state changes over the persistent socket; it has no
		// documented heartbeat. Socket close/error (plus TCP keep-alive) is the
		// health signal.
		const connected = Boolean(this.socket && !this.socket.destroyed && !this.socket.connecting && this.state === 'connected');
		if (!connected && this.state === 'connected') {
			this.state = this.socket?.destroyed ? 'disconnected' : 'error';
			this.error = 'Die Verbindung zur MXC-Zentrale wurde beendet.';
		}
		return connected;
	}

	send(command) {
		if (!this.socket || this.socket.destroyed) return false;
		this.socket.write(`${command}\r\n`);
		return true;
	}

	consumeData(chunk) {
		this.buffer += chunk;
		const lines = this.buffer.split(/\r\n|\r|\n/);
		this.buffer = lines.pop() || '';
		if (this.buffer.length > MAX_BUFFER_LENGTH) this.buffer = '';
		for (const line of lines) this.handleLine(line);
	}

	handleLine(rawLine) {
		const line = rawLine.trim();
		if (!line) return;
		const match = /^(\S+)\s*(.*)$/.exec(line);
		if (!match) return;
		const command = match[1].toLowerCase();
		const data = match[2].trim();

		if (command === 'mic_on') {
			const seat = /^(\d+)(?:\s+(.*))?$/.exec(data);
			const seatNumber = parseSeatNumber(seat?.[1]);
			if (!seatNumber) return;
			const name = cleanName(seat[2]);
			if (name) this.speakerNames.set(seatNumber, name);
			this.setSeatSpeaking(seatNumber, true);
			return;
		}

		if (command === 'mic_off') {
			const seatNumber = parseSeatNumber(/^(\d+)/.exec(data)?.[1]);
			if (seatNumber) this.setSeatSpeaking(seatNumber, false);
			return;
		}

		if (command === 'mic_all_off') {
			for (const seatNumber of [...this.activeOrder]) this.setSeatSpeaking(seatNumber, false);
			return;
		}

		if (command === 'seat_state') {
			// seat_state <seat> <active|passive> <name>; passive means the unit is lost or the delegate logged out.
			const seat = /^(\d+)\s+(active|passive)(?:\s+(.*))?$/i.exec(data);
			const seatNumber = parseSeatNumber(seat?.[1]);
			if (!seatNumber) return;
			const name = cleanName(seat[3]);
			if (name) this.speakerNames.set(seatNumber, name);
			if (seat[2].toLowerCase() === 'passive' && this.speakerStates.get(seatNumber)?.state === 'ON') this.setSeatSpeaking(seatNumber, false);
			else this.emit('speakers-updated', this.getStatus().activeSpeakers);
			return;
		}

		if (command === 'mic_status_done') {
			this.finishSnapshot();
			return;
		}

		if (command === 'device_type') this.deviceInfo.deviceType = data.slice(0, 64);
		else if (command === 'firmware_version') this.deviceInfo.firmwareVersion = data.slice(0, 64);
		else if (command === 'command_error') this.emit('command-error', data);
	}

	setSeatSpeaking(seatNumber, speaking) {
		const previous = this.speakerStates.get(seatNumber);
		const wasSpeaking = previous?.state === 'ON';
		let speakerChange = null;

		if (speaking && !wasSpeaking) {
			const activatedAt = this.initializingSnapshot ? 0 : this.nextActivationOrder ? this.nextActivationOrder() : ++this.activationCounter;
			this.speakerStates.set(seatNumber, { state: 'ON', activatedAt });
			this.activeOrder = this.activeOrder.filter((item) => item !== seatNumber);
			this.activeOrder.push(seatNumber);
			speakerChange = { seatNumber, active: true, activatedAt };
		} else if (!speaking && wasSpeaking) {
			this.speakerStates.set(seatNumber, { state: 'OFF', activatedAt: previous.activatedAt });
			this.activeOrder = this.activeOrder.filter((item) => item !== seatNumber);
			speakerChange = { seatNumber, active: false, activatedAt: previous.activatedAt };
		}

		if (speakerChange) this.emit('speaker-change', speakerChange);
		this.emit('mic-status', { seatNumber, state: speaking ? 'ON' : 'OFF' });
		this.emit('speakers-updated', this.getStatus().activeSpeakers);
	}

	finishSnapshot() {
		clearTimeout(this.snapshotTimer);
		this.snapshotTimer = null;
		this.initializingSnapshot = false;
	}

	resetState() {
		this.buffer = '';
		this.speakerStates.clear();
		this.activeOrder = [];
		this.finishSnapshot();
	}

	connect({ host, port = DEFAULT_PORT } = {}) {
		this.host = host || '';
		this.port = Number(port) || DEFAULT_PORT;
		this.error = '';
		if (this.socket) this.socket.destroy();
		this.socket = null;
		this.resetState();
		this.speakerNames.clear();
		this.activationCounter = 0;
		this.deviceInfo = {};
		if (!this.host) {
			this.state = 'disconnected';
			return Promise.reject(new Error('MXC Host/IP fehlt.'));
		}
		this.state = 'connecting';

		return new Promise((resolve, reject) => {
			const socket = net.createConnection({ host: this.host, port: this.port });
			this.socket = socket;
			socket.setEncoding('utf8');
			const timeout = setTimeout(() => socket.destroy(new Error('Zeitüberschreitung beim Verbindungsversuch.')), CONNECT_TIMEOUT_MS);
			socket.once('connect', () => {
				clearTimeout(timeout);
				if (this.socket !== socket) return;
				socket.setKeepAlive(true, 10000);
				this.state = 'connected';
				// Microphones already in speak when we connect are reported with
				// activatedAt 0 so they do not count as fresh activations.
				this.initializingSnapshot = true;
				this.snapshotTimer = setTimeout(() => this.finishSnapshot(), SNAPSHOT_TIMEOUT_MS);
				this.send('get_device_info');
				this.send('mic_status');
				resolve({ message: `MXC-Zentrale unter ${this.host}:${this.port} verbunden.` });
			});
			socket.on('data', (chunk) => {
				if (this.socket === socket) this.consumeData(chunk);
			});
			socket.on('error', (error) => {
				clearTimeout(timeout);
				if (this.socket !== socket) return;
				this.state = 'error';
				this.error = error.message;
				reject(new Error(`${this.host}:${this.port} – ${error.message}`));
			});
			socket.on('close', () => {
				clearTimeout(timeout);
				if (this.socket !== socket) return;
				this.socket = null;
				if (this.state === 'connected') this.error = 'Die MXC-Zentrale hat die Verbindung beendet.';
				this.state = this.error ? 'error' : 'disconnected';
				this.resetState();
				this.emit('speakers-updated', []);
				reject(new Error(`${this.host}:${this.port} – Verbindung geschlossen.`));
			});
		});
	}

	setSpeakerStatus(seatNumber, active) {
		const seat = parseSeatNumber(seatNumber);
		if (!seat) return Promise.reject(new Error('Ungültige Sprechstellennummer.'));
		if (!this.socket || this.socket.destroyed || this.state !== 'connected') return Promise.reject(new Error(`${this.name} ist nicht verbunden.`));
		const targetState = active ? 'ON' : 'OFF';
		const actionText = active ? 'eingeschaltet' : 'ausgeschaltet';
		const currentState = this.speakerStates.get(seat)?.state === 'ON' ? 'ON' : 'OFF';
		if (currentState === targetState) return Promise.resolve({ message: `Sprechstelle ${seat} ist bereits ${actionText}.` });

		return new Promise((resolve, reject) => {
			let settled = false;
			const finish = (error) => {
				if (settled) return;
				settled = true;
				clearTimeout(timeout);
				this.off('mic-status', onStatus);
				this.off('command-error', onCommandError);
				if (error) reject(error);
				else resolve({ message: `Sprechstelle ${seat} wurde ${actionText}.` });
			};
			const onStatus = ({ seatNumber: reportedSeat, state }) => {
				if (reportedSeat === seat && state === targetState) finish();
			};
			const onCommandError = (message) => finish(new Error(`${this.name}: ${message || 'Befehl abgelehnt.'}`));
			// The CCU only replies when it actually switches the microphone, so
			// silence means it rejected the command (unit lost, speak list full, …).
			const timeout = setTimeout(() => finish(new Error(active
				? `Die MXC-Zentrale hat Sprechstelle ${seat} nicht eingeschaltet (Sprechstelle nicht verbunden oder Sprechliste voll).`
				: `Die MXC-Zentrale hat Sprechstelle ${seat} nicht ausgeschaltet.`)), COMMAND_TIMEOUT_MS);
			this.on('mic-status', onStatus);
			this.on('command-error', onCommandError);
			this.socket.write(`${active ? 'mic_on' : 'mic_off'} ${seat}\r\n`, (error) => {
				if (error) finish(new Error(`${this.name}: ${error.message}`));
			});
		});
	}

	disconnect() {
		const socket = this.socket;
		this.socket = null;
		if (socket) socket.destroy();
		this.state = 'disconnected';
		this.error = '';
		this.resetState();
	}
}

module.exports = { ShureMxcConnector };
