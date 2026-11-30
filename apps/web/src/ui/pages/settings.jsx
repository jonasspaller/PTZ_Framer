import React, { useState } from 'react';
import { StatusPill } from './common.jsx';

function CategoryHeader({ title, description, typeOptions = [], selectedType, onSelectType, onAdd, addLabel }) {
	return <div className="settings-category-head"><div><h2>{title}</h2><p>{description}</p></div>{onAdd && <div className="settings-add-device">{typeOptions.length > 0 && <select aria-label={`${title} Gerätetyp`} value={selectedType || typeOptions[0].type} onChange={(event) => onSelectType(event.target.value)}>{typeOptions.map((type) => <option key={type.type} value={type.type}>{type.label}</option>)}</select>}<button className="button secondary" disabled={!typeOptions.length} onClick={onAdd}>＋ {addLabel}</button></div>}</div>;
}

export default function SettingsPage({ settings, plugins, updateDevice, updateOverview, updateGlobal, addDevice, removeDevice, statusFor, onSave, busy }) {
	const [dirty, setDirty] = useState(false);
	const [selectedTypes, setSelectedTypes] = useState({});
	const typeOptions = (category) => plugins.filter((plugin) => plugin.installed).flatMap((plugin) => plugin.devices).filter((device) => device.category === category);
	const cameras = settings.devices.filter((device) => device.category === 'camera');
	const microphones = settings.devices.filter((device) => device.category === 'microphone-system');
	const switchers = settings.devices.filter((device) => device.category === 'video-mixer');
	const overview = settings.overview || {};
	const overviewCamera = cameras.find((device) => device.id === overview.cameraId);
	const overviewSwitcher = switchers.find((device) => device.id === overviewCamera?.switcherId);
	const tallyAvailable = cameras.some((camera) => camera.inputNumber && switchers.some((switcher) => switcher.id === camera.switcherId));
	const changeDevice = (...args) => { setDirty(true); updateDevice(...args); };
	const changeOverview = (...args) => { setDirty(true); updateOverview(...args); };
	const changeGlobal = (...args) => { setDirty(true); updateGlobal(...args); };
	const add = (type) => { setDirty(true); addDevice(type); };
	const remove = (id) => { setDirty(true); removeDevice(id); };
	const addCategoryDevice = (category) => {
		const options = typeOptions(category);
		const type = selectedTypes[category] || options[0]?.type;
		if (type) add(type);
	};
	const assignCameraMixer = (camera, switcherId) => {
		changeDevice(camera.id, 'switcherId', switcherId);
		changeDevice(camera.id, 'inputNumber', switcherId ? 1 : null);
	};
	const save = async () => { if (await onSave()) setDirty(false); };

	const deviceRow = (device) => {
		const camera = device.category === 'camera';
		const switcher = device.category === 'video-mixer';
		const definition = plugins.flatMap((plugin) => plugin.devices).find((type) => type.type === device.type);
		const assignedSwitcher = switchers.find((item) => item.id === device.switcherId);
		return <article className="settings-device-row" key={device.id}>
			<div className="settings-device-heading"><div><small>{device.pluginName || device.typeLabel || 'GERÄTE-PLUGIN'} · {device.typeLabel || device.category}</small><b>{device.name}</b></div><StatusPill state={statusFor(device).state} /><button className="remove-device" disabled={busy} onClick={() => remove(device.id)}>Entfernen</button></div>
			<div className="settings-device-fields">
				<label>Name<input value={device.name} maxLength="80" onChange={(event) => changeDevice(device.id, 'name', event.target.value)} /></label>
				<label>IP-Adresse / Hostname<input value={device.host} maxLength="255" placeholder="z. B. 192.168.1.81" onChange={(event) => changeDevice(device.id, 'host', event.target.value)} /></label>
				<label>Steuerport<input type="number" min="1" max="65535" value={device.port} onChange={(event) => changeDevice(device.id, 'port', event.target.value)} /></label>
				{(definition?.settingsFields || []).map((field) => <label key={field.key}>{field.label}{field.type === 'select'
					? <select value={device[field.key] ?? field.options?.[0]?.value ?? ''} onChange={(event) => changeDevice(device.id, field.key, field.type === 'select' && typeof field.options?.[0]?.value === 'number' ? Number(event.target.value) : event.target.value)}>{field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
					: <input type={field.type || 'text'} autoComplete={field.autocomplete} value={device[field.key] ?? field.defaultValue ?? ''} maxLength="256" placeholder={field.placeholder} onChange={(event) => changeDevice(device.id, field.key, event.target.value)} />}</label>)}
				{camera && <>
					<label>ATEM-Mischer<select value={device.switcherId || ''} onChange={(event) => assignCameraMixer(device, event.target.value)}><option value="">Keine Umschaltung</option>{switchers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
					<label>ATEM-Eingang<select value={device.inputNumber ?? ''} disabled={!assignedSwitcher} onChange={(event) => changeDevice(device.id, 'inputNumber', Number(event.target.value))}>
						{assignedSwitcher ? Array.from({ length: assignedSwitcher.inputCount || 4 }, (_, index) => <option key={index + 1} value={index + 1}>Eingang {index + 1}</option>) : <option value="">Kein Mischer</option>}
					</select></label>
				</>}
			</div>
		</article>;
	};

	return <div className="page-wrap settings-page">
		<section className="welcome-row"><div><div className="eyebrow">VERBINDUNGEN · {settings.devices.length} GERÄTE</div><h1>Einstellungen</h1><p>Globale Abläufe und verbundene Geräte konfigurieren.</p></div></section>

		<section className="settings-category">
			<CategoryHeader title="Globale Einstellungen" description="Verzögerungen für den automatischen Ablauf und die Rückkehr zur Übersicht." />
			<div className="settings-global-grid">
				<label><span>Globale Entprellzeit</span><small>Wartezeit, bevor eine Sprechstellenänderung ausgeführt wird.</small><div className="delay-input"><input type="number" min="0" max="10000" step="100" value={settings.debounceMs ?? 1500} onChange={(event) => changeGlobal('debounceMs', event.target.value)} /><small>ms</small></div></label>
				<label><span>ATEM-Wechselverzögerung</span><small>Wartezeit nach dem Kamerapreset, bevor der Mischer umschaltet.</small><div className="delay-input"><input type="number" min="0" max="10000" step="100" value={settings.atemDelayMs ?? 2000} onChange={(event) => changeGlobal('atemDelayMs', event.target.value)} /><small>ms</small></div></label>
			<label className="settings-tally-option"><span>Tally anzeigen</span><small>Rotes Kameralicht folgt der Kamera, deren ATEM-Eingang gerade im Program ist.</small><span className="settings-tally-control"><input type="checkbox" checked={settings.tallyEnabled === true} disabled={!tallyAvailable} onChange={(event) => changeGlobal('tallyEnabled', event.target.checked)} /> Aktiv</span>{!tallyAvailable && <small>Verfügbar, sobald eine Kamera einem ATEM-Eingang zugeordnet ist.</small>}</label>
			</div>
			<article className="settings-device-row overview-settings-card"><div className="settings-device-heading"><div><small>ÜBERSICHT</small><b>Overview Kamera</b></div></div><p className="settings-category-description">Wird aktiviert, wenn keine Sprechstelle mehr aktiv ist. Der ATEM-Eingang wird aus der Kamera-Zuordnung übernommen.</p><div className="settings-device-fields overview-fields">
				<label>Kamera<select value={overview.cameraId || ''} onChange={(event) => changeOverview('cameraId', event.target.value)}><option value="">Keine Übersicht festgelegt</option>{cameras.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
				<label>Preset<input type="number" min="1" max="100" value={overview.preset ?? 1} disabled={!overview.cameraId} onChange={(event) => changeOverview('preset', event.target.value)} /></label>
				<div className="settings-route-summary"><small>ATEM-Eingang</small><b>{overviewSwitcher ? `${overviewSwitcher.name} · Eingang ${overviewCamera.inputNumber}` : 'Keine Umschaltung zugeordnet'}</b></div>
			</div></article>
		</section>

		<section className="settings-category">
			<CategoryHeader title="Kameras" description="Kameratypen aus installierten Plugins." typeOptions={typeOptions('camera')} selectedType={selectedTypes.camera} onSelectType={(type) => setSelectedTypes((current) => ({ ...current, camera: type }))} onAdd={() => addCategoryDevice('camera')} addLabel="Kamera anlegen" />
			{cameras.length ? <div className="settings-device-list">{cameras.map(deviceRow)}</div> : <div className="settings-empty">Noch keine Kameras eingerichtet.</div>}
		</section>
		<section className="settings-category"><CategoryHeader title="Mikrofone" description="Mikrofon-Systeme für aktive Sprechstellen." typeOptions={typeOptions('microphone-system')} selectedType={selectedTypes['microphone-system']} onSelectType={(type) => setSelectedTypes((current) => ({ ...current, 'microphone-system': type }))} onAdd={() => addCategoryDevice('microphone-system')} addLabel="Mikrofon anlegen" />{microphones.length ? <div className="settings-device-list">{microphones.map(deviceRow)}</div> : <div className="settings-empty">Noch keine Mikrofon-Systeme eingerichtet.</div>}</section>
		<section className="settings-category"><CategoryHeader title="Videomischer" description="Videomischer und verfügbare Program-Eingänge." typeOptions={typeOptions('video-mixer')} selectedType={selectedTypes['video-mixer']} onSelectType={(type) => setSelectedTypes((current) => ({ ...current, 'video-mixer': type }))} onAdd={() => addCategoryDevice('video-mixer')} addLabel="Mischer anlegen" />{switchers.length ? <div className="settings-device-list">{switchers.map(deviceRow)}</div> : <div className="settings-empty">Noch keine Videomischer eingerichtet.</div>}</section>

		{dirty && <div className="settings-save-bar"><span>{busy ? 'Änderungen werden gespeichert …' : 'Ungespeicherte Änderungen'}</span><button className="button primary" disabled={busy} onClick={save}>{busy ? 'Speichert …' : 'Einstellungen speichern'}</button></div>}
	</div>;
}
