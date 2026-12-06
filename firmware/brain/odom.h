/*
 * odom.h — odometry: where the robot thinks it is.
 *
 *   distance  from the two wheel encoders (average)
 *   heading   from the IMU yaw (wheel-based heading breaks as soon as a
 *             wheel slips in a turn)
 *
 * Frame: x forward, y left, heading CCW-positive in degrees, all relative to
 * the pose given to reset() (default: where the robot stood at activation).
 * The web page / simulator maps this onto the field using the chosen
 * Starting Zone.
 *
 * Each update() costs three requests to the lower controller (~2-3 ms each),
 * so it is rate-limited to ODOM_PERIOD_MS. Call it as often as you like.
 */
#pragma once
#include <Arduino.h>

#define ODOM_PERIOD_MS 10

namespace Odom {
  void  reset(float xMm = 0, float yMm = 0, float headingDeg = 0);
  void  update(bool force = false);
  // Call right after anything that zeroes the encoder counters
  // (Drive::resetCounter() does): re-reads them without counting a jump.
  void  rebase();
  float x();          // mm
  float y();          // mm
  float heading();    // deg, CCW positive, -180..180
  float distance();   // mm travelled since reset (forward minus backward)
  // Wheel-vs-gyro disagreement over the last update, deg. Large values mean
  // a wheel is slipping (pushing, being pushed, or spinning on the mat).
  float slip();
}
