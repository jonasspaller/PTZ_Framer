# PTZ Mic Control

Electron + React application for directing PTZ cameras, microphones, and video mixers through installable built-in device plugins.

## Development

- JavaScript only; no TypeScript.
- `npm install`
- `npm start`
- `npm run build`
- On macOS, create a Windows installer with `npm run package:win` (cross-platform packaging can require Windows build tooling/Wine).

The repository is organized as npm workspaces: `apps/web` contains the React interface, `apps/server` provides HTTP/SSE, `apps/electron` packages the desktop shell, and `packages/core` plus `packages/adapters` contain shared device logic. Electron restarts automatically when files in its app, the server, or shared packages change. Vite continues to hot-reload the web interface.

## Electron updates and releases

Installed Electron builds can check for updates from **Hilfe → Nach Updates suchen…**. The app asks before downloading, shows download progress in the Help menu, then offers to restart and install. If installation is deferred, the downloaded update installs the next time the app exits. Docker deployments do not use this updater; publish and deploy a new GHCR image instead.

To publish a Windows release, update the root `version` in `package.json`, commit and push the change, then push a matching version tag (for example `v0.1.2`). The `Publish Electron release` GitHub Actions workflow builds the NSIS installer and uploads it plus the updater metadata to a published GitHub Release. The repository Actions setting must allow the workflow's `GITHUB_TOKEN` to write contents/releases. For a local release, use `GH_TOKEN` with permission to publish releases and run `npm run publish:win`.

Developers adding built-in device plugins should start with [Plugin Development](docs/PLUGIN_DEVELOPMENT.md). The current catalog activates plugins bundled with the application; loading third-party packages from disk or an online store is not implemented yet.

## HTTP API server

The same device service can run without Electron and exposes the React interface, JSON API, and live status stream:

```sh
npm run build
npm run serve
```

By default the server listens on `127.0.0.1:3000` and stores settings in `data/settings.json`. Set `PTZ_SETTINGS_FILE` to choose another settings file, `PTZ_HOST` to change the bind address, and `PTZ_PORT` to change the port. The Vite development server proxies `/api` to `127.0.0.1:3100`, which is the API port used by the Electron development app. Vite builds the web application into `apps/web/dist`.

The API provides `GET /api/settings`, `PUT /api/settings`, `GET /api/status`, `PUT /api/automation`, `POST /api/connect`, camera and ATEM control endpoints, microphone status control, and `GET /api/events` as a Server-Sent Events stream of device and rule status. Electron keeps its narrow preload bridge, which now forwards its calls to the same local HTTP API.

The standalone server binds to loopback by default. The Docker Compose deployment requires HTTP Basic Auth credentials from `.env`; by default its published port is limited to the Docker host. To access it from the LAN, set `PTZ_PUBLISH_ADDRESS=0.0.0.0` in `.env`. Basic Auth does not encrypt traffic, so use this only on a trusted LAN or put the service behind a TLS reverse proxy.

## Docker

The Docker image contains both the built web interface and API server. The settings file lives in the persistent `ptz-data` volume.

```sh
cp .env.example .env
# Set unique PTZ_AUTH_PASSWORD and PTZ_CONTROL_TOKEN values in .env.
npm run docker:up
```

Open `http://127.0.0.1:3000`. To stop the container, run `npm run docker:down`. The image is built locally from the repository; no separate GUI or API image is needed.

## TCP automation control

The control endpoint listens on TCP port `9999` by default. It controls the global scene automation state and can run the same manual connection test as the overview page, while leaving manual camera and mixer controls available. For network binding, use a token with at least 16 characters and no spaces:

| Command | Response | Effect |
| --- | --- | --- |
| `STATUS` | `STATUS ON` or `STATUS OFF` | Read global automation state |
| `ON` or `AUTOMATION ON` | `Automation turned on` | Enable rule execution |
| `OFF` or `AUTOMATION OFF` | `Automation turned off` | Pause rule execution and cancel pending rule changes |
| `TEST CONNECTIONS` | `CONNECTION TEST OK n/n`, `CONNECTION TEST FAILED n/n - ...`, or `CONNECTION TEST NO_DEVICES` | Run the manual device connection test and refresh device statuses |

The desktop app listens on `127.0.0.1:9999` by default, so another application on the same Windows PC can connect to `127.0.0.1`, TCP port `9999`. In Universe Control, configure its TCP Connector as a client and send `ON`, `OFF`, or `TEST CONNECTIONS` as ASCII. A line ending is optional; LF, CR, and CRLF are accepted. `STATUS` returns `STATUS ON` or `STATUS OFF`. `TEST CONNECTIONS` waits for all configured device checks and reports their results in one response. When a token is configured, authenticate each TCP connection first with `AUTH <token>` followed by a line ending; the server replies `OK AUTHENTICATED` before accepting commands. Set `PTZ_CONTROL_HOST`, `PTZ_CONTROL_PORT`, and `PTZ_CONTROL_TOKEN` to configure the endpoint. It binds to loopback by default; a non-loopback address requires a token of at least 16 characters. Docker publishes the TCP port on loopback by default; set `PTZ_CONTROL_PUBLISH_ADDRESS=0.0.0.0` to allow other LAN devices to reach it. Use this plaintext protocol only on a trusted network.

## Implemented first step

- Configure the IP and TCP port for Panasonic PTZ cameras and the MXCW system in **Einstellungen**.
- Persist the network settings as versioned JSON in Electron's per-user application data directory.
- Add and remove Panasonic PTZ cameras and Shure MXCW device entries; each device has a stable ID and its own address and port.
- Add Blackmagic ATEM switchers and establish a native ATEM UDP connection (port 9910 by default).
- Configure each ATEM for 4 or 8 physical inputs and switch its Program input from the **Videomischer** page, with live Program/Preview indication.
- Run a TCP reachability check for camera control ports and connect to the MXCW control port.
- Show success/failure state and connection errors in the overview.

The camera connection check confirms that the configured TCP port accepts a connection and queries the Panasonic `QID` command for the model number. When available, the detected model is saved in the camera settings; otherwise the manually configured model is kept. Panasonic PTZ preset recall uses the camera CGI interface (`#R00`–`#R99`) over HTTP and supports Basic or Digest authentication. Choose each camera model (for example AW-HW40, AW-UE150 or AW-UE80), and configure its account and optional ATEM input assignment in **Einstellungen**. Existing AW-UE80 settings are migrated to the generic Panasonic PTZ device type. Panasonic publishes interface specifications by model family, so available commands can vary by camera and firmware. **Szenenregeln** map seats to camera presets; selecting a camera also selects its configured ATEM input. The newest active seat determines the camera; when it turns off, control returns to the previously activated seat that has a rule. When all microphones are off, the optional **Overview Kamera** is selected and uses that camera's ATEM input assignment as well. The global **Tally anzeigen** setting follows the ATEM Program input and controls the red tally light on cameras assigned to matching inputs. A global debounce delay (default 1.5 seconds) applies to changes and overview return. The ATEM program input switches 2 seconds after the camera preset command by default; this delay can be configured separately.

## Integration points

- `packages/adapters/panasonic-camera.js`: camera port reachability check, authenticated Panasonic PTZ/zoom/focus control, autofocus mode, and preset recall/save.
- `packages/adapters/shure-mxcw.js`: TCP connection to the MXCW third-party control endpoint (default port 2202), including active microphone state parsing and activation-order tracking.
- `packages/adapters/blackmagic-atem.js`: ATEM UDP session using `atem-connection`.
- `packages/adapters/automation-tcp-server.js`: line-delimited TCP endpoint for global automation commands.
- `packages/core/device-service.js`: central device orchestration, persisted rule normalization, and speaker activation dispatch.
- `apps/server/http-server.js`: HTTP routes, static web serving, and live status stream.
- `apps/electron/main.js`: desktop window lifecycle and bridge to the shared HTTP API.

The renderer has no direct Node access. Network connections belong in the Electron main process and should be exposed to React through a narrow IPC API.
