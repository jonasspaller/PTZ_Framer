import React from 'react';

const categoryLabels = {
	camera: 'KAMERA',
	'microphone-system': 'MIKROFON',
	'video-mixer': 'VIDEOMISCHER'
};

export default function PluginsPage({ plugins, settings, onInstall, onUninstall, busy, notice }) {
	return <div className="page-wrap">
		<section className="welcome-row"><div><div className="eyebrow">ERWEITERUNGEN · LOKALER KATALOG</div><h1>Plugins</h1><p>Installiere Gerätetreiber, damit ihre Gerätetypen in der Einrichtung verfügbar sind.</p></div></section>
		<section className="plugin-grid">{plugins.map((plugin) => {
			const inUse = settings.devices.some((device) => device.pluginId === plugin.id);
			return <article className="plugin-card" key={plugin.id}>
			<div className="plugin-card-head"><div><div className="eyebrow">{plugin.devices.map((device) => categoryLabels[device.category] || device.category).join(' · ')}</div><h2>{plugin.name}</h2></div><span className={`plugin-state ${plugin.installed ? 'installed' : ''}`}>{plugin.installed ? 'INSTALLIERT' : 'VERFÜGBAR'}</span></div>
			<p>{plugin.description}</p>
			<div className="plugin-types">{plugin.devices.map((device) => <span key={device.type}>{device.label}</span>)}</div>
			<footer><small>Version {plugin.version}{inUse ? ' · Geräte eingerichtet' : ''}</small><button className={`button ${plugin.installed ? 'secondary' : 'primary'}`} disabled={busy || (plugin.installed && inUse)} onClick={() => plugin.installed ? onUninstall(plugin.id) : onInstall(plugin.id)}>{plugin.installed ? (inUse ? 'Geräte zuerst entfernen' : 'Deinstallieren') : 'Installieren'}</button></footer>
		</article>;
		})}</section>
		{notice && <footer className="notice"><span>ⓘ</span>{notice}</footer>}
	</div>;
}
