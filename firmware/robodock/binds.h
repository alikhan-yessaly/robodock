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
 * SERVO_TOGGLE flips servo s between positions p and q. A macro is up to
 * MACRO_STEPS steps of {op, arg}; it runs during driving without blocking
 * it. Pressing its button again cancels it. Sticks always drive.
 *
 * Requests (net.cpp):
 *   `/binds`                     {"map":[[a,s,p,q] x16],"macros":["hex",..]}
 *   `/bind?b=B&a=A&s=S&p=P&q=Q`  bind button B (0..15) to action A (live)
 *   `/bind?defaults=1`           back to the default layout
 *   `/macro?i=M&d=<hex>`         macro M (0..3): 6 hex per step (op, arg
 *                                lo, arg hi); SERVO: lo = servo, hi = position;
 *                                WAIT / BEEP: ms little-endian; empty d clears it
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
    ACTION_COUNT
  };
  /// Macro step ops. arg: SERVO = servo | position << 8, WAIT / BEEP = ms (1 kHz).
  enum Op : uint8_t { M_END, M_SERVO, M_GRAB, M_WAIT, M_BEEP, OP_COUNT };
  const int BUTTONS = 16;
  const int MACROS = 4;
  const int MACRO_STEPS = 8;
  const int FIXED_ACTIVATE = 12;         ///< TRIANGLE
  const int FIXED_ESTOP = 13;            ///< CIRCLE

  void load();                           ///< at boot (defaults if nothing saved)
  bool save();
  void defaults();

  bool fixed(int btn);
  uint8_t action(int btn);
  uint8_t arg(int btn, int k);           ///< k 0 = servo, 1 = position, 2 = second position
  bool bind(int btn, uint8_t a, uint8_t s = 0, uint8_t p = 0, uint8_t q = 0);   ///< false: bad button / action, or fixed
  bool setMacro(int i, const char* hex); ///< false: bad i / hex / op
  /// Hex of macro i (6 per step, up to its M_END), into out (2 * 3 * MACRO_STEPS + 1).
  void macroHex(int i, char* out);

  bool pressed(Action a);                ///< a button bound to `a` went down this loop
  void servoButtons();                   ///< teleop loop: SERVO_GO / SERVO_TOGGLE / GRAB presses

  /// false: empty macro, or not driving (teleop / free play not running)
  bool runMacro(int i);
  void cancelMacro();
  void update();                         ///< every teleop loop: advances a running macro
  int  macroRunning();                   ///< macro index, -1 if none

  const char* buttonName(int btn);
  const char* actionName(int a);
  const char* opName(int op);
}
