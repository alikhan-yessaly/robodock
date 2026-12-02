# Developing RoboDock (and your fork)

## The loop

1. Fork the repository on GitHub.
2. Change the firmware in `firmware/robodock` (or the site in `web/`).
3. Build and flash locally:

   ```bash
   tools/robodock flash
   ```

4. Push. GitHub Actions builds the firmware on every push (`ci.yml`), and
   the built `.bin` is attached to the run.
5. Tag a release (`git tag v0.2.0 && git push --tags`). `release.yml`
   makes a GitHub Release with the `.bin`, its SHA-256 and `manifest.json`.
6. Turn on Pages once (Settings → Pages → Source: GitHub Actions).
   `pages.yml` publishes the site and the newest release's firmware to
   `https://<owner>.github.io/<repo>/`.

Your teams can then flash your build from your own site, or from the official
site's Install page via **A fork's build** with `owner/repo`.

No secrets are needed anywhere: the workflows use GitHub's built-in token.

## Local tools

`tools/robodock` is Python with the standard library only (Windows also needs
`pip install pyserial` for the serial commands).

```bash
tools/robodock setup
```

That installs the board core and the library versions pinned in
`firmware/robodock/sketch.yaml`, the same ones CI uses. Then:

| Command | Does |
| --- | --- |
| `build` | compile to `build/robodock.bin`; the version comes from `git describe` |
| `flash [--bin FILE]` | build (or take FILE) and upload over USB |
| `status`, `describe`, `params` | read the robot |
| `set KEY VALUE`, `save` | change a setting, keep it |
| `backup FILE`, `restore FILE` | everything on the robot, to and from a file |
| `match on\|off` | match mode from the next restart |
| `req /path?query` | any protocol request |
| `console "help"` | hardware checks on the USB console |
| `monitor` | print everything the robot writes |

`--port PORT` (or `ROBODOCK_PORT`) picks the board when several are plugged in.

## Firmware map

| File | What it is |
| --- | --- |
| `robodock.ino` | states (READY, AUTO, BUFFER, TELEOP, FREE PLAY, TEST), menu, `/status`, `/describe` |
| `config.h` | pins, defaults, timing, `PROTO_VERSION` |
| `params.*` | the settings table: key, default, range, decimals, setup/live |
| `store.*` | flash storage (data flash, block-batched writes) and the address map |
| `net.*` | the request API over USB and Bluetooth |
| `pair.*` | Bluetooth pairing: screen code once, then HMAC with a saved key |
| `matchmode.*` | match mode flag and the boot-button check |
| `teleop.*` | driving with the MJ5 |
| `binds.*` | MJ5 button bindings and macros |
| `autonomous.*`, `paths.h` | built-in programs and the path follower |
| `slots.*` | path slots sent from the site |
| `robot.*`, `odom.*`, `line.*` | hardware: drive, servos, sensors, odometry, line sensor |
| `tests.*`, `log.*` | hardware checks and the log buffer |

Storage map (data flash): 50..73 IMU calibration (MatrixMiniR4), 128.. params,
400..427 program choice and the mid-match mark, 428..431 match mode, 432..447 name, 448..535 pairing
keys, 1024..3455 path slots, 3456..3571 MJ5 bindings.

## Adding things

- **A setting**: append a row to `TABLE` in `params.cpp` and an id in
  `params.h`. It shows on the site's Settings page automatically (`/describe`).
  Append only: the stored values are matched by position.
- **An MJ5 action or macro op**: add it to the enums and name tables in
  `binds.*`; the site lists it from `/describe`.
- **A path step op**: add it in `autonomous.h` / `autonomous.cpp` and to the
  `ops` list in `describeJson`. The site's step editor needs a label for it in
  `web/i18n.js` (`pop.<name>`).
- **A request**: add a branch in `Net::serve`, and to `docs/protocol.md`.

Bump `PROTO_VERSION` only when an existing request or reply changes shape.
Additions that old clients can ignore don't need a bump.

## RAM

The UNO R4 has 32 KB of RAM and the heap is about 8 KB. Stream JSON with
`Net::Out` instead of building `String`s, and prefer static buffers to
`malloc` for anything large: `/status` shows heap use (`heap`).

## The site

`web/` is plain HTML, CSS and JavaScript modules with no build step. Serve it
locally:

```bash
python3 -m http.server 8770 --directory web
```

Then open http://localhost:8770. Web Bluetooth and Web Serial work on
`localhost` without HTTPS. The **Demo robot** button runs the whole site
without a robot.

Text lives in `web/i18n.js`: English first, other languages fall back to it key
by key.
