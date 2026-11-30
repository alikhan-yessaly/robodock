/*
 * params.h — tunable numbers that can be changed live (simulator app, robot
 * web page, tools/robodock set) without re-uploading, and saved to EEPROM.
 *
 * Values are integers; a row's `dec` says where the decimal point is
 * (pid_turn_p = 22750 with dec 3 means 22.750). Defaults come from config.h.
 * Add a parameter: add an enum entry here and a row in TABLE in params.cpp.
 * Key prefixes group them in the app: cal_ calibration, pid_ motor-board
 * PID gains, port_ / has_ wiring. Keys starting with _ are unused rows kept so
 * stored values stay in place; they are hidden everywhere.
 */
#pragma once
#include <Arduino.h>

namespace Params {
  enum Id {
    P_DRIVE_SPEED,
    P_TURN_SPEED,
    P_NEAR_MM,
    P_GRIP_OPEN,
    P_GRIP_CLOSE,
    P_ARM_UP,            // arm servo angles (moving the slider moves the arm)
    P_ARM_DOWN,
    P_UNUSED_1,          // free rows (were an old built-in routine's); reuse
    P_UNUSED_2,          // one by renaming it in params.cpp
    P_UNUSED_3,
    P_UNUSED_4,
    // calibration (Robot tab wizard writes these)
    P_CAL_WHEEL,         // wheel diameter, 0.01 mm
    P_CAL_TRACK,         // effective track width, 0.1 mm
    P_CAL_IMU,           // +1: IMU yaw grows when turning left, -1 otherwise
    P_CAL_ENC_L,         // +1/-1: left encoder sign so forward = positive
    P_CAL_ENC_R,
    P_CAL_MOT_L,         // 1 = left motor reversed (setReverse + DriveDC dir)
    P_CAL_MOT_R,
    // motor-board PID gains (x1000), pushed to the lower controller live
    P_PID_TURN_P, P_PID_TURN_I, P_PID_TURN_D,   // TurnGyro (turn in place)
    P_PID_MOVE_P, P_PID_MOVE_I, P_PID_MOVE_D,   // MoveGyro (heading hold)
    P_PID_SYNC_P, P_PID_SYNC_I, P_PID_SYNC_D,   // MoveSync (left/right match)
    // smooth paths (Auto::followPath arcs). Appended last: older EEPROM keeps the rows above.
    P_ARC_K,             // arc power at radius 100 mm; power = arc_k * sqrt(R / 100) (arc test)
    P_FLOW_RAMP,         // power change per 100 mm of travel when speeding up / slowing down
    P_FLOW_KP,           // steering toward the target point, power per deg (x100)
    P_ARC_KP,            // arc heading correction, power per deg behind/ahead (x100)
    P_ARM_DIP,           // arm servo angle for the dip-grab (below arm_down)
    P_ARM_ASCEND,        // arm servo angle for the ascend (forward, past arm_up)
    // ports and installed devices (setup: read once at boot, so a restart applies them)
    P_PORT_MOT_L,        // left drive motor, M1..M4
    P_PORT_MOT_R,        // right drive motor, M1..M4
    P_PORT_GRIP,         // gripper servo, RC1..RC4
    P_PORT_ARM,          // arm servo, RC1..RC4
    P_PORT_LINE,         // 10-channel line sensor, I2C1..I2C4
    P_PORT_MJ5,          // MJ5 joystick receiver, I2C1..I2C4
    P_PORT_COLOR,        // colour sensor, I2C1..I2C4
    P_PORT_DIST,         // distance sensor, I2C1..I2C4
    P_HAS_LINE,          // 1 = line sensor fitted
    P_HAS_COLOR,         // 1 = colour sensor fitted
    P_HAS_DIST,          // 1 = distance sensor fitted
    P_LINE_THR,          // line sensor: darkness (0..100) that counts as "on the line"
    COUNT
  };

  void load();                  // from EEPROM (defaults if empty / layout changed)
  bool save();                  // to flash (false: write failed)
  void resetDefaults();

  int  get(Id id);
  bool set(int idx, int value); // clamped to the row's min/max; false if bad idx
  const char* key(int idx);     // short name used by the web page / CLI
  int  find(const char* key);   // -1 if unknown
  int  minOf(int idx);
  int  maxOf(int idx);
  int  decOf(int idx);          // decimals of the fixed-point value
  int  defOf(int idx);
  // Setup params (ports, devices, calibration) are changed on the setup page
  // with the robot idle and take effect after a restart; the rest are live.
  bool isSetup(int idx);
  bool hidden(int idx);    // key starts with _: not listed anywhere
  // Bumped by every set/load/reset, so code can notice a change cheaply.
  unsigned version();
  // True when the live values equal what EEPROM holds (nothing to Save).
  bool saved();
}

// Ports as wired, read from the params once at boot (Ports::load in
// Robot::init), so changing a port param never moves a motor mid-run.
namespace Ports {
  void load();
  extern uint8_t motL, motR;      // 1..4 = M1..M4
  extern uint8_t grip, arm;       // 1..4 = RC1..RC4
  extern int8_t  line, mj5, color, dist;   // I2C mux channel 0..3 (= I2C1..I2C4)
  extern bool    hasLine, hasColor, hasDist;
}

// Calibrated geometry and signs, read from the params above.
namespace Cal {
  inline float wheelMm()  { return Params::get(Params::P_CAL_WHEEL) / 100.0f; }
  inline float trackMm()  { return Params::get(Params::P_CAL_TRACK) / 10.0f; }
  inline int   imuSign()  { return Params::get(Params::P_CAL_IMU) < 0 ? -1 : 1; }
  inline int   encL()     { return Params::get(Params::P_CAL_ENC_L) < 0 ? -1 : 1; }
  inline int   encR()     { return Params::get(Params::P_CAL_ENC_R) < 0 ? -1 : 1; }
  inline float degPerMm() { return 360.0f / ((float)PI * wheelMm()); }
}
