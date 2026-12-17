import React, { useState } from 'react';
import { ptzControl } from '../api.js';

function statusLabel(state) {
	return ({ connected: 'Verbunden', connecting: 'Verbindet …', error: 'Fehler' })[state] || 'Offline';
}

function MixerStatusPill({ state }) {
	const connected = state === 'connected';
	return <span className={`status-pill ${connected ? 'active' : 'muted'}`}><i className={`dot ${connected ? 'green' : 'gray'}`} />{statusLabel(state)}</span>;
}

export default function VideoMixerPage({ switchers, cameras, statusFor }) {
	const [busySwitcher, setBusySwitcher] = useState('');
	const [notices, setNotices] = useState({});

	const changeProgram = async (switcher, inputNumber) => {
		setBusySwitcher(switcher.id);
		setNotices((current) => ({ ...current, [switcher.id]: '' }));
		try {
			await ptzControl.setAtemProgramInput(switcher.id, inputNumber);
			setNotices((current) => ({ ...current, [switcher.id]: `Eingang ${inputNumber} ist jetzt Program.` }));
		} catch (error) {
			setNotices((current) => ({ ...current, [switcher.id]: error.message }));
		} finally {
			setBusySwitcher('');
		}
	};

	return <div className="page-wrap">
		<section className="welcome-row"><div><div className="eyebrow">PROGRAM / PREVIEW</div><h1>Videomischer</h1><p>Wähle den Program-Eingang. Die Umrandung zeigt den aktuellen Program- und Preview-Status des Mischers.</p></div></section>
		{switchers.length ? <section className="atem-mixer-list">{switchers.map((switcher) => {
			const mixerStatus = statusFor(switcher);
			const virtual = switcher.hostless === true;
			const assignedCameras = virtual ? cameras.filter((camera) => camera.switcherId === switcher.id).sort((a, b) => a.inputNumber - b.inputNumber) : [];
			const inputCount = virtual ? (mixerStatus.inputCount ?? assignedCameras.length) : switcher.inputCount === 8 ? 8 : 4;
			const available = mixerStatus.state === 'connected';
			return <article className="atem-mixer-card" key={switcher.id}>
				<div className="atem-mixer-head"><div><div className="eyebrow">{virtual ? `NDI-OUTPUT · ${switcher.outputName || 'PTZ_Framer Program'}` : `${mixerStatus.productIdentifier || 'BLACKMAGIC ATEM'} · ${switcher.host || 'IP NICHT KONFIGURIERT'}`}</div><h2>{switcher.name}</h2></div><MixerStatusPill state={mixerStatus.state} /></div>
				<div className="atem-input-legend"><span><i className="legend-program" /> Program / On Air</span>{!virtual && <span><i className="legend-preview" /> Preview</span>}<small>{inputCount} konfigurierte Eingänge</small></div>
				{virtual && available && mixerStatus.onAirInput !== mixerStatus.programInput && <div className="atem-mixer-notice">{mixerStatus.onAirInput ? `Kein Signal auf Program. Gesendet wird die Overview-Kamera (Eingang ${mixerStatus.onAirInput}).` : 'Kein Signal auf Program und Overview. Gesendet wird Schwarzbild.'}</div>}
				<div className={`atem-input-grid inputs-${inputCount}`}>{Array.from({ length: inputCount }, (_, index) => {
					const inputNumber = index + 1;
					const program = mixerStatus.programInput === inputNumber;
					const preview = mixerStatus.previewInput === inputNumber;
					const onAir = virtual && mixerStatus.onAirInput === inputNumber;
					const noSignal = virtual && available && mixerStatus.inputSignals?.[index] === false;
					return <button key={inputNumber} className={`atem-input-button ${program ? 'program-on' : ''} ${preview ? 'preview-on' : ''}`}
						disabled={!available || Boolean(busySwitcher)} onClick={() => changeProgram(switcher, inputNumber)}>
						<b>{String(inputNumber).padStart(2, '0')}</b><span>{assignedCameras[index]?.name || `Input ${inputNumber}`}</span>
						{virtual
							? (program || onAir || noSignal) && <small>{[program && (onAir ? 'ON AIR' : 'PROGRAM'), onAir && !program && 'ON AIR · FALLBACK', noSignal && 'KEIN SIGNAL'].filter(Boolean).join(' · ')}</small>
							: (program || preview) && <small>{program && preview ? 'PROGRAM · PREVIEW' : program ? 'ON AIR' : 'PREVIEW'}</small>}
					</button>;
				})}</div>
				{notices[switcher.id] && <div className="atem-mixer-notice">{notices[switcher.id]}</div>}
				{!available && <p className="atem-disconnected-hint">{virtual ? mixerStatus.error || (inputCount ? 'NDI-Output wird gestartet …' : 'Weise dem Mischer in den Einstellungen mindestens eine Kamera zu.') : 'Verbinde den ATEM über die Geräteeinstellungen, um Eingänge umzuschalten.'}</p>}
			</article>;
		})}</section> : <section className="empty-list"><b>Noch kein Videomischer eingerichtet</b></section>}
	</div>;
}
