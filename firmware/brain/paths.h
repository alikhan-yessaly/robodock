// Built-in paths: programs compiled into the firmware. They show in the robot's
// program menu after "Manual drive", before the slots sent from the
// website. Most teams only need website slots; add paths here to ship them
// with your fork's firmware.
//
// Step fields: op, flags, a, b, speed (see autonomous.h):
//   S_MOVE a = x mm forward, b = y mm left (start frame); S_FACE a = deg;
//   S_ARC a = end heading x10, b = radius mm (+ left); S_WAIT a = ms;
//   S_SERVO a = servo (0..3 = RC1..RC4), b = position slot (0..5) or, with
//   F_ANGLE, an angle; S_GRAB = dip-grab; flags F_REV, F_NOWAIT, F_FLOW, F_ANGLE.
// Position slots are the ones on the robot (Setup / Tuning on the website):
// the factory gripper is servo 3 (RC4) with 0 OPEN, 1 CLOSED.
#pragma once
#include "autonomous.h"
using namespace Auto;

// Example (not in the menu: add it to PATH_ROUTINES below to use it):
static const PathStep PATH_EXAMPLE[] = {
  { S_SERVO, F_NOWAIT, 3,   0, 0 },   // gripper OPEN, no wait
  { S_MOVE,  0,      500,   0, 0 },   // 50 cm forward
  { S_GRAB,  0,        0,   0, 0 },
  { S_FACE,  0,      180,   0, 0 },   // turn round
  { S_MOVE,  0,        0,   0, 0 },   // back to the start
  { S_SERVO, 0,        3,   0, 0 },   // gripper OPEN
};
[[maybe_unused]] static void pathExample() { followPath(PATH_EXAMPLE, sizeof PATH_EXAMPLE / sizeof PATH_EXAMPLE[0]); }

// Menu entries: { "Name", function },
#define PATH_ROUTINES \
  /* { "Example path", pathExample }, */
