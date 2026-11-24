import React, { useEffect, useRef, useState } from 'react';
import { StatusPill } from './common.jsx';

export default function CamerasPage({ cameras, statusFor }) {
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

