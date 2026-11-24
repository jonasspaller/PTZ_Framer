import React, { useEffect, useState } from 'react';
import { cameraType, mxcwType, atemType } from './common.jsx';

export default function RulesPage({ settings, status, saveRules, addRule, busy, notice }) {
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

