const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { AutomationTcpServer } = require('../adapters/automation-tcp-server');
const { getPlugin, getPluginCatalog, getDeviceType, createAdapter: createPluginAdapter } = require('./plugin-registry');

const DEFAULT_SETTINGS = {
	schemaVersion: 9,
	installedPlugins: [],
	devices: [],
	rules: [],
	automationEnabled: false,
	debounceMs: 1500,
	atemDelayMs: 2000,
	tallyEnabled: false,
	overview: null
};

function createDeviceService({ settingsFile = process.env.PTZ_SETTINGS_FILE || path.join(process.cwd(), 'data', 'settings.json') } = {}) {
	const adapters = new Map();
	let activationSequence = 0;
	const tcpServer = new AutomationTcpServer();
	let settings = structuredClone(DEFAULT_SETTINGS);
	let settingsLoaded = false;
	let connectionMonitor = null;
	let connectionCheckInProgress = false;
	let connectionTestPromise = null;
	let connectionTestSequence = 0;
	let connectionTestState = { id: 0, active: false, success: null };

	function validPort(port, fallback) {
		const value = Number(port);
		return Number.isInteger(value) && value > 0 && value <= 65535 ? value : fallback;
	}

	function normalizeFieldValue(field, rawValue) {
		if (field.key === 'inputCount') {
			const parsed = Number(rawValue ?? field.defaultValue ?? 4);
			if (Array.isArray(field.options) && field.options.length) {
				const match = field.options.find((option) => Number(option.value) === parsed);
				return match ? Number(match.value) : Number(field.options[0].value);
			}
			return Number.isInteger(parsed) && parsed >= 1 && parsed <= 32 ? parsed : 4;
		}
		return String(rawValue ?? field.defaultValue ?? '').slice(0, field.type === 'password' ? 256 : 128);
	}

	function buildManagedConferencingChildren(systemDevice, conferencing) {
		const children = [];
		const usesMixer = systemDevice.cameras.length > 1;
		const mixerId = `${systemDevice.id}-mixer`;
		if (usesMixer && conferencing.mixerType) {
			const mixerType = getDeviceType(conferencing.mixerType);
			if (mixerType) {
				children.push({
					id: mixerId,
					parentDeviceId: systemDevice.id,
					type: conferencing.mixerType,
					pluginId: mixerType.pluginId,
					category: mixerType.category,
					typeLabel: mixerType.label,
					pluginName: getPlugin(mixerType.pluginId)?.name || mixerType.label,
					name: `${systemDevice.name} Mischer`.slice(0, 80),
					host: systemDevice.host,
					port: systemDevice.port,
					username: systemDevice.username,
					password: systemDevice.password,
					tlsMode: systemDevice.tlsMode,
					sourceMode: systemDevice.sourceMode,
					inputCount: systemDevice.inputCount
				});
			}
		}
		const cameraType = getDeviceType(conferencing.cameraType);
		if (cameraType) {
			for (const cam of systemDevice.cameras) {
				children.push({
					id: cam.id,
					parentDeviceId: systemDevice.id,
					type: conferencing.cameraType,
					pluginId: cameraType.pluginId,
					category: cameraType.category,
					typeLabel: cameraType.label,
					pluginName: getPlugin(cameraType.pluginId)?.name || cameraType.label,
					name: cam.name,
					host: systemDevice.host,
					port: systemDevice.port,
					username: systemDevice.username,
					password: systemDevice.password,
					model: systemDevice.model,
					cameraId: String(cam.cameraId),
					disableSpeakerTrack: systemDevice.disableSpeakerTrack,
					tlsMode: systemDevice.tlsMode,
					switcherId: usesMixer ? mixerId : '',
					inputNumber: usesMixer ? cam.inputNumber : null
				});
			}
		}
		return children;
	}

	function normalizeConferencingDevice(baseDevice, rawDevice, conferencing) {
		const maxCameras = conferencing.maxCameras || 6;
		const defaultCount = conferencing.defaultCameraCount || 1;
		const maxInputs = conferencing.maxInputs || 8;
		const rawCameras = Array.isArray(rawDevice.cameras) && rawDevice.cameras.length
			? rawDevice.cameras.slice(0, maxCameras)
			: Array.from({ length: defaultCount }, (_, index) => ({
				id: `${baseDevice.id}-cam-${index + 1}`,
				name: `Cam ${index + 1}`,
				cameraId: index + 1,
				inputNumber: index + 1
			}));

		const seenCameraIds = new Set();
		const cameras = rawCameras.map((cam, index) => {
			let camId = String(cam?.id || `${baseDevice.id}-cam-${index + 1}`).slice(0, 80);
			if (seenCameraIds.has(camId)) camId = `${baseDevice.id}-cam-${index + 1}-${randomUUID().slice(0, 8)}`;
			seenCameraIds.add(camId);
			const rawCameraNum = Number(cam?.cameraId ?? index + 1);
			const rawInputNum = Number(cam?.inputNumber ?? index + 1);
			return {
				id: camId,
				name: String(cam?.name || `Cam ${index + 1}`).trim().slice(0, 80) || `Cam ${index + 1}`,
				cameraId: Number.isInteger(rawCameraNum) && rawCameraNum >= 1 && rawCameraNum <= 16 ? rawCameraNum : index + 1,
				inputNumber: Number.isInteger(rawInputNum) && rawInputNum >= 1 && rawInputNum <= maxInputs ? rawInputNum : Math.min(maxInputs, index + 1)
			};
		});

		const highestInput = Math.max(2, ...cameras.map((cam) => cam.inputNumber));
		const requestedInputCount = Number(rawDevice.inputCount ?? highestInput);
		const inputCount = Math.min(maxInputs, Math.max(highestInput, Number.isInteger(requestedInputCount) ? requestedInputCount : highestInput));
		return { ...baseDevice, inputCount, cameras };
	}

	function normalizeSettings(input = {}) {
		let devices = input.devices;
		// Migrate settings written by versions that stored two cameras and one MXCW separately.
		if (!Array.isArray(devices)) {
			devices = [
				...(Array.isArray(input.cameras) ? input.cameras : []).map((camera, index) => ({
					...camera, id: `camera-${index + 1}`, type: 'panasonic-ptz', name: camera.name || `Kamera ${index + 1}`
				})),
				...(input.microphoneSystem ? [{
					...input.microphoneSystem, id: 'mxcw-1', type: 'shure-mxcw', name: 'Shure MXCW'
				}] : []),
				{ id: 'atem-1', type: 'blackmagic-atem', name: 'Blackmagic ATEM', host: '', port: 9910, inputCount: 4 }
			];
		} else if (Number(input.schemaVersion) < 2 && !devices.some((device) => device?.type === 'blackmagic-atem')) {
			devices = [...devices, { id: 'atem-1', type: 'blackmagic-atem', name: 'Blackmagic ATEM', host: '', port: 9910, inputCount: 4 }];
		}

		devices = devices.map((device) => device?.type === 'panasonic-aw-ue80' ? { ...device, type: 'panasonic-ptz' } : device);
		const inferredPluginIds = [...new Set(devices.map((device) => getDeviceType(device?.type)?.pluginId).filter(Boolean))];
		const installedPlugins = Array.isArray(input.installedPlugins)
			? [...new Set(input.installedPlugins.filter((pluginId) => getPlugin(pluginId)))]
			: inferredPluginIds;
		const installedPluginSet = new Set(installedPlugins);
		const seenIds = new Set();
		const normalizedDevices = devices.slice(0, 100).flatMap((device, index) => {
			const typeDefinition = getDeviceType(device?.type);
			if (!device || !typeDefinition || !installedPluginSet.has(typeDefinition.pluginId)) return [];
			if (device.parentDeviceId) return [];
			let id = String(device.id || `${device.type}-${index + 1}`).slice(0, 80);
			if (seenIds.has(id)) id = `${id.slice(0, 40)}-${randomUUID()}`;
			seenIds.add(id);
			const typeName = typeDefinition.label;
			const baseDevice = {
				id,
				type: device.type,
				pluginId: typeDefinition.pluginId,
				category: typeDefinition.category,
				typeLabel: typeDefinition.label,
				pluginName: getPlugin(typeDefinition.pluginId)?.name || typeDefinition.label,
				name: String(device.name || `${typeName} ${index + 1}`).trim().slice(0, 80),
				host: String(device.host || '').trim().slice(0, 255),
				port: validPort(device.port, typeDefinition.defaultPort),
				...Object.fromEntries((typeDefinition.settingsFields || []).map((field) => [field.key,
				normalizeFieldValue(field, device[field.key])
				])),
				...(typeDefinition.category === 'camera' ? {
					switcherId: String(device.switcherId || ''),
					inputNumber: Number(device.inputNumber) || null
				} : {}),
			};
			if (typeDefinition.category === 'video-conferencing' && typeDefinition.conferencing) {
				const systemDevice = normalizeConferencingDevice(baseDevice, device, typeDefinition.conferencing);
				const children = buildManagedConferencingChildren(systemDevice, typeDefinition.conferencing);
				for (const child of children) seenIds.add(child.id);
				return [systemDevice, ...children];
			}
			return [baseDevice];
		});
		const legacyOverview = input.overview || {};
		for (const camera of normalizedDevices.filter((device) => getDeviceType(device.type)?.category === 'camera')) {
			const legacyRuleRoutes = (Array.isArray(input.rules) ? input.rules : [])
				.filter((rule) => String(rule?.cameraId) === camera.id && rule?.switcherId)
				.map((rule) => ({ switcherId: String(rule.switcherId), inputNumber: Number(rule.inputNumber) }));
			const legacyRoutes = [
				{ switcherId: camera.switcherId, inputNumber: Number(camera.inputNumber) },
				...legacyRuleRoutes,
				...(String(legacyOverview.cameraId || '') === camera.id && legacyOverview.switcherId
					? [{ switcherId: String(legacyOverview.switcherId), inputNumber: Number(legacyOverview.inputNumber) }]
					: [])
			];
			const cameraRoute = legacyRoutes.find((route) => {
				const switcher = normalizedDevices.find((device) => device.id === route.switcherId && getDeviceType(device.type)?.category === 'video-mixer');
				return switcher && Number.isSafeInteger(route.inputNumber) && route.inputNumber >= 1 && route.inputNumber <= switcher.inputCount;
			});
			camera.switcherId = cameraRoute?.switcherId || '';
			camera.inputNumber = cameraRoute?.inputNumber || null;
		}

		const deviceIds = new Set(normalizedDevices.map((device) => device.id));
		const rules = (Array.isArray(input.rules) ? input.rules : []).slice(0, 200).flatMap((rule, index) => {
			if (!rule || !deviceIds.has(String(rule.microphoneSystemId)) || !deviceIds.has(String(rule.cameraId))) return [];
			const microphoneSystem = normalizedDevices.find((device) => device.id === String(rule.microphoneSystemId));
			const camera = normalizedDevices.find((device) => device.id === String(rule.cameraId));
			if (!getDeviceType(microphoneSystem?.type)?.capabilities.includes('microphone.active-speakers')
				|| !getDeviceType(camera?.type)?.capabilities.includes('camera.preset.recall')) return [];
			const seatNumber = Number(rule.seatNumber);
			const preset = Number(rule.preset);
			if (!Number.isSafeInteger(seatNumber) || seatNumber < 1 || !Number.isSafeInteger(preset) || preset < 1 || preset > 100) return [];
			const id = String(rule.id || `rule-${index + 1}`).slice(0, 80);
			return [{
				id, name: `Sprechstelle ${seatNumber}`, enabled: rule.enabled !== false,
				microphoneSystemId: String(rule.microphoneSystemId), seatNumber, cameraId: String(rule.cameraId), preset
			}];
		});
		const debounceValue = Number(input.debounceMs ?? DEFAULT_SETTINGS.debounceMs);
		const debounceMs = Number.isSafeInteger(debounceValue) ? Math.min(10000, Math.max(0, debounceValue)) : DEFAULT_SETTINGS.debounceMs;
		const atemDelayValue = Number(input.atemDelayMs ?? DEFAULT_SETTINGS.atemDelayMs);
		const atemDelayMs = Number.isSafeInteger(atemDelayValue) ? Math.min(10000, Math.max(0, atemDelayValue)) : DEFAULT_SETTINGS.atemDelayMs;
		const overviewInput = input.overview;
		const overviewCamera = normalizedDevices.find((device) => device.id === String(overviewInput?.cameraId || '')
			&& getDeviceType(device.type)?.capabilities.includes('camera.preset.recall'));
		const overviewPreset = Number(overviewInput?.preset);
		const overview = overviewCamera && Number.isSafeInteger(overviewPreset) && overviewPreset > 0 && overviewPreset <= 100
			? { cameraId: overviewCamera.id, preset: overviewPreset }
			: null;
		const automationEnabled = typeof input.automationEnabled === 'boolean' ? input.automationEnabled : rules.some((rule) => rule.enabled);
		const tallyEnabled = input.tallyEnabled === true;
		return { schemaVersion: 9, installedPlugins, devices: normalizedDevices, rules, automationEnabled, debounceMs, atemDelayMs, tallyEnabled, overview };
	}

	function loadSettingsOnce() {
		if (settingsLoaded) return;
		try {
			settings = normalizeSettings(JSON.parse(fs.readFileSync(settingsFile, 'utf8')));
		} catch {
			settings = structuredClone(DEFAULT_SETTINGS);
		}
		settingsLoaded = true;
		syncAdapters();
	}

	function createAdapter(device) {
		return createPluginAdapter(device, {
			nextActivationSequence: () => ++activationSequence,
			onProgramInputChange: () => {
				syncCameraTallies().catch((error) => console.error('Kamera-Tally konnte nicht aktualisiert werden:', error.message));
			}
		});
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
			if (getDeviceType(device.type)?.category === 'camera') {
				adapter.model = device.model;
				adapter.username = device.username;
				adapter.password = device.password;
			}
			if (getDeviceType(device.type)?.category === 'video-mixer') adapter.inputCount = device.inputCount;
			if (getDeviceType(device.type)?.capabilities.includes('microphone.active-speakers') && !adapter.ruleListenerAttached) {
				adapter.on('speaker-change', (event) => handleSpeakerChange(device.id, event));
				adapter.ruleListenerAttached = true;
			}
			if (typeof adapter.updateConfig === 'function') adapter.updateConfig(structuredClone(device));
		}
	}

	async function syncCameraTallies() {
		const activeCameraIds = new Set();
		if (settings.tallyEnabled) {
			for (const camera of settings.devices.filter((device) => getDeviceType(device.type)?.capabilities.includes('camera.tally') && device.switcherId && device.inputNumber)) {
				const switcher = adapters.get(camera.switcherId);
				const status = switcher?.getStatus();
				if (status?.state === 'connected' && status.programInput === camera.inputNumber) activeCameraIds.add(camera.id);
			}
		}
		const updates = settings.devices.filter((device) => getDeviceType(device.type)?.capabilities.includes('camera.tally'))
			.map((device) => {
				const adapter = adapters.get(device.id);
				return ['reachable', 'connected'].includes(adapter?.getStatus().state)
					? adapter.setTally(activeCameraIds.has(device.id))
					: null;
			});
		const results = await Promise.allSettled(updates.filter(Boolean));
		for (const result of results) if (result.status === 'rejected') console.error('Kamera-Tally konnte nicht aktualisiert werden:', result.reason?.message || result.reason);
	}

	async function checkDeviceConnections() {
		if (connectionCheckInProgress) return;
		connectionCheckInProgress = true;
		const testId = ++connectionTestSequence;
		connectionTestState = { id: testId, active: true, success: null };
		try {
			await Promise.all(settings.devices.map(async (device) => {
				const adapter = adapters.get(device.id);
				if (!adapter) return;
				if (!device.host) {
					adapter.state = 'disconnected';
					adapter.error = '';
					return;
				}
				if (typeof adapter.checkConnection !== 'function') return;
				try {
					await adapter.checkConnection();
				} catch (error) {
					adapter.state = 'error';
					adapter.error = error?.message || String(error);
				}
			}));
		} finally {
			const configuredDevices = settings.devices.filter((device) => String(device.host || '').trim());
			const success = configuredDevices.every((device) => {
				const state = adapters.get(device.id)?.getStatus().state;
				return ['reachable', 'connected'].includes(state);
			});
			connectionTestState = { id: testId, active: false, success };
			connectionCheckInProgress = false;
		}
	}

	function startConnectionMonitor() {
		if (connectionMonitor) return;
		connectionMonitor = setInterval(() => {
			checkDeviceConnections().catch((error) => console.error('Verbindungsprüfung fehlgeschlagen:', error.message));
		}, 1000);
		connectionMonitor.unref?.();
	}

	let pendingSpeakerTimer = null;
	let pendingSpeaker = null;
	let currentAppliedTargetKey = null;
	let latestExecutionId = 0;
	let executingTarget = null;
	const ruleActivity = new Map();

	function clearPendingSpeaker() {
		clearTimeout(pendingSpeakerTimer);
		pendingSpeakerTimer = null;
		if (pendingSpeaker) {
			for (const [ruleId, activity] of ruleActivity) {
				if (activity.phase === 'pending' && activity.microphoneSystemId === pendingSpeaker.microphoneSystemId
					&& activity.seatNumber === pendingSpeaker.seatNumber) ruleActivity.delete(ruleId);
			}
		}
		pendingSpeaker = null;
	}

	async function runRulesForSpeaker(rules, executionId) {
		const outcomes = await Promise.all(rules.map(async (rule) => {
			const camera = adapters.get(rule.cameraId);
			const cameraConfig = settings.devices.find((device) => device.id === rule.cameraId
				&& getDeviceType(device.type)?.capabilities.includes('camera.preset.recall'));
			const switcher = cameraConfig?.switcherId ? adapters.get(cameraConfig.switcherId) : null;
			const failures = [];
			const stillCurrent = () => settings.automationEnabled && executionId === latestExecutionId;
			if (!stillCurrent()) return null;
			try {
				if (camera) await camera.recallPreset(rule.preset);
			} catch (error) { failures.push(error); }
			if (switcher) {
				if (!stillCurrent()) return failures.length ? failures : null;
				if (settings.atemDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, settings.atemDelayMs));
				if (!stillCurrent()) return failures.length ? failures : null;
				try { await switcher.changeProgramInput(cameraConfig.inputNumber); }
				catch (error) { failures.push(error); }
			}
			if (failures.length) console.error(`Regel „${rule.name}“ konnte nicht vollständig ausgeführt werden:`, failures.map((error) => error?.message || error).join('; '));
			return failures.length ? failures : null;
		}));
		return outcomes.every((outcome) => !outcome);
	}

	function getLatestRuleTarget() {
		if (!settings.automationEnabled) return null;
		const allActiveSpeakers = settings.devices.filter((device) => getDeviceType(device.type)?.capabilities.includes('microphone.active-speakers'))
			.flatMap((device) => (adapters.get(device.id)?.getStatus().activeSpeakers || [])
				.map((speaker) => ({ microphoneSystemId: device.id, seatNumber: speaker.seatNumber, activatedAt: speaker.activatedAt })));
		if (allActiveSpeakers.length === 0 && settings.overview) {
			const overviewCamera = settings.devices.find((device) => device.id === settings.overview.cameraId);
			const overviewRule = {
				id: '__overview__', name: 'Overview Kamera', cameraId: settings.overview.cameraId,
				preset: settings.overview.preset, switcherId: overviewCamera?.switcherId || '', inputNumber: overviewCamera?.inputNumber || null
			};
			const key = `overview:${overviewRule.cameraId}:${overviewRule.preset}:${overviewRule.switcherId}:${overviewRule.inputNumber}`;
			return { microphoneSystemId: '', seatNumber: 0, rules: [overviewRule], key };
		}
		const activeSpeakers = allActiveSpeakers.filter((speaker) => speaker.activatedAt > 0)
			.sort((a, b) => b.activatedAt - a.activatedAt);
		for (const speaker of activeSpeakers) {
			const rules = (settings.rules || []).filter((rule) => rule.enabled
				&& rule.microphoneSystemId === speaker.microphoneSystemId && rule.seatNumber === speaker.seatNumber);
			if (!rules.length) continue;
			const actionSignature = rules.map((rule) => {
				const camera = settings.devices.find((device) => device.id === rule.cameraId);
				return `${rule.id}@${rule.cameraId}:${rule.preset}:${camera?.switcherId || ''}:${camera?.inputNumber || ''}`;
			}).sort().join(',');
			const key = `${speaker.microphoneSystemId}:${speaker.seatNumber}:${actionSignature}`;
			return { ...speaker, rules, key };
		}
		return null;
	}

	function scheduleLatestRuleTarget() {
		const target = getLatestRuleTarget();
		if (executingTarget && executingTarget.key !== target?.key) {
			latestExecutionId += 1;
			for (const rule of executingTarget.rules) {
				if (ruleActivity.get(rule.id)?.phase === 'firing') ruleActivity.delete(rule.id);
			}
			executingTarget = null;
		}
		if (!target || target.key === currentAppliedTargetKey) {
			clearPendingSpeaker();
			return;
		}
		if (executingTarget?.key === target.key) {
			clearPendingSpeaker();
			return;
		}
		if (pendingSpeaker?.key === target.key) return;

		clearPendingSpeaker();
		pendingSpeaker = target;
		const startedAt = Date.now();
		for (const rule of target.rules) {
			ruleActivity.set(rule.id, {
				phase: 'pending', microphoneSystemId: target.microphoneSystemId, seatNumber: target.seatNumber,
				startedAt, delayMs: settings.debounceMs, updatedAt: startedAt
			});
		}
		pendingSpeakerTimer = setTimeout(() => {
			pendingSpeakerTimer = null;
			const candidate = pendingSpeaker;
			pendingSpeaker = null;
			const latestTarget = getLatestRuleTarget();
			if (!candidate || latestTarget?.key !== candidate.key) {
				if (candidate) for (const rule of candidate.rules) ruleActivity.delete(rule.id);
				scheduleLatestRuleTarget();
				return;
			}
			const firedAt = Date.now();
			for (const rule of candidate.rules) ruleActivity.set(rule.id, { phase: 'firing', updatedAt: firedAt });
			const executionId = ++latestExecutionId;
			executingTarget = { key: candidate.key, rules: candidate.rules };
			runRulesForSpeaker(candidate.rules, executionId).then((succeeded) => {
				if (executionId !== latestExecutionId) return;
				executingTarget = null;
				if (succeeded) currentAppliedTargetKey = candidate.key;
				const completedAt = Date.now();
				for (const rule of candidate.rules) ruleActivity.set(rule.id, {
					phase: succeeded ? 'applied' : 'failed', updatedAt: completedAt,
					pulseUntil: completedAt + (succeeded ? 1200 : 2400), message: succeeded ? 'Regel ausgeführt' : 'Aktion fehlgeschlagen'
				});
			}).catch((error) => {
				if (executionId !== latestExecutionId) return;
				executingTarget = null;
				console.error('Regelausführung fehlgeschlagen:', error);
				const failedAt = Date.now();
				for (const rule of candidate.rules) ruleActivity.set(rule.id, { phase: 'failed', updatedAt: failedAt, pulseUntil: failedAt + 2400 });
			});
		}, settings.debounceMs);
	}

	function handleSpeakerChange(_microphoneSystemId, event) {
		if (event.active && !event.activatedAt) return;
		scheduleLatestRuleTarget();
	}

	function getSettings() {
		loadSettingsOnce();
		return structuredClone(settings);
	}

	function setAutomationEnabled(enabled) {
		loadSettingsOnce();
		const nextEnabled = Boolean(enabled);
		if (settings.automationEnabled === nextEnabled) return { automationEnabled: nextEnabled };
		if (!nextEnabled) currentAppliedTargetKey = null;
		const saved = saveSettings({ ...settings, automationEnabled: nextEnabled });
		return { automationEnabled: saved.automationEnabled };
	}

	function handleControlCommand(line) {
		return handleControlCommandAsync(line);
	}

	async function handleControlCommandAsync(line) {
		const command = String(line).trim().toUpperCase().replace(/\s+/g, ' ');
		if (command === 'ON' || command === 'ENABLE' || command === 'AUTOMATION ON') {
			setAutomationEnabled(true);
			return 'Automation turned on';
		}
		if (command === 'OFF' || command === 'DISABLE' || command === 'AUTOMATION OFF') {
			setAutomationEnabled(false);
			return 'Automation turned off';
		}
		if (command === 'STATUS') return `STATUS ${settings.automationEnabled ? 'ON' : 'OFF'}`;
		if (command === 'TEST CONNECTIONS') {
			const result = await runConnectionTest();
			if (result.devices.length === 0) return 'CONNECTION TEST NO_DEVICES';
			const succeeded = result.devices.filter((device) => device.ok).length;
			const failures = result.devices.filter((device) => !device.ok)
				.map((device) => `${device.name}: ${device.message}`.replace(/[\r\n;]/g, ' '));
			return failures.length
				? `CONNECTION TEST FAILED ${succeeded}/${result.devices.length} - ${failures.join('; ')}`
				: `CONNECTION TEST OK ${succeeded}/${result.devices.length}`;
		}
		return 'ERROR UNKNOWN_COMMAND (ON, OFF, STATUS, TEST CONNECTIONS)';
	}

	function runConnectionTest() {
		if (connectionTestPromise) return connectionTestPromise;
		loadSettingsOnce();
		const testId = ++connectionTestSequence;
		connectionTestState = { id: testId, active: true, success: null };
		const promise = (async () => {
			const results = await Promise.allSettled(settings.devices.map((device) => {
				const adapter = adapters.get(device.id);
				return adapter.connect({ host: device.host, port: device.port });
			}));
			const detectedModels = new Map(results.flatMap((result, index) => {
				const device = settings.devices[index];
				const category = getDeviceType(device.type)?.category;
				return result.status === 'fulfilled' && result.value.detectedModel && (category === 'camera' || category === 'video-conferencing')
					? [[device.id, result.value.detectedModel]]
					: [];
			}));
			if (detectedModels.size) {
				saveSettings({
					...settings,
					devices: settings.devices.map((device) => detectedModels.has(device.id)
						? { ...device, model: detectedModels.get(device.id) }
						: device)
				});
			}
			await syncCameraTallies();
			const devices = results.map((result, index) => ({
				id: settings.devices[index].id,
				name: settings.devices[index].name,
				ok: result.status === 'fulfilled',
				message: result.status === 'fulfilled' ? result.value.message : result.reason.message
			}));
			startConnectionMonitor();
			return { ok: devices.every((device) => device.ok), devices, settings: getSettings(), status: getStatusSnapshot() };
		})();
		const trackedPromise = promise.then((result) => {
			connectionTestState = { id: testId, active: false, success: result.ok };
			return result;
		}, (error) => {
			connectionTestState = { id: testId, active: false, success: false };
			throw error;
		});
		const wrappedPromise = trackedPromise.finally(() => {
			if (connectionTestPromise === wrappedPromise) connectionTestPromise = null;
		});
		connectionTestPromise = wrappedPromise;
		return wrappedPromise;
	}

	function getStatusSnapshot() {
		loadSettingsOnce();
		const now = Date.now();
		for (const [ruleId, activity] of ruleActivity) {
			if (activity.pulseUntil && activity.pulseUntil <= now) ruleActivity.delete(ruleId);
		}
		return {
			automationEnabled: settings.automationEnabled,
			devices: settings.devices.map((device) => {
				const { username, password, ...publicDevice } = device;
				return { ...adapters.get(device.id).getStatus(), ...publicDevice };
			}),
			connectionTest: { ...connectionTestState },
			ruleActivity: Object.fromEntries(ruleActivity),
			tcpServer: tcpServer.getStatus(),
			mode: 'setup'
		};
	}

	function saveSettings(input = {}) {
		loadSettingsOnce();
		if (!Array.isArray(input.devices)) throw new Error('Geräteeinstellungen enthalten keine Geräteliste.');
		const requestedPlugins = new Set(Array.isArray(input.installedPlugins)
			? input.installedPlugins
			: input.devices.map((device) => getDeviceType(device?.type)?.pluginId).filter(Boolean));
		const unsupportedDevice = input.devices.find((device) => !device || !getDeviceType(device.type)
			|| !requestedPlugins.has(getDeviceType(device.type)?.pluginId));
		if (unsupportedDevice) throw new Error(`Nicht unterstützter Gerätetyp: ${unsupportedDevice?.type || 'unbekannt'}`);
		settings = normalizeSettings(input);
		syncAdapters();
		fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
		const temporaryPath = `${settingsFile}.tmp`;
		fs.writeFileSync(temporaryPath, JSON.stringify(settings, null, 2), { mode: 0o600 });
		fs.renameSync(temporaryPath, settingsFile);
		scheduleLatestRuleTarget();
		syncCameraTallies().catch((error) => console.error('Kamera-Tally konnte nicht aktualisiert werden:', error.message));
		return getSettings();
	}

	function getPlugins() {
		loadSettingsOnce();
		return getPluginCatalog(settings.installedPlugins);
	}

	function installPlugin(pluginId) {
		loadSettingsOnce();
		if (!getPlugin(pluginId)) throw new Error('Plugin im lokalen Katalog nicht gefunden.');
		if (!settings.installedPlugins.includes(pluginId)) {
			saveSettings({ ...settings, installedPlugins: [...settings.installedPlugins, pluginId] });
		}
		return { plugins: getPlugins(), settings: getSettings() };
	}

	function uninstallPlugin(pluginId) {
		loadSettingsOnce();
		if (!getPlugin(pluginId)) throw new Error('Plugin im lokalen Katalog nicht gefunden.');
		const deviceTypeNames = getPlugin(pluginId).devices.map((device) => device.type);
		if (settings.devices.some((device) => deviceTypeNames.includes(device.type))) {
			throw new Error('Entferne zuerst alle Geräte dieses Plugins.');
		}
		saveSettings({ ...settings, installedPlugins: settings.installedPlugins.filter((id) => id !== pluginId) });
		return { plugins: getPlugins(), settings: getSettings() };
	}

	function setMicrophoneStatus(microphoneSystemId, seatNumber, active) {
		loadSettingsOnce();
		const system = settings.devices.find((device) => device.id === microphoneSystemId
			&& getDeviceType(device.type)?.capabilities.includes('microphone.active-speakers'));
		if (!system) throw new Error('Das ausgewählte MXCW-System wurde nicht gefunden.');
		const adapter = adapters.get(system.id);
		return adapter.setSpeakerStatus(seatNumber, Boolean(active));
	}

	function controlCamera(cameraId, action, preset) {
		loadSettingsOnce();
		const camera = settings.devices.find((device) => device.id === cameraId
			&& getDeviceType(device.type)?.capabilities.includes('camera.preset.recall'));
		if (!camera) throw new Error('Die ausgewählte Kamera wurde nicht gefunden.');
		const adapter = adapters.get(camera.id);
		if (action === 'recallPreset') return adapter.recallPreset(preset);
		if (action === 'savePreset') return adapter.savePreset(preset);
		return adapter.control(action);
	}

	// Builds a connection config for plugin actions from unsaved form values, falling back to the saved device.
	function resolveDiscoveryDevice(input) {
		loadSettingsOnce();
		if (!input || typeof input !== 'object') throw new Error('Gerätedaten fehlen.');
		const saved = settings.devices.find((device) => device.id === String(input.id || ''));
		const type = String(input.type || saved?.type || '');
		const typeDefinition = getDeviceType(type);
		if (!typeDefinition || !settings.installedPlugins.includes(typeDefinition.pluginId)) throw new Error(`Nicht unterstützter Gerätetyp: ${type || 'unbekannt'}`);
		if (!typeDefinition.capabilities.includes('conferencing.camera-discovery')) throw new Error('Dieses Gerät unterstützt keine Kameraerkennung.');
		const host = String(input.host ?? saved?.host ?? '').trim().slice(0, 255);
		if (!host) throw new Error('IP-Adresse oder Hostname fehlt.');
		// Only reuse stored credentials for the host they were saved for.
		const base = saved && saved.host === host ? saved : {};
		const merged = { ...base, ...input };
		const config = {
			host,
			port: validPort(merged.port, typeDefinition.defaultPort),
			...Object.fromEntries((typeDefinition.settingsFields || []).map((field) => [field.key, normalizeFieldValue(field, merged[field.key])]))
		};
		const plugin = getPlugin(typeDefinition.pluginId);
		return { config, actions: plugin?.actions || {} };
	}

	async function discoverCameras(input) {
		const { config, actions } = resolveDiscoveryDevice(input);
		if (typeof actions.discoverCameras !== 'function') throw new Error('Dieses Gerät unterstützt keine Kameraerkennung.');
		return actions.discoverCameras(config);
	}

	async function identifyCamera(input, cameraId) {
		const { config, actions } = resolveDiscoveryDevice(input);
		if (typeof actions.identifyCamera !== 'function') throw new Error('Dieses Gerät unterstützt keinen Kameratest.');
		const id = Number(cameraId);
		if (!Number.isSafeInteger(id) || id < 1 || id > 16) throw new Error('Ungültige Kamera-ID.');
		return actions.identifyCamera(config, id);
	}

	function setAtemProgramInput(switcherId, inputNumber) {
		loadSettingsOnce();
		const switcher = settings.devices.find((device) => device.id === switcherId
			&& getDeviceType(device.type)?.capabilities.includes('mixer.program-input'));
		if (!switcher) throw new Error('Der ausgewählte Videomischer wurde nicht gefunden.');
		return adapters.get(switcher.id).changeProgramInput(inputNumber);
	}

	return {
		getSettings,
		getPlugins,
		installPlugin,
		uninstallPlugin,
		saveSettings,
		setAutomationEnabled,
		setMicrophoneStatus,
		controlCamera,
		setAtemProgramInput,
		discoverCameras,
		identifyCamera,
		getStatus: getStatusSnapshot,
		async connect() {
			loadSettingsOnce();
			if (tcpServer.getStatus().state !== 'listening') {
				try {
					await tcpServer.start({
						host: process.env.PTZ_CONTROL_HOST || '127.0.0.1',
						port: Number(process.env.PTZ_CONTROL_PORT) || 9999,
						token: process.env.PTZ_CONTROL_TOKEN || '',
						onCommand: handleControlCommand
					});
				} catch (error) {
					console.error('TCP-Steuerendpoint konnte nicht gestartet werden:', error.message);
				}
			}
			return runConnectionTest();
		},
		async disconnect() {
			clearInterval(connectionMonitor);
			connectionMonitor = null;
			clearPendingSpeaker();
			currentAppliedTargetKey = null;
			latestExecutionId += 1;
			executingTarget = null;
			await Promise.all([...adapters.values()].map((adapter) => adapter.disconnect()));
			await tcpServer.stop();
		}
	};
}

module.exports = { createDeviceService };
