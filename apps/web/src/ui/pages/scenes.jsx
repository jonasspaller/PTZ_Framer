import React, { useState } from 'react';
import { FloatingSaveButton } from './common.jsx';

function makeId() {
	return globalThis.crypto?.randomUUID?.() || `rule-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export default function RulesPage({ settings, connectors, status, saveRules, busy, draftRules, setDraftRules }) {

	const rules = settings.rules || [];
	const [showAutoAssign, setShowAutoAssign] = useState(false);
	const [autoAssignCount, setAutoAssignCount] = useState('4');

	const devices = settings.devices || [];
	const cameras = devices.filter((device) => device.category === 'camera' && connectors.some((connector) => connector.devices.some((type) => type.type === device.type && type.capabilities.includes('camera.preset.recall'))));
	const microphones = devices.filter((device) => device.category === 'microphone-system' && connectors.some((connector) => connector.devices.some((type) => type.type === device.type && type.capabilities.includes('microphone.active-speakers'))));
	const update = (id, field, value) => setDraftRules((current) => current.map((rule) => rule.id === id ? { ...rule, [field]: value } : rule));
	const dirty = JSON.stringify(draftRules) !== JSON.stringify(rules);
	const addRuleDraft = () => {
		if (!microphones.length || !cameras.length) return;
		const microphoneSystem = microphones[0];
		const camera = cameras[0];
		setDraftRules((current) => {
			const usedSeats = new Set(current.filter((rule) => rule.microphoneSystemId === microphoneSystem.id).map((rule) => Number(rule.seatNumber)));
			let seatNumber = 1;
			while (usedSeats.has(seatNumber)) seatNumber += 1;
			return [...current, {
				id: makeId(), name: `Sprechstelle ${seatNumber}`, enabled: true,
				microphoneSystemId: microphoneSystem.id, seatNumber, cameraId: camera.id, preset: seatNumber
			}];
		});
	};
	const validDraft = draftRules.every((rule) => Number.isSafeInteger(Number(rule.seatNumber)) && Number(rule.seatNumber) > 0 && Number.isSafeInteger(Number(rule.preset)) && Number(rule.preset) > 0);

	const saveDrafts = () => {
		if (!validDraft) return;

		const enableAutomation = settings.automationEnabled || (!rules.length && draftRules.length > 0);
		saveRules(draftRules.map((rule) => ({ ...rule, name: `Sprechstelle ${Number(rule.seatNumber)}`, seatNumber: Number(rule.seatNumber), preset: Number(rule.preset) })), enableAutomation);
	};

	const createAutomaticAssignments = () => {
		const count = Number(autoAssignCount);
		if (!Number.isSafeInteger(count) || count < 1 || count > 100 || !microphones.length || !cameras.length) return;

		const microphoneSystem = microphones[0];
		const camera = cameras[0];
		const matchingRules = new Map(draftRules
			.filter((rule) => rule.microphoneSystemId === microphoneSystem.id && Number(rule.seatNumber) >= 1 && Number(rule.seatNumber) <= count)
			.map((rule) => [Number(rule.seatNumber), rule]));
		const assignments = Array.from({ length: count }, (_, index) => {
			const seatNumber = index + 1;
			const existing = matchingRules.get(seatNumber);
			return {
				...(existing || {}),
				id: existing?.id || makeId(),
				name: `Sprechstelle ${seatNumber}`,
				enabled: existing?.enabled ?? true,
				microphoneSystemId: microphoneSystem.id,
				seatNumber,
				cameraId: existing?.cameraId || camera.id,
				preset: seatNumber
			};
		});
		const nextRules = [
			...draftRules.filter((rule) => rule.microphoneSystemId !== microphoneSystem.id || !Number.isSafeInteger(Number(rule.seatNumber)) || Number(rule.seatNumber) < 1 || Number(rule.seatNumber) > count),
			...assignments
		];

		setDraftRules(nextRules);
		setShowAutoAssign(false);
	};

	return (
		<div className="page-wrap">
			<section className="welcome-row">
				<div>
					<div className="eyebrow">
						AUTOMATISIERUNG · {rules.length} REGELN
					</div>

					<h1>Szenenregeln</h1>

					<p>Die jüngste aktive Sprechstelle bestimmt das Preset. Die Kamera wählt zugleich ihren zugeordneten ATEM-Eingang. Beim Ausschalten wird zur vorherigen aktiven Sprechstelle zurückgekehrt.</p>
				</div>

				<div className="welcome-actions">
					<button className="button secondary" disabled={busy || !microphones.length || !cameras.length} onClick={() => setShowAutoAssign(true)}>Automatische Zuweisung</button>
					<button className="button primary" disabled={busy || !microphones.length || !cameras.length} onClick={addRuleDraft}>＋ Regel hinzufügen</button>
				</div>
			</section>

			{showAutoAssign && <div className="auto-assign-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAutoAssign(false); }}>
				<section className="auto-assign-dialog" role="dialog" aria-modal="true" aria-labelledby="auto-assign-title">
					<div className="eyebrow">SZENENREGELN</div>
					<h2 id="auto-assign-title">Automatische Zuweisung</h2>
					<p>Legt Regeln für Sprechstellen 1 bis X an. Dabei wird jeweils das Preset mit derselben Nummer verwendet. Bestehende Regeln dieses Mikrofonsystems für diese Sprechstellen werden aktualisiert.</p>
					<label>Anzahl der Sprechstellen<input autoFocus type="number" min="1" max="100" step="1" value={autoAssignCount} onChange={(event) => setAutoAssignCount(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') createAutomaticAssignments(); if (event.key === 'Escape') setShowAutoAssign(false); }} /></label>
					<small>Neue Regeln verwenden das erste verfügbare Mikrofonsystem und die erste Kamera; bestehende Kamerazuweisungen bleiben erhalten. Maximal 100 Presets.</small>
					<div className="auto-assign-actions"><button className="button secondary" disabled={busy} onClick={() => setShowAutoAssign(false)}>Abbrechen</button><button className="button primary" disabled={busy || !Number.isSafeInteger(Number(autoAssignCount)) || Number(autoAssignCount) < 1 || Number(autoAssignCount) > 100} onClick={createAutomaticAssignments}>Zuweisungen anlegen</button></div>
				</section>
			</div>}

			<section className="automation-note">
				<b>Kamerazugang</b>
				<span>Für Kameras mit aktivierter Anmeldung müssen Benutzername und Passwort in den Geräteeinstellungen hinterlegt sein. Panasonic PTZ-Presets 1 bis 100 werden beim Aktivieren der Regel abgerufen.</span>
			</section>

			{draftRules.length ? (
				<div className="rule-list">{draftRules.map((rule) => {

					const activity = status.ruleActivity?.[rule.id];
					const progress = activity?.phase === 'pending' && activity.delayMs > 0 ? Math.min(100, Math.max(0, ((Date.now() - activity.startedAt) / activity.delayMs) * 100)) : 0;
					const activityClass = activity?.phase === 'pending' ? 'activity-pending' : activity?.phase === 'firing' ? 'activity-firing' : activity?.phase === 'applied' ? 'activity-applied' : activity?.phase === 'failed' ? 'activity-failed' : '';
					const activityTitle = activity?.phase === 'pending' ? 'Entprellzeit läuft' : activity?.phase === 'firing' ? 'Regel wird ausgeführt' : activity?.phase === 'applied' ? 'Regel wurde ausgeführt' : activity?.phase === 'failed' ? 'Regelausführung fehlgeschlagen' : '';

					return (
						<section className={`rule-card ${activityClass}`} style={{ '--rule-progress': `${progress}%` }} title={activityTitle} key={rule.id}>
							<div className="rule-fields">
								<div className="rule-title">
									<small>REGEL</small>

									<h2>Sprechstelle {Number(rule.seatNumber) > 0 ? rule.seatNumber : '…'}</h2>
								</div>
								<label>Mikrofonsystem<select value={rule.microphoneSystemId} onChange={(event) => update(rule.id, 'microphoneSystemId', event.target.value)}>{microphones.map((device) => <option key={device.id} value={device.id}>{device.connectorName || device.typeLabel}: {device.name}</option>)}</select></label>
								<label>Sprechstelle Nr.<input type="number" min="1" value={rule.seatNumber} onChange={(event) => update(rule.id, 'seatNumber', event.target.value)} /></label>
								<label>Kamera<select value={rule.cameraId} onChange={(event) => update(rule.id, 'cameraId', event.target.value)}>{cameras.map((device) => <option key={device.id} value={device.id}>{device.connectorName || device.typeLabel}: {device.name}{device.switcherId ? ` · ATEM ${device.inputNumber}` : ''}</option>)}</select></label>
								<label>Preset abrufen<input type="number" min="1" max="100" value={rule.preset} onChange={(event) => update(rule.id, 'preset', event.target.value)} /></label>
								<label className="rule-enabled"><span>Status</span><span className="rule-enabled-choice"><input type="checkbox" checked={rule.enabled} disabled={busy} onChange={(event) => update(rule.id, 'enabled', event.target.checked)} /> Aktiv</span></label>
								<button className="remove-device rule-remove" disabled={busy} onClick={() => setDraftRules((current) => current.filter((item) => item.id !== rule.id))}>Entfernen</button>
							</div>
						</section>
					)
				})}</div>
			) : (
				<section className="empty-list">
					<b>Noch keine Szenenregeln angelegt</b>
					<button disabled={!microphones.length || !cameras.length} onClick={addRuleDraft}>Erste Regel erstellen →</button>
				</section>
			)}

			<FloatingSaveButton visible={dirty} busy={busy} disabled={!validDraft} onClick={saveDrafts} />
		</div>
	);
}
