import React, { useState } from 'react';

export default function MicrophonesPage({ microphoneSystems, statusFor }) {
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

