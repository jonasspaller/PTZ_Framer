// Läuft als Worker-Thread: Suche und Empfang blockieren, das darf nie im Haupt-Thread passieren.
const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');

const MAX_WIDTH = 640;
const FRAME_INTERVAL_MS = 50;
const DISCOVERY_TIMEOUT_MS = 15000;
const NO_VIDEO_TIMEOUT_MS = 10000;
// Manche NDI|HX-Kameras liefern bei BANDWIDTH_LOWEST nur Ton. Ohne Ton wird länger gewartet, da unklar ist, ob die Verbindung schon steht.
const FALLBACK_AFTER_AUDIO_MS = 3000;
const FALLBACK_WITHOUT_AUDIO_MS = 7000;
const FRAME_TYPE_VIDEO = 1;
const FRAME_TYPE_AUDIO = 2;
const COLOR_FORMAT_RGBX_RGBA = 2;
const BANDWIDTH_LOWEST = 0;
const BANDWIDTH_HIGHEST = 100;

function libraryCandidates() {
  const { env, platform } = process;
  const names = {
    darwin: ['libndi.dylib'],
    linux: ['libndi.so.6', 'libndi.so.5', 'libndi.so'],
    win32: ['Processing.NDI.Lib.x64.dll']
  }[platform] || [];
  const directories = [env.NDI_RUNTIME_DIR_V6, env.NDI_RUNTIME_DIR_V5].filter(Boolean);
  if (platform === 'darwin') directories.push('/usr/local/lib', '/Library/NDI SDK for Apple/lib/macOS');
  if (platform === 'win32' && env.ProgramFiles) directories.push(path.join(env.ProgramFiles, 'NDI', 'NDI 6 Runtime', 'v6'));
  const candidates = env.PTZ_NDI_LIB ? [env.PTZ_NDI_LIB] : [];
  if (workerData.libraryDir) candidates.push(...names.map((name) => path.join(workerData.libraryDir, name)));
  for (const directory of directories) candidates.push(...names.map((name) => path.join(directory, name)));
  if (platform === 'linux') candidates.push(...names);
  return candidates;
}

function loadLibrary(koffi) {
  const failures = [];
  for (const candidate of libraryCandidates()) {
    try { return koffi.load(candidate); } catch (error) {
      // Fehlende Dateien sind erwartet. Eine vorhandene Datei, die nicht lädt, muss in die Meldung.
      if (path.isAbsolute(candidate) && fs.existsSync(candidate)) failures.push(`${candidate}: ${error.message}`);
    }
  }
  if (failures.length) throw new Error(`NDI-Laufzeit konnte nicht geladen werden. ${failures.join(' | ')}`);
  throw new Error('NDI-Laufzeit nicht gefunden. Bitte die NDI Runtime von https://ndi.video installieren.');
}

function findSource(sources) {
  const { addresses, sourceName } = workerData;
  // Full NDI meldet "10.0.0.5:5961", Panasonic NDI|HX dagegen "ndi-hx-pana-ptz-v1://10.0.0.5".
  const hostOf = (url) => String(url || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const atAddress = sources.filter((source) => addresses.includes(hostOf(source.url)));
  const named = (list) => list.filter((source) => sourceName && source.name?.endsWith(`(${sourceName})`));
  if (atAddress.length) return named(atAddress)[0] || atAddress[0];
  // Ohne Treffer über die IP nur bei eindeutigem Namen verbinden, sonst droht das Bild einer anderen Kamera.
  const byName = named(sources);
  return byName.length === 1 ? byName[0] : null;
}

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
  const koffi = require('koffi');
  const jpeg = require('jpeg-js');
  const lib = loadLibrary(koffi);

  // Layouts entsprechen Processing.NDI.structs.h, Processing.NDI.Find.h und Processing.NDI.Recv.h.
  koffi.struct('NDIlib_source_t', { name: 'const char *', url: 'const char *' });
  koffi.struct('NDIlib_find_create_t', { show_local_sources: 'bool', groups: 'const char *', extra_ips: 'const char *' });
  koffi.struct('NDIlib_recv_create_v3_t', { source: 'NDIlib_source_t', color_format: 'int', bandwidth: 'int', allow_video_fields: 'bool', name: 'const char *' });
  koffi.struct('NDIlib_video_frame_v2_t', {
    xres: 'int', yres: 'int', fourcc: 'int', frame_rate_N: 'int', frame_rate_D: 'int', picture_aspect_ratio: 'float',
    frame_format_type: 'int', timecode: 'int64_t', data: 'void *', stride: 'int', metadata: 'void *', timestamp: 'int64_t'
  });
  koffi.struct('NDIlib_audio_frame_v2_t', {
    sample_rate: 'int', no_channels: 'int', no_samples: 'int', timecode: 'int64_t',
    data: 'void *', channel_stride: 'int', metadata: 'void *', timestamp: 'int64_t'
  });
  const initialize = lib.func('bool NDIlib_initialize()');
  const findCreate = lib.func('void *NDIlib_find_create_v2(const NDIlib_find_create_t *settings)');
  const findDestroy = lib.func('void NDIlib_find_destroy(void *instance)');
  const findWait = lib.func('bool NDIlib_find_wait_for_sources(void *instance, uint32_t timeout)');
  const findSources = lib.func('void *NDIlib_find_get_current_sources(void *instance, _Out_ uint32_t *count)');
  const recvCreate = lib.func('void *NDIlib_recv_create_v3(const NDIlib_recv_create_v3_t *settings)');
  const recvDestroy = lib.func('void NDIlib_recv_destroy(void *instance)');
  const recvCapture = lib.func('int NDIlib_recv_capture_v2(void *instance, _Out_ NDIlib_video_frame_v2_t *video, _Out_ NDIlib_audio_frame_v2_t *audio, void *metadata, uint32_t timeout)');
  const recvFreeAudio = lib.func('void NDIlib_recv_free_audio_v2(void *instance, const NDIlib_audio_frame_v2_t *audio)');
  const recvFreeVideo = lib.func('void NDIlib_recv_free_video_v2(void *instance, const NDIlib_video_frame_v2_t *video)');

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
      source = count[0] ? findSource(koffi.decode(pointer, 'NDIlib_source_t', count[0])) : null;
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
