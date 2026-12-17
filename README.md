# PTZ_Framer

PTZ_Framer is an application to control PTZ cameras based on conferencing microphones.

It's intended to give users an easy solution to a typical conference setup consisting of a microphone system and one or multiple PTZ cameras. It reads which microphone gets activated and calls presets on the cameras based on user-defined rules. If configured it can also change the input of your video-switcher when using multiple cameras!

## What' supported?

Currently supported devices:

### Microphone systems:

- Shure MXCW

### PTZ cameras

- Panasonic PTZ

### Video Switchers

- BlackmagicDesign ATEM series

## Features

In PTZ_Framer you can let the software work automatically or you can turn off the automation an control the devices manually.

If automation is enabled, PTZ_Framer will evaluate the user-defined rules, listens to which microphone gets turned on, calls a camera preset and switches the video-switcher.

You can also manually change the input of the video switcher, pan/tilt the cameras und turn off microphones.

### Microphone list

PTZ_Framer remembers which microphone gets turned on last. This allows to change back to the speaker who spoke before the current one. In this list you can also turn of microphones.

### Debounce and video-switcher delay

You can configure a debounce betwenn 0 - 10 seconds. If a speaker just wants to say something quick and turns off his microphone before the delay runs out, the camera wont switch allowing for a smoother meeting experience with fewer ultra-quick camera changes.

The video switcher delay allows you to configure the time the video-switcher waits before switching inputs. This is to let the camera finish calling the preset and switching afterwards, to - again - allow for a smoother meeting experience.

### Tally

If you want you can let the cameras show their tally light. This is only possible when a video-switch is configured, because calling the tally is based in it's program output.

### Overview cam

If you use one camera for an overview you can configure PTZ_Framer to switch bac to this camera when no microphone is active.

### Automatic rule definition

If you only use one camera and one microphone system you can auto-assign rules. You just define how many mics you have and the software create rules like "Microphone 1 calls cam-preset 1", "microphone 2 calls cam-preset 2", and so on.

## NDI preview

The camera control page can show a live NDI preview (about 10 fps, max. 640 px wide, no audio) of cameras whose streaming mode is set to NDI or NDI|HX.

The preview needs the NDI runtime on the machine that runs PTZ_Framer (the server, when using the web interface). PTZ_Framer looks for it in this order:

1. `PTZ_NDI_LIB` (optional, full path to the library file)
2. the bundled runtime: `resources/ndi` in packaged apps, `vendor/ndi/<platform>-<arch>` when running from source
3. `NDI_RUNTIME_DIR_V6`, `NDI_RUNTIME_DIR_V5` and the default install locations

When running from source, download the runtime once with `npm run fetch:ndi`. This accepts the NDI SDK license agreement. On Windows, the script runs the SDK installer silently and needs administrator rights.

The Docker build (`docker compose build`) downloads the runtime automatically and thereby also accepts the NDI SDK license agreement.

### Virtual NDI video mixer

The plugin "Virtueller NDI-Videomischer" acts like a simple video switcher without any hardware. Add the mixer, assign cameras to it in the settings, and PTZ_Framer publishes the selected camera as a new NDI source (default name `PTZ_Framer Program`).

- One input per assigned camera, numbered in device order. Switching happens through rules or on the video mixer page.
- Hard cuts only, no audio.
- If the program camera delivers no video for 2 seconds, the overview camera is sent instead. If that has no video either, or is not assigned to the mixer, the output is black.
- The output starts with the app and is full-bandwidth NDI (over 100 Mbit/s at 1080p). All inputs stay connected, so CPU and network load grow with the number of cameras. Resolution and frame rate follow the camera on air.

- Receivers connect to PTZ_Framer, so the firewall must allow incoming connections for the app. Windows and macOS may ask when the output starts for the first time.
- In Docker, the output is only visible on the network with `network_mode: host`. The default bridge network blocks NDI discovery and the dynamic NDI ports.

NDI® is a registered trademark of Vizrt NDI AB. More information: https://ndi.video

## External control

PTZ_Framer listens on TCP port 9999 by default. The TCP Server controls the global scene automation state and can run manual connection tests while leaving manual camera and mixer controls available.

You can use the following commands:

| Command | Response | Effect |
| --- | --- | --- |
| `STATUS` | `STATUS ON` or `STATUS OFF` | Read global automation state |
| `ON` or `AUTOMATION ON` | `Automation turned on` | Enable rule execution |
| `OFF` or `AUTOMATION OFF` | `Automation turned off` | Pause rule execution and cancel pending rule changes |
| `TEST CONNECTIONS` | `CONNECTION TEST OK n/n`, `CONNECTION TEST FAILED n/n - ...`, or `CONNECTION TEST NO_DEVICES` | Run a manual device connection test and refresh device statuses |