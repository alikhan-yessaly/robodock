# RoboDock protocol (PROTO_VERSION 2)

The website and `tools/robodock` both talk to the robot with the same small
request/reply protocol. Bump `PROTO_VERSION` in `firmware/robodock/config.h`
whenever a request or a reply changes shape: the site warns when the robot and
the site disagree.

## Links

| Link | How | Trust |
| --- | --- | --- |
| USB cable | serial, 115200 baud | always trusted (physical access) |
| Bluetooth LE | Nordic UART Service | needs pairing (below) |

Bluetooth UUIDs (any BLE terminal app can talk to them):

- service `6e400001-b5a3-f393-e0a9-e50e24dcca9e`
- RX (write, client to robot) `6e400002-b5a3-f393-e0a9-e50e24dcca9e`
- TX (notify, robot to client) `6e400003-b5a3-f393-e0a9-e50e24dcca9e`

The robot advertises as `robodock-XXXX` (last 4 hex digits of its Bluetooth
address). In match mode Bluetooth is never started.

## Framing

```
request:  @@G /path?key=value&key=value\n
reply:    @@R <code> <content-type>\n<body>\n@@E\n
```

- Codes are HTTP-like: 200 OK, 400 bad arguments, 401 not paired, 403 refused,
  404 unknown path, 409 not now (wrong state), 500 flash write failed,
  503 busy (a program is running).
- Values in the query are URL-encoded. Requests are at most 512 bytes
  (`BLE_LINE_MAX`).
- On USB, lines that don't start with `@@G` go to the text console (robot
  tests, `help`); log text the robot prints never starts with `@@`.
- On Bluetooth, replies arrive in notify chunks; join them until `@@E\n`.
  Read-only replies longer than the 1 KB buffer are regenerated and sent in
  windows; this is invisible to the client.
- One request at a time: wait for `@@E` before sending the next.
- Bluetooth is polled every 100 ms while idle or driving, so a request can wait
  up to 100 ms. It is not polled while an autonomous program runs.

## Pairing (Bluetooth only)

Over Bluetooth every request except `/hello`, `/pair` and `/auth` answers 401
until the link is authenticated.

First time, robot on its READY screen:

1. `/pair` makes the robot show a 6-digit code on its screen for 60 s
   (409 if not in READY).
2. `/pair?code=123456` returns `{"slot":n,"key":"<32 hex>"}`, and the link is
   authenticated. Keep `{slot, key}`; the site stores it in localStorage under
   the robot's name. Five wrong codes cancel the code.

Every later connection:

1. `/hello` returns `{"name","proto","fw","link","auth":false,"nonce":"<32 hex>"}`.
2. `/auth?slot=n&mac=<64 hex>`, where `mac = HMAC-SHA256(key, nonce)` (the
   nonce as its 32-character text). 200 means authenticated; 403 means pair again.

The robot remembers 4 browsers; a fifth replaces the oldest. Forget all:
`/unpair`, or hold UP and DOWN while switching the robot on.

## Requests

### Robot

| Request | Reply |
| --- | --- |
| `/hello` | `{"name","proto","fw","link","auth"[,"nonce"]}` (always allowed) |
| `/status` | JSON: `state`, `batt` (V), `low` (battery below the `batt_warn` setting), `build`, `sel` (program), `pad` (MJ5 seen), `btns` (MJ5 button bits), `stuck` (button bits held since the MJ5 was first seen and ignored until released; normally 0, see below), `macro`, `color`, `hue`, `dist` (mm), `yaw`, `odom` ([x mm, y mm, heading, slip]), `servos` ([[position, angle] x4]; position −1 = sent to a raw angle), `sver` (servo table version), `match`, `pver`, `psaved` (false: unsaved params, servo, Grab or button changes), `restart` (a setting read at boot changed since this boot: restart to apply), `oled` (screen lines), `ok` (fitted sensors answering), `line`/`lerr`/`ljn` (line sensor, if fitted), plus diagnostics (`loop`, `heap`, `enc`, `test`, `rec`, `wdt`). While a program runs: `{"busy":true,"state","ms"}` |
| `/describe` | what this firmware can do; the site builds its forms from it (see below) |
| `/params` | parameter values and the program list (`autos`) |
| `/select?i=N` | choose program N (as the robot's DOWN button) |
| `/run`, `/stop` | start / stop the selected program |
| `/free` | free play (drive with the MJ5, no match clock) |
| `/btn?b=up` or `b=down` | press the robot's own button |
| `/reboot` | restart after the reply has been sent |
| `/match` | `{"now":bool,"next":bool}`; `/match?on=1` or `on=0` sets it from the next restart |
| `/log?since=N[&until=M]` | first line: next `since`; then up to 700 bytes of log text |
| `/test?id=NAME&a=&b=` | run a robot test (see `help` on the USB console) |
| `/rec` | CSV of the last test recording: `t,cl,cr,el,er,yaw10` |

### Settings

| Request | Reply |
| --- | --- |
| `/set?k=KEY&v=INT` | set one parameter now (clamped to its range); 400 if unknown |
| `/save` | save parameters, button bindings and servos to flash; 500 if the flash write failed |
| `/defaults` | all parameters back to defaults (not saved until `/save`) |
| `/line?cal=1` / `cal=0` | start / finish line-sensor calibration (409 without a sensor) |

Values are integers. A parameter with `dec: 2` is shown as value / 100 (for
example `cal_wheel` 6500 = 65.00 mm). Parameters of kind `setup` (ports,
sensors, directions, wheel/track) take effect after a restart; `live` ones
apply at once.

### Servos and positions

Servo S (0..3) is the one on RC(S+1); a servo with an empty name is not used.
Each has up to 6 named positions in fixed slots (an empty name = empty slot,
so deleting one never renumbers the others). Names: A–Z, 0–9, `_`, at most 8.
Grab (dip, close, rise) and Release use the servos and position slots picked
with `/grabcfg`, so any names work. Robots saved before that setting existed
take it once from the old roles and names (`role` 1 = gripper `OPEN` / `CLOSED`,
2 = arm `DOWN` / `DIP`); `role` is otherwise unused and kept for old backups.
At boot each used servo goes to its `boot` position. Changes apply at once;
`/save` keeps them.

| Request | Reply |
| --- | --- |
| `/servos` | `{"ver","servos":[{"name","role","boot","lo","hi","ms","hs","sm","at","angle","pos":[[name,angle] x6]} x4],"grab":{"gs","close","open","as","dip","down","only"}}` (−1 = not set) |
| `/servo?s=S&p=P` | move servo S to position P now (READY and free play) |
| `/servo?s=S&a=ANGLE` | move to a raw angle (clamped to `lo`..`hi`) |
| `/servo?grab=1` | run Grab now |
| `/servocfg?s=S&name=&role=&boot=&lo=&hi=&ms=&hs=&sm=` | change any of these; `name=` (empty) frees the servo; a role moves from any other servo; `hs` = hold speed (deg/s, 1..255, default 60) and `sm` = step list (bit p: position p is a step; default all) for servo buttons. `/servos` reports both |
| `/pos?s=S&p=P&name=NAME&a=ANGLE` | set a position (moving the servo if it is there now); `name=` (empty) deletes it |
| `/grabcfg?gs=&close=&open=&as=&dip=&down=&only=` | which servo and positions Grab uses (any subset; −1 = none): gripper servo `gs` closes to `close`, Release opens to `open`; arm servo `as` dips to `dip` (−1: no dip) and returns to `down`. `only=1`: dip only when the arm is at `down` or `dip`, else just close |

### Button bindings and macros

A new robot comes with two example macros: GRAB (macro 1, on R1: with the arm at
DOWN it dips, closes the gripper and rises back; otherwise it only closes) and
RELEASE (gripper OPEN). Bindings saved by older firmware are kept; buttons on the
built-in `grab` action move to the GRAB macro.

| Request | Reply |
| --- | --- |
| `/binds` | `{"map":[[action, servo, position, position2] x16],"macros":["hex",x4],"names":["GRAB",x4]}` |
| `/bind?b=0..15&a=ACTION&s=&p=&q=` | bind a button now; `servo_go` uses `s`, `p`; `servo_toggle` flips `s` between `p` and `q`; `servo_btn` (servo button) uses `s`, `p` and `q` = bit 0 up (towards higher angles), bit 1 hold moves, bits 2-3 tap: 0 nothing, 1 step to the next step-list position that way, 2 go to position `p`, 3 run macro `p`. A tap acts on release (< 0.3 s); a hold moves the servo at its hold speed (half in slow mode) within its limits; 403 for the fixed buttons (triangle = activate, circle = emergency stop, LOM rules) |
| `/bind?defaults=1` | default layout |
| `/macro?i=0..3&d=HEX` | set a macro: 6 hex digits per step (op, arg low byte, arg high byte), up to 12 steps. `servo`: low = servo, high = position; `wait` / `beep`: ms; `skip`: low = servo, high = position \| n << 4 (if the servo is not at that position, skip the next n steps). An empty `d` clears the macro and its name |
| `/macro?i=0..3&name=NAME` | name it: A-Z 0-9 _, up to 8 (empty: no name). Paths find macros by name |
| `/macro?i=0..3&run=1` | try it now; 409 unless the robot is driving (free play / teleop) |

Button bits (also in `/status` `btns`): 0 select, 1 L3, 2 R3, 3 start, 4 up,
5 right, 6 down, 7 left, 8 L2, 9 R2, 10 L1, 11 R1, 12 triangle, 13 circle,
14 cross, 15 square.

A START bit (8) that is already down when the MJ5 is first seen (power-on, or
the MJ5 coming back after a lost link) is ignored until it has been read
released once: `btns` shows 0 for it and `stuck` shows the ignored bits (8).
On a healthy robot `stuck` is 0.

Actions and macro ops are listed by name in `/describe` (`binds.actions`,
`binds.ops`); the id is the position in that list.

### Path slots

8 slots of up to 40 steps each. A used slot appears in the robot's program
menu, between "Manual drive" and "Match no auto"; clearing it removes it.

| Request | Reply |
| --- | --- |
| `/slots` | `{"max":8,"steps":40,"slots":[{"i","name","n"}...]}` (used slots only) |
| `/slot?i=S&at=K&d=HEX` | write steps K.. (14 hex digits per step, at most 20 steps per request); the slot reads as empty until committed |
| `/slot?i=S&n=N&crc=8HEX&name=TEXT` | commit: the robot reads the N steps back and checks the CRC-32 (zlib/IEEE) of their 7×N bytes; 409 on mismatch (slot stays empty) |
| `/slot?i=S` | read back: `{"i","name","n","d":"hex"}` |
| `/slot?i=S&clear=1` | empty the slot |

Names are at most 15 characters.

#### Step format

7 bytes, little-endian: `op u8, flags u8, a i16, b i16, speed i8`.

| op | Step | a | b |
| --- | --- | --- | --- |
| 0 | move to a point | x mm (forward) | y mm (left) |
| 1 | servo | servo 0..3 | position 0..5 (angle with flag 8) |
| 2 | grab (dip, close, rise; a plain close with the arm not down) | | |
| 3 | wait | ms | |
| 4 | turn to heading | degrees, left positive | |
| 5 | arc | end heading in 0.1° | radius mm (+ left, − right) |
| 6 | until (drive straight until a sensor triggers) | distance limit mm | condition value (see below) |
| 7 | follow (follow the line) | distance limit mm | steering gain, 0.1 power per error unit (0 = 8.0) |
| 8 | turn power for the turns that follow | power 0..100 (0 = `turn_speed`) | |
| 9 | start pose (the robot ignores it) | start x mm (field) | start y mm (field); `speed` = heading ÷ 2 (floor), flags = the odd degree |
| 10 | run controller macro | macro 0..3 | — (each step waits; then the last servo it moved) |

Coordinates and headings are in the start frame: where the robot stood when
the program was activated, x forward, y left.

Flags: 1 drive backwards, 2 don't wait for the servo (it moves while the robot
drives on), 4 flow (don't stop at the end of this move; an arc follows),
8 angle (a servo step's `b` is an angle, not a position).
`speed` caps the drive power for moves, arcs and `until`; 0 uses `drive_speed`.

**until** (op 6) drives straight on the held heading, like a move, until a
sensor condition holds or `a` mm have been driven, whichever comes first; then
the path goes on from where the robot stopped (later moves are absolute, so
they correct for the stop). The condition is in flags bits 4..6 (`flags >> 4 &
7`): 0 distance sensor reads less than `b` mm (0 = the `near_mm` setting), 1
colour sensor reads colour id `b` (as `/status` `color`: 0 black, 1 violet, 3
blue, 4 cyan, 6 green, 7 yellow, 9 red, 10 white), 2 line sensor sees the line
on any channel, 3 line sensor sees a junction (`ljn` ≠ 0). Flag 1 drives
backwards. A step whose sensor is not fitted is skipped (the robot never drives
blind); the log says what happened (`until: hit after N mm` or `limit reached,
no trigger`). The sensors are read about every 20 ms. `/describe` lists the
conditions in `slots.until`.

**follow** (op 7) follows the line with the 10-channel line sensor: P-D
steering on the line error (`lerr`, as `Line::error()` computes it) on the drive
power, until a junction (`ljn` ≠ 0, ignored for the first 30 mm), `a` mm
driven, or the line is lost for 300 ms, whichever comes first; then the path
goes on. `speed` is the power cap (0 = `drive_speed`; never above 40). Skipped
without the line sensor. The log says why it stopped. Heading afterwards is
whatever the line made it; later moves are absolute, so they correct for it.

**turn power** (op 8) sets the power for the turns on the spot that follow:
the turn at the start of each move and each turn-to-heading step, until the next
op 8. Every path starts at 0, which uses the `turn_speed` setting. The site
sends one before a point whose turn power differs from the point before it.
Firmware older than this op refuses the whole path (unknown op), so the site
warns when the connected robot doesn't list `tpow` in `/describe` `slots.ops`.

**start pose** (op 9) is first in a path the site sends, when the robot lists
`pose` in `ops` and the path has room for it. The robot skips it. A browser that
didn't draw the path uses it to put the path back where it starts on the field;
without it the path is drawn from that browser's current start.

## /describe

```json
{
  "name": "robodock-5C8D", "proto": 2, "fw": "v0.1.0",
  "params": [{"k":"drive_speed","min":10,"max":100,"dec":0,"def":50,"kind":"live"}, ...],
  "ports": {"motor":["port_mot_l","port_mot_r"],
            "i2c":["port_line","port_mj5","port_color","port_dist"]},
  "servos": {"n":4, "positions":6, "name":8, "roles":["none","gripper","arm"],
             "role_pos":{"gripper":["OPEN","CLOSED"],"arm":["UP","DOWN","DIP","ASCEND"]}, "grab":true},
  "slots": {"n":8, "steps":40, "name":15,
            "ops":["move","servo","grab","wait","face","arc","until","follow","tpow","pose","macro"],
            "flags":{"rev":1,"nowait":2,"flow":4,"angle":8},
            "until":["dist","color","line","junction"]},
  "binds": {"buttons":["select",...], "fixed":{"triangle":"activate","circle":"estop"},
            "actions":["none","servo_go","servo_toggle","grab",...],
            "ops":["end","servo","grab","wait","beep","skip"], "macros":4, "steps":12}
}
```

`kind` is `setup` (applied after a restart: ports, sensors, directions,
geometry) or `live` (applied at once). `/params` gives the current values:
`{"pver","autos":[program names],"params":[[key,value,min,max,dec,def],...]}`;
`pver` changes whenever a value changes, and `/status` carries it too, so a
client knows when to fetch `/params` again.

A fork that adds a parameter, an action or a step op appears on the official
site without changes there, as long as `PROTO_VERSION` stays the same.

## Parameters (defaults)

| Key | Range | What it does |
| --- | --- | --- |
| `drive_speed`, `turn_speed` | 10..100 | power for drives and turns in programs |
| `near_mm` | 20..500 | distance sensor "object near" threshold |
| `cal_wheel` | 30.00..120.00 mm | wheel diameter (setup) |
| `cal_track` | 50.0..350.0 mm | distance between the wheels (setup) |
| `cal_imu`, `cal_enc_l`, `cal_enc_r` | −1 / 1 | gyro and encoder directions (setup) |
| `cal_mot_l`, `cal_mot_r` | 0 / 1 | reverse a motor (setup) |
| `pid_turn_*`, `pid_move_*`, `pid_sync_*` | | the library's PID gains (×1000) |
| `arc_k`, `flow_ramp`, `flow_kp`, `arc_kp` | | smooth-path tuning |
| `port_mot_l`, `port_mot_r` | 1..4 | motor ports M1..M4 (setup) |
| `port_line`, `port_mj5`, `port_color`, `port_dist` | 1..4 | I2C ports (setup; defaults 1, 2, 3, 4) |
| `has_line`, `has_color`, `has_dist` | 0 / 1 | which sensors are fitted (setup) |
| `line_thr` | 0..100 | line sensor threshold |
| `batt_warn` | 0..15.00 V (0.01 V) | low-battery warning voltage, 0 = off. Default 7.00 V (2S 18650: 8.4 full, 6.8 empty) |
| `stick_fwd` | -4..4 | MJ5 axis for forward/back: 1 left X, 2 left Y, 3 right X, 4 right Y; negative = reversed, 0 = none |
| `stick_turn` | -4..4 | MJ5 axis for turning (same codes) |

`/describe` is the source of truth; this table is a guide.
