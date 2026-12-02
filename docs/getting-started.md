# Getting started

RoboDock is firmware and a website for the MATRIX Mission Go! robot kit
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
| RC4 / RC3 | gripper / arm servo (named GRIPPER and ARM; any RC port can hold a named servo) |
| I2C1 | 10-channel line sensor |
| I2C2 | **MJ5 receiver** (the example robot guide doesn't say where it goes) |
| I2C3 | colour sensor (off by default: tick it in the Setup panel if fitted) |
| I2C4 | distance sensor (off by default: tick it in the Setup panel if fitted) |

Wired differently? Change the ports in the site's **Setup** panel after
connecting, then **Save and restart**.

## The site

The site is one window: the field map in the middle, menus and a toolbar on
top, panels on the left (Paths, Tuning, Setup, Controller, Robot) and the
selected point's settings on the right. On a phone the panels are tabs at the
bottom and open as sheets.

New to RoboDock? A small **Setup checklist** card walks you through these steps and ticks them off as you go. Hide it with ×; bring it back from **Help ▸ Setup checklist**.

## 1. Install the firmware

Open **Robot ▸ Install firmware…** (or the welcome card's first button):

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

Click **Connect** in the toolbar (or open the **Robot** panel), choose **Connect (Bluetooth)** and pick `robodock-XXXX`,
the same name the robot shows on its screen. The first time, the robot shows a
6-digit code: type it on the site. The browser remembers the robot afterwards;
later connections need only the Connect click.

- Pairing works only on the robot's READY screen.
- Only one browser can be connected at a time.
- Private windows, or clearing the site's data, forget the key.
- Hold UP and DOWN while switching the robot on to make it forget every browser.

## 3. Set up

- **Setup** panel (applies after a restart): ports on a drawing of the board,
  which sensors are fitted, motor / encoder / gyro directions, wheel diameter
  and track width. **Spin each wheel** (robot lifted) turns each wheel forward
  and says which direction to change. Then **Save and restart**.
- **Servos**, in the Setup panel (applies at once): give each servo you use a
  name (A–Z, 0–9, _, up to 8, like ARM or WRIST), its position at start, its
  angle limits and how long a move takes. A role tells Grab which servo is the
  gripper (needs positions OPEN and CLOSED) and which is the arm (UP, DOWN, DIP;
  ASCEND to hang; one button adds the positions a role needs). Each servo card
  also lists its named positions (up to 6: rename, add, delete; drag an angle
  and the real servo follows, **Go** moves it there, while the robot is idle or
  in free play) and a "try an angle" slider. Paths and buttons refer to servos
  and positions by name. **Save to robot** keeps them after power-off.
- **Tuning** panel (applies at once): speeds; the same servo positions, for
  quick changes at practice; sensor thresholds; curve and PID settings fold under
  their own headings. **Save to robot** in the toolbar keeps them after
  power-off; a dot on it means something isn't saved yet.
- Line sensor, in the **Robot** panel: **Calibrate**, slide it over the line
  and the floor a few times, then **Finish calibration**.
- Arc test, in the **Robot** panel under the curve settings: before using smooth
  corners on a real mat, put the robot on the floor with about 1 m of clear space,
  pick a radius (200 mm is a good start) and press **Start arc test**. The robot
  drives arcs by itself at rising power and finds where the tyres begin to slide;
  **Use** sets the arc power (`arc_k`) to what held, then **Save to robot**. The
  map's time estimate follows that setting. Still approve the path on the real robot.

## 4. MJ5 buttons and macros

In the **Controller** panel, every button is listed with what it does; pick
another action from its list, or click a button in the drawing to jump to it.
**Servo → position** moves a servo to one named position; **Servo: switch
between two positions** toggles between two on each press. Held buttons light up in the drawing. Triangle (start the program) and
circle (emergency stop) are fixed by the LOM rules. L3 / R3 are the sticks
pressed down; the MODE (logo) button only switches the MJ5 between analog and
digital and can't be bound (keep it in analog, LED solid).

**Sticks** picks which stick moves drive: left drives and right turns (the
default), the other way round, or one stick for both. You can also pick each
axis yourself and reverse it. Arrows on the drawing show the current choice.

Only the macros in use are shown; **New macro** adds one. A macro is up to 8 steps: servo to a position, Grab, wait, beep. Bind a button to Macro 1-4
to run it while driving; press the button again to stop it.

Default layout: L1 ARM → UP, L2 ARM → DOWN, R1 Grab (arm down: dip, close,
rise), R2 GRIPPER → OPEN, d-pad down ARM → ASCEND, square slow mode, select
sensor screen.

## 5. Paths

New here? **Load example** (Paths panel) adds three ready paths; see
[Try the example](example.md).

Draw the path on the **field map**: pick the starting
zone (Red A / B, Blue A / B), click the mat to add points, drag them, and add
servo (a named position or an angle), Grab, wait and turn actions at each point. Legs drive backwards by
default (the arm leads); a point can be a smooth corner the robot drives as an
arc. The map shows the robot's footprint along the path and marks in red where
it would hit a base leg, a pillar or cross the Center Line. The robot outline
is approximate, so try new paths slowly on the real field.

Press **Play** to watch the robot drive the path on the map at a rough real
speed: which way it faces on each leg, where the arm and gripper move, and
where it would hit something. The time next to Play is an estimate; it turns
red past the 28.5 s autonomous period.

**Until** (an action on a point) drives the robot straight until a sensor
triggers: the distance sensor reads nearer than N mm, the colour sensor sees a
colour, or the line sensor sees a line or a junction. The limit (a distance in
mm) is a safety stop: the robot never drives further, even if the sensor does
not trigger. The map cannot know where the sensor triggers, so it draws the
limit as a dashed magenta line; the next point is reached from wherever the
robot actually stopped. It is greyed out when the robot reports that sensor
as not fitted (Setup, sensors).

**Follow line** follows the line with the line sensor until a junction or a
distance limit (mm), whichever comes first, at a capped power (at most 40;
the *power* box lowers it) with a steering gain you can tune (0 = default).
The map draws it the same way as Until: the limit as a dashed magenta line.
Calibrate the line sensor first (Robot panel), and try it slowly.

The map turns the drawing into the list of steps the robot gets (drive to a
point, turn, arc, servo, Grab, wait, until, follow), shown read-only under "Steps the robot
gets" in the **Paths** panel. **Send to robot** in the toolbar sends it to a
slot (it asks before replacing another path); afterwards it reads **Send to
slot N**. The Paths panel lists the paths on the robot and the ones kept in
this browser: click one to open it on the map. Paths from the robot or from
older files are read back onto the map from the starting zone picked on the
map. The robot checks
every upload with a CRC, so a damaged path never runs. Sent paths appear in
the robot's program menu (DOWN button); the bin icon takes one off the robot and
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
- Or set it in **Robot ▸ Match mode…**; it starts at the next restart. That
  dialog also has the match-day checklist.

**Low battery:** below the **Low-battery warning** setting (Settings ▸ Battery,
default 7.00 V for the kit's 2-cell 18650 pack, 8.4 V full, 6.8 V empty; 0 turns it off) the
screen says LOW!, the robot beeps three times once a minute while it is idle in READY (never
during a program), and the site shows LOW next to the battery voltage in the toolbar and the
Robot panel. The beep sounds only when the robot is idle; during driving the voltage sags,
so watch the badge. The Demo robot drains its pretend battery over two minutes so you can see it.

Match day: battery charged, match mode on, the right program chosen, MJ5
paired (screen: Pad OK).

## Backups

**File ▸ Download backup…** (or the Robot panel) saves settings, servos, bindings, macros,
path slots and match mode to a file; **Restore backup** puts it back. Backups
from firmware before protocol 2 (fixed gripper and arm settings) can't be
restored: servos and buttons work differently now. The command
line does the same over USB:

```bash
tools/robodock backup my-robot.json
```

```bash
tools/robodock restore my-robot.json
```

## Printable pages

- [Match day checklist](match-day.md): one page for the field
- [Student handout](student-handout.md): one page for a first lesson
