import React from 'react';

const categoryLabels = {
	camera: 'KAMERA',
	'microphone-system': 'MIKROFON',
	'video-mixer': 'VIDEOMISCHER'
};

export default function ConnectorsPage({ connectors, settings, onInstall, onUninstall, busy }) {
	return <div className="page-wrap">
		<section className="welcome-row"><div><div className="eyebrow">ERWEITERUNGEN · LOKALER KATALOG</div><h1>Connectors</h1><p>Installiere Connectors, damit ihre Gerätetypen in der Einrichtung verfügbar sind.</p></div></section>
		<section className="connector-grid">{connectors.map((connector) => {
			const inUse = settings.devices.some((device) => device.connectorId === connector.id);
			return <article className="connector-card" key={connector.id}>
			<div className="connector-card-head"><div><div className="eyebrow">{connector.devices.map((device) => categoryLabels[device.category] || device.category).join(' · ')}</div><h2>{connector.name}</h2></div><span className={`connector-state ${connector.installed ? 'installed' : ''}`}>{connector.installed ? 'INSTALLIERT' : 'VERFÜGBAR'}</span></div>
			<p>{connector.description}</p>
			<div className="connector-types">{connector.devices.map((device) => <span key={device.type}>{device.label}</span>)}</div>
			<footer><small>Version {connector.version}{inUse ? ' · Geräte eingerichtet' : ''}</small><button className={`button ${connector.installed ? 'secondary' : 'primary'}`} disabled={busy || (connector.installed && inUse)} onClick={() => connector.installed ? onUninstall(connector.id) : onInstall(connector.id)}>{connector.installed ? (inUse ? 'Geräte zuerst entfernen' : 'Deinstallieren') : 'Installieren'}</button></footer>
		</article>;
		})}</section>
	</div>;
}
