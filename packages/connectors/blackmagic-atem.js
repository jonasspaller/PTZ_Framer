const { Atem, AtemConnectionStatus } = require('atem-connection');

class BlackmagicAtemConnector {
  constructor(name = 'Blackmagic ATEM', onProgramInputChange = () => {}) {
    this.name = name;
    this.host = '';
    this.port = 9910;
    this.inputCount = 4;
    this.state = 'disconnected';
    this.error = '';
    this.client = null;
    this.listeners = null;
    this.onProgramInputChange = onProgramInputChange;
  }

  getStatus() {
    const mixEffect = this.client?.state?.video?.mixEffects?.[0];
    const deviceInfo = this.client?.state?.info;
    return { name: this.name, host: this.host, port: this.port, state: this.state, error: this.error,
      inputCount: this.inputCount, programInput: mixEffect?.programInput ?? null, previewInput: mixEffect?.previewInput ?? null,
      productIdentifier: deviceInfo?.productIdentifier || '' };
  }

  checkConnection() {
    const connected = Boolean(this.client && this.state === 'connected' && this.client.status === AtemConnectionStatus.CONNECTED);
    if (!connected && this.state === 'connected') {
      this.state = 'disconnected';
      this.error = 'Die ATEM-Verbindung wurde beendet.';
    }
    return connected;
  }

  async connect({ host, port = 9910 } = {}) {
    await this.disconnect();
    this.host = String(host || '').trim();
    this.port = Number(port) || 9910;
    this.error = '';
    if (!this.host) {
      this.state = 'disconnected';
      throw new Error('ATEM-IP-Adresse fehlt.');
    }

    this.state = 'connecting';
    const client = new Atem({ disableMultithreaded: true, disableExitHandlers: true });
    this.client = client;

    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => fail(new Error('Keine ATEM-Antwort innerhalb von 10 Sekunden.')), 10000);
      const onConnected = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.state = 'connected';
        this.onProgramInputChange(this.getStatus());
        resolve({ message: `ATEM unter ${this.host}:${this.port} verbunden.` });
      };
      const onDisconnected = () => {
        this.state = 'disconnected';
      };
      const onStateChanged = (_state, changedPaths = []) => {
        if (changedPaths.some((changedPath) => String(changedPath).startsWith('video.mixEffects.0.programInput'))) {
          this.onProgramInputChange(this.getStatus());
        }
      };
      const onError = (error) => {
        this.error = String(error?.message || error);
        if (!settled) fail(new Error(this.error));
      };
      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.state = 'error';
        this.error = error.message;
        client.destroy().catch(() => {});
        reject(error);
      };

      this.listeners = { onConnected, onDisconnected, onError, onStateChanged };
      client.on('connected', onConnected);
      client.on('disconnected', onDisconnected);
      client.on('error', onError);
      client.on('stateChanged', onStateChanged);
      client.connect(this.host, this.port).catch(fail);
    });
  }

  async disconnect() {
    const client = this.client;
    if (!client) {
      this.state = 'disconnected';
      return;
    }
    if (this.listeners) {
      client.off('connected', this.listeners.onConnected);
      client.off('disconnected', this.listeners.onDisconnected);
      client.off('error', this.listeners.onError);
      client.off('stateChanged', this.listeners.onStateChanged);
    }
    this.listeners = null;
    this.client = null;
    this.state = 'disconnected';
    await client.destroy().catch(() => {});
  }

  async changeProgramInput(inputNumber) {
    if (!this.client || this.state !== 'connected') throw new Error(`${this.name} ist nicht verbunden.`);
    const input = Number(inputNumber);
    if (!Number.isSafeInteger(input) || input < 1 || input > this.inputCount) throw new Error(`ATEM-Eingang muss zwischen 1 und ${this.inputCount} liegen.`);
    await this.client.changeProgramInput(input);
  }
}

module.exports = { BlackmagicAtemConnector };
