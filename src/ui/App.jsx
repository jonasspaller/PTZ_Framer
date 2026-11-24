import React, { useEffect, useRef, useState } from 'react';
import './settings.css';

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

  useEffect(() => {
    if (!['Szenen', 'Mikrofone', 'Videomischer'].includes(activeTab) || !window.ptzControl) return undefined;
    let mounted = true;
    const refreshActivity = () => window.ptzControl.getStatus().then((currentStatus) => {
      if (mounted) setStatus(currentStatus);
    }).catch(() => {});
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
    setSettings((current) => ({ ...current, overview: {
      cameraId: '', preset: 1, switcherId: '', inputNumber: 1, ...(current.overview || {}), [field]: value
    } }));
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
      port: camera ? 80 : switcher ? 9910 : 2202,
      ...(switcher ? { inputCount: 4 } : {})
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
    const rule = { id: makeId(), name: `Sprechstelle ${(settings.rules || []).length + 1}`, enabled: true,
      microphoneSystemId: microphoneSystem.id, seatNumber: 1, cameraId: camera.id, preset: 1,
      switcherId: settings.devices.find((device) => device.type === atemType)?.id || '', inputNumber: 1 };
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
      <header className="topbar"><div className="breadcrumb">Steuerzentrale <span>/</span> <b>{activeTab}</b></div><div className="top-actions"><span className="network"><i className={`dot ${onlineCameras || onlineMxcw ? 'green' : 'gray'}`} />{onlineCameras || onlineMxcw ? 'Geräte erreichbar' : 'Keine Verbindung'}</span><button className="avatar">JS</button></div></header>
      {activeTab === 'Einstellungen' ? <SettingsPage settings={settings} updateDevice={updateDevice} updateOverview={updateOverview} addDevice={addDevice} removeDevice={removeDevice} statusFor={statusFor} onSave={saveSettings} busy={busy} notice={notice} /> : activeTab === 'Szenen' ? <RulesPage settings={settings} status={status} saveRules={saveRules} addRule={addRule} busy={busy} notice={notice} /> : activeTab === 'Mikrofone' ? <MicrophonesPage microphoneSystems={microphoneSystems} statusFor={statusFor} /> : activeTab === 'Kameras' ? <CamerasPage cameras={cameras} statusFor={statusFor} /> : activeTab === 'Videomischer' ? <VideoMixerPage switchers={switchers} statusFor={statusFor} /> : <Dashboard
        activeTab={activeTab} setActiveTab={setActiveTab} automatic={automatic} onToggleAutomation={toggleAutomation} rules={rules}
        cameras={cameras} microphoneSystems={microphoneSystems} switchers={switchers} statusFor={statusFor} onlineCameras={onlineCameras} onlineMxcw={onlineMxcw}
        onConnect={connectDevices} busy={busy} notice={notice}
      />}
    </main>
  </div>;
}

function VideoMixerPage({ switchers, statusFor }) {
  const [busySwitcher, setBusySwitcher] = useState('');
  const [notices, setNotices] = useState({});
  const changeProgram = async (switcher, inputNumber) => {
    if (!window.ptzControl) return setNotices((current) => ({ ...current, [switcher.id]: 'ATEM-Steuerung ist nur in der Electron-App verfügbar.' }));
    setBusySwitcher(switcher.id);
    setNotices((current) => ({ ...current, [switcher.id]: '' }));
    try {
      await window.ptzControl.setAtemProgramInput(switcher.id, inputNumber);
      setNotices((current) => ({ ...current, [switcher.id]: `Eingang ${inputNumber} ist jetzt Program.` }));
    } catch (error) { setNotices((current) => ({ ...current, [switcher.id]: error.message })); }
    finally { setBusySwitcher(''); }
  };

  return <div className="page-wrap">
    <section className="welcome-row"><div><div className="eyebrow">BLACKMAGIC DESIGN · PROGRAM / PREVIEW</div><h1>Videomischer</h1><p>Wähle den Program-Eingang. Die Umrandung zeigt den aktuellen Program- und Preview-Status des ATEM.</p></div></section>
    {switchers.length ? <section className="atem-mixer-list">{switchers.map((switcher) => {
      const mixerStatus = statusFor(switcher);
      const inputCount = switcher.inputCount === 8 ? 8 : 4;
      const available = mixerStatus.state === 'connected';
      return <article className="atem-mixer-card" key={switcher.id}>
        <div className="atem-mixer-head"><div><div className="eyebrow">{mixerStatus.productIdentifier || 'BLACKMAGIC ATEM'} · {switcher.host || 'IP NICHT KONFIGURIERT'}</div><h2>{switcher.name}</h2></div><StatusPill state={mixerStatus.state} /></div>
        <div className="atem-input-legend"><span><i className="legend-program" /> Program / On Air</span><span><i className="legend-preview" /> Preview</span><small>{inputCount} konfigurierte Eingänge</small></div>
        <div className={`atem-input-grid inputs-${inputCount}`}>{Array.from({ length: inputCount }, (_, index) => {
          const inputNumber = index + 1;
          const program = mixerStatus.programInput === inputNumber;
          const preview = mixerStatus.previewInput === inputNumber;
          return <button key={inputNumber} className={`atem-input-button ${program ? 'program-on' : ''} ${preview ? 'preview-on' : ''}`}
            disabled={!available || Boolean(busySwitcher)} onClick={() => changeProgram(switcher, inputNumber)}>
            <b>{String(inputNumber).padStart(2, '0')}</b><span>Input {inputNumber}</span>
            {(program || preview) && <small>{program && preview ? 'PROGRAM · PREVIEW' : program ? 'ON AIR' : 'PREVIEW'}</small>}
          </button>;
        })}</div>
        {notices[switcher.id] && <div className="atem-mixer-notice">{notices[switcher.id]}</div>}
        {!available && <p className="atem-disconnected-hint">Verbinde den ATEM über die Geräteeinstellungen, um Eingänge umzuschalten.</p>}
      </article>;
    })}</section> : <section className="empty-list"><b>Noch kein ATEM-Mischer eingerichtet</b></section>}
  </div>;
}

function CamerasPage({ cameras, statusFor }) {
  return <div className="page-wrap">
    <section className="welcome-row"><div><div className="eyebrow">PANASONIC · AW-UE80</div><h1>Kamerasteuerung</h1><p>Kamerabewegung, Fokus und Presets direkt steuern.</p></div></section>
    {cameras.length ? <section className="camera-control-grid">{cameras.map((camera) => <CameraControlCard key={camera.id} camera={camera} status={statusFor(camera)} />)}</section>
      : <section className="empty-list"><b>Noch keine Kameras eingerichtet</b></section>}
  </div>;
}

function CameraControlCard({ camera, status }) {
  const [preset, setPreset] = useState('1');
  const [notice, setNotice] = useState('');
  const [noticeIsError, setNoticeIsError] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const activeStops = useRef(new Set());
  const available = ['reachable', 'connected'].includes(status.state);

  const send = async (action, value) => {
    if (!window.ptzControl) {
      setNoticeIsError(true);
      return setNotice('Kamerasteuerung ist nur in der Electron-App verfügbar.');
    }
    setBusyAction(action);
    try {
      const result = await window.ptzControl.controlCamera(camera.id, action, value);
      setNoticeIsError(false);
      setNotice(result.message);
    } catch (error) { setNoticeIsError(true); setNotice(error.message); }
    finally { setBusyAction(''); }
  };
  const startHold = (event, action, stopAction) => {
    event.preventDefault();
    if (!available) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    activeStops.current.add(stopAction);
    send(action);
  };
  const stopHold = (stopAction) => {
    if (!activeStops.current.has(stopAction)) return;
    activeStops.current.delete(stopAction);
    send(stopAction);
  };
  const stopAll = () => {
    if (!activeStops.current.size) return;
    activeStops.current.clear();
    send('stopAll');
  };
  useEffect(() => {
    window.addEventListener('blur', stopAll);
    return () => {
      window.removeEventListener('blur', stopAll);
      if (activeStops.current.size && window.ptzControl) window.ptzControl.controlCamera(camera.id, 'stopAll').catch(() => {});
      activeStops.current.clear();
    };
  }, [camera.id]);

  const holdButton = (label, action, stopAction, className = '') => <button className={`camera-control-button ${className}`} disabled={!available}
    onPointerDown={(event) => startHold(event, action, stopAction)} onPointerUp={() => stopHold(stopAction)}
    onPointerCancel={() => stopHold(stopAction)} onLostPointerCapture={() => stopHold(stopAction)} onContextMenu={(event) => event.preventDefault()}>{label}</button>;
  const runPresetAction = (action) => {
    const value = Number(preset);
    if (!Number.isSafeInteger(value) || value < 1 || value > 100) {
      setNoticeIsError(true);
      return setNotice('Presetnummer muss zwischen 1 und 100 liegen.');
    }
    send(action, value);
  };

  return <article className="camera-control-card">
    <div className="camera-control-head"><div><div className="eyebrow">AW-UE80 · {camera.host || 'IP NICHT KONFIGURIERT'}</div><h2>{camera.name}</h2></div><StatusPill state={status.state} /></div>
    <div className="camera-manual-controls">
      <section className="camera-control-group"><h3>Schwenken / Neigen</h3><div className="ptz-pad">
        <span />{holdButton('▲', 'tiltUp', 'stopTilt')}<span />
        {holdButton('◀', 'panLeft', 'stopPan')}<span className="ptz-center">PTZ</span>{holdButton('▶', 'panRight', 'stopPan')}
        <span />{holdButton('▼', 'tiltDown', 'stopTilt')}<span />
      </div></section>
      <section className="camera-control-group"><h3>Zoom</h3><div className="camera-control-pair">{holdButton('− Weitwinkel', 'zoomWide', 'stopZoom')}{holdButton('+ Tele', 'zoomTele', 'stopZoom')}</div>
        <h3 className="focus-heading">Fokus · nur im manuellen Modus</h3><div className="camera-control-pair">{holdButton('− Nah', 'focusNear', 'stopFocus')}{holdButton('+ Fern', 'focusFar', 'stopFocus')}</div>
      </section>
    </div>
    <div className="camera-af-row"><b>Autofokus</b><button disabled={!available || Boolean(busyAction)} onClick={() => send('autofocusOn')}>AF Ein</button><button disabled={!available || Boolean(busyAction)} onClick={() => send('autofocusOff')}>AF Aus</button></div>
    <div className="camera-preset-row"><label>Presetnummer<input type="number" min="1" max="100" value={preset} disabled={!available || Boolean(busyAction)} onChange={(event) => setPreset(event.target.value)} /></label><button disabled={!available || Boolean(busyAction)} onClick={() => runPresetAction('recallPreset')}>Abrufen</button><button disabled={!available || Boolean(busyAction)} onClick={() => runPresetAction('savePreset')}>Speichern</button></div>
    <div className={`camera-control-notice ${noticeIsError ? 'error' : ''}`}>{notice || (available ? 'Bereit zur Steuerung.' : 'Kamera ist nicht erreichbar. Bitte Verbindung prüfen.')}</div>
  </article>;
}

function MicrophonesPage({ microphoneSystems, statusFor }) {
  const [pendingSeat, setPendingSeat] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const activeSpeakers = microphoneSystems.flatMap((system) => (statusFor(system).activeSpeakers || [])
    .map((speaker) => ({ ...speaker, systemId: system.id, systemName: system.name })))
    .sort((a, b) => (a.activatedAt || 0) - (b.activatedAt || 0));
  const connectedSystems = microphoneSystems.filter((system) => statusFor(system).state === 'connected').length;
  const deactivate = async (speaker) => {
    const key = `${speaker.systemId}-${speaker.seatNumber}`;
    setPendingSeat(key);
    setActionNotice('');
    try {
      if (!window.ptzControl) throw new Error('Mikrofonsteuerung ist nur in der Electron-App verfügbar.');
      const result = await window.ptzControl.setMicrophoneStatus(speaker.systemId, speaker.seatNumber, false);
      setActionNotice(result.message);
    } catch (error) {
      setActionNotice(`Sprechstelle ${speaker.seatNumber} konnte nicht deaktiviert werden: ${error.message}`);
    } finally { setPendingSeat(''); }
  };

  return <div className="page-wrap">
    <section className="welcome-row"><div><div className="eyebrow">SHURE MXCW · {connectedSystems} SYSTEME VERBUNDEN</div><h1>Aktive Mikrofone</h1><p>Die Liste folgt der Aktivierungsreihenfolge und aktualisiert sich laufend.</p></div><span className="active-mic-count">{String(activeSpeakers.length).padStart(2, '0')} <small>AKTIV</small></span></section>
    {activeSpeakers.length ? <section className="active-mic-panel"><div className="active-mic-table-head"><span>REIHENFOLGE</span><span>SPRECHSTELLE</span><span>MXCW-SYSTEM</span><span>AKTION</span></div><div className="active-mic-list">{activeSpeakers.map((speaker, index) => {
      const key = `${speaker.systemId}-${speaker.seatNumber}`;
      return <article className="active-mic-row" key={key}>
      <span className="activation-rank">{String(index + 1).padStart(2, '0')}</span>
      <div className="active-mic-identity"><span className="speaker-seat">{speaker.seatNumber}</span><div><b>{speaker.name}</b><small>Sprechstelle {speaker.seatNumber}</small></div></div>
      <span className="active-mic-system">{speaker.systemName}</span>
      <button className="mic-deactivate-button" disabled={Boolean(pendingSeat)} onClick={() => deactivate(speaker)}>{pendingSeat === key ? 'Schaltet aus …' : 'Deaktivieren'}</button>
    </article>;
    })}</div></section> : <section className="microphone-empty"><div className="mic-orbit"><span>⌁</span></div><b>{connectedSystems ? 'Keine aktive Sprechstelle - zeige Totale' : 'Warte auf Verbindung'}</b><p>{microphoneSystems.length ? 'Aktive Mikrofone werden hier nach ihrer Aktivierung aufgeführt.' : 'Füge zuerst ein Shure MXCW-System in den Geräteeinstellungen hinzu.'}</p></section>}
    {actionNotice && <div className={`mic-action-notice ${actionNotice.includes('konnte nicht') ? 'error' : ''}`}>{actionNotice}</div>}
  </div>;
}

function RulesPage({ settings, status, saveRules, addRule, busy, notice }) {
  const rules = settings.rules || [];
  const [draftRules, setDraftRules] = useState(rules);
  const [debounceDraft, setDebounceDraft] = useState(String(settings.debounceMs ?? 1500));
  const [atemDelayDraft, setAtemDelayDraft] = useState(String(settings.atemDelayMs ?? 2000));
  useEffect(() => {
    setDraftRules(rules);
    setDebounceDraft(String(settings.debounceMs ?? 1500));
    setAtemDelayDraft(String(settings.atemDelayMs ?? 2000));
  }, [settings.rules, settings.debounceMs, settings.atemDelayMs]);
  const devices = settings.devices || [];
  const cameras = devices.filter((device) => device.type === cameraType);
  const microphones = devices.filter((device) => device.type === mxcwType);
  const switchers = devices.filter((device) => device.type === atemType);
  const update = (id, field, value) => setDraftRules((current) => current.map((rule) => rule.id === id ? { ...rule, [field]: value } : rule));
  const saveDrafts = () => {
    const delay = Number(debounceDraft);
    const atemDelay = Number(atemDelayDraft);
    if (!Number.isSafeInteger(delay) || delay < 0 || delay > 10000
      || !Number.isSafeInteger(atemDelay) || atemDelay < 0 || atemDelay > 10000) return;
    const valid = draftRules.every((rule) => Number.isSafeInteger(Number(rule.seatNumber)) && Number(rule.seatNumber) > 0
      && Number.isSafeInteger(Number(rule.preset)) && Number(rule.preset) > 0
      && (!rule.switcherId || (Number.isSafeInteger(Number(rule.inputNumber)) && Number(rule.inputNumber) > 0)));
    if (!valid) return;
    saveRules(draftRules.map((rule) => ({ ...rule, name: `Sprechstelle ${Number(rule.seatNumber)}`, seatNumber: Number(rule.seatNumber), preset: Number(rule.preset), inputNumber: Number(rule.inputNumber) || 1 })), delay, atemDelay);
  };
  return <div className="page-wrap">
    <section className="welcome-row"><div><div className="eyebrow">AUTOMATISIERUNG · {rules.length} REGELN</div><h1>Szenenregeln</h1><p>Die jüngste aktive Sprechstelle bestimmt das Preset. Beim Ausschalten wird zur vorherigen aktiven Sprechstelle zurückgekehrt.</p></div><button className="button primary" disabled={busy || !microphones.length || !cameras.length} onClick={addRule}>＋ Regel hinzufügen</button></section>
    <section className="debounce-setting"><div><b>Globale Entprellzeit</b><p>Eine Aktivierung muss so lange bestehen bleiben, bevor ein Kamerapreset gesendet wird. Wird das Mikrofon vorher ausgeschaltet, entfällt der Wechsel.</p></div><label><span>Verzögerung</span><div className="delay-input"><input type="number" min="0" max="10000" step="100" value={debounceDraft} onChange={(event) => setDebounceDraft(event.target.value)} /><small>ms</small></div></label></section>
    <section className="debounce-setting"><div><b>ATEM-Wechselverzögerung</b><p>Nach dem Kamerapreset wird vor dem Umschalten des ATEM-Program-Eingangs gewartet, damit der Kamera-Freeze-Frame nicht zusammen mit dem Bildschnitt erscheint.</p></div><label><span>Verzögerung</span><div className="delay-input"><input type="number" min="0" max="10000" step="100" value={atemDelayDraft} onChange={(event) => setAtemDelayDraft(event.target.value)} /><small>ms</small></div></label></section>
    <section className="automation-note"><b>Kamerazugang</b><span>Für Kameras mit aktivierter Anmeldung müssen Benutzername und Passwort in den Geräteeinstellungen hinterlegt sein. AW-UE80 Presets 1 bis 100 werden beim Aktivieren der Regel abgerufen.</span></section>
    {draftRules.length ? <div className="rule-list">{draftRules.map((rule) => {
      const activity = status.ruleActivity?.[rule.id];
      const progress = activity?.phase === 'pending' && activity.delayMs > 0
        ? Math.min(100, Math.max(0, ((Date.now() - activity.startedAt) / activity.delayMs) * 100)) : 0;
      const activityClass = activity?.phase === 'pending' ? 'activity-pending'
        : activity?.phase === 'firing' ? 'activity-firing'
        : activity?.phase === 'applied' ? 'activity-applied' : activity?.phase === 'failed' ? 'activity-failed' : '';
      const activityTitle = activity?.phase === 'pending' ? 'Entprellzeit läuft'
        : activity?.phase === 'firing' ? 'Regel wird ausgeführt'
          : activity?.phase === 'applied' ? 'Regel wurde ausgeführt'
            : activity?.phase === 'failed' ? 'Regelausführung fehlgeschlagen' : '';
      return <section className={`rule-card ${activityClass}`} style={{ '--rule-progress': `${progress}%` }} title={activityTitle} key={rule.id}>
      <div className="rule-fields">
        <div className="rule-title"><small>REGEL</small><h2>Sprechstelle {Number(rule.seatNumber) > 0 ? rule.seatNumber : '…'}</h2></div>
        <label>MXCW-System<select value={rule.microphoneSystemId} onChange={(event) => update(rule.id, 'microphoneSystemId', event.target.value)}>{microphones.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
        <label>Sprechstelle Nr.<input type="number" min="1" value={rule.seatNumber} onChange={(event) => update(rule.id, 'seatNumber', event.target.value)} /></label>
        <label>Kamera<select value={rule.cameraId} onChange={(event) => update(rule.id, 'cameraId', event.target.value)}>{cameras.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
        <label>Preset<input type="number" min="1" max="100" value={rule.preset} onChange={(event) => update(rule.id, 'preset', event.target.value)} /></label>
        <label>ATEM-Mischer<select value={rule.switcherId || ''} onChange={(event) => update(rule.id, 'switcherId', event.target.value)}><option value="">Keine Umschaltung</option>{switchers.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
        <label>ATEM-Eingang<input type="number" min="1" value={rule.inputNumber ?? ''} disabled={!rule.switcherId} onChange={(event) => update(rule.id, 'inputNumber', event.target.value)} /></label>
        <label className="rule-enabled"><span>Status</span><span className="rule-enabled-choice"><input type="checkbox" checked={rule.enabled} disabled={busy} onChange={(event) => update(rule.id, 'enabled', event.target.checked)} /> Aktiv</span></label>
        <button className="remove-device rule-remove" disabled={busy} onClick={() => setDraftRules((current) => current.filter((item) => item.id !== rule.id))}>Entfernen</button>
      </div>
    </section>;
    })}</div> : <section className="empty-list"><b>Noch keine Szenenregeln angelegt</b><button disabled={!microphones.length || !cameras.length} onClick={addRule}>Erste Regel erstellen →</button></section>}
    <footer className="notice"><span>ⓘ</span>{notice}<button disabled={busy || !Number.isSafeInteger(Number(debounceDraft)) || Number(debounceDraft) < 0 || Number(debounceDraft) > 10000 || !Number.isSafeInteger(Number(atemDelayDraft)) || Number(atemDelayDraft) < 0 || Number(atemDelayDraft) > 10000 || !draftRules.every((rule) => Number.isSafeInteger(Number(rule.seatNumber)) && Number(rule.seatNumber) > 0 && Number.isSafeInteger(Number(rule.preset)) && Number(rule.preset) > 0 && (!rule.switcherId || (Number.isSafeInteger(Number(rule.inputNumber)) && Number(rule.inputNumber) > 0)))} onClick={saveDrafts}>Regeln speichern →</button></footer>
  </div>;
}

function SettingsPage({ settings, updateDevice, updateOverview, addDevice, removeDevice, statusFor, onSave, busy, notice }) {
  const cameras = settings.devices.filter((device) => device.type === cameraType);
  const switchers = settings.devices.filter((device) => device.type === atemType);
  const overview = settings.overview || {};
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
          {switcher && <label>Modell / Program-Eingänge<select value={device.inputCount || 4} onChange={(event) => updateDevice(device.id, 'inputCount', Number(event.target.value))}><option value={4}>4 Eingänge</option><option value={8}>8 Eingänge</option></select></label>}
          {camera && <><label>Kamera-Benutzername<input autoComplete="username" value={device.username || ''} onChange={(event) => updateDevice(device.id, 'username', event.target.value)} /></label><label>Kamera-Passwort<input type="password" autoComplete="new-password" value={device.password || ''} onChange={(event) => updateDevice(device.id, 'password', event.target.value)} /></label></>}
          <p className="field-help">{camera ? 'Der Verbindungstest prüft, ob der TCP-Port der Kamera erreichbar ist.' : switcher ? 'ATEM-Verbindung über UDP. Die Eingangsanzahl steuert die Buttons auf der Videomischer-Seite.' : 'MXCW nutzt TCP mit ASCII-Steuerstrings. Aktive Sprechstellen und Statusänderungen werden live erfasst.'}</p>
        </section>;
      })}
      <section className="settings-card overview-settings-card"><div className="eyebrow">AUTOMATISIERUNG</div><h2>Overview Kamera</h2><p className="field-help">Wird aktiviert, wenn keine Sprechstelle mehr aktiv ist. Die globale Entprellzeit gilt auch für die Rückkehr zur Übersicht.</p>
        <label>Kamera<select value={overview.cameraId || ''} onChange={(event) => updateOverview('cameraId', event.target.value)}><option value="">Keine Übersicht festgelegt</option>{cameras.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
        <label>Preset<input type="number" min="1" max="100" value={overview.preset ?? 1} disabled={!overview.cameraId} onChange={(event) => updateOverview('preset', event.target.value)} /></label>
        <label>ATEM-Mischer<select value={overview.switcherId || ''} onChange={(event) => updateOverview('switcherId', event.target.value)}><option value="">Keine ATEM-Umschaltung</option>{switchers.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
        <label>ATEM-Program-Eingang<input type="number" min="1" value={overview.inputNumber ?? 1} disabled={!overview.switcherId} onChange={(event) => updateOverview('inputNumber', event.target.value)} /></label>
      </section>
      <section className="settings-card add-device-card"><div className="eyebrow">GERÄTE ERWEITERN</div><h2>Gerät hinzufügen</h2><p className="field-help">Füge Kameras, MXCW-Systeme und ATEM-Mischer hinzu.</p><div className="add-device-actions"><button className="button secondary" disabled={busy} onClick={() => addDevice(cameraType)}>＋ Panasonic AW-UE80</button><button className="button secondary" disabled={busy} onClick={() => addDevice(mxcwType)}>＋ Shure MXCW</button><button className="button secondary" disabled={busy} onClick={() => addDevice(atemType)}>＋ Blackmagic ATEM</button></div></section>
    </div>
    <footer className="notice"><span>ⓘ</span>{notice}<button onClick={onSave}>Speichern →</button></footer>
  </div>;
}

function Dashboard({ activeTab, setActiveTab, automatic, onToggleAutomation, rules, cameras, microphoneSystems, switchers, statusFor, onlineCameras, onlineMxcw, onConnect, busy, notice }) {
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
      <article className="panel automation-panel"><div className="panel-head"><div><div className="eyebrow">KAMERAFÜHRUNG</div><h2>Automatische Steuerung</h2></div><button className={`toggle ${automatic ? 'on' : ''}`} onClick={onToggleAutomation} aria-label="Automatik umschalten"><i /></button></div><div className="automation-graphic"><div className="flow-node mic-node"><span>⌁</span><small>MIKROFON</small></div><div className="flow-line"><i /></div><div className="flow-rule"><span>✦</span><small>REGEL</small></div><div className="flow-line"><i /></div><div className="flow-node cam-node"><span>◎</span><small>KAMERA</small></div></div><div className="rule-summary"><span><b>{rules.filter((rule) => rule.enabled).length} aktive Regeln</b><small>{rules.length ? 'Bei Sprechstellen-Aktivierung' : 'Noch keine Regeln eingerichtet'}</small></span><button onClick={() => setActiveTab('Szenen')}>Regeln bearbeiten <span>→</span></button></div></article>
    </section>
    <footer className="notice"><span>ⓘ</span>{notice}<button onClick={() => setActiveTab('Einstellungen')}>Einrichtung öffnen →</button></footer>
  </div>;
}

export default App;
