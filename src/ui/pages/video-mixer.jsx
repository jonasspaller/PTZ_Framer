import React, { useState } from 'react';

function statusLabel(state) {
	return ({ connected: 'Verbunden', connecting: 'Verbindet …', error: 'Fehler' })[state] || 'Offline';
}

function MixerStatusPill({ state }) {
	const connected = state === 'connected';
	return <span className={`status-pill ${connected ? 'active' : 'muted'}`}><i className={`dot ${connected ? 'green' : 'gray'}`} />{statusLabel(state)}</span>;
}

export default function VideoMixerPage({ switchers, statusFor }) {
	const [busySwitcher, setBusySwitcher] = useState('');
	const [notices, setNotices] = useState({});

	const changeProgram = async (switcher, inputNumber) => {
		if (!window.ptzControl) {
			setNotices((current) => ({ ...current, [switcher.id]: 'ATEM-Steuerung ist nur in der Electron-App verfügbar.' }));
			return;
		}
		setBusySwitcher(switcher.id);
		setNotices((current) => ({ ...current, [switcher.id]: '' }));
		try {
			await window.ptzControl.setAtemProgramInput(switcher.id, inputNumber);
			setNotices((current) => ({ ...current, [switcher.id]: `Eingang ${inputNumber} ist jetzt Program.` }));
		} catch (error) {
			setNotices((current) => ({ ...current, [switcher.id]: error.message }));
		} finally {
			setBusySwitcher('');
		}
	};

	return <div className="page-wrap">
		<section className="welcome-row"><div><div className="eyebrow">BLACKMAGIC DESIGN · PROGRAM / PREVIEW</div><h1>Videomischer</h1><p>Wähle den Program-Eingang. Die Umrandung zeigt den aktuellen Program- und Preview-Status des ATEM.</p></div></section>
		{switchers.length ? <section className="atem-mixer-list">{switchers.map((switcher) => {
			const mixerStatus = statusFor(switcher);
			const inputCount = switcher.inputCount === 8 ? 8 : 4;
			const available = mixerStatus.state === 'connected';
			return <article className="atem-mixer-card" key={switcher.id}>
				<div className="atem-mixer-head"><div><div className="eyebrow">{mixerStatus.productIdentifier || 'BLACKMAGIC ATEM'} · {switcher.host || 'IP NICHT KONFIGURIERT'}</div><h2>{switcher.name}</h2></div><MixerStatusPill state={mixerStatus.state} /></div>
				<div className="atem-input-legend"><span><i className="legend-program" /> Program / On Air</span><span><i className="legend-preview" /> Preview</span><small>{inputCount} konfigurierte Eingänge</small></div>
				<div className={`atem-input-grid inputs-${inputCount}`}>{Array.from({ length: inputCount }, (_, index) => {
					const inputNumber = index + 1;
					const program = mixerStatus.programInput === inputNumber;
					const preview = mixerStatus.previewInput === inputNumber;
					return <button key={inputNumber} className={`atem-input-button ${program ? 'program-on' : ''} ${preview ? 'preview-on' : ''}`}
						disabled={!available || Boolean(busySwitcher)} onClick={() => changeProgram(switcher, inputNumber)}>
						<b>{String(inputNumber).padStart(2, '0')}</b><span>Input {inputNumber}</span>
						{(program || preview) && <small>{program && preview ? 'PROGRAM · PREVIEW' : program ? 'ON AIR' : 'PREVIEW'}</small>}
					</button>;
				})}</div>
				{notices[switcher.id] && <div className="atem-mixer-notice">{notices[switcher.id]}</div>}
				{!available && <p className="atem-disconnected-hint">Verbinde den ATEM über die Geräteeinstellungen, um Eingänge umzuschalten.</p>}
			</article>;
		})}</section> : <section className="empty-list"><b>Noch kein ATEM-Mischer eingerichtet</b></section>}
	</div>;
}
