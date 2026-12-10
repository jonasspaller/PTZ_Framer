import React, { useState } from 'react';
import { FloatingSaveButton, StatusPill } from './common.jsx';
import { ptzControl } from '../api.js';

function CategoryHeader({ title, description, typeOptions = [], selectedType, onSelectType, onAdd, addLabel }) {
	return <div className="settings-category-head"><div><h2>{title}</h2><p>{description}</p></div>{onAdd && <div className="settings-add-device">{typeOptions.length > 0 && <select aria-label={`${title} Gerätetyp`} value={selectedType || typeOptions[0].type} onChange={(event) => onSelectType(event.target.value)}>{typeOptions.map((type) => <option key={type.type} value={type.type}>{type.label}</option>)}</select>}<button className="button secondary" disabled={!typeOptions.length} onClick={onAdd}>＋ {addLabel}</button></div>}</div>;
}

export default function SettingsPage({ settings, plugins, updateDevice, updateOverview, updateGlobal, addDevice, removeDevice, statusFor, onSave, busy, dirty }) {
	const [selectedTypes, setSelectedTypes] = useState({});
	const [discovery, setDiscovery] = useState({});
	const [identifying, setIdentifying] = useState({});
	const typeOptions = (category) => plugins.filter((plugin) => plugin.installed).flatMap((plugin) => plugin.devices).filter((device) => device.category === category && !device.managedOnly);
	const conferencingSystems = settings.devices.filter((device) => device.category === 'video-conferencing');
	const cameras = settings.devices.filter((device) => device.category === 'camera');
	const standaloneCameras = cameras.filter((device) => !device.parentDeviceId);
	const managedCameras = cameras.filter((device) => device.parentDeviceId);
	const microphones = settings.devices.filter((device) => device.category === 'microphone-system');
	const switchers = settings.devices.filter((device) => device.category === 'video-mixer');
	const standaloneSwitchers = switchers.filter((device) => !device.parentDeviceId);
	const managedSwitchers = switchers.filter((device) => device.parentDeviceId);
	const overview = settings.overview || {};
	const overviewCamera = cameras.find((device) => device.id === overview.cameraId);
	const overviewSwitcher = switchers.find((device) => device.id === overviewCamera?.switcherId);
	const tallyAvailable = cameras.some((camera) => camera.inputNumber && switchers.some((switcher) => switcher.id === camera.switcherId));
	const changeDevice = (...args) => updateDevice(...args);
	const changeOverview = (...args) => updateOverview(...args);
	const changeGlobal = (...args) => updateGlobal(...args);
	const add = (type) => addDevice(type);
	const remove = (id) => removeDevice(id);
	const addCategoryDevice = (category) => {
		const options = typeOptions(category);
		const type = selectedTypes[category] || options[0]?.type;
		if (type) add(type);
	};
	const assignCameraMixer = (camera, switcherId) => {
		changeDevice(camera.id, 'switcherId', switcherId);
		changeDevice(camera.id, 'inputNumber', switcherId ? 1 : null);
	};
	const save = () => onSave();

	const renderField = (device, field) => (
		<label key={field.key}>{field.label}{field.type === 'select'
			? <select value={device[field.key] ?? field.options?.[0]?.value ?? ''} onChange={(event) => changeDevice(device.id, field.key, field.type === 'select' && typeof field.options?.[0]?.value === 'number' ? Number(event.target.value) : event.target.value)}>{field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
			: <input type={field.type || 'text'} autoComplete={field.autocomplete} value={device[field.key] ?? field.defaultValue ?? ''} maxLength="256" placeholder={field.placeholder} onChange={(event) => changeDevice(device.id, field.key, event.target.value)} />}</label>
	);

	const updateConferencingCameras = (device, nextCount) => {
		const current = Array.isArray(device.cameras) ? device.cameras : [];
		const next = Array.from({ length: nextCount }, (_, index) => current[index] || {
			id: `${device.id}-cam-${index + 1}`,
			name: `${device.name || 'Codec'} Cam ${index + 1}`.slice(0, 80),
			cameraId: index + 1,
			inputNumber: index + 1
		});
		changeDevice(device.id, 'cameras', next);
		if (nextCount > 1) {
			const maxInput = Math.max(Number(device.inputCount || 2), ...next.map((cam) => Number(cam.inputNumber || 1)));
			if (maxInput > Number(device.inputCount || 2)) {
				changeDevice(device.id, 'inputCount', Math.min(8, maxInput));
			}
		}
	};

	const updateConferencingCameraField = (device, index, field, value) => {
		const current = Array.isArray(device.cameras) ? device.cameras : [];
		const next = current.map((cam, itemIndex) => itemIndex === index ? { ...cam, [field]: value } : cam);
		changeDevice(device.id, 'cameras', next);
		if (field === 'inputNumber' && next.length > 1 && Number(value) > Number(device.inputCount || 2)) {
			changeDevice(device.id, 'inputCount', Math.min(8, Number(value)));
		}
	};

	const discoverCameras = async (device, maxCameras, maxInputs) => {
		setDiscovery((current) => ({ ...current, [device.id]: { ...current[device.id], loading: true, error: '', message: '' } }));
		try {
			const result = await ptzControl.discoverCameras(device);
			const found = Array.isArray(result?.cameras) ? result.cameras : [];
			const connected = found.filter((cam) => cam.connected);
			const selected = (connected.length ? connected : found).slice(0, maxCameras);
			if (selected.length) {
				const current = Array.isArray(device.cameras) ? device.cameras : [];
				const usedIds = new Set();
				const next = selected.map((cam, index) => {
					const existing = current.find((item) => Number(item.cameraId) === cam.cameraId);
					let id = existing?.id || `${device.id}-cam-${cam.cameraId}`;
					if (usedIds.has(id)) id = `${device.id}-cam-${cam.cameraId}-${Date.now().toString(36)}`;
					usedIds.add(id);
					const inputNumber = cam.inputNumber && cam.inputNumber <= maxInputs
						? cam.inputNumber
						: Number(existing?.inputNumber) || Math.min(maxInputs, index + 1);
					return {
						id,
						name: existing?.name || `${cam.model || 'Kamera'} ${cam.cameraId}`.slice(0, 80),
						cameraId: cam.cameraId,
						inputNumber
					};
				});
				changeDevice(device.id, 'cameras', next);
				if (next.length > 1) {
					const highestInput = Math.max(Number(device.inputCount || 2), ...next.map((cam) => cam.inputNumber));
					changeDevice(device.id, 'inputCount', Math.min(maxInputs, highestInput));
				}
			}
			const message = found.length
				? `${found.length} ${found.length === 1 ? 'Kamera' : 'Kameras'} gefunden, ${connected.length} verbunden${result.productId ? ` · ${result.productId}` : ''}. Zum Übernehmen speichern.`
				: 'Am Codec wurden keine Kameras gefunden.';
			setDiscovery((current) => ({ ...current, [device.id]: { loading: false, error: '', message, cameras: found } }));
		} catch (error) {
			setDiscovery((current) => ({ ...current, [device.id]: { ...current[device.id], loading: false, error: error.message, message: '' } }));
		}
	};

	const identifyCamera = async (device, cameraId) => {
		const key = `${device.id}:${cameraId}`;
		setIdentifying((current) => ({ ...current, [key]: { loading: true, error: '' } }));
		try {
			await ptzControl.identifyCamera(device, cameraId);
			setIdentifying((current) => ({ ...current, [key]: { loading: false, error: '' } }));
		} catch (error) {
			setIdentifying((current) => ({ ...current, [key]: { loading: false, error: error.message } }));
		}
	};

	const discoveredCameraLabel = (cam) => {
		const details = [cam.inputNumber ? `Eingang ${cam.inputNumber}` : '', cam.connected ? 'verbunden' : 'nicht verbunden'].filter(Boolean).join(', ');
		return `Kamera ${cam.cameraId} · ${cam.model || 'Unbekanntes Modell'} (${details})`;
	};

	const conferencingRow = (device) => {
		const definition = plugins.flatMap((plugin) => plugin.devices).find((type) => type.type === device.type);
		const maxCameras = definition?.conferencing?.maxCameras || 6;
		const maxInputs = definition?.conferencing?.maxInputs || 8;
		const fields = definition?.settingsFields || [];
		const basicFields = fields.filter((field) => !field.advanced);
		const advancedFields = fields.filter((field) => field.advanced);
		const camList = Array.isArray(device.cameras) ? device.cameras : [];
		const hasMultipleCameras = camList.length > 1;
		const inputCount = Math.max(2, ...camList.map((cam) => Number(cam.inputNumber || 1)), Number(device.inputCount || 2));
		const discoveryState = discovery[device.id] || {};
		const discoveredCameras = discoveryState.cameras || [];
		const canReachCodec = Boolean(String(device.host || '').trim() && String(device.username || '').trim());
		const cameraIdOptions = [...new Set([
			...Array.from({ length: maxCameras }, (_, idx) => idx + 1),
			...discoveredCameras.map((cam) => cam.cameraId),
			...camList.map((cam) => Number(cam.cameraId)).filter(Boolean)
		])].sort((a, b) => a - b);

		return <article className="settings-device-row" key={device.id}>
			<div className="settings-device-heading"><div><small>{device.pluginName || device.typeLabel || 'VIDEOKONFERENZSYSTEM'} · {device.typeLabel || device.category}</small><b>{device.name}</b></div><StatusPill state={statusFor(device).state} /><button className="remove-device" disabled={busy} onClick={() => remove(device.id)}>Entfernen</button></div>
			<div className="settings-device-fields">
				<label>Name<input value={device.name} maxLength="80" onChange={(event) => changeDevice(device.id, 'name', event.target.value)} /></label>
				<label>IP-Adresse / Hostname<input value={device.host} maxLength="255" placeholder="z. B. 192.168.1.50" onChange={(event) => changeDevice(device.id, 'host', event.target.value)} /></label>
				{basicFields.map((field) => renderField(device, field))}
			</div>
			<div className="vc-subpanel">
				<div className="vc-subpanel-head">
					<label>Anzahl Kameras
						<select value={camList.length || 1} onChange={(event) => updateConferencingCameras(device, Number(event.target.value))}>
							{Array.from({ length: maxCameras }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1} {index === 0 ? 'Kamera' : 'Kameras'}</option>)}
						</select>
					</label>
					{hasMultipleCameras
						? <label>Video-Eingänge am Codec
							<select value={inputCount} onChange={(event) => changeDevice(device.id, 'inputCount', Number(event.target.value))}>
								{Array.from({ length: maxInputs - 1 }, (_, index) => index + 2).map((count) => <option key={count} value={count}>{count} Eingänge</option>)}
							</select>
						</label>
						: <span className="vc-single-cam-note">Einzelkamera-Betrieb: kein Videomischer erforderlich.</span>}
					<button type="button" className="button secondary vc-discover-button" disabled={!canReachCodec || discoveryState.loading} title={canReachCodec ? 'Angeschlossene Kameras, Kamera-IDs und Eingänge vom Codec lesen' : 'Zuerst IP-Adresse und Benutzername eintragen'} onClick={() => discoverCameras(device, maxCameras, maxInputs)}>{discoveryState.loading ? 'Liest Kameras …' : 'Kameras vom Codec einlesen'}</button>
				</div>
				{(discoveryState.message || discoveryState.error) && <p className={`vc-discovery-note ${discoveryState.error ? 'error' : ''}`} role="status">{discoveryState.error ? `Kameraerkennung fehlgeschlagen: ${discoveryState.error}` : discoveryState.message}</p>}
				<div className="vc-camera-list">
					{camList.map((cam, index) => {
						const cameraId = Number(cam.cameraId) || index + 1;
						const discovered = discoveredCameras.find((item) => item.cameraId === cameraId);
						const identifyState = identifying[`${device.id}:${cameraId}`] || {};
						return <div className={hasMultipleCameras ? 'vc-camera-row' : 'vc-camera-row compact'} key={cam.id || index}>
							<label>Kameraname<input value={cam.name} maxLength="80" onChange={(event) => updateConferencingCameraField(device, index, 'name', event.target.value)} /></label>
							<label>Kamera-ID am Codec
								<select value={cameraId} onChange={(event) => updateConferencingCameraField(device, index, 'cameraId', Number(event.target.value))}>
									{cameraIdOptions.map((id) => {
										const match = discoveredCameras.find((item) => item.cameraId === id);
										return <option key={id} value={id}>{match ? discoveredCameraLabel(match) : `Kamera ${id}`}</option>;
									})}
								</select>
							</label>
							{hasMultipleCameras && <label>Angeschlossen an Eingang
								<select value={cam.inputNumber || index + 1} onChange={(event) => updateConferencingCameraField(device, index, 'inputNumber', Number(event.target.value))}>
									{Array.from({ length: inputCount }, (_, idx) => <option key={idx + 1} value={idx + 1}>Eingang {idx + 1}</option>)}
								</select>
							</label>}
							<button type="button" className="button secondary vc-identify-button" disabled={!canReachCodec || identifyState.loading} title="Kamera kurz nach links und rechts schwenken, um sie im Raum zu erkennen" onClick={() => identifyCamera(device, cameraId)}>{identifyState.loading ? 'Bewegt …' : 'Testen'}</button>
							{(discovered?.serialNumber || identifyState.error) && <small className={`vc-camera-hint ${identifyState.error ? 'error' : ''}`}>{identifyState.error
								? `Kameratest fehlgeschlagen: ${identifyState.error}`
								: `${[discovered.manufacturer, discovered.model].filter(Boolean).join(' ')} · SN ${discovered.serialNumber}`}</small>}
						</div>;
					})}
				</div>
			</div>
			<details className="vc-advanced">
				<summary>Erweiterte Codec-Einstellungen ({hasMultipleCameras ? 'Port, TLS, Adressierung' : 'Port, TLS'})</summary>
				<div className="settings-device-fields">
					<label>Steuerport<input type="number" min="1" max="65535" value={device.port} onChange={(event) => changeDevice(device.id, 'port', event.target.value)} /></label>
					{advancedFields.filter((field) => hasMultipleCameras || field.key !== 'sourceMode').map((field) => renderField(device, field))}
				</div>
			</details>
		</article>;
	};

	const deviceRow = (device) => {
		const camera = device.category === 'camera';
		const definition = plugins.flatMap((plugin) => plugin.devices).find((type) => type.type === device.type);
		const assignedSwitcher = switchers.find((item) => item.id === device.switcherId);
		return <article className="settings-device-row" key={device.id}>
			<div className="settings-device-heading"><div><small>{device.pluginName || device.typeLabel || 'GERÄTE-PLUGIN'} · {device.typeLabel || device.category}</small><b>{device.name}</b></div><StatusPill state={statusFor(device).state} /><button className="remove-device" disabled={busy} onClick={() => remove(device.id)}>Entfernen</button></div>
			<div className="settings-device-fields">
				<label>Name<input value={device.name} maxLength="80" onChange={(event) => changeDevice(device.id, 'name', event.target.value)} /></label>
				<label>IP-Adresse / Hostname<input value={device.host} maxLength="255" placeholder="z. B. 192.168.1.81" onChange={(event) => changeDevice(device.id, 'host', event.target.value)} /></label>
				<label>Steuerport<input type="number" min="1" max="65535" value={device.port} onChange={(event) => changeDevice(device.id, 'port', event.target.value)} /></label>
				{(definition?.settingsFields || []).map((field) => renderField(device, field))}
				{camera && <>
					<label>Videomischer<select value={device.switcherId || ''} onChange={(event) => assignCameraMixer(device, event.target.value)}><option value="">Keine Umschaltung</option>{switchers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
					<label>Mischer-Eingang<select value={device.inputNumber ?? ''} disabled={!assignedSwitcher} onChange={(event) => changeDevice(device.id, 'inputNumber', Number(event.target.value))}>
						{assignedSwitcher ? Array.from({ length: assignedSwitcher.inputCount || 4 }, (_, index) => <option key={index + 1} value={index + 1}>Eingang {index + 1}</option>) : <option value="">Kein Mischer</option>}
					</select></label>
				</>}
			</div>
		</article>;
	};

	const managedRow = (device, detail) => {
		const parent = conferencingSystems.find((item) => item.id === device.parentDeviceId);
		return <article className="settings-device-row settings-managed-row" key={device.id}>
			<div className="settings-device-heading">
				<div><small>VERWALTET ÜBER {parent?.name?.toUpperCase() || 'VIDEOKONFERENZSYSTEM'} · {detail}</small><b>{device.name}</b></div>
				<StatusPill state={statusFor(device).state} />
			</div>
		</article>;
	};

	return <div className="page-wrap settings-page">
		<section className="welcome-row"><div><div className="eyebrow">VERBINDUNGEN · {settings.devices.length} GERÄTE</div><h1>Einstellungen</h1><p>Globale Abläufe und verbundene Geräte konfigurieren.</p></div></section>

		<section className="settings-category">
			<CategoryHeader title="Globale Einstellungen" description="Verzögerungen für den automatischen Ablauf und die Rückkehr zur Übersicht." />
			<div className="settings-global-grid">
				<label><span>Globale Entprellzeit</span><small>Wartezeit, bevor eine Sprechstellenänderung ausgeführt wird.</small><div className="delay-input"><input type="number" min="0" max="10000" step="100" value={settings.debounceMs ?? 1500} onChange={(event) => changeGlobal('debounceMs', event.target.value)} /><small>ms</small></div></label>
				<label><span>Wechselverzögerung</span><small>Wartezeit nach dem Kamerapreset, bevor der Videomischer umschaltet.</small><div className="delay-input"><input type="number" min="0" max="10000" step="100" value={settings.atemDelayMs ?? 2000} onChange={(event) => changeGlobal('atemDelayMs', event.target.value)} /><small>ms</small></div></label>
			<label className="settings-tally-option"><span>Tally anzeigen</span><small>Rotes Kameralicht folgt der Kamera, deren Mischer-Eingang gerade im Program ist.</small><span className="settings-tally-control"><input type="checkbox" checked={settings.tallyEnabled === true} disabled={!tallyAvailable} onChange={(event) => changeGlobal('tallyEnabled', event.target.checked)} /> Aktiv</span>{!tallyAvailable && <small>Verfügbar, sobald eine Kamera einem Mischer-Eingang zugeordnet ist.</small>}</label>
			</div>
			<article className="settings-device-row overview-settings-card"><div className="settings-device-heading"><div><small>ÜBERSICHT</small><b>Overview Kamera</b></div></div><p className="settings-category-description">Wird aktiviert, wenn keine Sprechstelle mehr aktiv ist. Der Mischer-Eingang wird aus der Kamera-Zuordnung übernommen.</p><div className="settings-device-fields overview-fields">
				<label>Kamera<select value={overview.cameraId || ''} onChange={(event) => changeOverview('cameraId', event.target.value)}><option value="">Keine Übersicht festgelegt</option>{cameras.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
				<label>Preset<input type="number" min="1" max="100" value={overview.preset ?? 1} disabled={!overview.cameraId} onChange={(event) => changeOverview('preset', event.target.value)} /></label>
				<div className="settings-route-summary"><small>Mischer-Eingang</small><b>{overviewSwitcher ? `${overviewSwitcher.name} · Eingang ${overviewCamera.inputNumber}` : 'Keine Umschaltung zugeordnet'}</b></div>
			</div></article>
		</section>

		<section className="settings-category">
			<CategoryHeader title="Videokonferenzsysteme" description="Codecs mit gebündelten Kameras und integrierter Eingangsumschaltung." typeOptions={typeOptions('video-conferencing')} selectedType={selectedTypes['video-conferencing']} onSelectType={(type) => setSelectedTypes((current) => ({ ...current, 'video-conferencing': type }))} onAdd={() => addCategoryDevice('video-conferencing')} addLabel="System anlegen" />
			{conferencingSystems.length ? <div className="settings-device-list">{conferencingSystems.map(conferencingRow)}</div> : <div className="settings-empty">Noch keine Videokonferenzsysteme eingerichtet.</div>}
		</section>

		<section className="settings-category">
			<CategoryHeader title="Kameras" description="Einzelkameras aus installierten Plugins sowie Kameras aus Videokonferenzsystemen." typeOptions={typeOptions('camera')} selectedType={selectedTypes.camera} onSelectType={(type) => setSelectedTypes((current) => ({ ...current, camera: type }))} onAdd={() => addCategoryDevice('camera')} addLabel="Kamera anlegen" />
			{(standaloneCameras.length || managedCameras.length) ? <div className="settings-device-list">{standaloneCameras.map(deviceRow)}{managedCameras.map((device) => managedRow(device, `KAMERA ${device.cameraId || 1}${device.inputNumber ? ` · EINGANG ${device.inputNumber}` : ''}`))}</div> : <div className="settings-empty">Noch keine Kameras eingerichtet.</div>}
		</section>
		<section className="settings-category"><CategoryHeader title="Mikrofone" description="Mikrofon-Systeme für aktive Sprechstellen." typeOptions={typeOptions('microphone-system')} selectedType={selectedTypes['microphone-system']} onSelectType={(type) => setSelectedTypes((current) => ({ ...current, 'microphone-system': type }))} onAdd={() => addCategoryDevice('microphone-system')} addLabel="Mikrofon anlegen" />{microphones.length ? <div className="settings-device-list">{microphones.map(deviceRow)}</div> : <div className="settings-empty">Noch keine Mikrofon-Systeme eingerichtet.</div>}</section>
		<section className="settings-category"><CategoryHeader title="Videomischer" description="Videomischer und verfügbare Program-Eingänge." typeOptions={typeOptions('video-mixer')} selectedType={selectedTypes['video-mixer']} onSelectType={(type) => setSelectedTypes((current) => ({ ...current, 'video-mixer': type }))} onAdd={() => addCategoryDevice('video-mixer')} addLabel="Mischer anlegen" />{(standaloneSwitchers.length || managedSwitchers.length) ? <div className="settings-device-list">{standaloneSwitchers.map(deviceRow)}{managedSwitchers.map((device) => managedRow(device, `${device.inputCount || 2} EINGÄNGE`))}</div> : <div className="settings-empty">Noch keine Videomischer eingerichtet.</div>}</section>

		<FloatingSaveButton visible={dirty} busy={busy} onClick={save} />
	</div>;
}
