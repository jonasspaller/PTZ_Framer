const { CiscoSessionConsumer, defaultSessionPool, readNestedValue } = require('./session-pool');

const RAMP_ACTIONS = {
	panLeft: { Pan: 'Left', PanSpeed: 8 },
	panRight: { Pan: 'Right', PanSpeed: 8 },
	stopPan: { Pan: 'Stop' },
	tiltUp: { Tilt: 'Up', TiltSpeed: 8 },
	tiltDown: { Tilt: 'Down', TiltSpeed: 8 },
	stopTilt: { Tilt: 'Stop' },
	zoomTele: { Zoom: 'In', ZoomSpeed: 6 },
	zoomWide: { Zoom: 'Out', ZoomSpeed: 6 },
	stopZoom: { Zoom: 'Stop' },
	focusNear: { Focus: 'Near' },
	focusFar: { Focus: 'Far' },
	stopFocus: { Focus: 'Stop' }
};

function parsePositiveInt(value, fallback, max = 32) {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : fallback;
}

class CiscoCameraAdapter extends CiscoSessionConsumer {
	constructor(name = 'Cisco Kamera', config = {}, sessionPool = defaultSessionPool) {
		super(name, sessionPool);
		this.model = 'Cisco RoomOS';
		this.cameraId = 1;
		this.disableSpeakerTrack = true;
		this.commandQueue = Promise.resolve();
		this.updateConfig(config);
	}

	updateConfig(config = {}) {
		this.updateConnectionConfig(config);
		if (config.model !== undefined) this.model = String(config.model || 'Cisco RoomOS').trim() || 'Cisco RoomOS';
		if (config.cameraId !== undefined) this.cameraId = parsePositiveInt(config.cameraId, 1, 16);
		if (config.disableSpeakerTrack !== undefined) {
			this.disableSpeakerTrack = config.disableSpeakerTrack !== 'false' && config.disableSpeakerTrack !== false;
		}
	}

	getStatus() {
		return {
			name: this.name,
			model: this.model,
			host: this.host,
			port: this.port,
			cameraId: this.cameraId,
			state: this.state,
			error: this.error
		};
	}

	async connect({ host, port = 443 } = {}) {
		try {
			const session = await this.openSession({ host, port });
			try {
				const cameraStatus = await session.xGet(['Status', 'Cameras', 'Camera', String(this.cameraId), 'Connected']);
				const connectedFlag = readNestedValue(cameraStatus, ['Status', 'Cameras', 'Camera', String(this.cameraId), 'Connected'])
					?? readNestedValue(cameraStatus, ['Cameras', 'Camera', String(this.cameraId), 'Connected']);
				if (String(connectedFlag).toLowerCase() === 'false') {
					throw new Error(`Kamera ${this.cameraId} ist am Cisco-Codec nicht verbunden.`);
				}
			} catch (error) {
				if (error.message.includes('ist am Cisco-Codec nicht verbunden')) throw error;
			}

			const detectedModel = session.productIdentifier || '';
			if (detectedModel) this.model = detectedModel;
			this.state = session.state;
			this.error = session.error || '';

			return {
				model: this.model,
				detectedModel,
				message: detectedModel
					? `Cisco-Kamera ${this.cameraId} (${detectedModel}) unter ${this.host}:${this.port} verbunden.`
					: `Cisco-Kamera ${this.cameraId} unter ${this.host}:${this.port} verbunden.`
			};
		} catch (error) {
			if (!this.host) this.state = 'disconnected';
			else {
				this.state = 'error';
				this.error = error.message;
			}
			await this.releaseSession();
			throw error;
		}
	}

	enqueue(task) {
		const next = this.commandQueue.then(task, task);
		this.commandQueue = next.catch(() => {});
		return next;
	}

	recallPreset(preset) {
		const value = Number(preset);
		if (!Number.isSafeInteger(value) || value < 1 || value > 35) {
			return Promise.reject(new Error('Cisco RoomOS unterstützt Presetnummern von 1 bis 35.'));
		}
		return this.enqueue(async () => {
			this.ensureConnected();
			if (this.disableSpeakerTrack) {
				await this.session.xCommand('Cameras/SpeakerTrack/Deactivate').catch(() => {});
			}
			await this.session.xCommand('Camera/Preset/Activate', { PresetId: value });
			return { message: `${this.name}: Preset ${value} abgerufen.` };
		});
	}

	savePreset(preset) {
		const value = Number(preset);
		if (!Number.isSafeInteger(value) || value < 1 || value > 35) {
			return Promise.reject(new Error('Cisco RoomOS unterstützt Presetnummern von 1 bis 35.'));
		}
		return this.enqueue(async () => {
			this.ensureConnected();
			await this.session.xCommand('Camera/Preset/Store', {
				CameraId: this.cameraId,
				PresetId: value,
				Name: `PTZ_Framer ${value}`
			});
			return { message: `${this.name}: Preset ${value} gespeichert.` };
		});
	}

	control(action) {
		return this.enqueue(async () => {
			this.ensureConnected();
			if (action === 'stopAll') {
				await this.session.xCommand('Camera/Ramp', { CameraId: this.cameraId, Pan: 'Stop', Tilt: 'Stop' });
				await this.session.xCommand('Camera/Ramp', { CameraId: this.cameraId, Zoom: 'Stop' });
				await this.session.xCommand('Camera/Ramp', { CameraId: this.cameraId, Focus: 'Stop' });
				return { message: `${this.name}: Bewegung gestoppt.` };
			}
			if (action === 'autofocusOn') {
				await this.session.xSet(['Configuration', 'Cameras', 'Camera', String(this.cameraId), 'Focus', 'Mode'], 'Auto').catch(() => {});
				await this.session.xCommand('Camera/TriggerAutofocus', { CameraId: this.cameraId });
				return { message: `${this.name}: Autofokus aktiviert.` };
			}
			if (action === 'autofocusOff') {
				await this.session.xSet(['Configuration', 'Cameras', 'Camera', String(this.cameraId), 'Focus', 'Mode'], 'Manual');
				return { message: `${this.name}: Manueller Fokus aktiviert.` };
			}
			const rampParams = RAMP_ACTIONS[action];
			if (!rampParams) {
				throw new Error(`Unbekannte Kamera-Aktion: ${action}`);
			}
			await this.session.xCommand('Camera/Ramp', { CameraId: this.cameraId, ...rampParams });
			return { message: `${this.name}: ${action} ausgeführt.` };
		});
	}
}

module.exports = { CiscoCameraAdapter };
