# Try the example

A ready example for the MATRIX MA321 Mission Go! kit: three paths and a robot
setup with named servo positions, button bindings and a macro. Use it to see
how RoboDock works before you build your own, or as a starting point.

The example is data only (files in [`web/examples`](../web/examples)), so it
works with the firmware already on your robot. Nothing needs to be updated.

## In the site

Press **Load example**. It's in the Paths panel, the Robot panel and the
**File** menu.

1. **Without a robot connected**, it adds three paths to this browser and opens
   the first one on the map. Press **Play** to watch them.
2. **With a robot connected** (or the demo robot: **Robot ▸ Demo robot**),
   it adds the paths and then asks whether to load the example setup onto the
   robot too. The setup:
   - replaces the robot's servos, button bindings and macros;
   - puts the three paths in slots 1–3;
   - keeps the robot's calibration, PID values, slots 4–8 and match mode;
   - saves everything on the robot.

   Ports take effect after a restart.

Take a backup first (**Download backup**) if the robot already has a setup
you want to keep.

## What's in it

**Paths** (all on the Red side; for Blue, open one and choose **File → Mirror to
Blue**: it makes a copy turned 180° about the field centre, start zone included):

| Path | Start | What it shows |
| --- | --- | --- |
| Drive square | Red A | Plain points: the robot turns and drives to each one |
| Smooth S | Red B | Smooth corners: the robot drives arcs without stopping |
| Fetch cube | Red A | Servo actions: drives the centre cube onto its ramp, takes it with the claw and puts it down in the Red A zone |

**Servos**: ARM on RC3 (UP 90°, DOWN 45°, DIP 35°, ASCEND 160°) and
GRIPPER on RC4 (OPEN 90°, CLOSED 20°), the kit's defaults.

**MJ5 buttons** (the default layout, plus two):

| Button | Does |
| --- | --- |
| L1 / L2 | ARM up / down |
| R1 | Grab (dip, then close) |
| R2 | GRIPPER open |
| d-pad down | ARM ascend |
| **d-pad up** | GRIPPER: switch between OPEN and CLOSED |
| **cross** | Macro 1, "drop": ARM down, wait, GRIPPER open, wait, ARM up |
| square | slow mode |
| select | sensor screen |
| triangle / circle | start / emergency stop (fixed) |

**Ports**: the defaults in [Getting started](getting-started.md#wiring-defaults).

## Without the site

The same files work with the normal tools:

- **Paths**: **Open path file…** in the Paths panel, with
  [`drive-square.json`](../web/examples/drive-square.json),
  [`smooth-s.json`](../web/examples/smooth-s.json) or
  [`fetch-cube.json`](../web/examples/fetch-cube.json).
- **Whole setup**: **Restore backup** with
  [`mission-go-example.json`](../web/examples/mission-go-example.json), or
  over USB:

  ```bash
  tools/robodock restore web/examples/mission-go-example.json
  ```

  A full restore also clears slots 4–8. The **Load example** button doesn't.

## Before running it on the field

The paths were checked on the map: no collisions, own side, on the mat. The
robot outline on the map is only approximate, and your robot's wheels and
calibration are its own. Run each path slowly the first time, and
check **Setup ▸ Spin each wheel** first.
