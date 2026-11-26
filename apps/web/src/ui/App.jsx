import React, { useEffect, useState } from 'react';
import './settings.css';
import VideoMixerPage from './pages/video-mixer.jsx';
import Dashboard from './pages/dashboard.jsx';
import CamerasPage from './pages/cameras.jsx';
import MicrophonesPage from './pages/microphones.jsx';
import RulesPage from './pages/scenes.jsx';
import SettingsPage from './pages/settings.jsx';
import { cameraType, mxcwType, atemType } from './pages/common.jsx';
import { ptzControl } from './api.js';

const defaultSettings = {
	schemaVersion: 2,
	tallyEnabled: false,
	devices: [
		{ id: 'camera-1', type: 'panasonic-ptz', model: 'AW-UE80', name: 'Kamera 1', host: '192.168.1.81', port: 80 },
		{ id: 'camera-2', type: 'panasonic-ptz', model: 'AW-UE80', name: 'Kamera 2', host: '192.168.1.82', port: 80 },
		{ id: 'mxcw-1', type: 'shure-mxcw', name: 'Shure MXCW', host: '', port: 2202 },
		{ id: 'atem-1', type: 'blackmagic-atem', name: 'Blackmagic ATEM', host: '', port: 9910, inputCount: 4 }
	]
};

const emptyStatus = { devices: defaultSettings.devices.map((device) => ({ ...device, state: 'disconnected' })) };
function makeId() {
	return globalThis.crypto?.randomUUID?.() || `device-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function App() {
	const [activeTab, setActiveTab] = useState('Übersicht');
	const [settings, setSettings] = useState(defaultSettings);
	const [status, setStatus] = useState(emptyStatus);
	const [notice, setNotice] = useState('Noch keine Geräteverbindung geprüft.');
	const [busy, setBusy] = useState(false);
	const [apiReady, setApiReady] = useState(false);
	const [requiresAuthentication, setRequiresAuthentication] = useState(false);
	const [loginError, setLoginError] = useState('');
	const [loginBusy, setLoginBusy] = useState(false);
	const applyStatus = (currentStatus) => {
		setStatus(currentStatus);
		if (typeof currentStatus.automationEnabled === 'boolean') {
			setSettings((current) => current.automationEnabled === currentStatus.automationEnabled
				? current : { ...current, automationEnabled: currentStatus.automationEnabled });
		}
	};

	useEffect(() => {
		Promise.all([ptzControl.getSettings(), ptzControl.getStatus()])
			.then(([savedSettings, currentStatus]) => {
				setSettings(savedSettings);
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
			const [savedSettings, currentStatus] = await Promise.all([ptzControl.getSettings(), ptzControl.getStatus()]);
			setSettings(savedSettings);
			applyStatus(currentStatus);
			setRequiresAuthentication(false);
			setApiReady(true);
		} catch (error) {
			setLoginError(error.status === 401 ? 'Benutzername oder Passwort ist falsch.' : error.message);
		} finally { setLoginBusy(false); }
	};

	const updateDevice = (id, field, value) => {
		setSettings((current) => ({
			...current,
			devices: current.devices.map((device) => device.id === id ? { ...device, [field]: value } : device)
		}));
	};

	const updateOverview = (field, value) => {
		setSettings((current) => ({
			...current, overview: {
				cameraId: '', preset: 1, ...(current.overview || {}), [field]: value
			}
		}));
	};

	const updateGlobal = (field, value) => {
		setSettings((current) => ({ ...current, [field]: value }));
	};

	const addDevice = (type) => {
		const count = settings.devices.filter((device) => device.type === type).length + 1;
		const camera = type === cameraType;
		const switcher = type === atemType;
		const device = {
			id: makeId(),
			type,
			name: camera ? `Kamera ${count}` : switcher ? `Blackmagic ATEM ${count}` : `Shure MXCW ${count}`,
			host: '',
			port: camera ? 80 : switcher ? 9910 : 2202,
			...(camera ? { model: 'AW-UE80' } : {}),
			...(camera ? { switcherId: '', inputNumber: null } : {}),
			...(switcher ? { inputCount: 4 } : {})
		};
		setSettings((current) => ({ ...current, devices: [...current.devices, device] }));
	};

	const removeDevice = (id) => {
		setSettings((current) => ({ ...current, devices: current.devices.filter((item) => item.id !== id) }));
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
			const result = await ptzControl.connect();
			if (result.settings) setSettings(result.settings);
			setStatus(result.status);
			setNotice(result.devices.map((device) => `${device.name}: ${device.message}`).join(' · ') || 'Keine Geräte konfiguriert.');
		} catch (error) {
			setNotice(`Verbindungstest fehlgeschlagen: ${error.message}`);
		} finally {
			setBusy(false);
		}
	};

	const saveRules = async (rules, debounceMs = settings.debounceMs, atemDelayMs = settings.atemDelayMs, automationEnabled = settings.automationEnabled) => {
		const nextSettings = { ...settings, rules, automationEnabled, debounceMs: Number(debounceMs), atemDelayMs: Number(atemDelayMs) };
		setSettings(nextSettings);
		setBusy(true);
		try {
			const saved = await ptzControl.saveSettings(nextSettings);
			setSettings(saved);
			setNotice('Regeln und Verzögerungen gespeichert.');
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

	const addRule = () => {
		const microphoneSystem = settings.devices.find((device) => device.type === mxcwType);
		const camera = settings.devices.find((device) => device.type === cameraType);
		if (!microphoneSystem || !camera) {
			setNotice('Für eine Regel werden mindestens ein MXCW-System und eine Kamera benötigt.');
			setActiveTab('Einstellungen');
			return;
		}
		const rule = {
			id: makeId(), name: `Sprechstelle ${(settings.rules || []).length + 1}`, enabled: true,
			microphoneSystemId: microphoneSystem.id, seatNumber: 1, cameraId: camera.id, preset: 1
		};
		saveRules([...(settings.rules || []), rule], settings.debounceMs, settings.atemDelayMs,
			settings.automationEnabled || !(settings.rules || []).length);
	};

	const statusFor = (device) => status.devices.find((item) => item.id === device.id) || { ...device, state: 'disconnected' };
	const cameras = settings.devices.filter((device) => device.type === cameraType);
	const microphoneSystems = settings.devices.filter((device) => device.type === mxcwType);
	const switchers = settings.devices.filter((device) => device.type === atemType);
	const onlineCameras = cameras.filter((device) => ['reachable', 'connected'].includes(statusFor(device).state)).length;
	const onlineMxcw = microphoneSystems.filter((device) => statusFor(device).state === 'connected').length;

	if (requiresAuthentication) return <AccessGate onSignIn={signIn} busy={loginBusy} error={loginError} />;

	return <div className="app-shell">
		<aside className="sidebar">
			<div className="brand"><div className="brand-mark"><span /></div><div><strong>FRAME</strong><small>CAMERA CONTROL</small></div></div>
			<div className="workspace-label">STEUERZENTRALE</div>
			<nav>{['Übersicht', 'Kameras', 'Videomischer', 'Mikrofone', 'Szenen', 'Einstellungen'].map((item, index) => <button key={item} className={`nav-item ${activeTab === item ? 'selected' : ''}`} onClick={() => setActiveTab(item)}><span className="nav-icon">{['◫', '◎', '▣', '⌁', '▦', '⚙'][index]}</span>{item}{item === 'Kameras' && <em>{cameras.length}</em>}</button>)}</nav>
			<div className="sidebar-bottom"><div className="connection-label"><i className={`dot ${onlineCameras || onlineMxcw ? 'green' : 'gray'}`} />{onlineCameras || onlineMxcw ? 'Geräte erreichbar' : 'System offline'}</div><div className="version">PTZ MIC CONTROL <span>v0.1.0</span></div></div>
		</aside>
		<main className="main-content">

			{activeTab === 'Einstellungen' ? <SettingsPage settings={settings} updateDevice={updateDevice} updateOverview={updateOverview} updateGlobal={updateGlobal} addDevice={addDevice} removeDevice={removeDevice} statusFor={statusFor} onSave={saveSettings} busy={busy} /> : activeTab === 'Szenen' ? <RulesPage settings={settings} status={status} saveRules={saveRules} addRule={addRule} busy={busy} notice={notice} /> : activeTab === 'Mikrofone' ? <MicrophonesPage microphoneSystems={microphoneSystems} statusFor={statusFor} /> : activeTab === 'Kameras' ? <CamerasPage cameras={cameras} statusFor={statusFor} /> : activeTab === 'Videomischer' ? <VideoMixerPage switchers={switchers} statusFor={statusFor} /> : <Dashboard
				activeTab={activeTab} setActiveTab={setActiveTab} automatic={automatic} onToggleAutomation={toggleAutomation} rules={rules}
				cameras={cameras} microphoneSystems={microphoneSystems} switchers={switchers} statusFor={statusFor} onlineCameras={onlineCameras} onlineMxcw={onlineMxcw}
				onConnect={connectDevices} busy={busy} notice={notice}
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
		<div className="brand-mark"><span /></div><div className="eyebrow">PTZ MIC CONTROL</div><h1>Anmelden</h1><p>Gib die Zugangsdaten für diese Steuerzentrale ein.</p>
		<label>Benutzername<input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required /></label>
		<label>Passwort<input autoComplete="current-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
		{error && <div className="access-error">{error}</div>}
		<button className="button primary" disabled={busy}>{busy ? 'Prüft …' : 'Anmelden'}</button>
	</form></main>;
}


export default App;
