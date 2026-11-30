// Built-in paths: programs compiled into the firmware. They show in the robot's
// program menu after the built-in routines, before the slots sent from the
// website. Most teams only need website slots; add paths here to ship them
// with your fork's firmware.
//
// Step fields: op, flags, a, b, speed (see autonomous.h):
//   S_MOVE a = x mm forward, b = y mm left (start frame); S_FACE a = deg;
//   S_ARC a = end heading x10, b = radius mm (+ left); S_WAIT a = ms;
//   flags F_REV, F_NOWAIT, F_FLOW.
#pragma once
#include "autonomous.h"
using namespace Auto;

// Example (not in the menu: add it to PATH_ROUTINES below to use it):
static const PathStep PATH_EXAMPLE[] = {
  { S_OPEN,  F_NOWAIT, 0,   0, 0 },
  { S_MOVE,  0,      500,   0, 0 },   // 50 cm forward
  { S_CLOSE, 0,        0,   0, 0 },
  { S_FACE,  0,      180,   0, 0 },   // turn round
  { S_MOVE,  0,        0,   0, 0 },   // back to the start
  { S_OPEN,  0,        0,   0, 0 },
};
[[maybe_unused]] static void pathExample() { followPath(PATH_EXAMPLE, sizeof PATH_EXAMPLE / sizeof PATH_EXAMPLE[0]); }

// Menu entries: { "Name", function },
#define PATH_ROUTINES \
  /* { "Example path", pathExample }, */
