import React, { useEffect, useRef, useState } from 'react';
import { StatusPill } from './common.jsx';
import { ptzControl } from '../api.js';

export default function CamerasPage({ cameras, statusFor }) {
  return <div className="page-wrap">
    <section className="welcome-row"><div><div className="eyebrow">PANASONIC · PTZ</div><h1>Kamerasteuerung</h1><p>Kamerabewegung, Fokus und Presets direkt steuern.</p></div></section>
    {cameras.length > 0 && <p className="camera-ndi-attribution">NDI® is a registered trademark of Vizrt NDI AB · <a href="https://ndi.video" target="_blank" rel="noreferrer">ndi.video</a></p>}
    {cameras.length ? <section className="camera-control-grid">{cameras.map((camera) => <CameraControlCard key={camera.id} camera={camera} status={statusFor(camera)} />)}</section>
      : <section className="empty-list"><b>Noch keine Kameras eingerichtet</b></section>}
  </div>;
}

function NdiPreview({ camera }) {
  const [attempt, setAttempt] = useState(0);
  const [image, setImage] = useState('');
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let url = '';
    setFailed(false);
    setMessage('NDI wird geprüft…');
    const run = async () => {
      const status = await ptzControl.getCameraNdiStatus(camera.id);
      if (cancelled) return;
      if (status.supported === false || status.active === false) throw new Error(status.reason);
      setMessage('NDI-Quelle wird gesucht…');
      let after = 0;
      while (!cancelled) {
        if (document.hidden) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        const frame = await ptzControl.getCameraNdiFrame(camera.id, after);
        if (cancelled || !frame) continue;
        after = frame.seq;
        const previous = url;
        url = URL.createObjectURL(new Blob([frame.data], { type: 'image/jpeg' }));
        setImage(url);
        setMessage('');
        if (previous) URL.revokeObjectURL(previous);
      }
    };
    run().catch((error) => {
      if (cancelled) return;
      setImage('');
      setFailed(true);
      setMessage(error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      setImage('');
    };
  }, [attempt, camera.id, camera.host]);

  return <div className="camera-ndi">
    <div className="camera-ndi-screen">
      {image ? <img src={image} alt={`NDI-Vorschau ${camera.name}`} /> : <span className={failed ? 'error' : ''}>{message}</span>}
    </div>
    {failed && <div className="camera-ndi-actions"><button onClick={() => setAttempt(attempt + 1)}>Erneut versuchen</button></div>}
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
    setBusyAction(action);
    try {
      const result = await ptzControl.controlCamera(camera.id, action, value);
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
      if (activeStops.current.size) ptzControl.controlCamera(camera.id, 'stopAll').catch(() => {});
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
    <div className="camera-control-head"><div><div className="eyebrow">{camera.model || 'Panasonic PTZ'} · {camera.host || 'IP NICHT KONFIGURIERT'}</div><h2>{camera.name}</h2></div><StatusPill state={status.state} /></div>
    <NdiPreview camera={camera} />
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

