import React, { useEffect, useState } from 'react';
import './settings.css';

const defaultSettings = {
  schemaVersion: 2,
  devices: [
    { id: 'camera-1', type: 'panasonic-aw-ue80', name: 'Kamera 1', host: '192.168.1.81', port: 80 },
    { id: 'camera-2', type: 'panasonic-aw-ue80', name: 'Kamera 2', host: '192.168.1.82', port: 80 },
    { id: 'mxcw-1', type: 'shure-mxcw', name: 'Shure MXCW', host: '', port: 2202 },
    { id: 'atem-1', type: 'blackmagic-atem', name: 'Blackmagic ATEM', host: '', port: 9910 }
  ]
};

const emptyStatus = { devices: defaultSettings.devices.map((device) => ({ ...device, state: 'disconnected' })) };
const cameraType = 'panasonic-aw-ue80';
const mxcwType = 'shure-mxcw';
const atemType = 'blackmagic-atem';

function statusLabel(state) {
  return ({ reachable: 'Erreichbar', connected: 'Verbunden', connecting: 'Verbindet …', error: 'Fehler' })[state] || 'Offline';
}

function StatusPill({ state }) {
  return <span className={`status-pill ${['reachable', 'connected'].includes(state) ? 'active' : 'muted'}`}><i className={`dot ${['reachable', 'connected'].includes(state) ? 'green' : 'gray'}`} />{statusLabel(state)}</span>;
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `device-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function App() {
  const [activeTab, setActiveTab] = useState('Übersicht');
  const [automatic, setAutomatic] = useState(false);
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
      window.ptzControl.getStatus().then(setStatus).catch(() => {});
    }, 2000);
    return () => clearInterval(refreshTimer);
  }, []);

  const updateDevice = (id, field, value) => {
    setSettings((current) => ({
      ...current,
      devices: current.devices.map((device) => device.id === id ? { ...device, [field]: value } : device)
    }));
  };

  const persistStructureChange = async (nextSettings, successMessage) => {
    setSettings(nextSettings);
    if (!window.ptzControl) {
      setNotice('Gerät geändert. Zum dauerhaften Speichern bitte die Electron-App verwenden.');
      return;
    }
    setBusy(true);
    try {
      await window.ptzControl.saveSettings(nextSettings);
      setNotice(successMessage);
    } catch (error) {
      setNotice(`Änderung konnte nicht gespeichert werden: ${error.message}`);
    } finally {
      setBusy(false);
    }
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
      port: camera ? 80 : switcher ? 9910 : 2202
    };
    const nextSettings = { ...settings, devices: [...settings.devices, device] };
    persistStructureChange(nextSettings, `${device.name} hinzugefügt und gespeichert. Bitte IP-Adresse eintragen.`);
  };

  const removeDevice = (id) => {
    const device = settings.devices.find((item) => item.id === id);
    const nextSettings = { ...settings, devices: settings.devices.filter((item) => item.id !== id) };
    persistStructureChange(nextSettings, `${device?.name || 'Gerät'} entfernt und gespeichert.`);
  };

  const saveSettings = async () => {
    if (!window.ptzControl) return setNotice('Speichern ist nur in der Electron-App verfügbar.');
    setBusy(true);
    try {
      const saved = await window.ptzControl.saveSettings(settings);
      setSettings(saved);
      setNotice('Geräteeinstellungen lokal gespeichert.');
    } catch (error) {
      setNotice(`Speichern fehlgeschlagen: ${error.message}`);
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
      <nav>{['Übersicht', 'Kameras', 'Mikrofone', 'Szenen', 'Einstellungen'].map((item, index) => <button key={item} className={`nav-item ${activeTab === item ? 'selected' : ''}`} onClick={() => setActiveTab(item)}><span className="nav-icon">{['◫', '◎', '⌁', '▦', '⚙'][index]}</span>{item}{item === 'Kameras' && <em>{cameras.length}</em>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="connection-label"><i className={`dot ${onlineCameras || onlineMxcw ? 'green' : 'gray'}`} />{onlineCameras || onlineMxcw ? 'Geräte erreichbar' : 'System offline'}</div><div className="version">PTZ MIC CONTROL <span>v0.1.0</span></div></div>
    </aside>
    <main className="main-content">
      <header className="topbar"><div className="breadcrumb">Steuerzentrale <span>/</span> <b>{activeTab}</b></div><div className="top-actions"><span className="network"><i className={`dot ${onlineCameras || onlineMxcw ? 'green' : 'gray'}`} />{onlineCameras || onlineMxcw ? 'Geräte erreichbar' : 'Keine Verbindung'}</span><button className="avatar">JS</button></div></header>
      {activeTab === 'Einstellungen' ? <SettingsPage settings={settings} updateDevice={updateDevice} addDevice={addDevice} removeDevice={removeDevice} statusFor={statusFor} onSave={saveSettings} busy={busy} notice={notice} /> : <Dashboard
        activeTab={activeTab} setActiveTab={setActiveTab} automatic={automatic} setAutomatic={setAutomatic}
        cameras={cameras} microphoneSystems={microphoneSystems} switchers={switchers} statusFor={statusFor} onlineCameras={onlineCameras} onlineMxcw={onlineMxcw}
        onConnect={connectDevices} busy={busy} notice={notice}
      />}
    </main>
  </div>;
}

function SettingsPage({ settings, updateDevice, addDevice, removeDevice, statusFor, onSave, busy, notice }) {
  return <div className="page-wrap">
    <section className="welcome-row"><div><div className="eyebrow">VERBINDUNGEN · {settings.devices.length} GERÄTE</div><h1>Geräte einrichten</h1><p>Geräte hinzufügen, Adressen pflegen und Verbindungseinstellungen speichern.</p></div><button className="button primary" disabled={busy} onClick={onSave}>{busy ? 'Speichert …' : 'Einstellungen speichern'}</button></section>
    <div className="settings-grid">
      {settings.devices.map((device) => {
        const camera = device.type === cameraType;
        const switcher = device.type === atemType;
        return <section className="settings-card" key={device.id}>
          <div className="panel-head"><div><div className="eyebrow">{camera ? 'PANASONIC · AW-UE80' : switcher ? 'BLACKMAGIC · ATEM' : 'SHURE · MXCW'}</div><h2>{device.name}</h2></div><div className="settings-card-actions"><StatusPill state={statusFor(device).state} /><button className="remove-device" disabled={busy} title={`${device.name} entfernen`} onClick={() => removeDevice(device.id)}>Entfernen</button></div></div>
          <label>Gerätename<input value={device.name} maxLength="80" onChange={(event) => updateDevice(device.id, 'name', event.target.value)} /></label>
          <label>IP-Adresse oder Hostname<input value={device.host} maxLength="255" placeholder="z. B. 192.168.1.81" onChange={(event) => updateDevice(device.id, 'host', event.target.value)} /></label>
          <label>Steuerport<input type="number" min="1" max="65535" value={device.port} onChange={(event) => updateDevice(device.id, 'port', event.target.value)} /></label>
          <p className="field-help">{camera ? 'Der Verbindungstest prüft, ob der TCP-Port der Kamera erreichbar ist.' : switcher ? 'Verbindung zum ATEM über das native UDP-Protokoll. Standardport: 9910.' : 'MXCW nutzt TCP mit ASCII-Steuerstrings. Aktive Sprechstellen und Statusänderungen werden live erfasst.'}</p>
        </section>;
      })}
      <section className="settings-card add-device-card"><div className="eyebrow">GERÄTE ERWEITERN</div><h2>Gerät hinzufügen</h2><p className="field-help">Füge Kameras, MXCW-Systeme und ATEM-Mischer hinzu.</p><div className="add-device-actions"><button className="button secondary" disabled={busy} onClick={() => addDevice(cameraType)}>＋ Panasonic AW-UE80</button><button className="button secondary" disabled={busy} onClick={() => addDevice(mxcwType)}>＋ Shure MXCW</button><button className="button secondary" disabled={busy} onClick={() => addDevice(atemType)}>＋ Blackmagic ATEM</button></div></section>
    </div>
    <footer className="notice"><span>ⓘ</span>{notice}<button onClick={onSave}>Speichern →</button></footer>
  </div>;
}

function Dashboard({ activeTab, setActiveTab, automatic, setAutomatic, cameras, microphoneSystems, switchers, statusFor, onlineCameras, onlineMxcw, onConnect, busy, notice }) {
  const mxcw = microphoneSystems[0];
  const mxcwStatus = mxcw ? statusFor(mxcw) : null;
  const activeSpeakers = microphoneSystems.flatMap((system) => (statusFor(system).activeSpeakers || []).map((speaker) => ({ ...speaker, systemId: system.id, systemName: system.name })))
    .sort((a, b) => a.activatedAt - b.activatedAt);
  return <div className="page-wrap">
    <section className="welcome-row"><div><div className="eyebrow">GERÄTEVERWALTUNG <span className="live-indicator"><i /> {onlineCameras || onlineMxcw ? 'VERBINDUNG GEPRÜFT' : 'BEREIT ZUR EINRICHTUNG'}</span></div><h1>{activeTab === 'Übersicht' ? 'Deine Steuerzentrale' : activeTab}</h1><p>Kameras, Shure MXCW und Verbindungsstatus verwalten.</p></div><div className="welcome-actions"><button className="button secondary" onClick={() => setActiveTab('Einstellungen')}>Geräte einrichten</button><button className="button primary" disabled={busy} onClick={onConnect}><span className="button-icon">↗</span>{busy ? 'Prüft …' : 'Verbindung testen'}</button></div></section>
    <section className="stats-grid">
      <article className="stat-card"><div className="stat-head">KAMERAS <span className="stat-icon blue">◎</span></div><div className="stat-value">{onlineCameras} <small>/ {cameras.length}</small></div><div className="stat-caption"><span className="status-pill muted">{onlineCameras ? 'Erreichbar' : 'Offline'}</span><span>Panasonic AW-UE80</span></div></article>
      <article className="stat-card"><div className="stat-head">SHURE MXCW <span className="stat-icon green">⌁</span></div><div className="stat-value">{onlineMxcw} <small>/ {microphoneSystems.length}</small></div><div className="stat-caption"><span className="status-pill muted">TCP 2202</span><span>Steuerverbindungen</span></div></article>
      <article className="stat-card"><div className="stat-head">AUTOMATIK <span className="stat-icon amber">⏵</span></div><div className="stat-value word">{automatic ? 'Aktiv' : 'Pausiert'}</div><div className="stat-caption"><span className="status-pill muted">{automatic ? 'Läuft' : 'Manuell'}</span><span>Regeln noch nicht eingerichtet</span></div></article>
    </section>
    <section className="section-heading"><div><div className="eyebrow">TCP-ERREICHBARKEIT</div><h2>Deine Kameras <span className="count">{String(cameras.length).padStart(2, '0')}</span></h2></div><button className="text-button" onClick={() => setActiveTab('Einstellungen')}>Geräte bearbeiten <span>→</span></button></section>
    {cameras.length ? <section className="camera-grid">{cameras.map((camera, index) => {
      const cameraStatus = statusFor(camera);
      return <article className="camera-card" key={camera.id}><div className="camera-visual"><div className="visual-grid" /><div className="camera-silhouette"><div className="lens" /><div className="body" /><div className="mount" /></div><span className="visual-label">{cameraStatus.state === 'reachable' ? 'IP-PORT ERREICHBAR' : 'KEIN VIDEOSIGNAL'}</span><span className="camera-tag">CAM {String(index + 1).padStart(2, '0')}</span></div><div className="camera-details"><div className="camera-title"><div><h3>{camera.name}</h3><p>Panasonic AW-UE80</p></div><StatusPill state={cameraStatus.state} /></div><div className="camera-meta"><span><small>IP-ADRESSE</small><b>{camera.host || 'Nicht konfiguriert'}</b></span><span><small>STEUERPORT</small><b>TCP {camera.port}</b></span></div><div className="camera-footer"><span><i className={`dot ${cameraStatus.state === 'reachable' ? 'green' : 'gray'}`} /> {cameraStatus.error || statusLabel(cameraStatus.state)}</span><button onClick={() => setActiveTab('Einstellungen')}>Konfigurieren <span>→</span></button></div></div></article>;
    })}</section> : <section className="empty-list"><b>Noch keine Kameras eingerichtet</b><button onClick={() => setActiveTab('Einstellungen')}>Kamera hinzufügen →</button></section>}
    <section className="section-heading switcher-heading"><div><div className="eyebrow">BLACKMAGIC DESIGN</div><h2>ATEM-Mischer <span className="count">{String(switchers.length).padStart(2, '0')}</span></h2></div><button className="text-button" onClick={() => setActiveTab('Einstellungen')}>Mischer bearbeiten <span>→</span></button></section>
    {switchers.length ? <section className="switcher-grid">{switchers.map((device) => {
      const deviceStatus = statusFor(device);
      return <article className="switcher-card" key={device.id}><div className="switcher-icon">▣</div><div className="switcher-info"><strong>{device.name}</strong><small>{device.host || 'IP-Adresse nicht konfiguriert'} · UDP {device.port}</small><span>{deviceStatus.error || statusLabel(deviceStatus.state)}</span></div><StatusPill state={deviceStatus.state} /></article>;
    })}</section> : <section className="empty-list"><b>Noch kein ATEM-Mischer eingerichtet</b><button onClick={() => setActiveTab('Einstellungen')}>ATEM hinzufügen →</button></section>}
    <section className="bottom-grid"><article className="panel speaker-panel"><div className="panel-head"><div><div className="eyebrow">SHURE MXCW</div><h2>Mikrofon-Aktivität</h2></div>{mxcwStatus ? <StatusPill state={mxcwStatus.state} /> : <span className="status-pill muted">Nicht eingerichtet</span>}</div><div className={activeSpeakers.length ? 'speaker-activity-list' : 'empty-state'}>{activeSpeakers.length ? activeSpeakers.map((speaker, index) => { const isLatestKnown = speaker.activatedAt > 0 && index === activeSpeakers.length - 1; return <div className={`speaker-activity-row ${isLatestKnown ? 'current' : ''}`} key={`${speaker.systemId}-${speaker.seatNumber}`}><span className="speaker-seat">{speaker.seatNumber}</span><span className="speaker-identity"><b>{speaker.name}</b><small>{speaker.systemName}</small></span>{isLatestKnown && <em>LETZTER AKTIVER</em>}</div>; }) : <><div className="mic-orbit"><span>⌁</span></div><b>{mxcwStatus?.state === 'connected' ? 'Keine aktive Sprechstelle' : 'Warte auf Verbindung'}</b><p>{microphoneSystems.length > 1 ? `${microphoneSystems.length} MXCW-Systeme eingerichtet.` : mxcw ? 'Aktive Sprechstellen erscheinen hier.' : 'Füge in den Geräteeinstellungen ein MXCW-System hinzu.'}</p></>}</div><div className="panel-foot"><span>{mxcw?.host || 'MXCW nicht eingerichtet'}</span><b>TCP&nbsp; {mxcw?.port || 2202}</b></div></article>
      <article className="panel automation-panel"><div className="panel-head"><div><div className="eyebrow">KAMERAFÜHRUNG</div><h2>Automatische Steuerung</h2></div><button className={`toggle ${automatic ? 'on' : ''}`} onClick={() => setAutomatic(!automatic)} aria-label="Automatik umschalten"><i /></button></div><div className="automation-graphic"><div className="flow-node mic-node"><span>⌁</span><small>MIKROFON</small></div><div className="flow-line"><i /></div><div className="flow-rule"><span>✦</span><small>REGEL</small></div><div className="flow-line"><i /></div><div className="flow-node cam-node"><span>◎</span><small>KAMERA</small></div></div><div className="rule-summary"><span><b>Aktive Sprecherregel</b><small>Wird nach der Protokollintegration eingerichtet</small></span><button disabled>Demnächst</button></div></article>
    </section>
    <footer className="notice"><span>ⓘ</span>{notice}<button onClick={() => setActiveTab('Einstellungen')}>Einrichtung öffnen →</button></footer>
  </div>;
}

export default App;
