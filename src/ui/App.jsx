import React, { useEffect, useState } from 'react';
import './settings.css';
import VideoMixerPage from './pages/video-mixer.jsx';
import Dashboard from './pages/dashboard.jsx';
import CamerasPage from './pages/cameras.jsx';
import MicrophonesPage from './pages/microphones.jsx';
import RulesPage from './pages/scenes.jsx';
import SettingsPage from './pages/settings.jsx';
import { cameraType, mxcwType, atemType } from './pages/common.jsx';

const defaultSettings = {
	schemaVersion: 2,
	devices: [
		{ id: 'camera-1', type: 'panasonic-aw-ue80', name: 'Kamera 1', host: '192.168.1.81', port: 80 },
		{ id: 'camera-2', type: 'panasonic-aw-ue80', name: 'Kamera 2', host: '192.168.1.82', port: 80 },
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

	useEffect(() => {
		if (!window.ptzControl) return;
		Promise.all([window.ptzControl.getSettings(), window.ptzControl.getStatus()])
			.then(([savedSettings, currentStatus]) => {
				setSettings(savedSettings);
				setStatus(currentStatus);
			})
			.catch((error) => setNotice(`Einstellungen konnten nicht geladen werden: ${error.message}`));
		const refreshTimer = setInterval(() => {
			window.ptzControl.getStatus().then(setStatus).catch(() => { });
		}, 2000);
		return () => clearInterval(refreshTimer);
	}, []);

	useEffect(() => {
		if (!['Szenen', 'Mikrofone', 'Videomischer'].includes(activeTab) || !window.ptzControl) return undefined;
		let mounted = true;
		const refreshActivity = () => window.ptzControl.getStatus().then((currentStatus) => {
			if (mounted) setStatus(currentStatus);
		}).catch(() => { });
		refreshActivity();
		const activityTimer = setInterval(refreshActivity, activeTab === 'Szenen' ? 100 : 250);
		return () => { mounted = false; clearInterval(activityTimer); };
	}, [activeTab]);

	const updateDevice = (id, field, value) => {
		setSettings((current) => ({
			...current,
			devices: current.devices.map((device) => device.id === id ? { ...device, [field]: value } : device)
		}));
	};

	const updateOverview = (field, value) => {
		setSettings((current) => ({
			...current, overview: {
				cameraId: '', preset: 1, switcherId: '', inputNumber: 1, ...(current.overview || {}), [field]: value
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
			...(switcher ? { inputCount: 4 } : {})
		};
		setSettings((current) => ({ ...current, devices: [...current.devices, device] }));
	};

	const removeDevice = (id) => {
		setSettings((current) => ({ ...current, devices: current.devices.filter((item) => item.id !== id) }));
	};

	const saveSettings = async () => {
		if (!window.ptzControl) {
			setNotice('Speichern ist nur in der Electron-App verfügbar.');
			return false;
		}
		setBusy(true);
		try {
			const nextSettings = {
				...settings,
				debounceMs: Number(settings.debounceMs ?? 1500),
				atemDelayMs: Number(settings.atemDelayMs ?? 2000)
			};
			const saved = await window.ptzControl.saveSettings(nextSettings);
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
		if (!window.ptzControl) return setNotice('Verbindungstest ist nur in der Electron-App verfügbar.');
		setBusy(true);
		try {
			await window.ptzControl.saveSettings(settings);
			const result = await window.ptzControl.connect();
			setStatus(result.status);
			setNotice(result.devices.map((device) => `${device.name}: ${device.message}`).join(' · ') || 'Keine Geräte konfiguriert.');
		} catch (error) {
			setNotice(`Verbindungstest fehlgeschlagen: ${error.message}`);
		} finally {
			setBusy(false);
		}
	};

	const saveRules = async (rules, debounceMs = settings.debounceMs, atemDelayMs = settings.atemDelayMs) => {
		const nextSettings = { ...settings, rules, debounceMs: Number(debounceMs), atemDelayMs: Number(atemDelayMs) };
		setSettings(nextSettings);
		if (!window.ptzControl) return setNotice('Regeln können nur in der Electron-App gespeichert werden.');
		setBusy(true);
		try {
			const saved = await window.ptzControl.saveSettings(nextSettings);
			setSettings(saved);
			setNotice('Regeln und Verzögerungen gespeichert.');
		} catch (error) {
			setNotice(`Regeln konnten nicht gespeichert werden: ${error.message}`);
		} finally { setBusy(false); }
	};
	const rules = settings.rules || [];
	const automatic = rules.some((rule) => rule.enabled);
	const toggleAutomation = () => saveRules(rules.map((rule) => ({ ...rule, enabled: !automatic })));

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
			microphoneSystemId: microphoneSystem.id, seatNumber: 1, cameraId: camera.id, preset: 1,
			switcherId: settings.devices.find((device) => device.type === atemType)?.id || '', inputNumber: 1
		};
		saveRules([...(settings.rules || []), rule]);
	};

	const statusFor = (device) => status.devices.find((item) => item.id === device.id) || { ...device, state: 'disconnected' };
	const cameras = settings.devices.filter((device) => device.type === cameraType);
	const microphoneSystems = settings.devices.filter((device) => device.type === mxcwType);
	const switchers = settings.devices.filter((device) => device.type === atemType);
	const onlineCameras = cameras.filter((device) => ['reachable', 'connected'].includes(statusFor(device).state)).length;
	const onlineMxcw = microphoneSystems.filter((device) => statusFor(device).state === 'connected').length;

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


export default App;
