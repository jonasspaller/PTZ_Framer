import React from 'react';
import { StatusPill } from './common.jsx';

export default function Dashboard({ activeTab, setActiveTab, automatic, onToggleAutomation, rules, cameras, microphoneSystems, switchers, statusFor, onlineCameras, onlineMxcw, onConnect, busy }) {

	return (
		<div id="dashboard-page">
			<section className="welcome-row">
				<div>
					<h2>Automatische Steuerung</h2>
					<button className={`toggle ${automatic ? 'on' : ''}`} disabled={busy} onClick={onToggleAutomation} aria-label="Automatik umschalten"><i /></button>
					<span>{rules.filter((rule) => rule.enabled).length} aktive Regeln</span>
				</div>

				<div>
					<button className="button secondary" onClick={() => setActiveTab('Einstellungen')}>Geräte einrichten</button>
					<button className="button primary" disabled={busy} onClick={onConnect}>
						<span className="button-icon">↗</span>
						{busy ? 'Prüft …' : 'Verbindung testen'}
					</button>
				</div>
			</section>

			<section>
				<header className="section-header">
					<div>
						<h2>Mikrofonsysteme</h2>
						<small>{onlineMxcw} / {microphoneSystems.length} erreichbar</small>
					</div>
					<button className="text-button" onClick={() => setActiveTab('Einstellungen')}>Mikrofone bearbeiten <span>→</span></button>
				</header>

				{microphoneSystems.length ? (
					<div className="grid">
						{microphoneSystems.map((system) => {
							const systemStatus = statusFor(system);
							const speakers = [...(systemStatus.activeSpeakers || [])].sort((a, b) => a.activatedAt - b.activatedAt)
								.map((speaker) => [speaker.seatNumber, speaker.name].filter(Boolean).join(' '));
							const detail = systemStatus.error || (speakers.length ? `Aktiv: ${speakers.join(', ')}` : systemStatus.state === 'connected' ? 'Keine aktive Sprechstelle' : '');
							return (
								<article className="switcher-card" key={system.id}>
									<div className="switcher-icon">⌁</div>
									<div className="switcher-info">
										<strong>{system.name}</strong>
										<small>{system.host ? `${system.host} · TCP ${system.port}` : 'IP-Adresse nicht konfiguriert'}</small>

										{detail && (
											<span title={detail}>{detail}</span>
										)}
									</div>

									<StatusPill state={systemStatus.state} />
								</article>);
						})}
					</div>
				) : (
					<div className="empty-list">
						<b>Noch kein Mikrofonsystem eingerichtet</b>
						<button onClick={() => setActiveTab('Einstellungen')}>Mikrofonsystem hinzufügen →</button>
					</div>
				)}
			</section>

			<section>
				<header className="section-header">
					<div>
						<h2>Kameras</h2>
						<small>{onlineCameras} / {cameras.length} erreichbar</small>
					</div>
					<button className="text-button" onClick={() => setActiveTab('Einstellungen')}>Geräte bearbeiten <span>→</span></button>
				</header>

				{cameras.length ? (
					<div className="switcher-grid">
						{cameras.map((camera) => {
							const cameraStatus = statusFor(camera);
							return (
								<article className="switcher-card" key={camera.id}>
									<div className="switcher-icon">◉</div>
									<div className="switcher-info">
										<strong>{camera.name}</strong>
										<small>{camera.model || 'Panasonic PTZ'} · {camera.host || 'IP-Adresse nicht konfiguriert'}</small>

										{cameraStatus.error && <span>{cameraStatus.error}</span>}
									</div>
									<StatusPill state={cameraStatus.state} />
								</article>
							);
						})}
					</div>
				) : (
					<div className="empty-list">
						<b>Noch keine Kameras eingerichtet</b>
						<button onClick={() => setActiveTab('Einstellungen')}>Kamera hinzufügen →</button>
					</div>
				)}

			</section>

			<section>
				<header className="section-header">
					<div>
						<h2>Videomischer</h2>
						<button className="text-button" onClick={() => setActiveTab('Einstellungen')}>Mischer bearbeiten <span>→</span></button>
					</div>
				</header>

				{switchers.length ? (
					<div className="switcher-grid">
						{switchers.map((device) => {
							const deviceStatus = statusFor(device);
							return (
								<article className="switcher-card" key={device.id}>
									<div className="switcher-icon">▣</div>
									<div className="switcher-info">
										<strong>{device.name}</strong>
										<small>{device.hostless ? `NDI-Output · ${device.outputName}` : `${device.host || 'IP-Adresse nicht konfiguriert'} · UDP ${device.port}`}</small>

										{deviceStatus.error && (
											<span>{deviceStatus.error}</span>)}
									</div>

									<StatusPill state={deviceStatus.state} />
								</article>
							);
						})}
					</div>
				) : (
					<div className="empty-list">
						<b>Noch kein Videomischer eingerichtet</b>
						<button onClick={() => setActiveTab('Einstellungen')}>Mischer hinzufügen →</button>
					</div>
				)}
			</section>
		</div>
	);
}