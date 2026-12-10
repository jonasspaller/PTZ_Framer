# Connectors entwickeln

Dieses Dokument beschreibt die Connector-Schnittstelle, die aktuell im Repository verwendet wird. Ein Connector bindet ein Gerät oder Protokoll an die Anwendung an. Die Connector-Seite der Anwendung zeigt einen lokalen Katalog. **Installieren** und **Deinstallieren** schalten einen Katalogeintrag für diese Installation frei oder sperren ihn. Connector-Code wird dabei nicht dynamisch heruntergeladen oder aus einem externen npm-Paket geladen. Neue Connectors müssen derzeit in die Anwendung eingebaut und im Registry registriert werden.

## Aufbau

Ein Connector beschreibt einen oder mehrere Gerätetypen. Der Gerätetyp bestimmt die Kategorie, die Standardverbindung, die Fähigkeiten und die Einstellungsfelder. Der Nutzer legt anschließend Geräteinstanzen dieses Typs an. In einer Regel wird eine Geräteinstanz ausgewählt, zum Beispiel **Panasonic PTZ: Cam 1**, und bei Kameras wird aktuell ein Preset abgerufen.

Die Registrierung befindet sich in [`packages/core/connector-registry.js`](../packages/core/connector-registry.js). Die Geräteorchestrierung, Regelverarbeitung, Konfigurationsspeicherung und Weiterleitung an die Connector-Instanzen liegen in [`packages/core/device-service.js`](../packages/core/device-service.js). Die eingebauten Connectors liegen in `packages/connectors/`.

## Einen eingebauten Connector hinzufügen

1. Lege den Connector unter `packages/connectors/` an, exportiere seine Klasse und ergänze den Export in `packages/connectors/index.js`.
2. Trage Connector und Gerätetyp in `connector-registry.js` ein.
3. Wähle eine stabile Connector-ID und einen global eindeutigen Gerätetyp. IDs sind gespeicherte Konfigurationswerte; ändere sie später nicht ohne Migration.
4. Deklariere nur Fähigkeiten, die der Connector vollständig implementiert.
5. Ergänze bei Bedarf `settingsFields` für die automatisch dargestellten Einstellungsfelder.
6. Prüfe den vollständigen Ablauf in der Anwendung: Connector installieren, Gerät anlegen, verbinden und die angebotene Funktion auslösen.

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
  createConnector: (device) => new ExampleCameraConnector(device.name, device)
}
```

Das Registry stellt die Gerätefelder in den Connector-Einstellungen und beim Anlegen der Geräte bereit. Allgemeine Felder `name`, `host` und `port` werden von der Anwendung verwaltet. Gerätefelder aus `settingsFields` werden unter ihrem `key` im Geräteobjekt gespeichert. Text- und Passwortwerte werden als Zeichenketten normalisiert. `inputCount` ist derzeit ein Sonderfall für den eingebauten Videomischer und wird als Zahl behandelt.

## Connector-Grundvertrag

`createConnector(device, context)` muss eine Connector-Instanz zurückgeben. Die Instanz wird im Backend-Prozess ausgeführt und benötigt diese Grundmethoden:

```js
class ExampleCameraConnector {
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
    // Konfigurierbare Connector-Felder nach einer Änderung übernehmen.
    this.model = config.model;
  }
}
```

`state` sollte einen dieser Werte verwenden: `disconnected`, `connecting`, `connected`, `reachable` oder `error`. `getStatus()` muss ein einfach serialisierbares Objekt zurückgeben. Zugangsdaten dürfen darin nicht enthalten sein. Aktionen sollen bei Fehlern ein `Error` werfen; der Host zeigt dessen Meldung in der Oberfläche an.

Der Host ruft `updateConfig(config)` synchron nach dem Erstellen und nach dem Speichern von Geräteeinstellungen auf, wenn diese Methode vorhanden ist. Der vollständige Geräteeintrag wird übergeben. Änderungen an Host oder Port trennen einen bestehenden Connector vor dem Übernehmen der neuen Werte. Die eigentliche Wiederverbindung erfolgt beim nächsten Verbindungstest.

Nach dem ersten Verbindungstest ruft der Host bei konfigurierten Geräten außerdem einmal pro Sekunde `checkConnection()` auf, sofern der Connector diese Methode implementiert. Sie soll schnell und ohne Nebenwirkungen `true` oder `false` zurückgeben; ein Promise ist ebenfalls zulässig. Fehler können geworfen werden; der Host übernimmt die Meldung in `getStatus().error` und setzt den Zustand auf `error`. Ohne diese optionale Methode bleibt der vom Connector über `getStatus()` gemeldete Verbindungszustand maßgeblich. Verbindungsabbrüche sollen den Zustand sofort oder spätestens beim nächsten Prüfzyklus auf `disconnected` beziehungsweise `error` setzen.

## Kategorien und Fähigkeiten

Die Kategorie legt fest, wo ein Gerät in der Oberfläche erscheint. Fähigkeiten verbinden es mit generischen Abläufen der Hauptsoftware. Eine Fähigkeit ist ein Vertrag: Der Connector muss die zugehörigen Methoden und Statuswerte bereitstellen.

| Kategorie | Fähigkeit | Erforderliche Connector-Schnittstelle |
| --- | --- | --- |
| `camera` | `camera.preset.recall` | `recallPreset(preset)` und Kamera-Status. Regeln rufen das gewählte Preset ab. Aktuell sind Presetwerte auf 1 bis 100 begrenzt. |
| `camera` | `camera.preset.save` | `savePreset(preset)`. |
| `camera` | `camera.ptz` | `control(action)`. Die eingebaute Kameraseite sendet unter anderem `panLeft`, `panRight`, `stopPan`, `tiltUp`, `tiltDown`, `stopTilt`, `zoomWide`, `zoomTele`, `stopZoom`, Fokusaktionen, `autofocusOn`, `autofocusOff` und `stopAll`. |
| `camera` | `camera.tally` | `setTally(active)`. Die globale Tally-Option folgt dem Program-Eingang eines zugeordneten Videomischers. |
| `microphone-system` | `microphone.active-speakers` | Connector muss `speaker-change`-Ereignisse ausgeben und `getStatus().activeSpeakers` bereitstellen. Jedes aktive Mikrofon enthält mindestens `seatNumber`, `name` und `activatedAt`. Außerdem ruft die Mikrofonseite derzeit `setSpeakerStatus(seatNumber, active)` zum Deaktivieren auf. |
| `video-mixer` | `mixer.program-input` | `changeProgramInput(inputNumber)` sowie `getStatus().programInput`. Die Kamera-Zuordnung verwendet `switcherId` und `inputNumber`. |
| `video-mixer` | `mixer.preview-input` | `getStatus().previewInput`; die Oberfläche markiert damit den Preview-Eingang. |

### Ereignisvertrag für Mikrofone

Ein Mikrofon-Connector mit `microphone.active-speakers` muss ein Node-`EventEmitter` sein oder eine kompatible `.on()`-Methode bereitstellen. Bei jeder Zustandsänderung sendet er:

```js
connector.emit('speaker-change', {
  seatNumber: 4,
  active: true,
  activatedAt: 12
});
```

`activatedAt` muss bei jeder Aktivierung monoton steigen, damit die Hauptsoftware systemübergreifend die zuletzt aktivierte Sprechstelle bestimmen kann. Für bereits aktive Mikrofone beim initialen Statusabgleich sollte der Wert `0` sein; sie gelten bis zur nächsten beobachteten Aktivierung nicht als neue Regelaktivierung.

### Videomischer-Änderungen

Ein Videomischer kann im Factory-Context `onProgramInputChange(status)` erhalten. Der Connector ruft diesen Callback auf, sobald sich sein Program-Eingang ändert. Das hält die Kameratal­lies synchron, auch wenn der Schnitt direkt am Mischer erfolgt. Der Callback erwartet den aktuellen Status als Argument.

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

Der Connector-Katalog und der Installationsstatus werden über `GET /api/connectors` geladen. Installieren und Deinstallieren erfolgen über `POST /api/connectors/:id/install` und `POST /api/connectors/:id/uninstall`. Der Status wird in `settings.json` unter `installedConnectors` gespeichert (Einstellungen vor Schema 10 hießen `installedPlugins` und werden beim Laden übernommen). Ein Connector kann nicht deinstalliert werden, solange noch Geräte dieses Connectors konfiguriert sind.

Die Anwendung lädt aktuell keine beliebigen Connector-Dateien und führt keine Drittanbieter-Pakete nach einer Installation aus. Um einen neuen Connector in den Katalog aufzunehmen, muss sein Code Teil des Builds sein und `connector-registry.js` muss ihn registrieren. Ein Connector-Store oder eine externe npm-Ladefunktion ist ein späterer Ausbauschritt. Connector-Code läuft im privilegierten Backend-Prozess und ist derzeit nicht sandboxed.

## Aktuelle Grenzen

- Unterstützte Kategorien und Fähigkeiten müssen dem Host bekannt sein. Eine neue Fähigkeit allein im Registry erzeugt noch keine neue Regelaktion oder eigene UI.
- Regeln unterstützen zurzeit den standardisierten Kamera-Preset-Abruf. Beliebige, connector-definierte Aktionen und Eingabeparameter in Regeln sind noch nicht umgesetzt.
- Einstellungsformulare unterstützen derzeit Text-, Passwort- und Select-Felder. Eigene React-Seiten oder UI-Erweiterungen pro Connector sind nicht Teil der Schnittstelle.
- Ein installierter Connector ist nur lokal aktiv; es gibt noch keinen Online-Katalog, keine Signaturprüfung und keine externe Connector-API-Versionsprüfung.
