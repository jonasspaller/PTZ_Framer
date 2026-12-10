const { PanasonicCameraAdapter } = require('../adapters/panasonic-camera');
const { ShureMxcwAdapter } = require('../adapters/shure-mxcw');
const { BlackmagicAtemAdapter } = require('../adapters/blackmagic-atem');
const { CiscoCameraAdapter } = require('../adapters/cisco/cisco-camera');
const { CiscoMixerAdapter } = require('../adapters/cisco/cisco-mixer');
const { CiscoSystemAdapter } = require('../adapters/cisco/cisco-system');
const { discoverCiscoCameras, identifyCiscoCamera } = require('../adapters/cisco/cisco-discovery');

const pluginDefinitions = [
	{
		id: 'org.jonasspaller.ptz_framer.panasonic-ptz',
		apiVersion: 1,
		name: 'Panasonic PTZ',
		version: '1.0.0',
		description: 'Steuert Panasonic PTZ-Kameras über die IP-CGI-Schnittstelle.',
		devices: [{
			type: 'panasonic-ptz', label: 'Panasonic PTZ', category: 'camera', defaultPort: 80,
			capabilities: ['camera.preset.recall', 'camera.preset.save', 'camera.ptz', 'camera.tally'],
			settingsFields: [
				{ key: 'model', label: 'Kameramodell', type: 'text', defaultValue: 'AW-UE80', placeholder: 'z. B. AW-HW40, AW-UE150, AW-UE80' },
				{ key: 'username', label: 'Benutzername', type: 'text', autocomplete: 'username' },
				{ key: 'password', label: 'Passwort', type: 'password', autocomplete: 'new-password' }
			]
		}],
		createAdapter: (device) => new PanasonicCameraAdapter(device.name, device.model)
	},
	{
		id: 'org.jonasspaller.ptz_framer.shure-mxcw',
		apiVersion: 1,
		name: 'Shure MXCW',
		version: '1.0.0',
		description: 'Liest aktive Sprechstellen eines Shure MXCW-Systems aus.',
		devices: [{
			type: 'shure-mxcw', label: 'Shure MXCW', category: 'microphone-system', defaultPort: 2202,
			capabilities: ['microphone.active-speakers']
		}],
		createAdapter: (device, context) => new ShureMxcwAdapter(device.name, context.nextActivationSequence)
	},
	{
		id: 'org.jonasspaller.ptz_framer.blackmagic-atem',
		apiVersion: 1,
		name: 'Blackmagic ATEM',
		version: '1.0.0',
		description: 'Steuert Program-Eingänge und liest Program- und Preview-Status aus.',
		devices: [{
			type: 'blackmagic-atem', label: 'Blackmagic ATEM', category: 'video-mixer', defaultPort: 9910,
			capabilities: ['mixer.program-input', 'mixer.preview-input'],
			settingsFields: [{ key: 'inputCount', label: 'Program-Eingänge', type: 'select', options: [{ value: 4, label: '4 Eingänge' }, { value: 8, label: '8 Eingänge' }] }]
		}],
		createAdapter: (device, context) => new BlackmagicAtemAdapter(device.name, context.onProgramInputChange)
	},
	{
		id: 'org.jonasspaller.ptz_framer.cisco-roomos',
		apiVersion: 1,
		name: 'Cisco RoomOS',
		version: '1.0.0',
		description: 'Steuert Kameras (PTZ, Presets) und Videoeingänge von Cisco-Codecs über die WebSocket-xAPI.',
		devices: [
			{
				type: 'cisco-roomos',
				label: 'Cisco RoomOS',
				category: 'video-conferencing',
				defaultPort: 443,
				capabilities: ['conferencing.camera-discovery'],
				conferencing: {
					maxCameras: 6,
					defaultCameraCount: 1,
					maxInputs: 8,
					cameraType: 'cisco-camera',
					mixerType: 'cisco-mixer'
				},
				settingsFields: [
					{ key: 'username', label: 'Benutzername', type: 'text', autocomplete: 'username' },
					{ key: 'password', label: 'Passwort', type: 'password', autocomplete: 'new-password' },
					{ key: 'model', label: 'Codec-Modell', type: 'text', defaultValue: 'Cisco RoomOS', placeholder: 'z. B. Cisco Codec EQ, Codec Pro', advanced: true },
					{
						key: 'sourceMode',
						label: 'Eingangs-Adressierung',
						type: 'select',
						defaultValue: 'ConnectorId',
						advanced: true,
						options: [
							{ value: 'ConnectorId', label: 'ConnectorId (HDMI / SDI Port)' },
							{ value: 'SourceId', label: 'SourceId (Logische Quelle)' }
						]
					},
					{
						key: 'disableSpeakerTrack',
						label: 'SpeakerTrack vor Preset aus',
						type: 'select',
						defaultValue: 'true',
						advanced: true,
						options: [
							{ value: 'true', label: 'Ja (empfohlen)' },
							{ value: 'false', label: 'Nein' }
						]
					},
					{
						key: 'tlsMode',
						label: 'TLS / Zertifikat',
						type: 'select',
						defaultValue: 'self-signed',
						advanced: true,
						options: [
							{ value: 'self-signed', label: 'HTTPS (Selbstsigniert erlauben)' },
							{ value: 'strict', label: 'HTTPS (Zertifikat prüfen)' },
							{ value: 'plain', label: 'HTTP (Unverschlüsselt)' }
						]
					}
				]
			},
			{
				type: 'cisco-camera',
				label: 'Cisco RoomOS Kamera',
				category: 'camera',
				managedOnly: true,
				defaultPort: 443,
				capabilities: ['camera.preset.recall', 'camera.preset.save', 'camera.ptz'],
				settingsFields: [
					{
						key: 'cameraId',
						label: 'Kamera-ID am Codec',
						type: 'select',
						defaultValue: '1',
						options: [
							{ value: '1', label: 'Kamera 1' },
							{ value: '2', label: 'Kamera 2' },
							{ value: '3', label: 'Kamera 3' },
							{ value: '4', label: 'Kamera 4' },
							{ value: '5', label: 'Kamera 5' },
							{ value: '6', label: 'Kamera 6' }
						]
					},
					{ key: 'model', label: 'Codec-Modell', type: 'text', defaultValue: 'Cisco RoomOS', placeholder: 'z. B. Cisco Codec EQ, Codec Pro' },
					{ key: 'username', label: 'Benutzername', type: 'text', autocomplete: 'username' },
					{ key: 'password', label: 'Passwort', type: 'password', autocomplete: 'new-password' },
					{
						key: 'disableSpeakerTrack',
						label: 'SpeakerTrack vor Preset aus',
						type: 'select',
						defaultValue: 'true',
						options: [
							{ value: 'true', label: 'Ja (empfohlen)' },
							{ value: 'false', label: 'Nein' }
						]
					},
					{
						key: 'tlsMode',
						label: 'TLS / Zertifikat',
						type: 'select',
						defaultValue: 'self-signed',
						options: [
							{ value: 'self-signed', label: 'HTTPS (Selbstsigniert erlauben)' },
							{ value: 'strict', label: 'HTTPS (Zertifikat prüfen)' },
							{ value: 'plain', label: 'HTTP (Unverschlüsselt)' }
						]
					}
				]
			},
			{
				type: 'cisco-mixer',
				label: 'Cisco RoomOS Videomischer',
				category: 'video-mixer',
				managedOnly: true,
				defaultPort: 443,
				capabilities: ['mixer.program-input'],
				settingsFields: [
					{
						key: 'inputCount',
						label: 'Video-Eingänge',
						type: 'select',
						defaultValue: 2,
						options: [
							{ value: 2, label: '2 Eingänge' },
							{ value: 3, label: '3 Eingänge' },
							{ value: 4, label: '4 Eingänge' },
							{ value: 5, label: '5 Eingänge' },
							{ value: 6, label: '6 Eingänge' },
							{ value: 8, label: '8 Eingänge' }
						]
					},
					{
						key: 'sourceMode',
						label: 'Eingangs-Adressierung',
						type: 'select',
						defaultValue: 'ConnectorId',
						options: [
							{ value: 'ConnectorId', label: 'ConnectorId (HDMI / SDI Port)' },
							{ value: 'SourceId', label: 'SourceId (Logische Quelle)' }
						]
					},
					{ key: 'username', label: 'Benutzername', type: 'text', autocomplete: 'username' },
					{ key: 'password', label: 'Passwort', type: 'password', autocomplete: 'new-password' },
					{
						key: 'tlsMode',
						label: 'TLS / Zertifikat',
						type: 'select',
						defaultValue: 'self-signed',
						options: [
							{ value: 'self-signed', label: 'HTTPS (Selbstsigniert erlauben)' },
							{ value: 'strict', label: 'HTTPS (Zertifikat prüfen)' },
							{ value: 'plain', label: 'HTTP (Unverschlüsselt)' }
						]
					}
				]
			}
		],
		createAdapter: (device, context) => {
			if (device.type === 'cisco-roomos') return new CiscoSystemAdapter(device.name, device);
			if (device.type === 'cisco-mixer') return new CiscoMixerAdapter(device.name, context.onProgramInputChange, device);
			return new CiscoCameraAdapter(device.name, device);
		},
		actions: {
			discoverCameras: (config) => discoverCiscoCameras(config),
			identifyCamera: (config, cameraId) => identifyCiscoCamera(config, cameraId)
		}
	}
];

const pluginsById = new Map(pluginDefinitions.map((plugin) => [plugin.id, plugin]));
const deviceTypes = new Map(pluginDefinitions.flatMap((plugin) => plugin.devices.map((device) => [device.type, { ...device, pluginId: plugin.id }])));

function getPluginCatalog(installedPluginIds = []) {
	const installed = new Set(installedPluginIds);
	return pluginDefinitions.map(({ createAdapter, actions, ...plugin }) => ({ ...plugin, installed: installed.has(plugin.id) }));
}

function getPlugin(pluginId) {
	return pluginsById.get(pluginId) || null;
}

function getDeviceType(type) {
	return deviceTypes.get(type) || null;
}

function getPluginForDeviceType(type) {
	const definition = getDeviceType(type);
	return definition ? getPlugin(definition.pluginId) : null;
}

function createAdapter(device, context = {}) {
	const plugin = getPluginForDeviceType(device.type);
	return plugin?.createAdapter(device, context) || null;
}

module.exports = { getPluginCatalog, getPlugin, getDeviceType, getPluginForDeviceType, createAdapter };
