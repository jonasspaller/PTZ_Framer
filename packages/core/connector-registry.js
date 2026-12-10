const { PanasonicCameraConnector } = require('../connectors/panasonic-camera');
const { ShureMxcwConnector } = require('../connectors/shure-mxcw');
const { ShureMxcConnector } = require('../connectors/shure-mxc');
const { BlackmagicAtemConnector } = require('../connectors/blackmagic-atem');

const connectorDefinitions = [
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
		createConnector: (device) => new PanasonicCameraConnector(device.name, device.model)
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
		createConnector: (device, context) => new ShureMxcwConnector(device.name, context.nextActivationSequence)
	},
	{
		id: 'org.jonasspaller.ptz_framer.shure-mxc',
		apiVersion: 1,
		name: 'Shure MXC',
		version: '1.0.0',
		description: 'Liest aktive Sprechstellen einer Shure MXC-Zentrale (früher DIS-CCU / DCS 6000) aus.',
		devices: [{
			type: 'shure-mxc', label: 'Shure MXC', category: 'microphone-system', defaultPort: 3142,
			capabilities: ['microphone.active-speakers']
		}],
		createConnector: (device, context) => new ShureMxcConnector(device.name, context.nextActivationSequence)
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
		createConnector: (device, context) => new BlackmagicAtemConnector(device.name, context.onProgramInputChange)
	}
];

const connectorsById = new Map(connectorDefinitions.map((connector) => [connector.id, connector]));
const deviceTypes = new Map(connectorDefinitions.flatMap((connector) => connector.devices.map((device) => [device.type, { ...device, connectorId: connector.id }])));

function getConnectorCatalog(installedConnectorIds = []) {
	const installed = new Set(installedConnectorIds);
	return connectorDefinitions.map(({ createConnector, ...connector }) => ({ ...connector, installed: installed.has(connector.id) }));
}

function getConnectorDefinition(connectorId) {
	return connectorsById.get(connectorId) || null;
}

function getDeviceType(type) {
	return deviceTypes.get(type) || null;
}

function getConnectorForDeviceType(type) {
	const definition = getDeviceType(type);
	return definition ? getConnectorDefinition(definition.connectorId) : null;
}

function createConnector(device, context = {}) {
	const connector = getConnectorForDeviceType(device.type);
	return connector?.createConnector(device, context) || null;
}

module.exports = { getConnectorCatalog, getConnectorDefinition, getDeviceType, getConnectorForDeviceType, createConnector };
