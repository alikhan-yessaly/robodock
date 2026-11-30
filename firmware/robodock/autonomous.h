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
  // before every move, so errors don't pile up. Servo steps (open, close,
  // arm) normally wait for the servo; with F_NOWAIT the next step starts at
  // once, so the servo moves WHILE the robot turns and drives. Paths drawn
  // for Red A also run unchanged from Blue A (180-degree symmetric field).
  //
  // Smooth corners: an S_MOVE with F_FLOW ends at speed, at the start of the
  // corner's arc, and the S_ARC that follows drives the arc to its end heading
  // (gyro) without stopping; the next S_MOVE goes on from there at speed,
  // steering at its point. These run on an own loop (Drive::move + odometry)
  // with a speed ramp; plain moves keep the library's gyro moves.
  enum StepOp : uint8_t { S_MOVE, S_OPEN, S_CLOSE, S_ARM_UP, S_ARM_DOWN, S_WAIT, S_FACE, S_ARC };
  enum StepFlag : uint8_t { F_REV = 1, F_NOWAIT = 2, F_FLOW = 4 };
  struct PathStep {
    uint8_t op;        // StepOp
    uint8_t flags;     // F_REV: drive backwards; F_NOWAIT: don't wait for the servo;
                       // F_FLOW: don't stop at the end of this move (an arc follows)
    int16_t a, b;      // S_MOVE: x, y mm; S_WAIT: a = ms; S_FACE: a = heading deg (start frame, CCW+)
                       // S_ARC: a = end heading in 0.1 deg (start frame), b = radius mm (+ left, - right)
    int8_t  speed;     // S_MOVE / S_ARC: drive power cap, 0 = drive_speed
  };
  void followPath(const PathStep* steps, int n);
}
