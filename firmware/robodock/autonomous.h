/*
 * autonomous.h — Exploration Period (first 30 s) routines.
 *
 * Rules enforced here (MARC LOM 2027 General Rules §3.5, Season Rules §3.3):
 *   - routine starts from the joystick △ one-touch activation
 *   - robot stops itself before AUTO_SAFETY_MS (< 30 s)
 *   - BTN_ESTOP on the joystick stops it immediately
 *
 * Add a routine: write a `static void myRoutine()` in autonomous.cpp using the
 * STEP() helpers, then add it to Auto::LIST.
 */
#pragma once
#include "robot.h"

namespace Auto {
  typedef void (*RoutineFn)();

  struct Routine {
    const char* name;   // keep <= 14 chars to fit the OLED
    RoutineFn run;      // nullptr = Manual drive (no auto, no match timer)
  };

  extern const Routine LIST[];         // built into the firmware
  extern const int COUNT;
  // The menu: LIST, the used path slots (slots.h), then "Match no auto". Use these, not LIST,
  // for anything that walks the menu.
  int count();
  const char* name(int index);

  // LIST[0] is "Manual drive": starting it goes straight to free driving, with
  // no auto and no match clock (after a reset in a match, or just to drive).
  // Every other entry is a match: auto, wait for teleop, then the teleop clock.
  // The last entry, "Match no auto", is a match whose auto does nothing.
  inline bool isManual(int index) { return index < COUNT && LIST[index].run == nullptr; }
  bool isNoAuto(int index);

  enum Result { DONE, ESTOP, TIMEOUT };

  // Run LIST[index] with the time cap and e-stop. `activatedAt` = millis()
  // at △ press. Always leaves the robot stopped.
  Result run(int index, unsigned long activatedAt);

  // True once the routine must end (time cap reached or e-stop pressed).
  // Pass it as the AbortFn to Drive:: motions.
  bool shouldStop();

  const char* resultName(Result r);

  // Arm shouldStop() for something that is not a routine (robot tests):
  // e-stop / web STOP / AUTO_SAFETY_MS counted from `startMs`.
  void guard(unsigned long startMs);
  bool stoppedEarly();                 // last guarded run was stopped (e-stop / cap)
  bool wait(unsigned long ms);         // abortable wait that keeps odometry running

  // --- Built-in paths (paths.h); the website sends more to slots --------
  // A path is a list of steps run in order. S_MOVE goes to an axle-centre
  // point in the start frame (mm, x forward, y left of where the robot stood
  // at activation): turn in place toward it, then drive straight with the
  // gyro holding heading; turn and distance are recomputed from odometry
  // before every move, so errors don't pile up. S_SERVO sends servo a to
  // position b (or to angle b with F_ANGLE) and normally waits the servo's
  // move time; with F_NOWAIT the next step starts at once, so the servo moves
  // WHILE the robot turns and drives. An S_SERVO's time is speed x 20 ms when
  // speed > 0, else the servo's move time from its setup; F_SWEEP moves the
  // servo gradually over that time instead of at full speed. S_GRAB is the dip-grab (arm DOWN, DIP,
  // gripper CLOSED, back to DOWN) or a plain close with the arm elsewhere. Paths drawn
  // for Red A also run unchanged from Blue A (180-degree symmetric field).
  //
  // Smooth corners: an S_MOVE with F_FLOW ends at speed, at the start of the
  // corner's arc, and the S_ARC that follows drives the arc to its end heading
  // (gyro) without stopping; the next S_MOVE goes on from there at speed,
  // steering at its point. These run on an own loop (Drive::move + odometry)
  // with a speed ramp; plain moves keep the library's gyro moves.
  //
  // S_UNTIL: drive straight along the held heading (like S_MOVE) until a sensor
  // condition, with a distance limit as the safety stop; then the path goes on
  // from where the robot stopped. The condition is in flags bits 4..6
  // (F_COND_SHIFT): U_DIST (distance sensor reads nearer than b mm, 0 = near_mm),
  // U_COLOR (colour sensor reads colour id b), U_LINE (line sensor sees a line),
  // U_JUNCTION (line sensor sees a junction). A step whose sensor is not fitted
  // is skipped (logged): it never drives blind.
  //
  // S_FOLLOW: follow the line with the 10-channel line sensor (P-D steering on
  // Line::error(), on the Drive power) until a junction or a == distance in mm,
  // whichever comes first, or the line is lost. b = steering gain in 0.1 power per
  // unit of error (0 = default 8.0), speed = power cap (0 = drive_speed, at most
  // 40: line following is slow). Needs the line sensor, else skipped. The
  // robot's heading afterwards is whatever the line made it.
  //
  // S_TPOW: a = power for the turns on the spot that follow (the turn at the
  // start of each S_MOVE and S_FACE), until the next S_TPOW; 0 = turn_speed.
  // A path starts at 0. The site sends one before a point whose turn power
  // differs from the one before it.
  //
  // S_POSE: does nothing on the robot. The site puts one first in a path so a
  // browser that didn't draw it can place it on the field again: a = start x mm,
  // b = start y mm (field frame), speed = start heading / 2 (floor), flags = the
  // odd degree (0 or 1).
  //
  // S_MACRO: runs controller macro a (binds.h) to its end, waiting for each
  // step, then for the last servo it moved.
  enum StepOp : uint8_t { S_MOVE, S_SERVO, S_GRAB, S_WAIT, S_FACE, S_ARC, S_UNTIL, S_FOLLOW, S_TPOW, S_POSE, S_MACRO, S_OP_COUNT };
  enum StepFlag : uint8_t { F_REV = 1, F_NOWAIT = 2, F_FLOW = 4, F_ANGLE = 8, F_SWEEP = 16 };
  enum UntilCond : uint8_t { U_DIST, U_COLOR, U_LINE, U_JUNCTION };
  const uint8_t F_COND_SHIFT = 4, F_COND_MASK = 7;
  struct PathStep {
    uint8_t op;        // StepOp
    uint8_t flags;     // F_REV: drive backwards; F_NOWAIT: don't wait for the servo;
                       // F_FLOW: don't stop at the end of this move (an arc follows);
                       // F_ANGLE: S_SERVO b is an angle, not a position;
                       // F_SWEEP: S_SERVO moves gradually over its time (below)
    int16_t a, b;      // S_MOVE: x, y mm; S_WAIT: a = ms; S_FACE: a = heading deg (start frame, CCW+)
                       // S_SERVO: a = servo 0..3 (RC1..RC4), b = position 0..5 (or angle)
                       // S_ARC: a = end heading in 0.1 deg (start frame), b = radius mm (+ left, - right)
                       // S_UNTIL: a = distance limit mm, b = value for the condition (see above)
                       // S_FOLLOW: a = distance limit mm, b = gain (see above)
                       // S_TPOW: a = turn power 0..100 (0 = turn_speed)
    int8_t  speed;     // S_MOVE / S_ARC / S_UNTIL / S_FOLLOW: drive power cap, 0 = drive_speed
  };
  void followPath(const PathStep* steps, int n);
}
