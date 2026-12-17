// Läuft als Worker-Thread: Suche und Empfang blockieren, das darf nie im Haupt-Thread passieren.
const { parentPort, workerData } = require('node:worker_threads');
const {
  loadNdi, findSource,
  FRAME_TYPE_VIDEO, FRAME_TYPE_AUDIO, COLOR_FORMAT_RGBX_RGBA, BANDWIDTH_LOWEST, BANDWIDTH_HIGHEST
} = require('./ndi-lib');

const MAX_WIDTH = 640;
const FRAME_INTERVAL_MS = 50;
const DISCOVERY_TIMEOUT_MS = 15000;
const NO_VIDEO_TIMEOUT_MS = 10000;
// Manche NDI|HX-Kameras liefern bei BANDWIDTH_LOWEST nur Ton. Ohne Ton wird länger gewartet, da unklar ist, ob die Verbindung schon steht.
const FALLBACK_AFTER_AUDIO_MS = 3000;
const FALLBACK_WITHOUT_AUDIO_MS = 7000;

function downscale(pixels, width, height, stride) {
  const targetWidth = Math.min(width, MAX_WIDTH);
  const targetHeight = Math.max(1, Math.round(height * targetWidth / width));
  const source = new Uint32Array(pixels, 0, (stride / 4) * height);
  const target = new Uint32Array(targetWidth * targetHeight);
  for (let y = 0; y < targetHeight; y += 1) {
    const row = Math.floor(y * height / targetHeight) * (stride / 4);
    for (let x = 0; x < targetWidth; x += 1) target[y * targetWidth + x] = source[row + Math.floor(x * width / targetWidth)];
  }
  return { data: Buffer.from(target.buffer), width: targetWidth, height: targetHeight };
}

function run() {
  const stopFlag = new Int32Array(workerData.stopBuffer);
  const stopped = () => Atomics.load(stopFlag, 0) !== 0;
  const jpeg = require('jpeg-js');
  const {
    koffi, initialize, findCreate, findDestroy, findWait, findSources,
    recvCreate, recvDestroy, recvCapture, recvFreeAudio, recvFreeVideo
  } = loadNdi(workerData.libraryDir);

  if (!initialize()) throw new Error('NDI wird von diesem System nicht unterstützt.');

  const finder = findCreate({ show_local_sources: true, groups: workerData.groups || null, extra_ips: workerData.addresses.join(',') });
  if (!finder) throw new Error('NDI-Suche konnte nicht gestartet werden.');
  let receiver = null;
  let source = null;
  const connect = (bandwidth) => {
    receiver = recvCreate({ source, color_format: COLOR_FORMAT_RGBX_RGBA, bandwidth, allow_video_fields: false, name: 'PTZ_Framer' });
    if (!receiver) throw new Error('NDI-Empfänger konnte nicht erstellt werden.');
  };
  try {
    const deadline = Date.now() + DISCOVERY_TIMEOUT_MS;
    while (!receiver) {
      if (stopped()) return;
      if (Date.now() > deadline) throw new Error('Keine NDI-Quelle dieser Kamera im Netzwerk gefunden.');
      findWait(finder, 200);
      const count = [0];
      const pointer = findSources(finder, count);
      source = count[0] ? findSource(koffi.decode(pointer, 'NDIlib_source_t', count[0]), workerData) : null;
      if (!source) continue;
      connect(BANDWIDTH_LOWEST);
    }

    let lastVideo = Date.now();
    let nextEncode = 0;
    // Nur gesetzt, solange noch auf das erste Bild bei BANDWIDTH_LOWEST gewartet wird.
    let lowestSince = Date.now();
    let firstAudio = 0;
    while (!stopped()) {
      const video = {};
      const audio = {};
      const type = recvCapture(receiver, video, audio, null, 200);
      const now = Date.now();
      if (type === FRAME_TYPE_AUDIO) {
        recvFreeAudio(receiver, audio);
        firstAudio ||= now;
      }
      if (type !== FRAME_TYPE_VIDEO && lowestSince
        && (firstAudio ? now - firstAudio > FALLBACK_AFTER_AUDIO_MS : now - lowestSince > FALLBACK_WITHOUT_AUDIO_MS)) {
        recvDestroy(receiver);
        receiver = null;
        connect(BANDWIDTH_HIGHEST);
        lowestSince = 0;
        lastVideo = Date.now();
        continue;
      }
      if (type !== FRAME_TYPE_VIDEO) {
        if (now - lastVideo > NO_VIDEO_TIMEOUT_MS) throw new Error('Die NDI-Quelle liefert kein Bild.');
        // Bei einem Verbindungsfehler kehrt capture sofort zurück; nicht mit voller CPU drehen.
        if (type !== FRAME_TYPE_AUDIO) Atomics.wait(stopFlag, 0, 0, 5);
        continue;
      }
      let frame = null;
      try {
        lastVideo = now;
        lowestSince = 0;
        if (now >= nextEncode && video.data && video.xres > 0 && video.yres > 0) {
          // Am Soll-Takt statt am letzten Bild ausrichten: Sonst werden aus 20 fps bei einer 30-fps-Quelle nur 15.
          nextEncode = Math.max(nextEncode + FRAME_INTERVAL_MS, now);
          // Kopie statt koffi.view: Electron erlaubt keine externen ArrayBuffer und bricht sonst mit SIGABRT ab.
          const pixels = koffi.decode(video.data, 'uint8_t', video.stride * video.yres);
          frame = downscale(pixels.buffer, video.xres, video.yres, video.stride);
        }
      } finally {
        recvFreeVideo(receiver, video);
      }
      if (frame) parentPort.postMessage({ frame: jpeg.encode(frame, 70).data });
    }
  } finally {
    if (receiver) recvDestroy(receiver);
    findDestroy(finder);
  }
}

try { run(); } catch (error) { parentPort.postMessage({ error: error.message }); }
