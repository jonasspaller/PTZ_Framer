const { CiscoSessionConsumer, defaultSessionPool } = require('./session-pool');

class CiscoSystemAdapter extends CiscoSessionConsumer {
	constructor(name = 'Cisco RoomOS', config = {}, sessionPool = defaultSessionPool) {
		super(name, sessionPool);
		this.model = 'Cisco RoomOS';
		this.updateConfig(config);
	}

	updateConfig(config = {}) {
		this.updateConnectionConfig(config);
		if (config.model !== undefined) this.model = String(config.model || 'Cisco RoomOS').trim() || 'Cisco RoomOS';
	}

	getStatus() {
		return {
			name: this.name,
			model: this.model,
			host: this.host,
			port: this.port,
			state: this.state,
			error: this.error
		};
	}

	async connect({ host, port = 443 } = {}) {
		try {
			const session = await this.openSession({ host, port });
			const detectedModel = session.productIdentifier || '';
			if (detectedModel) this.model = detectedModel;
			this.state = session.state;
			this.error = session.error || '';
			return {
				model: this.model,
				detectedModel,
				message: detectedModel
					? `${detectedModel} unter ${this.host}:${this.port} verbunden.`
					: `Cisco-Codec unter ${this.host}:${this.port} verbunden.`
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
}

module.exports = { CiscoSystemAdapter };
