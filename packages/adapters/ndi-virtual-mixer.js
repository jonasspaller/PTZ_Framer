const dns = require('node:dns/promises');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const RETRY_DELAY_MS = 3000;
const PROGRAM = 1;
const OVERVIEW = 2;
const DEFAULT_OUTPUT_NAME = 'PTZ_Framer Program';

/**
 * Virtueller Videomischer: empfängt die NDI-Quellen der zugewiesenen Kameras in einem Worker
 * und gibt den gewählten Eingang als eigene NDI-Quelle aus. Oberfläche wie BlackmagicAtemAdapter.
 */
class NdiVirtualMixerAdapter {
  constructor(name = 'NDI Videomischer', { libraryDir = '', onProgramInputChange = () => {} } = {}) {
    this.name = name;
    this.host = '';
    this.port = 0;
    this.state = 'disconnected';
    this.error = '';
    this.libraryDir = libraryDir;
    this.onProgramInputChange = onProgramInputChange;
    this.outputName = DEFAULT_OUTPUT_NAME;
    this.inputs = [];
    this.overviewCameraId = '';
    // Kamera-ID statt Eingangsnummer, damit eine Umnummerierung die Wahl nicht verschiebt.
    this.programCameraId = '';
    this.onAirCameraId = '';
    this.signals = new Map();
    this.active = true;
    this.configKey = '';
    this.session = null;
    this.running = new Set();
    this.retryTimer = null;
  }

  inputNumberOf(cameraId) {
    return this.inputs.findIndex((input) => input.id === cameraId) + 1 || null;
  }

  getStatus() {
    return { name: this.name, host: this.host, port: this.port, state: this.state, error: this.error,
      inputCount: this.inputs.length, programInput: this.inputNumberOf(this.programCameraId), previewInput: null,
      onAirInput: this.inputNumberOf(this.onAirCameraId),
      inputSignals: this.inputs.map((input) => this.signals.get(input.id) === true),
      outputName: this.outputName };
  }

  updateConfig(device) {
    this.outputName = String(device.outputName || '').trim() || DEFAULT_OUTPUT_NAME;
  }

  /** `inputs`: `[{ id, host, resolve }]` in Eingangsreihenfolge; `resolve` liefert optional `{ sourceName, groups }`. */
  setInputs(inputs, overviewCameraId = '') {
    this.inputs = inputs;
    this.overviewCameraId = overviewCameraId;
    if (!this.inputNumberOf(this.programCameraId)) {
      this.programCameraId = this.inputNumberOf(overviewCameraId) ? overviewCameraId : inputs[0]?.id || '';
    }
    this.publishSelection();
    if (this.active && this.currentKey() !== this.configKey) this.restart();
  }

  currentKey() {
    return JSON.stringify([this.outputName, this.inputs.map(({ id, host }) => [id, host])]);
  }

  publishSelection() {
    const control = this.session?.control;
    if (!control) return;
    // Indizes beziehen sich auf die Eingänge, mit denen der Worker gestartet wurde.
    const indexOf = (cameraId) => this.session.inputIds.indexOf(cameraId);
    Atomics.store(control, PROGRAM, indexOf(this.programCameraId));
    Atomics.store(control, OVERVIEW, indexOf(this.overviewCameraId));
  }

  stopSession() {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const session = this.session;
    this.session = null;
    if (session?.control) {
      Atomics.store(session.control, 0, 1);
      Atomics.notify(session.control, 0);
    }
    this.signals.clear();
    this.setOnAir('');
  }

  setOnAir(cameraId) {
    if (this.onAirCameraId === cameraId) return;
    this.onAirCameraId = cameraId;
    this.onProgramInputChange(this.getStatus());
  }

  restart() {
    this.stopSession();
    this.configKey = this.currentKey();
    this.error = '';
    if (!this.inputs.length) {
      this.state = 'disconnected';
      return;
    }
    this.state = 'connecting';
    const session = { inputIds: this.inputs.map((input) => input.id), control: null };
    this.session = session;
    this.start(session, this.inputs, this.outputName).catch((error) => this.fail(session, error.message));
  }

  async start(session, inputs, outputName) {
    const resolved = await Promise.all(inputs.map(async (input) => {
      const [addresses, hint] = await Promise.all([
        input.host ? dns.lookup(input.host, { all: true }).then((records) => records.map((record) => record.address), () => [input.host]) : [],
        Promise.resolve(input.resolve?.()).catch(() => null)
      ]);
      return { addresses, sourceName: hint?.sourceName || '', groups: hint?.groups || '' };
    }));
    // Der alte Worker muss seinen Sender freigegeben haben, bevor derselbe Output-Name neu entsteht.
    await Promise.all(this.running);
    if (this.session !== session) return;

    const controlBuffer = new SharedArrayBuffer(12);
    session.control = new Int32Array(controlBuffer);
    this.publishSelection();
    const groups = resolved.some((input) => input.groups)
      ? [...new Set(resolved.flatMap((input) => (input.groups || 'public').split(',')))].join(',')
      : '';
    const worker = new Worker(path.join(__dirname, '..', 'core', 'ndi-mixer-worker.js'), {
      workerData: { controlBuffer, outputName, groups, libraryDir: this.libraryDir, inputs: resolved }
    });
    const exited = new Promise((resolve) => worker.once('exit', resolve)).finally(() => this.running.delete(exited));
    this.running.add(exited);
    worker.on('message', (message) => {
      if (this.session !== session) return;
      if (message.error) return this.fail(session, message.error);
      this.state = 'connected';
      this.error = '';
      session.inputIds.forEach((id, index) => this.signals.set(id, message.signals[index]));
      this.setOnAir(session.inputIds[message.onAir] || '');
    });
    worker.on('error', (error) => this.fail(session, error.message));
    worker.on('exit', () => this.fail(session, 'Der NDI-Output wurde unerwartet beendet.'));
  }

  fail(session, message) {
    if (this.session !== session) return;
    this.stopSession();
    this.state = 'error';
    this.error = message;
    this.retryTimer = setTimeout(() => this.restart(), RETRY_DELAY_MS);
    this.retryTimer.unref?.();
  }

  checkConnection() {
    return this.state === 'connected';
  }

  async connect() {
    this.active = true;
    if (!this.session) this.restart();
    return { message: this.inputs.length
      ? `NDI-Output „${this.outputName}“ mit ${this.inputs.length} Eingängen gestartet.`
      : `${this.name}: Noch keine Kamera zugewiesen.` };
  }

  // Wartet auf den Worker: Ein Prozessende während eines nativen NDI-Aufrufs bricht Electron mit SIGABRT ab.
  async disconnect() {
    this.active = false;
    this.stopSession();
    this.configKey = '';
    this.state = 'disconnected';
    this.error = '';
    await Promise.all(this.running);
  }

  async changeProgramInput(inputNumber) {
    const input = this.inputs[Number(inputNumber) - 1];
    if (!input) throw new Error(`Eingang muss zwischen 1 und ${this.inputs.length} liegen.`);
    if (!['connecting', 'connected'].includes(this.state)) throw new Error(this.error || `${this.name} ist nicht verbunden.`);
    this.programCameraId = input.id;
    this.publishSelection();
  }
}

module.exports = { NdiVirtualMixerAdapter };
