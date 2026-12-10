const net = require('node:net');
const { EventEmitter } = require('node:events');

class ShureMxcwConnector extends EventEmitter {
  constructor(name = 'Shure MXCW', nextActivationOrder = null) {
    super();
    this.name = name;
    this.host = '';
    this.port = 2202;
    this.state = 'disconnected';
    this.socket = null;
    this.buffer = '';
    this.error = '';
    this.speakerStates = new Map();
    this.speakerNames = new Map();
    this.activeOrder = [];
    this.activationCounter = 0;
    this.nextActivationOrder = nextActivationOrder;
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
      activeSpeakers,
      currentSpeaker: activeSpeakers.filter((speaker) => speaker.activatedAt > 0).at(-1) || activeSpeakers.at(-1) || null
    };
  }

  checkConnection() {
    // MXCW sends a snapshot in response to the initial GET, but does not
    // guarantee a fresh status frame for every repeated query. The persistent
    // TCP socket and its close/error events are the reliable health signal.
    const connected = Boolean(this.socket && !this.socket.destroyed && !this.socket.connecting && this.state === 'connected');
    if (!connected && this.state === 'connected') {
      this.state = this.socket?.destroyed ? 'disconnected' : 'error';
      this.error = 'Die MXCW-Verbindung wurde beendet.';
    }
    return connected;
  }

  requestActiveMicrophones() {
    if (!this.socket || this.socket.destroyed) return;
    this.socket.write('< GET 0 MIC_STATUS >');
  }

  consumeMessages(chunk) {
    this.buffer += chunk;
    while (true) {
      const start = this.buffer.indexOf('<');
      if (start < 0) {
        this.buffer = this.buffer.slice(-256);
        return;
      }
      const end = this.buffer.indexOf('>', start + 1);
      if (end < 0) {
        this.buffer = this.buffer.slice(start);
        return;
      }
      this.handleMessage(this.buffer.slice(start + 1, end).trim());
      this.buffer = this.buffer.slice(end + 1);
    }
  }

  handleMessage(message) {
    const micStatus = /^REP\s+(\d+)\s+MIC_STATUS\s+(ON|OFF|UNKNOWN)$/i.exec(message);
    if (micStatus) {
      const seatNumber = Number(micStatus[1]);
      if (!Number.isSafeInteger(seatNumber) || seatNumber < 1) return;
      const nextState = micStatus[2].toUpperCase();
      const previousState = this.speakerStates.get(seatNumber)?.state;
      const previousStateData = this.speakerStates.get(seatNumber);
      const state = { state: nextState, activatedAt: previousStateData?.activatedAt || 0 };
      let speakerChange = null;

      if (nextState === 'ON' && previousState !== 'ON') {
        state.activatedAt = this.initializingSnapshot ? 0 : this.nextActivationOrder ? this.nextActivationOrder() : ++this.activationCounter;
        this.activeOrder = this.activeOrder.filter((item) => item !== seatNumber);
        this.activeOrder.push(seatNumber);
        speakerChange = { seatNumber, active: true, activatedAt: state.activatedAt };
      } else if (nextState !== 'ON' && previousState === 'ON') {
        this.activeOrder = this.activeOrder.filter((item) => item !== seatNumber);
        speakerChange = { seatNumber, active: false, activatedAt: state.activatedAt };
      }

      this.speakerStates.set(seatNumber, state);
      if (speakerChange) this.emit('speaker-change', speakerChange);
      this.emit('mic-status', { seatNumber, state: nextState });
      this.emit('speakers-updated', this.getStatus().activeSpeakers);
      return;
    }

    const seatName = /^REP\s+(\d+)\s+SEAT_NAME\s+\{(.*)\}$/i.exec(message);
    if (seatName) {
      const seatNumber = Number(seatName[1]);
      if (Number.isSafeInteger(seatNumber) && seatNumber > 0) {
        this.speakerNames.set(seatNumber, seatName[2].trim());
        this.emit('speakers-updated', this.getStatus().activeSpeakers);
      }
    }
  }

  connect({ host, port = 2202 } = {}) {
    this.host = host || '';
    this.port = Number(port) || 2202;
    this.error = '';
    if (this.socket) this.socket.destroy();
    this.buffer = '';
    this.speakerStates.clear();
    this.speakerNames.clear();
    this.activeOrder = [];
    this.activationCounter = 0;
    this.initializingSnapshot = true;
    clearTimeout(this.snapshotTimer);
    if (!this.host) {
      this.state = 'disconnected';
      return Promise.reject(new Error('MXCW Host/IP fehlt.'));
    }
    this.state = 'connecting';

    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      this.socket = socket;
      socket.setEncoding('utf8');
      const timeout = setTimeout(() => socket.destroy(new Error('Zeitüberschreitung beim Verbindungsversuch.')), 3000);
      socket.once('connect', () => {
        clearTimeout(timeout);
        this.state = 'connected';
        this.requestActiveMicrophones();
        socket.write('< GET 0 SEAT_NAME >');
        this.snapshotTimer = setTimeout(() => { this.initializingSnapshot = false; }, 750);
        resolve({ message: `MXCW-Steuerport unter ${this.host}:${this.port} verbunden.` });
      });
      socket.on('data', (chunk) => this.consumeMessages(chunk));
      socket.on('error', (error) => {
        clearTimeout(timeout);
        this.state = 'error';
        this.error = error.message;
        reject(new Error(`${this.host}:${this.port} – ${error.message}`));
      });
      socket.on('close', () => {
        if (this.socket === socket) {
          this.state = this.error ? 'error' : 'disconnected';
          this.socket = null;
          this.speakerStates.clear();
          this.activeOrder = [];
          clearTimeout(this.snapshotTimer);
          this.initializingSnapshot = false;
          this.emit('speakers-updated', []);
        }
      });
    });
  }

  setSpeakerStatus(seatNumber, active) {
    const seat = Number(seatNumber);
    if (!Number.isSafeInteger(seat) || seat < 1) return Promise.reject(new Error('Ungültige Sprechstellennummer.'));
    if (!this.socket || this.socket.destroyed || this.state !== 'connected') return Promise.reject(new Error(`${this.name} ist nicht verbunden.`));
    const targetState = active ? 'ON' : 'OFF';
    const actionText = active ? 'aktiviert' : 'deaktiviert';
    if (this.speakerStates.get(seat)?.state === targetState) return Promise.resolve({ message: `Sprechstelle ${seat} ist bereits ${targetState}.` });

    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.off('mic-status', onStatus);
        if (error) reject(error);
        else resolve({ message: `Sprechstelle ${seat} wurde ${actionText}.` });
      };
      const onStatus = ({ seatNumber: reportedSeat, state }) => {
        if (reportedSeat !== seat) return;
        if (state === targetState) finish();
        else if (state === 'UNKNOWN') finish(new Error(`Sprechstelle ${seat} ist nicht erreichbar.`));
      };
      const timeout = setTimeout(() => finish(new Error(`Keine Bestätigung von Sprechstelle ${seat} erhalten.`)), 3000);
      this.on('mic-status', onStatus);
      this.socket.write(`< SET ${seat} MIC_STATUS ${targetState} >`, (error) => {
        if (error) finish(new Error(`${this.name}: ${error.message}`));
      });
    });
  }

  disconnect() {
    if (this.socket) this.socket.destroy();
    this.socket = null;
    this.state = 'disconnected';
    this.speakerStates.clear();
    this.activeOrder = [];
    clearTimeout(this.snapshotTimer);
    this.initializingSnapshot = false;
  }
}

module.exports = { ShureMxcwConnector };
