import React from 'react';

export function statusLabel(state) {
  return ({ reachable: 'Erreichbar', connected: 'Verbunden', connecting: 'Verbindet …', error: 'Fehler' })[state] || 'Offline';
}

export function StatusPill({ state }) {
  const active = ['reachable', 'connected'].includes(state);
  return <span className={`status-pill ${active ? 'active' : 'muted'}`}><i className={`dot ${active ? 'green' : 'gray'}`} />{statusLabel(state)}</span>;
}
