import React from 'react';

export function statusLabel(state) {
  return ({ reachable: 'Erreichbar', connected: 'Verbunden', connecting: 'Verbindet …', error: 'Fehler' })[state] || 'Offline';
}

export function StatusPill({ state }) {
  const active = ['reachable', 'connected'].includes(state);
  return <span className={`status-pill ${active ? 'active' : 'muted'}`}><i className={`dot ${active ? 'green' : 'gray'}`} />{statusLabel(state)}</span>;
}

export function FloatingSaveButton({ visible, busy, disabled = false, onClick }) {
  return <button
    className={`floating-save-button ${visible ? 'visible' : ''} ${busy ? 'saving' : ''}`}
    type="button"
    aria-label={busy ? 'Änderungen werden gespeichert' : 'Änderungen speichern'}
    aria-hidden={!visible}
    title={busy ? 'Speichert …' : 'Änderungen speichern'}
    tabIndex={visible ? 0 : -1}
    disabled={!visible || busy || disabled}
    onClick={onClick}
  >
    {busy ? <span className="floating-save-spinner" aria-hidden="true" /> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4ZM7 5h9v4H7V5Zm5 14a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z" /></svg>}
  </button>;
}
