// Gemeinsame Anbindung der NDI Runtime für die Worker-Threads (Vorschau und virtueller Mischer).
const fs = require('node:fs');
const path = require('node:path');

const FRAME_TYPE_VIDEO = 1;
const FRAME_TYPE_AUDIO = 2;
const COLOR_FORMAT_UYVY_BGRA = 1;
const COLOR_FORMAT_RGBX_RGBA = 2;
const BANDWIDTH_LOWEST = 0;
const BANDWIDTH_HIGHEST = 100;

function libraryCandidates(libraryDir) {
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
  if (libraryDir) candidates.push(...names.map((name) => path.join(libraryDir, name)));
  for (const directory of directories) candidates.push(...names.map((name) => path.join(directory, name)));
  if (platform === 'linux') candidates.push(...names);
  return candidates;
}

function loadLibrary(koffi, libraryDir) {
  const failures = [];
  for (const candidate of libraryCandidates(libraryDir)) {
    try { return koffi.load(candidate); } catch (error) {
      // Fehlende Dateien sind erwartet. Eine vorhandene Datei, die nicht lädt, muss in die Meldung.
      if (path.isAbsolute(candidate) && fs.existsSync(candidate)) failures.push(`${candidate}: ${error.message}`);
    }
  }
  if (failures.length) throw new Error(`NDI-Laufzeit konnte nicht geladen werden. ${failures.join(' | ')}`);
  throw new Error('NDI-Laufzeit nicht gefunden. Bitte die NDI Runtime von https://ndi.video installieren.');
}

function findSource(sources, { addresses, sourceName }) {
  // Full NDI meldet "10.0.0.5:5961", Panasonic NDI|HX dagegen "ndi-hx-pana-ptz-v1://10.0.0.5".
  const hostOf = (url) => String(url || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const atAddress = sources.filter((source) => addresses.includes(hostOf(source.url)));
  const named = (list) => list.filter((source) => sourceName && source.name?.endsWith(`(${sourceName})`));
  if (atAddress.length) return named(atAddress)[0] || atAddress[0];
  // Ohne Treffer über die IP nur bei eindeutigem Namen verbinden, sonst droht das Bild einer anderen Kamera.
  const byName = named(sources);
  return byName.length === 1 ? byName[0] : null;
}

function loadNdi(libraryDir) {
  const koffi = require('koffi');
  const lib = loadLibrary(koffi, libraryDir);

  // Layouts entsprechen Processing.NDI.structs.h, Processing.NDI.Find.h, Processing.NDI.Recv.h und Processing.NDI.Send.h.
  koffi.struct('NDIlib_source_t', { name: 'const char *', url: 'const char *' });
  koffi.struct('NDIlib_find_create_t', { show_local_sources: 'bool', groups: 'const char *', extra_ips: 'const char *' });
  koffi.struct('NDIlib_recv_create_v3_t', { source: 'NDIlib_source_t', color_format: 'int', bandwidth: 'int', allow_video_fields: 'bool', name: 'const char *' });
  koffi.struct('NDIlib_send_create_t', { name: 'const char *', groups: 'const char *', clock_video: 'bool', clock_audio: 'bool' });
  koffi.struct('NDIlib_video_frame_v2_t', {
    xres: 'int', yres: 'int', fourcc: 'int', frame_rate_N: 'int', frame_rate_D: 'int', picture_aspect_ratio: 'float',
    frame_format_type: 'int', timecode: 'int64_t', data: 'void *', stride: 'int', metadata: 'void *', timestamp: 'int64_t'
  });
  koffi.struct('NDIlib_audio_frame_v2_t', {
    sample_rate: 'int', no_channels: 'int', no_samples: 'int', timecode: 'int64_t',
    data: 'void *', channel_stride: 'int', metadata: 'void *', timestamp: 'int64_t'
  });

  return {
    koffi,
    initialize: lib.func('bool NDIlib_initialize()'),
    findCreate: lib.func('void *NDIlib_find_create_v2(const NDIlib_find_create_t *settings)'),
    findDestroy: lib.func('void NDIlib_find_destroy(void *instance)'),
    findWait: lib.func('bool NDIlib_find_wait_for_sources(void *instance, uint32_t timeout)'),
    findSources: lib.func('void *NDIlib_find_get_current_sources(void *instance, _Out_ uint32_t *count)'),
    recvCreate: lib.func('void *NDIlib_recv_create_v3(const NDIlib_recv_create_v3_t *settings)'),
    recvDestroy: lib.func('void NDIlib_recv_destroy(void *instance)'),
    recvCapture: lib.func('int NDIlib_recv_capture_v2(void *instance, _Out_ NDIlib_video_frame_v2_t *video, _Out_ NDIlib_audio_frame_v2_t *audio, void *metadata, uint32_t timeout)'),
    recvFreeAudio: lib.func('void NDIlib_recv_free_audio_v2(void *instance, const NDIlib_audio_frame_v2_t *audio)'),
    recvFreeVideo: lib.func('void NDIlib_recv_free_video_v2(void *instance, const NDIlib_video_frame_v2_t *video)'),
    sendCreate: lib.func('void *NDIlib_send_create(const NDIlib_send_create_t *settings)'),
    sendDestroy: lib.func('void NDIlib_send_destroy(void *instance)'),
    sendVideo: lib.func('void NDIlib_send_send_video_v2(void *instance, const NDIlib_video_frame_v2_t *video)')
  };
}

module.exports = {
  loadNdi, findSource,
  FRAME_TYPE_VIDEO, FRAME_TYPE_AUDIO, COLOR_FORMAT_UYVY_BGRA, COLOR_FORMAT_RGBX_RGBA, BANDWIDTH_LOWEST, BANDWIDTH_HIGHEST
};
