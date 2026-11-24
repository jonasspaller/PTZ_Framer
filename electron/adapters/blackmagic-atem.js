const { Atem } = require('atem-connection');

class BlackmagicAtemAdapter {
  constructor(name = 'Blackmagic ATEM') {
    this.name = name;
    this.host = '';
    this.port = 9910;
    this.state = 'disconnected';
    this.error = '';
    this.client = null;
    this.listeners = null;
  }

  getStatus() {
    return { name: this.name, host: this.host, port: this.port, state: this.state, error: this.error };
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
        resolve({ message: `ATEM unter ${this.host}:${this.port} verbunden.` });
      };
      const onDisconnected = () => {
        this.state = 'disconnected';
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

      this.listeners = { onConnected, onDisconnected, onError };
      client.on('connected', onConnected);
      client.on('disconnected', onDisconnected);
      client.on('error', onError);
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
    }
    this.listeners = null;
    this.client = null;
    this.state = 'disconnected';
    await client.destroy().catch(() => {});
  }

  async changeProgramInput(inputNumber) {
    if (!this.client || this.state !== 'connected') throw new Error(`${this.name} ist nicht verbunden.`);
    const input = Number(inputNumber);
    if (!Number.isSafeInteger(input) || input < 1) throw new Error('ATEM-Eingang muss eine positive Nummer sein.');
    await this.client.changeProgramInput(input);
  }
}

module.exports = { BlackmagicAtemAdapter };
