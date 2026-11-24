const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { app } = require('electron');
const { PanasonicCameraAdapter } = require('../adapters/panasonic-camera');
const { ShureMxcwAdapter } = require('../adapters/shure-mxcw');
const { BlackmagicAtemAdapter } = require('../adapters/blackmagic-atem');
const { UniverseTcpServer } = require('../adapters/universe-tcp-server');

const DEVICE_TYPES = new Set(['panasonic-aw-ue80', 'shure-mxcw', 'blackmagic-atem']);
const DEFAULT_SETTINGS = {
  schemaVersion: 2,
  devices: [
    { id: 'camera-1', type: 'panasonic-aw-ue80', name: 'Kamera 1', host: '192.168.1.81', port: 80 },
    { id: 'camera-2', type: 'panasonic-aw-ue80', name: 'Kamera 2', host: '192.168.1.82', port: 80 },
    { id: 'mxcw-1', type: 'shure-mxcw', name: 'Shure MXCW', host: '', port: 2202 },
    { id: 'atem-1', type: 'blackmagic-atem', name: 'Blackmagic ATEM', host: '', port: 9910 }
  ]
};

function createDeviceService() {
  const adapters = new Map();
  let activationSequence = 0;
  const tcpServer = new UniverseTcpServer();
  const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
  let settings = structuredClone(DEFAULT_SETTINGS);
  let settingsLoaded = false;

  function validPort(port, fallback) {
    const value = Number(port);
    return Number.isInteger(value) && value > 0 && value <= 65535 ? value : fallback;
  }

  function normalizeSettings(input = {}) {
    let devices = input.devices;
    // Migrate settings written by versions that stored two cameras and one MXCW separately.
    if (!Array.isArray(devices)) {
      devices = [
        ...(Array.isArray(input.cameras) ? input.cameras : []).map((camera, index) => ({
          ...camera, id: `camera-${index + 1}`, type: 'panasonic-aw-ue80', name: camera.name || `Kamera ${index + 1}`
        })),
        ...(input.microphoneSystem ? [{
          ...input.microphoneSystem, id: 'mxcw-1', type: 'shure-mxcw', name: 'Shure MXCW'
        }] : []),
        { id: 'atem-1', type: 'blackmagic-atem', name: 'Blackmagic ATEM', host: '', port: 9910 }
      ];
    } else if (Number(input.schemaVersion) < 2 && !devices.some((device) => device?.type === 'blackmagic-atem')) {
      devices = [...devices, { id: 'atem-1', type: 'blackmagic-atem', name: 'Blackmagic ATEM', host: '', port: 9910 }];
    }

    const seenIds = new Set();
    const normalizedDevices = devices.slice(0, 100).flatMap((device, index) => {
      if (!device || !DEVICE_TYPES.has(device.type)) return [];
      let id = String(device.id || `${device.type}-${index + 1}`).slice(0, 80);
      if (seenIds.has(id)) id = `${id.slice(0, 40)}-${randomUUID()}`;
      seenIds.add(id);
      const typeName = {
        'panasonic-aw-ue80': 'Kamera',
        'shure-mxcw': 'Shure MXCW',
        'blackmagic-atem': 'Blackmagic ATEM'
      }[device.type];
      return [{
        id,
        type: device.type,
        name: String(device.name || `${typeName} ${index + 1}`).trim().slice(0, 80),
        host: String(device.host || '').trim().slice(0, 255),
        port: validPort(device.port, { 'panasonic-aw-ue80': 80, 'shure-mxcw': 2202, 'blackmagic-atem': 9910 }[device.type])
      }];
    });

    return { schemaVersion: 2, devices: normalizedDevices };
  }

  function loadSettingsOnce() {
    if (settingsLoaded) return;
    try {
      settings = normalizeSettings(JSON.parse(fs.readFileSync(settingsPath(), 'utf8')));
    } catch {
      settings = structuredClone(DEFAULT_SETTINGS);
    }
    settingsLoaded = true;
    syncAdapters();
  }

  function createAdapter(device) {
    if (device.type === 'panasonic-aw-ue80') return new PanasonicCameraAdapter(device.name);
    if (device.type === 'shure-mxcw') return new ShureMxcwAdapter(device.name, () => ++activationSequence);
    return new BlackmagicAtemAdapter(device.name);
  }

  function syncAdapters() {
    for (const [id, adapter] of adapters) {
      const config = settings.devices.find((device) => device.id === id);
      if (!config || adapter.deviceType !== config.type) {
        adapter.disconnect();
        adapters.delete(id);
      }
    }
    for (const device of settings.devices) {
      if (!adapters.has(device.id)) {
        const adapter = createAdapter(device);
        adapter.deviceType = device.type;
        adapters.set(device.id, adapter);
      }
      const adapter = adapters.get(device.id);
      const current = adapter.getStatus();
      if (current.host !== device.host || current.port !== device.port) {
        adapter.disconnect();
        adapter.host = device.host;
        adapter.port = device.port;
      }
      adapter.name = device.name;
    }
  }

  function getSettings() {
    loadSettingsOnce();
    return structuredClone(settings);
  }

  function saveSettings(input = {}) {
    loadSettingsOnce();
    if (!Array.isArray(input.devices)) throw new Error('Geräteeinstellungen enthalten keine Geräteliste.');
    const unsupportedDevice = input.devices.find((device) => !device || !DEVICE_TYPES.has(device.type));
    if (unsupportedDevice) throw new Error(`Nicht unterstützter Gerätetyp: ${unsupportedDevice?.type || 'unbekannt'}`);
    settings = normalizeSettings(input);
    syncAdapters();
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    const temporaryPath = `${settingsPath()}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(settings, null, 2), { mode: 0o600 });
    fs.renameSync(temporaryPath, settingsPath());
    return getSettings();
  }

  return {
    getSettings,
    saveSettings,
    getStatus() {
      loadSettingsOnce();
      return {
        devices: settings.devices.map((device) => ({ ...adapters.get(device.id).getStatus(), ...device })),
        tcpServer: tcpServer.getStatus(),
        mode: 'setup'
      };
    },
    async connect() {
      loadSettingsOnce();
      const results = await Promise.allSettled(settings.devices.map((device) => {
        const adapter = adapters.get(device.id);
        return adapter.connect({ host: device.host, port: device.port });
      }));
      const devices = results.map((result, index) => ({
        id: settings.devices[index].id,
        name: settings.devices[index].name,
        ok: result.status === 'fulfilled',
        message: result.status === 'fulfilled' ? result.value.message : result.reason.message
      }));
      return { ok: devices.every((device) => device.ok), devices, status: this.getStatus() };
    },
    async disconnect() {
      await Promise.all([...adapters.values()].map((adapter) => adapter.disconnect()));
      tcpServer.stop();
    }
  };
}

module.exports = { createDeviceService };
