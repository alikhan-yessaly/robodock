#pragma once
/**
 * @file line.h
 * @brief MATRIX Line Tracer 10CH (the line sensor of the MARC LOM example robot).
 *
 * Wiring: port_line (default I2C1), fitted when has_line = 1. Read only when
 * asked (status, line-follow steps): one read is one I2C transaction of
 * 10 bytes plus 0.5 ms, so it is not done every loop.
 *
 * Values: 0..100 per channel as the sensor reports them (low = dark line
 * on a light floor). Channel 1 is the robot's left (S1 on the sensor).
 * Error: weighted position of the line, -4.5 (under S1, left) .. +4.5 (S10,
 * right), 0 when centred or when no channel sees the line (see online()).
 * Same formula as MatrixLineTracer::getError(), but from the one cached read.
 *
 * Calibration (sensor firmware): calStart(), sweep the sensor across line and
 * floor a few times, calEnd(). The sensor keeps the result itself.
 */
#include <Arduino.h>

namespace Line {
  bool setup();                 ///< at boot; false if the sensor does not answer
  bool ok();                    ///< found at boot

  /// Read all 10 channels and the junction type now (I2C). False on a failed read.
  bool read();
  const uint8_t* values();      ///< the last read, 10 values
  float error();                ///< from the last read (see above)
  bool online();                ///< the last read saw the line on any channel
  /// From the last read: 0 none, 1 left, 2 right, 3 T or cross, 4 unknown.
  uint8_t junction();

  void calStart();
  void calEnd();
  bool calibrating();
}
