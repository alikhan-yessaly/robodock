#pragma once
/**
 * @file binds.h
 * @brief MJ5 button bindings and macros, set from the website, kept in flash.
 *
 * Each of the 16 MJ5 buttons (bit order of the PSB_* masks: 0 SELECT ...
 * 15 SQUARE) does one Action. Two buttons are fixed by the LOM rules and can't
 * be rebound: TRIANGLE (one-touch activation) and CIRCLE (emergency stop).
 *
 * Hold actions (grip open / close, arm up / down) act while the button is
 * down, the rest act once per press. A macro is up to MACRO_STEPS steps of
 * {op, arg}; it runs during driving without blocking it. Pressing its button
 * again cancels it. Sticks always drive.
 *
 * Requests (net.cpp):
 *   `/binds`                     {"map":[16 actions],"macros":["hex",..]}
 *   `/bind?b=B&a=A`              bind button B (0..15) to action A (live)
 *   `/bind?defaults=1`           back to the default layout
 *   `/macro?i=M&d=<hex>`         macro M (0..3): 6 hex per step (op, arg
 *                                little-endian uint16); empty d clears it
 *   `/macro?i=M&run=1`           run it now (free play / teleop only)
 *   `/save`                      saves bindings and macros with the params
 * Names of buttons, actions and ops: /describe ("binds").
 *
 * Flash 3456..3571 (map: store.h).
 */
#include <Arduino.h>

namespace Binds {
  enum Action : uint8_t {
    NONE, GRIP_OPEN, GRIP_CLOSE, ARM_UP, ARM_DOWN, ASCEND, GRAB, SLOW, SENSOR_VIEW,
    MACRO1, MACRO2, MACRO3, MACRO4,
    ACTION_COUNT
  };
  /// Macro step ops. arg: WAIT = ms, BEEP = ms (1 kHz); unused otherwise.
  enum Op : uint8_t {
    M_END, M_OPEN, M_CLOSE, M_ARM_UP, M_ARM_DOWN, M_ASCEND, M_GRAB, M_WAIT, M_BEEP,
    OP_COUNT
  };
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
  bool bind(int btn, uint8_t a);         ///< false: bad button / action, or fixed
  bool setMacro(int i, const char* hex); ///< false: bad i / hex / op
  /// Hex of macro i (6 per step, up to its M_END), into out (2 * 3 * MACRO_STEPS + 1).
  void macroHex(int i, char* out);

  bool held(Action a);                   ///< a button bound to `a` is down
  bool pressed(Action a);                ///< a button bound to `a` went down this loop

  /// false: empty macro, or not driving (teleop / free play not running)
  bool runMacro(int i);
  void cancelMacro();
  void update();                         ///< every teleop loop: advances a running macro
  int  macroRunning();                   ///< macro index, -1 if none

  const char* buttonName(int btn);
  const char* actionName(int a);
  const char* opName(int op);
}
