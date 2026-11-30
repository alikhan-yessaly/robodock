# Getting started

robodock is firmware and a website for the MATRIX Mission Go! robot kit
(MA321: an Arduino UNO R4 WiFi on a MATRIX Mini R4 board, with the MJ5
controller). Install the firmware once and set everything else up from the
browser over Bluetooth: ports, directions, servo angles, MJ5 buttons, paths.

## What works where

| Device | What you can do |
| --- | --- |
| Chrome or Edge on Windows, macOS, Linux, ChromeOS | everything |
| Chrome on Android | Bluetooth setup and paths (installing firmware needs a computer) |
| iPhone, iPad, Firefox | no Web Bluetooth: look around in Demo mode only |

## What you need

- The robot, built and charged, with the MJ5 controller.
- A USB-C **data** cable (charge-only cables don't work), for the first install.
- Chrome or Edge on a computer.

## Wiring (defaults)

| Port | Part |
| --- | --- |
| M2 / M1 | left / right drive motor |
| RC4 / RC3 | gripper / arm servo |
| I2C1 | 10-channel line sensor |
| I2C2 | **MJ5 receiver** (the example robot guide doesn't say where it goes) |
| I2C3 | colour sensor (off by default: tick it in Settings if fitted) |
| I2C4 | distance sensor (off by default: tick it in Settings if fitted) |

Wired differently? Change the ports on the site's Settings page after
connecting, save, and restart the robot.

## 1. Install the firmware

On the site's **Install** page:

1. Plug the robot into the computer with the USB cable.
2. Click **Install** and pick the board (Arduino UNO R4 WiFi) in the list.
3. Wait about 15 seconds. Don't unplug the cable.

Settings, paths and button mappings already on the robot are kept across
updates.

If it fails: use a data cable, close other programs that use the port (Arduino
IDE, serial monitors), unplug and replug. Still failing: double-press the
board's reset button, untick "Reset the board first" and try again.

Command line instead (needs [arduino-cli](https://arduino.github.io/arduino-cli/)):

```bash
tools/robodock setup
```

```bash
tools/robodock flash
```

## 2. Connect and pair

On the **Robot** page click **Connect (Bluetooth)** and pick `robodock-XXXX`,
the same name the robot shows on its screen. The first time, the robot shows a
6-digit code: type it on the site. The browser remembers the robot afterwards;
later connections need only the Connect click.

- Pairing works only on the robot's READY screen.
- Only one browser can be connected at a time.
- Private windows, or clearing the site's data, forget the key.
- Hold UP and DOWN while switching the robot on to make it forget every browser.

## 3. Set up

**Settings** page:

- *Robot setup* (applies after a restart): motor and servo ports, I2C ports,
  which sensors are fitted, motor / encoder / gyro directions, wheel diameter
  and track width.
- *Tuning* (applies at once): servo angles, speeds, PID gains. Try them while
  driving; **Save to robot** keeps them after power-off.
- Line sensor: **Calibrate**, slide it over the line and the floor a few
  times, then **Finish calibration**.

## 4. MJ5 buttons and macros

On the **Controller** page, click a button in the drawing and choose what it
does. Held buttons light up in the drawing. Triangle (start the program) and
circle (emergency stop) are fixed by the LOM rules; the sticks always drive.

A macro is up to 8 servo moves, waits and beeps. Bind a button to Macro 1-4
to run it while driving; press the button again to stop it.

Default layout: L1 arm up, L2 arm down, R1 gripper close (arm down: dip-grab),
R2 gripper open, d-pad down ascend, square slow mode, select sensor screen.

## 5. Paths

On the **Paths** page, draw the path on the **field map**: pick the starting
zone (Red A / B, Blue A / B), click the mat to add points, drag them, and add
gripper, arm, wait and turn actions at each point. Legs drive backwards by
default (the arm leads); a point can be a smooth corner the robot drives as an
arc. The map shows the robot's footprint along the path and marks in red where
it would hit a base leg, a pillar or cross the Center Line. The robot outline
is approximate, so try new paths slowly on the real field.

Press **Play** to watch the robot drive the path on the map at a rough real
speed: which way it faces on each leg, where the arm and gripper move, and
where it would hit something. The time next to Play is an estimate; it turns
red past the 28.5 s autonomous period.

The map turns the drawing into the list of steps the robot gets (drive to a
point, turn, arc, gripper, arm, wait), shown read-only under "Steps the robot
gets". Send it to one of 8 slots. **Edit** on a slot reads that path back
from the robot onto the map, from the starting zone picked on the map; so do
older path files. The robot checks
every upload with a CRC, so a damaged path never runs. Sent paths appear in
the robot's program menu (DOWN button); **Delete** takes one off the robot and
off the menu.

The menu is:

- **Manual drive**: drive with the MJ5, no match clock.
- your paths, in slot order: each one runs as a match (the path in the
  autonomous period, then teleop on the match clock).
- **Match no auto**: a match with no autonomous movement (the robot waits,
  then teleop on the match clock with the end-of-match beeps).

## 6. Match mode

In match mode the robot's Bluetooth is off; it drives and runs programs as
normal, and no laptop is needed at the field.

- Hold **UP** while switching on: match mode on (screen: MATCH ON). It stays
  on after every restart.
- Hold **DOWN** while switching on: Bluetooth back on, for setup.
- Or set it on the site's Match page; it starts at the next restart.

Match day: battery charged, match mode on, the right program chosen, MJ5
paired (screen: Pad OK).

## Backups

The Robot page's **Download backup** saves settings, bindings, macros, path
slots and match mode to a file; **Restore backup** puts it back. The command
line does the same over USB:

```bash
tools/robodock backup my-robot.json
```

```bash
tools/robodock restore my-robot.json
```
