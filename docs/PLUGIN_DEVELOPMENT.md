# Plugins entwickeln

Dieses Dokument beschreibt die Plugin-Schnittstelle, die aktuell im Repository verwendet wird. Die Plugin-Seite der Anwendung zeigt einen lokalen Katalog. **Installieren** und **Deinstallieren** schalten einen Katalogeintrag für diese Installation frei oder sperren ihn. Plugin-Code wird dabei noch nicht dynamisch heruntergeladen oder aus einem externen npm-Paket geladen. Neue Adapter müssen derzeit in die Anwendung eingebaut und im Registry registriert werden.

## Aufbau

Ein Plugin beschreibt einen oder mehrere Gerätetypen. Der Gerätetyp bestimmt die Kategorie, die Standardverbindung, die Fähigkeiten und die Einstellungsfelder. Der Nutzer legt anschließend Geräteinstanzen dieses Typs an. In einer Regel wird eine Geräteinstanz ausgewählt, zum Beispiel **Panasonic PTZ: Cam 1**, und bei Kameras wird aktuell ein Preset abgerufen.

Die Registrierung befindet sich in [`packages/core/plugin-registry.js`](../packages/core/plugin-registry.js). Die Geräteorchestrierung, Regelverarbeitung, Konfigurationsspeicherung und Weiterleitung an Adapter liegen in [`packages/core/device-service.js`](../packages/core/device-service.js). Die eingebauten Protokolladapter liegen in `packages/adapters/`.

## Ein eingebautes Plugin hinzufügen

1. Lege den Adapter unter `packages/adapters/` an und exportiere seine Klasse.
2. Trage Plugin und Gerätetyp in `plugin-registry.js` ein.
3. Wähle eine stabile Plugin-ID und einen global eindeutigen Gerätetyp. IDs sind gespeicherte Konfigurationswerte; ändere sie später nicht ohne Migration.
4. Deklariere nur Fähigkeiten, die der Adapter vollständig implementiert.
5. Ergänze bei Bedarf `settingsFields` für die automatisch dargestellten Einstellungsfelder.
6. Prüfe den vollständigen Ablauf in der Anwendung: Plugin installieren, Gerät anlegen, verbinden und die angebotene Funktion auslösen.

Beispiel für einen Kameraeintrag im Registry:

```js
{
  id: 'org.example.network-camera',
  apiVersion: 1,
  name: 'Example Camera',
  version: '1.0.0',
  description: 'Steuert Example-Kameras über das lokale Netzwerk.',
  devices: [{
    type: 'example-camera',
    label: 'Example Camera',
    category: 'camera',
    defaultPort: 80,
    capabilities: ['camera.preset.recall'],
    settingsFields: [
      { key: 'model', label: 'Modell', type: 'text', defaultValue: 'Example 1' },
      { key: 'username', label: 'Benutzername', type: 'text', autocomplete: 'username' },
      { key: 'password', label: 'Passwort', type: 'password', autocomplete: 'new-password' }
    ]
  }],
  createAdapter: (device) => new ExampleCameraAdapter(device.name, device)
}
```

Das Registry stellt die Gerätefelder in den Plugin-Einstellungen und beim Anlegen der Geräte bereit. Allgemeine Felder `name`, `host` und `port` werden von der Anwendung verwaltet. Gerätefelder aus `settingsFields` werden unter ihrem `key` im Geräteobjekt gespeichert. Text- und Passwortwerte werden als Zeichenketten normalisiert. `inputCount` ist derzeit ein Sonderfall für den eingebauten Videomischer und wird als Zahl behandelt.

## Adapter-Grundvertrag

`createAdapter(device, context)` muss eine Adapterinstanz zurückgeben. Die Instanz wird im Backend-Prozess ausgeführt und benötigt diese Grundmethoden:

```js
class ExampleCameraAdapter {
  constructor(name, config) {
    this.name = name;
    this.host = config.host || '';
    this.port = Number(config.port) || 80;
    this.state = 'disconnected';
    this.error = '';
  }

  getStatus() {
    return {
      name: this.name,
      host: this.host,
      port: this.port,
      state: this.state,
      error: this.error
    };
  }

  async connect({ host, port }) {
    this.host = host || '';
    this.port = Number(port) || 80;
    this.state = 'connecting';
    // Protokollverbindung herstellen und Fehler verständlich melden.
    this.state = 'connected';
    return { message: `Mit ${this.name} verbunden.` };
  }

  async disconnect() {
    // Socket oder Client schließen.
    this.state = 'disconnected';
  }

  updateConfig(config) {
    // Konfigurierbare Plugin-Felder nach einer Änderung übernehmen.
    this.model = config.model;
  }
}
```

`state` sollte einen dieser Werte verwenden: `disconnected`, `connecting`, `connected`, `reachable` oder `error`. `getStatus()` muss ein einfach serialisierbares Objekt zurückgeben. Zugangsdaten dürfen darin nicht enthalten sein. Aktionen sollen bei Fehlern ein `Error` werfen; der Host zeigt dessen Meldung in der Oberfläche an.

Gerätetypen ohne Netzwerkadresse setzen `hostless: true`. Der Host zeigt für sie weder IP noch Port an und wertet einen leeren Host nicht als getrennt.

Hat ein Mischer-Adapter die Methode `setInputs(inputs, overviewCameraId)`, ruft der Host sie nach jedem Laden und Speichern mit den zugewiesenen Kameras auf (`[{ id, host, resolve }]`). Meldet `getStatus()` zusätzlich `onAirInput`, folgt das Kamera-Tally diesem Wert statt `programInput`.

Der Host ruft `updateConfig(config)` synchron nach dem Erstellen und nach dem Speichern von Geräteeinstellungen auf, wenn diese Methode vorhanden ist. Der vollständige Geräteeintrag wird übergeben. Änderungen an Host oder Port trennen einen bestehenden Adapter vor dem Übernehmen der neuen Werte. Die eigentliche Wiederverbindung erfolgt beim nächsten Verbindungstest.

Nach dem ersten Verbindungstest ruft der Host bei konfigurierten Geräten außerdem einmal pro Sekunde `checkConnection()` auf, sofern der Adapter diese Methode implementiert. Sie soll schnell und ohne Nebenwirkungen `true` oder `false` zurückgeben; ein Promise ist ebenfalls zulässig. Fehler können geworfen werden; der Host übernimmt die Meldung in `getStatus().error` und setzt den Zustand auf `error`. Ohne diese optionale Methode bleibt der vom Adapter über `getStatus()` gemeldete Verbindungszustand maßgeblich. Verbindungsabbrüche sollen den Zustand sofort oder spätestens beim nächsten Prüfzyklus auf `disconnected` beziehungsweise `error` setzen.

## Kategorien und Fähigkeiten

Die Kategorie legt fest, wo ein Gerät in der Oberfläche erscheint. Fähigkeiten verbinden es mit generischen Abläufen der Hauptsoftware. Eine Fähigkeit ist ein Vertrag: Der Adapter muss die zugehörigen Methoden und Statuswerte bereitstellen.

| Kategorie | Fähigkeit | Erforderliche Adapter-Schnittstelle |
| --- | --- | --- |
| `camera` | `camera.preset.recall` | `recallPreset(preset)` und Kamera-Status. Regeln rufen das gewählte Preset ab. Aktuell sind Presetwerte auf 1 bis 100 begrenzt. |
| `camera` | `camera.preset.save` | `savePreset(preset)`. |
| `camera` | `camera.ptz` | `control(action)`. Die eingebaute Kameraseite sendet unter anderem `panLeft`, `panRight`, `stopPan`, `tiltUp`, `tiltDown`, `stopTilt`, `zoomWide`, `zoomTele`, `stopZoom`, Fokusaktionen, `autofocusOn`, `autofocusOff` und `stopAll`. |
| `camera` | `camera.tally` | `setTally(active)`. Die globale Tally-Option folgt dem Program-Eingang eines zugeordneten Videomischers. |
| `camera` | `camera.ndi` | `checkNdiSupport()`. Liefert `{ supported, active, streamMode, variants, reason }`; `supported` und `active` sind `null`, wenn nicht feststellbar. |
| `microphone-system` | `microphone.active-speakers` | Adapter muss `speaker-change`-Ereignisse ausgeben und `getStatus().activeSpeakers` bereitstellen. Jedes aktive Mikrofon enthält mindestens `seatNumber`, `name` und `activatedAt`. Außerdem ruft die Mikrofonseite derzeit `setSpeakerStatus(seatNumber, active)` zum Deaktivieren auf. |
| `video-mixer` | `mixer.program-input` | `changeProgramInput(inputNumber)` sowie `getStatus().programInput`. Die Kamera-Zuordnung verwendet `switcherId` und `inputNumber`. |
| `video-mixer` | `mixer.preview-input` | `getStatus().previewInput`; die Oberfläche markiert damit den Preview-Eingang. |

### Ereignisvertrag für Mikrofone

Ein Mikrofonadapter mit `microphone.active-speakers` muss ein Node-`EventEmitter` sein oder eine kompatible `.on()`-Methode bereitstellen. Bei jeder Zustandsänderung sendet er:

```js
adapter.emit('speaker-change', {
  seatNumber: 4,
  active: true,
  activatedAt: 12
});
```

`activatedAt` muss bei jeder Aktivierung monoton steigen, damit die Hauptsoftware systemübergreifend die zuletzt aktivierte Sprechstelle bestimmen kann. Für bereits aktive Mikrofone beim initialen Statusabgleich sollte der Wert `0` sein; sie gelten bis zur nächsten beobachteten Aktivierung nicht als neue Regelaktivierung.

### Videomischer-Änderungen

Ein Videomischer kann im Factory-Context `onProgramInputChange(status)` erhalten. Der Adapter ruft diesen Callback auf, sobald sich sein Program-Eingang ändert. Das hält die Kameratal­lies synchron, auch wenn der Schnitt direkt am Mischer erfolgt. Der Callback erwartet den aktuellen Status als Argument.

## Factory-Context

Das Registry stellt aktuell zwei Host-Callbacks bereit:

```js
{
  nextActivationSequence(), // monotone Aktivierungsreihenfolge für Mikrofone
  onProgramInputChange(status) // Statusänderungen des Mischer-Program-Eingangs
}
```

Der Context ist derzeit eine interne Schnittstelle. Vor einer externen Veröffentlichung wird er versioniert und über ein eigenes SDK-Paket dokumentiert.

## Was die GUI-Installation derzeit macht

Der Plugin-Katalog und der Installationsstatus werden über `GET /api/plugins` geladen. Installieren und Deinstallieren erfolgen über `POST /api/plugins/:id/install` und `POST /api/plugins/:id/uninstall`. Der Status wird in `settings.json` unter `installedPlugins` gespeichert. Ein Plugin kann nicht deinstalliert werden, solange noch Geräte dieses Plugins konfiguriert sind.

Die Anwendung lädt aktuell keine beliebigen Plugin-Dateien und führt keine Drittanbieter-Pakete nach einer Installation aus. Um ein neues Plugin in den Katalog aufzunehmen, muss sein Code Teil des Builds sein und `plugin-registry.js` muss es registrieren. Eine Plugin-Store- oder externe npm-Ladefunktion ist ein späterer Ausbauschritt. Plugin-Code läuft im privilegierten Backend-Prozess und ist derzeit nicht sandboxed.

## Aktuelle Grenzen

- Unterstützte Kategorien und Fähigkeiten müssen dem Host bekannt sein. Eine neue Fähigkeit allein im Registry erzeugt noch keine neue Regelaktion oder eigene UI.
- Regeln unterstützen zurzeit den standardisierten Kamera-Preset-Abruf. Beliebige, plugin-definierte Aktionen und Eingabeparameter in Regeln sind noch nicht umgesetzt.
- Einstellungsformulare unterstützen derzeit Text-, Passwort- und Select-Felder. Eigene React-Seiten oder UI-Erweiterungen pro Plugin sind nicht Teil der Schnittstelle.
- Ein installiertes Plugin ist nur lokal aktiv; es gibt noch keinen Online-Katalog, keine Plugin-Signaturprüfung und keine externe Plugin-API-Versionprüfung.
