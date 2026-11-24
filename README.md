# PTZ Mic Control

Electron + React application for automatically directing two Panasonic AW-UE80 cameras based on active Shure MXCW microphones. The UI and secure Electron boundary are in place; device control is currently a scaffold and does not issue camera movement commands yet.

## Development

- JavaScript only; no TypeScript.
- `npm install`
- `npm start`
- `npm run build`
- On macOS, create a Windows installer with `npm run package:win` (cross-platform packaging can require Windows build tooling/Wine).

In development, Electron restarts automatically when a file under `electron/` changes. Vite continues to hot-reload renderer files.

## Implemented first step

- Configure the IP and TCP port for both AW-UE80 cameras and the MXCW system in **Einstellungen**.
- Persist the network settings as versioned JSON in Electron's per-user application data directory.
- Add and remove Panasonic AW-UE80 and Shure MXCW device entries; each device has a stable ID and its own address and port.
- Add Blackmagic ATEM switchers and establish a native ATEM UDP connection (port 9910 by default).
- Configure each ATEM for 4 or 8 physical inputs and switch its Program input from the **Videomischer** page, with live Program/Preview indication.
- Run a TCP reachability check for camera control ports and connect to the MXCW control port.
- Show success/failure state and connection errors in the overview.

The camera connection check confirms only that the configured TCP port accepts a connection. Panasonic AW-UE80 preset recall uses the camera CGI interface (`#R00`–`#R99`) over HTTP and supports Basic or Digest authentication. Configure the camera account in **Einstellungen** when authentication is enabled. The MXCW adapter requests active microphone states on TCP 2202 and tracks subsequent status reports in activation order. **Szenenregeln** map seats to camera presets and optional ATEM program inputs. The newest active seat determines the camera; when it turns off, control returns to the previously activated seat that has a rule. When all microphones are off, the optional **Overview Kamera** is selected. A global debounce delay (default 1.5 seconds) applies to changes and overview return. The ATEM program input switches 2 seconds after the camera preset command by default; this delay can be configured separately.

## Integration points

- `electron/adapters/panasonic-camera.js`: camera port reachability check, authenticated AW-UE80 PTZ/zoom/focus control, autofocus mode, and preset recall/save.
- `electron/adapters/shure-mxcw.js`: TCP connection to the MXCW third-party control endpoint (default port 2202), including active microphone state parsing and activation-order tracking.
- `electron/adapters/blackmagic-atem.js`: ATEM UDP session using `atem-connection`. Add program/preview input switching here for the later scene rules.
- `electron/adapters/universe-tcp-server.js`: line-delimited TCP server scaffold for future Universe Control commands. Define the command format before enabling it on a network interface.
- `electron/services/device-service.js`: central device orchestration, persisted rule normalization, and speaker activation dispatch.

The renderer has no direct Node access. Network connections belong in the Electron main process and should be exposed to React through a narrow IPC API.
