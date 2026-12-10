const { CiscoSessionConsumer, defaultSessionPool } = require('./session-pool');

function parseInputCount(value) {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed >= 1 && parsed <= 32 ? parsed : 2;
}

class CiscoMixerAdapter extends CiscoSessionConsumer {
	constructor(name = 'Cisco Videomischer', onProgramInputChange = () => {}, config = {}, sessionPool = defaultSessionPool) {
		super(name, sessionPool);
		this.onProgramInputChange = onProgramInputChange;
		this.inputCount = 2;
		this.sourceMode = 'ConnectorId';
		this.programInput = null;
		this.productIdentifier = '';
		this.updateConfig(config);
	}

	updateConfig(config = {}) {
		this.updateConnectionConfig(config);
		if (config.inputCount !== undefined) this.inputCount = parseInputCount(config.inputCount);
		if (config.sourceMode !== undefined) {
			this.sourceMode = config.sourceMode === 'SourceId' ? 'SourceId' : 'ConnectorId';
		}
	}

	getStatus() {
		return {
			name: this.name,
			host: this.host,
			port: this.port,
			state: this.state,
			error: this.error,
			inputCount: this.inputCount,
			programInput: this.programInput,
			previewInput: null,
			productIdentifier: this.productIdentifier
		};
	}

	onSessionStateChange(payload) {
		super.onSessionStateChange(payload);
		if (payload.state !== 'connected') this.programInput = null;
	}

	checkConnection() {
		const connected = super.checkConnection();
		if (connected && this.session) {
			this.programInput = this.session.mainVideoSource;
			this.productIdentifier = this.session.productIdentifier || this.productIdentifier;
		} else if (!this.host) {
			this.programInput = null;
		}
		return connected;
	}

	async connect({ host, port = 443 } = {}) {
		try {
			const session = await this.openSession({ host, port });
			this.subscribeSessionEvent(session, 'main-video-source', (inputNumber) => {
				this.programInput = inputNumber;
				this.onProgramInputChange(this.getStatus());
			});
			this.state = session.state;
			this.error = session.error || '';
			this.productIdentifier = session.productIdentifier || '';
			this.programInput = session.mainVideoSource;
			this.onProgramInputChange(this.getStatus());
			return {
				message: this.productIdentifier
					? `Cisco-Videomischer (${this.productIdentifier}) unter ${this.host}:${this.port} verbunden.`
					: `Cisco-Videomischer unter ${this.host}:${this.port} verbunden.`
			};
		} catch (error) {
			if (!this.host) this.state = 'disconnected';
			else {
				this.state = 'error';
				this.error = error.message;
			}
			this.programInput = null;
			await this.releaseSession();
			throw error;
		}
	}

	async disconnect() {
		this.programInput = null;
		await super.disconnect();
	}

	async changeProgramInput(inputNumber) {
		this.ensureConnected();
		const input = Number(inputNumber);
		if (!Number.isSafeInteger(input) || input < 1 || input > this.inputCount) {
			throw new Error(`Cisco-Videoeingang muss zwischen 1 und ${this.inputCount} liegen.`);
		}
		await this.session.xCommand('Video/Input/SetMainVideoSource', { [this.sourceMode]: input });
		this.programInput = input;
		this.session.mainVideoSource = input;
		this.onProgramInputChange(this.getStatus());
	}
}

module.exports = { CiscoMixerAdapter };
