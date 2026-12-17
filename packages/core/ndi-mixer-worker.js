// Läuft als Worker-Thread: empfängt alle Eingänge eines virtuellen Mischers und sendet den On-Air-Eingang als NDI-Quelle.
// Die Schleife ist synchron und gibt nie an den Event-Loop zurück, Steuerung läuft daher über den SharedArrayBuffer.
const { parentPort, workerData } = require('node:worker_threads');
const { loadNdi, findSource, FRAME_TYPE_VIDEO, COLOR_FORMAT_UYVY_BGRA, BANDWIDTH_HIGHEST } = require('./ndi-lib');

const STOP = 0;
const PROGRAM = 1;
const OVERVIEW = 2;
const SIGNAL_TIMEOUT_MS = 2000;
const RECONNECT_AFTER_MS = 10000;
const DISCOVERY_INTERVAL_MS = 500;
const STATUS_INTERVAL_MS = 500;
const MAX_DRAIN = 8;
const FOURCC_UYVY = 0x59565955;
const PROGRESSIVE = 1;
const TIMECODE_SYNTHESIZE = 9223372036854775807n;

function run() {
  const { outputName, inputs, groups, libraryDir } = workerData;
  const control = new Int32Array(workerData.controlBuffer);
  const stopped = () => Atomics.load(control, STOP) !== 0;
  const ndi = loadNdi(libraryDir);
  if (!ndi.initialize()) throw new Error('NDI wird von diesem System nicht unterstützt.');

  const addresses = [...new Set(inputs.flatMap((input) => input.addresses))];
  const slots = inputs.map((input) => ({ input, receiver: null, sourceName: '', connectedAt: 0, lastFrame: 0 }));
  let finder = null;
  let sender = null;
  let format = { xres: 1920, yres: 1080, frame_rate_N: 25, frame_rate_D: 1 };
  let black = null;

  const hasSignal = (slot, now) => Boolean(slot?.lastFrame) && now - slot.lastFrame < SIGNAL_TIMEOUT_MS;

  function discover(now) {
    for (const slot of slots) {
      if (slot.receiver && now - Math.max(slot.lastFrame, slot.connectedAt) > RECONNECT_AFTER_MS) {
        ndi.recvDestroy(slot.receiver);
        Object.assign(slot, { receiver: null, sourceName: '' });
      }
    }
    if (slots.every((slot) => slot.receiver)) return;
    ndi.findWait(finder, 0);
    const count = [0];
    const pointer = ndi.findSources(finder, count);
    if (!count[0]) return;
    // Der eigene Output darf nie Eingang werden, sonst entsteht eine Rückkopplung.
    const sources = ndi.koffi.decode(pointer, 'NDIlib_source_t', count[0])
      .filter((source) => !source.name?.endsWith(`(${outputName})`));
    for (const slot of slots) {
      if (slot.receiver) continue;
      // Quellen, die für eine andere Kamera vorgesehen oder bereits belegt sind, scheiden aus.
      const taken = new Set(slots.filter((other) => other !== slot).flatMap((other) => [
        other.sourceName,
        ...(other.input.sourceName && other.input.sourceName !== slot.input.sourceName
          ? sources.filter((source) => source.name?.endsWith(`(${other.input.sourceName})`)).map((source) => source.name)
          : [])
      ]));
      const source = findSource(sources.filter((candidate) => !taken.has(candidate.name)), slot.input);
      if (!source) continue;
      slot.receiver = ndi.recvCreate({ source, color_format: COLOR_FORMAT_UYVY_BGRA, bandwidth: BANDWIDTH_HIGHEST, allow_video_fields: false, name: outputName });
      if (!slot.receiver) continue;
      slot.sourceName = source.name;
      slot.connectedAt = now;
    }
  }

  /** Holt höchstens ein Bild ab. Mit `send` geht es unverändert und ohne Kopie auf den Output. */
  function capture(slot, send, timeout) {
    const video = {};
    if (ndi.recvCapture(slot.receiver, video, null, null, timeout) !== FRAME_TYPE_VIDEO) return false;
    try {
      slot.lastFrame = Date.now();
      if (send) {
        format = { xres: video.xres, yres: video.yres, frame_rate_N: video.frame_rate_N, frame_rate_D: video.frame_rate_D };
        ndi.sendVideo(sender, { ...video, timecode: TIMECODE_SYNTHESIZE });
      }
    } finally {
      ndi.recvFreeVideo(slot.receiver, video);
    }
    return true;
  }

  function sendBlack() {
    const { xres, yres } = format;
    if (black?.length !== xres * yres * 2) {
      black = Buffer.alloc(xres * yres * 2);
      new Uint32Array(black.buffer, black.byteOffset, black.length / 4).fill(0x10801080);
    }
    ndi.sendVideo(sender, {
      ...format, fourcc: FOURCC_UYVY, picture_aspect_ratio: xres / yres, frame_format_type: PROGRESSIVE,
      timecode: TIMECODE_SYNTHESIZE, data: black, stride: xres * 2, metadata: null, timestamp: 0
    });
  }

  try {
    finder = ndi.findCreate({ show_local_sources: true, groups: groups || null, extra_ips: addresses.join(',') });
    if (!finder) throw new Error('NDI-Suche konnte nicht gestartet werden.');
    sender = ndi.sendCreate({ name: outputName, groups: null, clock_video: false, clock_audio: false });
    if (!sender) throw new Error(`NDI-Output „${outputName}“ konnte nicht erstellt werden. Ist der Name bereits vergeben?`);

    let nextDiscovery = 0;
    let nextStatus = 0;
    let nextBlack = 0;
    let reported = '';
    while (!stopped()) {
      const now = Date.now();
      if (now >= nextDiscovery) {
        discover(now);
        nextDiscovery = now + DISCOVERY_INTERVAL_MS;
      }

      const program = Atomics.load(control, PROGRAM);
      const overview = Atomics.load(control, OVERVIEW);
      const onAir = [program, overview].find((index) => hasSignal(slots[index], now)) ?? -1;

      let received = false;
      slots.forEach((slot, index) => {
        if (!slot.receiver || index === onAir) return;
        // Leeren, damit nach einem Cut kein altes Bild aus der Warteschlange kommt.
        for (let drained = 0; drained < MAX_DRAIN && capture(slot, false, 0); drained += 1) received = true;
      });
      if (onAir >= 0) {
        if (!capture(slots[onAir], true, 5)) Atomics.wait(control, STOP, 0, 2);
      } else {
        if (now >= nextBlack) {
          sendBlack();
          nextBlack = now + 1000 * format.frame_rate_D / (format.frame_rate_N || 25);
        }
        if (!received) Atomics.wait(control, STOP, 0, 5);
      }

      const signals = slots.map((slot) => hasSignal(slot, now));
      const key = `${onAir}:${signals.join()}`;
      if (key !== reported || now >= nextStatus) {
        reported = key;
        nextStatus = now + STATUS_INTERVAL_MS;
        parentPort.postMessage({ onAir, signals });
      }
    }
  } finally {
    for (const slot of slots) if (slot.receiver) ndi.recvDestroy(slot.receiver);
    if (sender) ndi.sendDestroy(sender);
    if (finder) ndi.findDestroy(finder);
  }
}

try { run(); } catch (error) { parentPort.postMessage({ error: error.message }); }
