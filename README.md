# RoboDock

Open firmware and a browser app for the **MATRIX Mission Go!** robot kit
(MA321: Arduino UNO R4 WiFi on a MATRIX Mini R4, MJ5 controller), made for the
LOM 2027 Undersea Core Contest.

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

**Site:** https://alikhan-yessaly.github.io/robodock/ (Demo mode works without a robot)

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
