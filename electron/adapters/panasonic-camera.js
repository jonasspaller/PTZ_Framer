const net = require('node:net');

class PanasonicCameraAdapter {
  constructor(name) {
    this.name = name;
    this.host = '';
    this.port = 80;
    this.state = 'disconnected';
    this.error = '';
  }

  getStatus() {
    return { name: this.name, model: 'AW-UE80', host: this.host, port: this.port, state: this.state, error: this.error };
  }

  connect({ host, port = 80 } = {}) {
    this.host = host || '';
    this.port = Number(port) || 80;
    this.error = '';
    if (!this.host) {
      this.state = 'disconnected';
      return Promise.reject(new Error('IP-Adresse fehlt.'));
    }

    this.state = 'connecting';
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      const timeout = setTimeout(() => socket.destroy(new Error('Zeitüberschreitung beim Verbindungsversuch.')), 3000);
      socket.once('connect', () => {
        clearTimeout(timeout);
        socket.end();
        this.state = 'reachable';
        resolve({ message: `Kamera unter ${this.host}:${this.port} erreichbar.` });
      });
      socket.once('error', (error) => {
        clearTimeout(timeout);
        this.state = 'error';
        this.error = error.message;
        reject(new Error(`${this.host}:${this.port} – ${error.message}`));
      });
    });
  }

  async recallPreset(preset) {
    throw new Error(`Preset ${preset} kann erst nach Implementierung der Kamerasteuerung abgerufen werden.`);
  }

  disconnect() {
    this.state = 'disconnected';
  }
}

module.exports = { PanasonicCameraAdapter };
