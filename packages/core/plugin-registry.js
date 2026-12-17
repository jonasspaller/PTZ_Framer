const { PanasonicCameraAdapter } = require('../adapters/panasonic-camera');
const { ShureMxcwAdapter } = require('../adapters/shure-mxcw');
const { BlackmagicAtemAdapter } = require('../adapters/blackmagic-atem');
const { NdiVirtualMixerAdapter } = require('../adapters/ndi-virtual-mixer');

const pluginDefinitions = [
	{
		id: 'org.jonasspaller.ptz_framer.panasonic-ptz',
		apiVersion: 1,
		name: 'Panasonic PTZ',
		version: '1.0.0',
		description: 'Steuert Panasonic PTZ-Kameras über die IP-CGI-Schnittstelle.',
		devices: [{
			type: 'panasonic-ptz', label: 'Panasonic PTZ', category: 'camera', defaultPort: 80,
			capabilities: ['camera.preset.recall', 'camera.preset.save', 'camera.ptz', 'camera.tally', 'camera.ndi'],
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
		id: 'org.jonasspaller.ptz_framer.ndi-virtual-mixer',
		apiVersion: 1,
		name: 'Virtueller NDI-Videomischer',
		version: '1.0.0',
		description: 'Empfängt die NDI-Streams zugewiesener Kameras und gibt die gewählte Kamera als eigene NDI-Quelle aus.',
		devices: [{
			type: 'ndi-virtual-mixer', label: 'Virtueller NDI-Mischer', category: 'video-mixer', defaultPort: 0, hostless: true,
			capabilities: ['mixer.program-input'],
			settingsFields: [{ key: 'outputName', label: 'NDI-Output-Name', type: 'text', defaultValue: 'PTZ_Framer Program' }]
		}],
		createAdapter: (device, context) => new NdiVirtualMixerAdapter(device.name, {
			libraryDir: context.ndiLibraryDir, onProgramInputChange: context.onProgramInputChange
		})
	}
];

const pluginsById = new Map(pluginDefinitions.map((plugin) => [plugin.id, plugin]));
const deviceTypes = new Map(pluginDefinitions.flatMap((plugin) => plugin.devices.map((device) => [device.type, { ...device, pluginId: plugin.id }])));

function getPluginCatalog(installedPluginIds = []) {
	const installed = new Set(installedPluginIds);
	return pluginDefinitions.map(({ createAdapter, ...plugin }) => ({ ...plugin, installed: installed.has(plugin.id) }));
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
