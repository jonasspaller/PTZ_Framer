import React, { useEffect, useRef, useState } from 'react';
import './settings.css';
import VideoMixerPage from './pages/video-mixer.jsx';
import Dashboard from './pages/dashboard.jsx';
import CamerasPage from './pages/cameras.jsx';
import MicrophonesPage from './pages/microphones.jsx';
import RulesPage from './pages/scenes.jsx';
import SettingsPage from './pages/settings.jsx';
import PluginsPage from './pages/plugins.jsx';
import { ptzControl } from './api.js';

const defaultSettings = {
	schemaVersion: 9,
	tallyEnabled: false,
	installedPlugins: [],
	devices: []
};

const emptyStatus = { devices: defaultSettings.devices.map((device) => ({ ...device, state: 'disconnected' })) };
function makeId() {
	return globalThis.crypto?.randomUUID?.() || `device-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function App() {
	const [activeTab, setActiveTab] = useState('Übersicht');
	const [settings, setSettings] = useState(defaultSettings);
	const [plugins, setPlugins] = useState([]);
	const [status, setStatus] = useState(emptyStatus);
	const [notice, setNotice] = useState('Noch keine Geräteverbindung geprüft.');
	const [busy, setBusy] = useState(false);
	const [settingsDirty, setSettingsDirty] = useState(false);
	const [sceneDraftRules, setSceneDraftRules] = useState([]);
	const [apiReady, setApiReady] = useState(false);
	const [requiresAuthentication, setRequiresAuthentication] = useState(false);
	const [loginError, setLoginError] = useState('');
	const [loginBusy, setLoginBusy] = useState(false);
	const lastConnectionTestId = useRef(null);
	const [connectionPulseId, setConnectionPulseId] = useState(0);
	const applyStatus = (currentStatus) => {
		setStatus(currentStatus);
		const testId = currentStatus.connectionTest?.id ?? 0;
		if (lastConnectionTestId.current === null) lastConnectionTestId.current = testId;
		else if (testId !== lastConnectionTestId.current) {
			lastConnectionTestId.current = testId;
			setConnectionPulseId(testId);
		}
		if (typeof currentStatus.automationEnabled === 'boolean') {
			setSettings((current) => current.automationEnabled === currentStatus.automationEnabled
				? current : { ...current, automationEnabled: currentStatus.automationEnabled });
		}
	};

	useEffect(() => {
		Promise.all([ptzControl.getSettings(), ptzControl.getStatus(), ptzControl.getPlugins()])
			.then(([savedSettings, currentStatus, pluginCatalog]) => {
				setSettings(savedSettings);
				setSceneDraftRules(savedSettings.rules || []);
				setPlugins(pluginCatalog);
				applyStatus(currentStatus);
				setApiReady(true);
			})
			.catch((error) => {
				if (error.status === 401) setRequiresAuthentication(true);
				else setNotice(`Einstellungen konnten nicht geladen werden: ${error.message}`);
			});
	}, []);

	useEffect(() => apiReady ? ptzControl.subscribeStatus(applyStatus) : undefined, [apiReady]);

	const signIn = async (username, password) => {
		setLoginBusy(true);
		setLoginError('');
		try {
			if (!ptzControl.authenticate) throw new Error('Anmeldung ist hier nicht verfügbar.');
			await ptzControl.authenticate(username, password);
			const [savedSettings, currentStatus, pluginCatalog] = await Promise.all([ptzControl.getSettings(), ptzControl.getStatus(), ptzControl.getPlugins()]);
			setSettings(savedSettings);
			setSceneDraftRules(savedSettings.rules || []);
			setPlugins(pluginCatalog);
			applyStatus(currentStatus);
			setRequiresAuthentication(false);
			setApiReady(true);
		} catch (error) {
			setLoginError(error.status === 401 ? 'Benutzername oder Passwort ist falsch.' : error.message);
		} finally { setLoginBusy(false); }
	};

	const updateDevice = (id, field, value) => {
		setSettingsDirty(true);
		setSettings((current) => ({
			...current,
			devices: current.devices.map((device) => device.id === id ? { ...device, [field]: value } : device)
		}));
	};

	const updateOverview = (field, value) => {
		setSettingsDirty(true);
		setSettings((current) => ({
			...current, overview: {
				cameraId: '', preset: 1, ...(current.overview || {}), [field]: value
			}
		}));
	};

	const updateGlobal = (field, value) => {
		setSettingsDirty(true);
		setSettings((current) => ({ ...current, [field]: value }));
	};

	const addDevice = (type) => {
		const count = settings.devices.filter((device) => device.type === type).length + 1;
		const typeDefinition = plugins.flatMap((plugin) => plugin.devices).find((device) => device.type === type);
		if (!typeDefinition) return;
		const camera = typeDefinition.category === 'camera';
		const switcher = typeDefinition.category === 'video-mixer';
		const conferencing = typeDefinition.category === 'video-conferencing';
		const id = makeId();
		const pluginDefaults = Object.fromEntries((typeDefinition.settingsFields || []).map((field) => [
			field.key, field.defaultValue ?? field.options?.[0]?.value ?? ''
		]));
		const defaultCameraCount = typeDefinition.conferencing?.defaultCameraCount || 1;
		const conferencingDefaults = conferencing ? {
			inputCount: Math.max(2, defaultCameraCount),
			cameras: Array.from({ length: defaultCameraCount }, (_, index) => ({
				id: `${id}-cam-${index + 1}`,
				name: `${typeDefinition.label} Cam ${index + 1}`,
				cameraId: index + 1,
				inputNumber: index + 1
			}))
		} : {};
		const device = {
			id,
			type,
			pluginId: plugins.find((plugin) => plugin.devices.some((deviceType) => deviceType.type === type))?.id,
			category: typeDefinition.category,
			typeLabel: typeDefinition.label,
			name: camera ? `Cam ${count}` : `${typeDefinition.label} ${count}`,
			host: '',
			port: typeDefinition.defaultPort,
			...pluginDefaults,
			...conferencingDefaults,
			...(camera ? { switcherId: '', inputNumber: null } : {}),
			...(switcher ? { inputCount: pluginDefaults.inputCount ?? 4 } : {})
		};
		setSettingsDirty(true);
		setSettings((current) => ({ ...current, devices: [...current.devices, device] }));
	};

	const removeDevice = (id) => {
		setSettingsDirty(true);
		setSettings((current) => ({
			...current,
			devices: current.devices.filter((item) => item.id !== id && item.parentDeviceId !== id)
		}));
	};

	const saveSettings = async () => {
		setBusy(true);
		try {
			const nextSettings = {
				...settings,
				debounceMs: Number(settings.debounceMs ?? 1500),
				atemDelayMs: Number(settings.atemDelayMs ?? 2000)
			};
			const saved = await ptzControl.saveSettings(nextSettings);
			setSettings(saved);
			setSettingsDirty(false);
			setNotice('Geräteeinstellungen lokal gespeichert.');
			return true;
		} catch (error) {
			setNotice(`Speichern fehlgeschlagen: ${error.message}`);
			return false;
		} finally {
			setBusy(false);
		}
	};

	const connectDevices = async () => {
		setBusy(true);
		try {
			await ptzControl.saveSettings(settings);
			setSettingsDirty(false);
			const result = await ptzControl.connect();
			if (result.settings) setSettings(result.settings);
			applyStatus(result.status);
			setNotice(result.devices.map((device) => `${device.name}: ${device.message}`).join(' · ') || 'Keine Geräte konfiguriert.');
		} catch (error) {
			setNotice(`Verbindungstest fehlgeschlagen: ${error.message}`);
		} finally {
			setBusy(false);
		}
	};

	const saveRules = async (rules, automationEnabled = settings.automationEnabled, successNotice = 'Szenenregeln gespeichert.') => {
		const nextSettings = { ...settings, rules, automationEnabled };
		setBusy(true);
		try {
			const saved = await ptzControl.saveSettings(nextSettings);
			setSettings(saved);
			setSceneDraftRules(saved.rules || []);
			setSettingsDirty(false);
			setNotice(successNotice);
		} catch (error) {
			setNotice(`Regeln konnten nicht gespeichert werden: ${error.message}`);
		} finally { setBusy(false); }
	};
	const rules = settings.rules || [];
	const automatic = settings.automationEnabled === true;
	const toggleAutomation = async () => {
		setBusy(true);
		try {
			const result = await ptzControl.setAutomationEnabled(!automatic);
			setSettings((current) => ({ ...current, automationEnabled: result.automationEnabled }));
			setNotice(`Automatik ${result.automationEnabled ? 'aktiviert' : 'pausiert'}.`);
		} catch (error) {
			setNotice(`Automatik konnte nicht umgeschaltet werden: ${error.message}`);
		} finally { setBusy(false); }
	};

	const statusFor = (device) => status.devices.find((item) => item.id === device.id) || { ...device, state: 'disconnected' };
	const cameras = settings.devices.filter((device) => device.category === 'camera');
	const microphoneSystems = settings.devices.filter((device) => device.category === 'microphone-system');
	const switchers = settings.devices.filter((device) => device.category === 'video-mixer');
	const installPlugin = async (pluginId) => {
		setBusy(true);
		try {
			const result = await ptzControl.installPlugin(pluginId);
			setPlugins(result.plugins);
			setSettings(result.settings);
			setNotice('Plugin installiert. Die bereitgestellten Gerätetypen sind jetzt verfügbar.');
		} catch (error) { setNotice(`Plugin konnte nicht installiert werden: ${error.message}`); }
		finally { setBusy(false); }
	};
	const uninstallPlugin = async (pluginId) => {
		setBusy(true);
		try {
			const result = await ptzControl.uninstallPlugin(pluginId);
			setPlugins(result.plugins);
			setSettings(result.settings);
			setNotice('Plugin deinstalliert.');
		} catch (error) { setNotice(`Plugin konnte nicht deinstalliert werden: ${error.message}`); }
		finally { setBusy(false); }
	};
	const onlineCameras = cameras.filter((device) => ['reachable', 'connected'].includes(statusFor(device).state)).length;
	const onlineMxcw = microphoneSystems.filter((device) => statusFor(device).state === 'connected').length;
	const configuredDevices = settings.devices.filter((device) => String(device.host || '').trim());
	const failedConnections = configuredDevices.filter((device) => !['reachable', 'connected'].includes(statusFor(device).state));
	const hasUnconfiguredDevices = settings.devices.some((device) => !String(device.host || '').trim());
	const sidebarConnection = settings.devices.length === 0
		? { label: 'Keine Geräte eingerichtet', state: 'gray' }
		: failedConnections.length
			? { label: `Verbindung unterbrochen · ${failedConnections.length}`, state: 'red' }
			: hasUnconfiguredDevices || configuredDevices.length === 0
				? { label: 'Einrichtung ausstehend', state: 'amber' }
				: { label: 'Alle Geräte verbunden', state: 'green' };

	if (requiresAuthentication) return <AccessGate onSignIn={signIn} busy={loginBusy} error={loginError} />;

	return <div className="app-shell">
		<aside className="sidebar">
			<div className="brand"><div className="brand-mark"><span /></div><div><strong>PTZ_Framer</strong><small>CAMERA CONTROL</small></div></div>
			<div className="workspace-label">STEUERZENTRALE</div>
			<nav>{['Übersicht', 'Kameras', 'Videomischer', 'Mikrofone', 'Szenen', 'Plugins', 'Einstellungen'].map((item, index) => <button key={item} className={`nav-item ${activeTab === item ? 'selected' : ''}`} onClick={() => setActiveTab(item)}><span className="nav-icon">{['◫', '◎', '▣', '⌁', '▦', '◈', '⚙'][index]}</span>{item}{item === 'Kameras' && <em>{cameras.length}</em>}</button>)}</nav>
			<div className="sidebar-bottom">
				<div className="sidebar-notice" role="status" aria-live="polite"><span aria-hidden="true">ⓘ</span><p>{notice}</p></div>
				<div className="connection-label"><i key={connectionPulseId || 'idle'} className={`dot ${sidebarConnection.state} ${connectionPulseId ? 'connection-test-pulse' : ''}`} />{sidebarConnection.label}</div>
			</div>
		</aside>
		<main className="main-content">

			{activeTab === 'Plugins' ? <PluginsPage plugins={plugins} settings={settings} onInstall={installPlugin} onUninstall={uninstallPlugin} busy={busy} /> : activeTab === 'Einstellungen' ? <SettingsPage settings={settings} plugins={plugins} updateDevice={updateDevice} updateOverview={updateOverview} updateGlobal={updateGlobal} addDevice={addDevice} removeDevice={removeDevice} statusFor={statusFor} onSave={saveSettings} busy={busy} dirty={settingsDirty} /> : activeTab === 'Szenen' ? <RulesPage settings={settings} plugins={plugins} status={status} saveRules={saveRules} busy={busy} draftRules={sceneDraftRules} setDraftRules={setSceneDraftRules} /> : activeTab === 'Mikrofone' ? <MicrophonesPage microphoneSystems={microphoneSystems} statusFor={statusFor} /> : activeTab === 'Kameras' ? <CamerasPage cameras={cameras} statusFor={statusFor} /> : activeTab === 'Videomischer' ? <VideoMixerPage switchers={switchers} statusFor={statusFor} /> : <Dashboard
				activeTab={activeTab} setActiveTab={setActiveTab} automatic={automatic} onToggleAutomation={toggleAutomation} rules={rules}
				cameras={cameras} microphoneSystems={microphoneSystems} switchers={switchers} statusFor={statusFor} onlineCameras={onlineCameras} onlineMxcw={onlineMxcw}
				onConnect={connectDevices} busy={busy}
			/>}
		</main>
	</div>;
}

function AccessGate({ onSignIn, busy, error }) {
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const submit = (event) => {
		event.preventDefault();
		onSignIn(username, password);
	};
	return <main className="access-gate"><form className="access-card" onSubmit={submit}>
		<div className="brand-mark"><span /></div><div className="eyebrow">PTZ_Framer</div><h1>Anmelden</h1><p>Gib die Zugangsdaten für diese Steuerzentrale ein.</p>
		<label>Benutzername<input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required /></label>
		<label>Passwort<input autoComplete="current-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
		{error && <div className="access-error">{error}</div>}
		<button className="button primary" disabled={busy}>{busy ? 'Prüft …' : 'Anmelden'}</button>
	</form></main>;
}


export default App;
