#pragma once
/**
 * @file binds.h
 * @brief MJ5 button bindings and macros, set from the website, kept in flash.
 *
 * Each of the 16 MJ5 buttons (bit order of the PSB_* masks: 0 SELECT ...
 * 15 SQUARE) does one Action. Two buttons are fixed by the LOM rules and can't
 * be rebound: TRIANGLE (one-touch activation) and CIRCLE (emergency stop).
 *
 * Every action runs once per press. SERVO_GO sends servo s to position p;
 * SERVO_TOGGLE flips servo s between positions p and q. SERVO_BTN is the
 * general servo button: it has a direction (towards higher or lower angles);
 * a tap (released within HOLD_MS) does its tap action: step to the next
 * step-list position that way (servos.h stepFrom), go to position p, run
 * macro p, or nothing; holding it (if hold is on) moves the servo that way
 * at its hold speed (half in slow mode) until released, within its limits.
 * q packs the rest: bit 0 up, bit 1 hold, bits 2-3 tap (TAP_*). A macro is up to
 * MACRO_STEPS steps of {op, arg} with a name; it runs during driving without
 * blocking it. Pressing its button again cancels it. Sticks always drive.
 * Paths run macros too (path op "macro"), waiting for each step.
 *
 * A new robot comes with two example macros: GRAB (macro 1, on R1) and
 * RELEASE. GRAB is the dip-grab: with the arm at DOWN it dips, closes the
 * gripper and rises back to DOWN; with the arm anywhere else it only closes.
 * The GRAB action and op stay for older setups; the site no longer offers them.
 *
 * Requests (net.cpp):
 *   `/binds`                     {"map":[[a,s,p,q] x16],"macros":["hex",..]}
 *   `/bind?b=B&a=A&s=S&p=P&q=Q`  bind button B (0..15) to action A (live)
 *   `/bind?defaults=1`           back to the default layout
 *   `/macro?i=M&d=<hex>`         macro M (0..3): 6 hex per step (op, arg
 *                                lo, arg hi); SERVO: lo = servo, hi = position;
 *                                WAIT / BEEP: ms little-endian; SKIP: lo =
 *                                servo, hi = position | n << 4: if the servo
 *                                is not at that position, skip the next n
 *                                steps; empty d clears it (and its name)
 *   `/macro?i=M&name=N`          name it (A-Z 0-9 _, max 8; empty: no name)
 *   `/macro?i=M&run=1`           run it now (free play / teleop only)
 *   `/save`                      saves bindings and macros with the params
 * Names of buttons, actions and ops: /describe ("binds").
 *
 * Flash 3456..3711 (map: store.h).
 */
#include <Arduino.h>

namespace Binds {
  enum Action : uint8_t {
    NONE, SERVO_GO, SERVO_TOGGLE, GRAB, SLOW, SENSOR_VIEW,
    MACRO1, MACRO2, MACRO3, MACRO4,
    SERVO_BTN,
    ACTION_COUNT
  };
  enum Tap : uint8_t { TAP_NONE, TAP_STEP, TAP_POS, TAP_MACRO };
  const uint8_t BTN_UP = 1, BTN_HOLD = 2, TAP_SHIFT = 2;
  const unsigned HOLD_MS = 300;          ///< pressed longer: a hold, not a tap
  /// Macro step ops. arg: SERVO = servo | position << 8, WAIT / BEEP = ms (1 kHz),
  /// SKIP = servo | (position | n << 4) << 8.
  enum Op : uint8_t { M_END, M_SERVO, M_GRAB, M_WAIT, M_BEEP, M_SKIP, OP_COUNT };
  const int BUTTONS = 16;
  const int MACROS = 4;
  const int MACRO_STEPS = 12;
  const int NAME_LEN = 8;
  const int FIXED_ACTIVATE = 12;         ///< TRIANGLE
  const int FIXED_ESTOP = 13;            ///< CIRCLE

  void load();                           ///< at boot (defaults if nothing saved)
  bool save();
  bool saved();                          ///< nothing to save (buttons, macros, names)
  void defaults();

  bool fixed(int btn);
  uint8_t action(int btn);
  uint8_t arg(int btn, int k);           ///< k 0 = servo, 1 = position, 2 = second position
  bool bind(int btn, uint8_t a, uint8_t s = 0, uint8_t p = 0, uint8_t q = 0);   ///< false: bad button / action, or fixed
  bool setMacro(int i, const char* hex); ///< false: bad i / hex / op
  /// Hex of macro i (6 per step, up to its M_END), into out (2 * 3 * MACRO_STEPS + 1).
  void macroHex(int i, char* out);
  bool setName(int i, const char* name); ///< false: bad i or name
  const char* macroName(int i);
  /// Step k of macro i: op (M_END past the end), lo, hi.
  uint8_t step(int i, int k, uint8_t& lo, uint8_t& hi);

  bool pressed(Action a);                ///< a button bound to `a` went down this loop
  void servoButtons();                   ///< teleop loop: servo buttons (go, toggle, grab, SERVO_BTN taps and holds)

  /// false: empty macro, or not driving (teleop / free play not running)
  bool runMacro(int i);
  void cancelMacro();
  void update();                         ///< every teleop loop: advances a running macro
  int  macroRunning();                   ///< macro index, -1 if none

  const char* buttonName(int btn);
  const char* actionName(int a);
  const char* opName(int op);
}
