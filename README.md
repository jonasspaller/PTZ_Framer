# PTZ_Framer

PTZ_Framer is an application to control PTZ cameras based on conferencing microphones.

It's intended to give users an easy solution to a typical conference setup consisting of a microphone system and one or multiple PTZ cameras. It reads which microphone gets activated and calls presets on the cameras based on user-defined rules. If configured it can also change the input of your video-switcher when using multiple cameras!

## What' supported?

Currently supported devices:

### Microphone systems:

- Shure MXCW (TCP port 2202)
- Shure MXC, formerly DIS DCS 6000 / DIS-CCU (TCP port 3142)

### PTZ cameras

- Panasonic PTZ

### Video Switchers

- BlackmagicDesign ATEM series

Device support is provided by **connectors**. Install the connectors you need on the *Connectors* page; their device types then become available in the settings. Developer documentation: [docs/CONNECTOR_DEVELOPMENT.md](docs/CONNECTOR_DEVELOPMENT.md).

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

## External control

PTZ_Framer listens on TCP port 9999 by default. The TCP Server controls the global scene automation state and can run manual connection tests while leaving manual camera and mixer controls available.

You can use the following commands:

| Command | Response | Effect |
| --- | --- | --- |
| `STATUS` | `STATUS ON` or `STATUS OFF` | Read global automation state |
| `ON` or `AUTOMATION ON` | `Automation turned on` | Enable rule execution |
| `OFF` or `AUTOMATION OFF` | `Automation turned off` | Pause rule execution and cancel pending rule changes |
| `TEST CONNECTIONS` | `CONNECTION TEST OK n/n`, `CONNECTION TEST FAILED n/n - ...`, or `CONNECTION TEST NO_DEVICES` | Run a manual device connection test and refresh device statuses |