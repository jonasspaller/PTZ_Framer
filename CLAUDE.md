# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Overview

PTZ_Framer automatically frames speakers in conference rooms. It listens to conference microphone systems (Shure MXCW), recalls PTZ camera presets (Panasonic PTZ, Cisco RoomOS codecs) and switches video mixers (Blackmagic ATEM, Cisco codec main video source) based on user-defined rules.

- npm-workspaces monorepo (`apps/*`, `packages/*`).
- Backend: plain Node.js, CommonJS, no TypeScript. Frontend: React 19 + Vite (ESM).
- Ships as an **Electron desktop app** (Windows NSIS, Linux deb/rpm) and as a **headless Node server / Docker image**. Both run the same backend code.
- **No test suite, no linter, no type checker.** Verification is manual (see below).

End-user feature docs: [README.md](README.md). Plugin/adapter contract (German): [docs/PLUGIN_DEVELOPMENT.md](docs/PLUGIN_DEVELOPMENT.md). Read the plugin doc before adding or changing an adapter.

## Commands

| Command | What it does |
| --- | --- |
| `npm start` | Dev mode: Vite on `127.0.0.1:5173` + Electron via `apps/electron/dev-runner.js` (auto-restarts Electron when `.js` files change in `apps/electron`, `apps/server`, `packages`). |
| `npm run dev` | Vite only. Proxies `/api` → `127.0.0.1:3100` (the fixed API port Electron uses in dev). |
| `npm run electron` | Electron only (waits for Vite on 5173). |
| `npm run build` | Build the web UI to `apps/web/dist`. |
| `npm run serve` | Headless server (`apps/server/index.js`), defaults to `127.0.0.1:3000`. Serves `apps/web/dist`, so build first. |
| `npm run package:win` / `package:linux` | Build installers into `release/`. |
| `npm run publish:win` / `publish:linux` | Build and upload to a GitHub draft release. |
| `npm run docker:build` / `docker:up` / `docker:down` | Docker Compose (needs `.env`, see `.env.example`). |

Releases: pushing a `v*` tag runs [.github/workflows/publish-release-binaries.yml](.github/workflows/publish-release-binaries.yml). The tag **must equal** `v` + root `package.json` `version`. The workflow builds `.exe`/`.deb`/`.rpm`, checks that all were uploaded, then un-drafts the release.

## Architecture

```
apps/
  electron/   main.js (window, updater, in-process API server), preload.js (window.ptzControl IPC bridge), dev-runner.js
  server/     index.js (headless entry), http-server.js (REST + SSE + static + Basic auth)
  web/        React UI: src/ui/App.jsx, api.js, pages/*.jsx
packages/
  core/       device-service.js (the backend), plugin-registry.js (static plugin catalog)
  adapters/   protocol adapters + automation-tcp-server.js; cisco/ for RoomOS xAPI
```

### Backend core: `packages/core/device-service.js`

`createDeviceService({ settingsFile })` is the single backend component. Everything else calls into it.

- **Settings**: loaded lazily (`loadSettingsOnce`), always run through `normalizeSettings()`, which validates, clamps, migrates and resolves defaults. Saved atomically (write `.tmp` then rename, mode `0600`). Current `schemaVersion` is **9**. Legacy migrations live inside `normalizeSettings`.
- **Adapters**: `syncAdapters()` creates, updates or disposes one adapter per configured device via the plugin registry. Host/port changes disconnect the adapter. Reconnects happen on the next connection test.
- **Rule engine**: the most recently activated speaker (highest `activatedAt` across all mic systems) that has enabled rules wins. After `debounceMs` (0–10 s) it recalls the camera preset. If the camera has a `switcherId`/`inputNumber`, it waits `atemDelayMs`, then switches the mixer program input. If no mic is active and `overview` is set, it goes to the overview camera. Stale executions are cancelled through `latestExecutionId`. `ruleActivity` feeds UI animations (`pending` → `firing` → `applied`/`failed`).
- **Tally**: `syncCameraTallies()` lights cameras whose input is on program (only with `tallyEnabled`).
- **Connection monitoring**: `connect()` starts the TCP control server and runs `runConnectionTest()`. After that, a 1 s interval calls each adapter's optional `checkConnection()`.
- **TCP control server** (`AutomationTcpServer`, default port 9999): commands `ON`/`OFF`/`STATUS`/`TEST CONNECTIONS`, guarded by `PTZ_CONTROL_TOKEN`.

### Plugin registry: `packages/core/plugin-registry.js`

A static array of plugin definitions. Each one has device types (`type`, `category`, `capabilities`, `defaultPort`, `settingsFields`) and a `createAdapter(device, context)` factory. "Installing" a plugin in the UI only adds its ID to `settings.installedPlugins`. Nothing is downloaded or loaded dynamically. Adding a device type means writing an adapter in `packages/adapters/`, registering it here and exporting it from `packages/adapters/index.js`.

`settingsFields` drive the device forms in the UI automatically (types: `text`, `password`, `select`; `advanced: true` hides a field behind an advanced toggle). `inputCount` is special-cased as a number in `normalizeFieldValue`.

### Categories and capabilities

Categories: `camera`, `microphone-system`, `video-mixer`, `video-conferencing`. Capabilities are contracts on adapter methods, and the core checks capabilities (not types) before calling them:

- `camera.preset.recall` → `recallPreset(n)` (presets 1–100); `camera.preset.save` → `savePreset(n)`; `camera.ptz` → `control(action)`; `camera.tally` → `setTally(bool)`
- `microphone.active-speakers` → EventEmitter emitting `speaker-change`, `getStatus().activeSpeakers`, `setSpeakerStatus(seat, active)`
- `mixer.program-input` → `changeProgramInput(n)`, `getStatus().programInput`; `mixer.preview-input` → `getStatus().previewInput`

Every adapter needs `getStatus()`, `connect({host, port})`, `disconnect()`, and optionally `updateConfig(device)` and `checkConnection()`. `state` must be one of `disconnected | connecting | connected | reachable | error`. Full details are in [docs/PLUGIN_DEVELOPMENT.md](docs/PLUGIN_DEVELOPMENT.md).

### Cisco RoomOS (`packages/adapters/cisco/`)

- `cisco-roomos` is a `video-conferencing` **parent** device with a `conferencing` block. `normalizeSettings` expands it into **managed child devices**: one `cisco-camera` per entry in `device.cameras`, plus a `cisco-mixer` (`<id>-mixer`) when there is more than one camera. Children carry `parentDeviceId`. They are regenerated on every normalize, and children in input are dropped. Child types are `managedOnly` (not user-creatable).
- `xapi-websocket.js` is a hand-rolled WebSocket client (no `ws` dependency) speaking JSON-RPC xAPI. `session-pool.js` shares one codec session between all adapters of the same codec, keyed by host/port/user/password-hash/tlsMode. Adapters extend `CiscoSessionConsumer`.
- `cisco-discovery.js` implements the plugin `actions` `discoverCameras` (reads `Status/Cameras/Camera`, connector `CameraControl/CameraId` and `Status/Video/Input/Source` to map camera → connector/source) and `identifyCamera` (short pan left/right). Both borrow a pooled session, so they reuse a live codec connection. The settings UI exposes them as "Kameras vom Codec einlesen" and "Testen", gated by the `conferencing.camera-discovery` capability.
- xGet responses may be the bare value or wrapped in the full path depending on firmware; parse both (see `unwrapPath`).
- `tlsMode`: `self-signed` (default), `strict`, `plain`.

### HTTP API: `apps/server/http-server.js`

Dependency-free `node:http`. Routes: `GET /api/status|settings|plugins`, `PUT /api/settings`, `PUT /api/automation`, `POST /api/connect`, `POST /api/plugins/:id/install|uninstall`, `PUT /api/microphones/:id/seats/:seat`, `POST /api/cameras/:id/control`, `POST /api/atem/:id/program`, `POST /api/devices/discover-cameras` / `identify-camera` (body `{ device, cameraId? }`, works on unsaved form values), SSE `GET /api/events` (status every 500 ms), `GET /healthz`. Also serves the built UI.

Basic auth is optional, but **required** when binding to a non-localhost host. The password must be ≥ 12 chars.

**Adding an endpoint touches three files:** `http-server.js` (route), `apps/electron/preload.js` (IPC bridge method), `apps/web/src/ui/api.js` (browser fetch method).

### Electron: `apps/electron/main.js`

Runs the device service and HTTP server in-process on `127.0.0.1` (port **3100** in dev, random port when packaged). The renderer is sandboxed (`contextIsolation`, no node integration) and reaches the API only via `window.ptzControl` → IPC → `fetch` to the local server. Settings live in `app.getPath('userData')/settings.json`. Auto-updates come from GitHub releases via `electron-updater` (manual check in the Help menu).

### Web UI: `apps/web/src/ui/`

`App.jsx` holds the global state (settings, status, plugins) and the tab navigation. `api.js` uses the Electron bridge when present, otherwise `fetch` (SSE, or polling once Basic-auth credentials are entered). Pages are in `pages/`. Note that `scenes.jsx` is the **rules** page (`RulesPage`).

## Environment variables

| Var | Default | Purpose |
| --- | --- | --- |
| `PTZ_HOST` / `PTZ_PORT` | `127.0.0.1` / `3000` | Headless HTTP bind |
| `PTZ_SETTINGS_FILE` | `./data/settings.json` | Settings path (Docker: `/data/settings.json`) |
| `PTZ_AUTH_USER` / `PTZ_AUTH_PASSWORD` | unset | Basic auth (set both or neither) |
| `PTZ_CONTROL_HOST` / `PTZ_CONTROL_PORT` | `127.0.0.1` / `9999` | TCP automation control |
| `PTZ_CONTROL_TOKEN` | empty | TCP control token, sent as `AUTH <token>`; required (≥ 16 chars) for non-loopback binds |

## Conventions and gotchas

- **Language**: UI text, error messages thrown to the UI, console logs, the Electron menu and the plugin docs are **German**. Keep new user-facing strings in German. Code identifiers and comments are English.
- **Indentation is mixed.** Match the file: tabs in `packages/core/*`, `apps/electron/main.js`, `apps/web/src/ui/App.jsx` and the pages, the Cisco adapters; 2 spaces in `apps/server/*`, `apps/electron/preload.js`, `dev-runner.js`, `apps/web/src/ui/api.js` and some older adapters.
- **Persisted identifiers**: plugin IDs (`org.jonasspaller.ptz_framer.*`), device `type` strings and device IDs are stored in users' `settings.json`. Never rename them without adding a migration in `normalizeSettings` (and bump `schemaVersion` in both `device-service.js` and the `defaultSettings` in `App.jsx` if the shape changes).
- **No credentials in status**: `getStatusSnapshot()` strips `username`/`password` from device configs. Adapters must not put credentials into `getStatus()`.
- **Validation is by normalization**: inputs are clamped, sliced and defaulted by hand rather than rejected. There is no schema library. Follow the same style.
- Root `package.json` holds all runtime dependencies. Workspace `package.json` files are mostly placeholders. `electron-builder` packages `apps/web/dist`, `apps/electron`, `apps/server` and `packages`.

## Verifying changes

There are no automated tests. To verify a change:

1. `npm start` (or `npm run build && npm run serve` for the headless path).
2. In the UI, install the relevant plugin, add or configure a device and run the connection test.
3. Trigger the affected action (manual camera control, mixer input, mic toggle, or a rule with automation on).
4. For TCP control: `printf 'STATUS\n' | nc 127.0.0.1 9999` (if `PTZ_CONTROL_TOKEN` is set, send `AUTH <token>` first; a non-loopback bind requires a token of ≥ 16 chars without whitespace).
