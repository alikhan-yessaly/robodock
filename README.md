# RoboDock

Open firmware and a browser app for the **MATRIX Mission Go!** robot kit
(MA321: Arduino UNO R4 WiFi on a MATRIX Mini R4, MJ5 controller), made for the
LOM 2027 Undersea Core Contest.

## Robodock v2 (beta)

**App:** https://alikhan-yessaly.github.io/robodock/ (try it with the demo robot)

v2 moves the robot's logic to the board's ESP32-S3 (the "brain": Bluetooth, paths,
settings, storage) and makes the RA4M1 an io board (motors, sensors, servos,
reflexes). The app is new: a live robot home, a full-screen path editor with zoom,
Drive, Match, Guided Setup (5 steps), Servos, Shape, Settings, Firmware (update over
Bluetooth or USB, first install with no jumpers, back to Arduino's stock firmware),
Diagnostics, and a build guide for the LOM 2027 demo robot. English, Russian, Kazakh.

- Firmware: `firmware/brain`, `firmware/io`, `firmware/shared`; build with `tools/robodock2 build all`.
- App: `web-v2/app/`; reference: [docs/v2.md](docs/v2.md).
- A `v2.*` tag builds both firmwares into a GitHub Release; Pages serves them to the app.

The old v1 app stays at https://alikhan-yessaly.github.io/robodock/v1/. The rest of
this page describes v1 (`firmware/robodock`, `web/`).

## Robodock v1

- **Install from the browser**: Chrome or Edge flashes the robot over USB. No
  Arduino IDE needed.
- **Set up over Bluetooth**: ports, motor / encoder / gyro directions, wheel
  and track, named servos and positions, and line-sensor calibration. Each browser pairs once
  with a code on the robot's screen.
- **MJ5 buttons and macros**: map any button to an action or a short macro.
  Triangle (start) and circle (emergency stop) stay fixed, per the rules.
- **Paths**: build step lists on the site and send them to 8 slots on the robot,
  checked with CRC-32.
- **Match mode**: Bluetooth fully off at the field. Hold UP while switching on.
- **Fork-friendly**: push to build, tag to release, and Pages hosts your own site
  and flasher. No secrets needed.

**v1 site:** https://alikhan-yessaly.github.io/robodock/v1/ (Demo mode works without a robot)

## Docs

- [Getting started](docs/getting-started.md): wiring, install, pairing, setup, match mode
- [Try the example](docs/example.md): ready paths, buttons and a macro for the Mission Go! kit
- [Match day checklist](docs/match-day.md): one printable page for the field
- [Student handout](docs/student-handout.md): one printable page for a first lesson
- [Developing](docs/developing.md): forks, local build and flash, firmware map
- [Protocol](docs/protocol.md): every request the robot understands

## Quick start (command line)

```bash
tools/robodock setup
```

```bash
tools/robodock flash
```

`tools/robodock` needs Python 3.8+ and
[arduino-cli](https://arduino.github.io/arduino-cli/).

## Licence

MIT, see [LICENSE](LICENSE). Third-party parts are listed in [NOTICE](NOTICE).
RoboDock is not made by or affiliated with MATRIX or Arduino.
