/*
 * teleop.h — Scramble Period (remote-controlled) driving.
 *
 * Sticks: left Y forward / back, right X turn. Buttons: bindings (binds.h),
 * set from the website. Default layout (binds.cpp):
 *   L1 / L2        : ARM -> UP / DOWN
 *   R1 / R2        : Grab (arm down: dip-grab) / GRIPPER -> OPEN
 *   D-pad down     : ARM -> ASCEND (hang on the rails)
 *   SQUARE         : slow / precision mode on / off (LEDs blue; red = full speed)
 *   SELECT         : toggle sensor readout on the OLED
 */
#pragma once
#include "robot.h"

namespace Teleop {
  // Call every loop after Gamepad::update(). Stops the robot if the
  // joystick link is lost. allowWeb = phone joystick may drive (free play
  // only — never during a match).
  void step(bool allowWeb = false);

  // Slow mode (the "slow" binding toggles it): drive power scaled to SLOW_PERCENT
  // of the teleop power settings (tele_drive, tele_turn).
  bool slow();
}
