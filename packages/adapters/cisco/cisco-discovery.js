const { defaultSessionPool, readNestedValue } = require('./session-pool');

const IDENTIFY_STEP_MS = 600;

// xGet may return the value at the requested path directly or wrapped in its full path, depending on firmware.
function unwrapPath(result, path) {
	const full = readNestedValue(result, path);
	if (full !== undefined) return full;
	const withoutRoot = readNestedValue(result, path.slice(1));
	if (withoutRoot !== undefined) return withoutRoot;
	return result;
}

function toList(value) {
	if (Array.isArray(value)) return value.filter((entry) => entry && typeof entry === 'object');
	if (value && typeof value === 'object') {
		if (value.id !== undefined) return [value];
		// Some responses key list entries by id instead of using an array.
		return Object.entries(value)
			.filter(([key, entry]) => /^\d+$/.test(key) && entry && typeof entry === 'object')
			.map(([key, entry]) => ({ id: key, ...entry }));
	}
	return [];
}

function positiveInt(value) {
	const parsed = Number(value);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function isTrue(value) {
	return value === true || String(value).toLowerCase() === 'true';
}

function text(value) {
	return value === undefined || value === null ? '' : String(value).trim().slice(0, 80);
}

async function optionalGet(session, path) {
	try {
		return toList(unwrapPath(await session.xGet(path), path));
	} catch {
		return [];
	}
}

async function withCodecSession(config, task, sessionPool = defaultSessionPool) {
	const host = String(config.host || '').trim();
	if (!host) throw new Error('IP-Adresse oder Hostname fehlt.');
	if (!config.username) throw new Error('Benutzername für Cisco-Codec fehlt.');
	const consumer = {};
	const session = sessionPool.acquire({
		host,
		port: Number(config.port) || 443,
		username: String(config.username || ''),
		password: String(config.password || ''),
		tlsMode: config.tlsMode || 'self-signed'
	}, consumer);
	try {
		await session.connect();
		return await task(session);
	} finally {
		await session.release(consumer).catch(() => {});
	}
}

async function discoverCiscoCameras(config = {}, sessionPool = defaultSessionPool) {
	return withCodecSession(config, async (session) => {
		const cameraPath = ['Status', 'Cameras', 'Camera'];
		let cameraEntries;
		try {
			cameraEntries = toList(unwrapPath(await session.xGet(cameraPath), cameraPath));
		} catch (error) {
			throw new Error(`Kameras konnten nicht vom Codec gelesen werden: ${error.message}`);
		}
		const connectors = await optionalGet(session, ['Configuration', 'Video', 'Input', 'Connector']);
		const sources = await optionalGet(session, ['Status', 'Video', 'Input', 'Source']);

		const connectorByCameraId = new Map();
		for (const connector of connectors) {
			const connectorId = positiveInt(connector.id);
			const cameraId = positiveInt(readNestedValue(connector, ['CameraControl', 'CameraId']));
			const mode = String(readNestedValue(connector, ['CameraControl', 'Mode']) ?? 'On').toLowerCase();
			if (connectorId && cameraId && mode !== 'off' && !connectorByCameraId.has(cameraId)) connectorByCameraId.set(cameraId, connectorId);
		}
		const sourceByConnectorId = new Map();
		for (const source of sources) {
			const sourceId = positiveInt(source.id);
			const connectorId = positiveInt(source.ConnectorId);
			if (sourceId && connectorId && !sourceByConnectorId.has(connectorId)) sourceByConnectorId.set(connectorId, sourceId);
		}

		const useSourceId = config.sourceMode === 'SourceId';
		const cameras = cameraEntries.flatMap((entry) => {
			const cameraId = positiveInt(entry.id);
			if (!cameraId || cameraId > 16) return [];
			const connectorId = positiveInt(entry.DetectedConnector) || connectorByCameraId.get(cameraId) || null;
			const sourceId = connectorId ? sourceByConnectorId.get(connectorId) || null : null;
			return [{
				cameraId,
				connected: isTrue(entry.Connected),
				manufacturer: text(entry.Manufacturer),
				model: text(entry.Model),
				serialNumber: text(entry.SerialNumber),
				connectorId,
				sourceId,
				inputNumber: useSourceId ? sourceId : connectorId
			}];
		}).sort((a, b) => a.cameraId - b.cameraId);

		return { productId: session.productIdentifier || '', cameras };
	}, sessionPool);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function identifyCiscoCamera(config = {}, cameraId, sessionPool = defaultSessionPool) {
	const id = positiveInt(cameraId);
	if (!id || id > 16) throw new Error('Ungültige Kamera-ID.');
	return withCodecSession(config, async (session) => {
		try {
			// Pan left and back so the camera ends close to where it started.
			await session.xCommand('Camera/Ramp', { CameraId: id, Pan: 'Left', PanSpeed: 6 });
			await wait(IDENTIFY_STEP_MS);
			await session.xCommand('Camera/Ramp', { CameraId: id, Pan: 'Right', PanSpeed: 6 });
			await wait(IDENTIFY_STEP_MS);
		} finally {
			await session.xCommand('Camera/Ramp', { CameraId: id, Pan: 'Stop' }).catch(() => {});
		}
		return { message: `Kamera ${id} hat sich kurz bewegt.` };
	}, sessionPool);
}

module.exports = { discoverCiscoCameras, identifyCiscoCamera };
