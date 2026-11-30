#pragma once
/**
 * @file matchmode.h
 * @brief Match mode: the Bluetooth radio stays off, across resets and power cycles.
 *
 * At the field no laptop is needed:
 *  - power on with the robot's **UP** button held   -> match mode ON  (saved)
 *  - power on with the robot's **DOWN** button held -> match mode OFF (saved), Bluetooth starts
 *  - power on with no button held                   -> keeps the saved setting
 *
 * The website can also turn match mode on (/match?on=1); it takes effect at
 * the next restart, because the radio is only ever started in setup().
 * Driving, autonomous and the joystick work the same in both modes.
 *
 * Stored in EEPROM 428..431 (params use 128.., the picked auto 400..419,
 * the mid-match mark 424..427, the robot name 432..447).
 */
#include <Arduino.h>

namespace MatchMode {
  /// What the boot buttons did (for the OLED splash).
  enum Boot { KEPT, TURNED_ON, TURNED_OFF, BOTH_HELD };   // both: forget paired browsers

  /**
   * Read the UP / DOWN buttons once (call early in setup(), before the menu
   * starts) and update the saved flag. If a button was held, waits for it to
   * be released so the menu does not see the same press.
   */
  Boot atBoot(bool upHeld, bool downHeld);

  bool on();               ///< match mode is active this boot (radio off)
  bool saved();            ///< what the next boot will use
  void save(bool on);      ///< change the saved flag (applies after a restart)
}
