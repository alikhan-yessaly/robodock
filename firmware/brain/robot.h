/*
 * robot.h — thin, named wrappers around the MatrixMiniR4 library.
 *
 * Autonomous/teleop code should only call these functions, never MiniR4.*
 * directly, so ports, sensor versions and joystick type stay swappable from
 * config.h.
 */
#pragma once
#include "hw.h"
#include "config.h"
#include "servos.h"

// Called repeatedly while a motion runs; return true to abort it.
typedef bool (*AbortFn)();

namespace Robot {
  // Call once in setup(): MiniR4.begin(), battery, drive, gripper, sensors,
  // joystick. Returns false if a sensor failed to initialise.
  bool init();
  void stopAll();  // drive motors off (safe state)
  void servo(uint8_t port, int angle);   // raw: RC port 1..4, 0..180 (use Servos::)
}

// Battery compensation: the motor chip's power is a duty cycle, so the same
// power pushes less on a drained pack (6.0 V gives ~70 % of the push of 8.4 V).
// Powers given "at vref" are scaled by vref / battery (param vref, 0 = off).
namespace Batt {
  float volts();            // smoothed battery voltage (0 = no reading yet)
  float factor();           // vref / volts, 0.80..1.40; 1 when off or no reading
  int   scale(int power);   // power * factor, kept in -100..100
}

namespace Drive {
  void setup();                         // motor type, direction, PID (from params)
  void applyParams();                   // re-send direction/PID if params changed (cheap)
  void stop(bool brake = true);
  void move(int left, int right);       // raw power, non-blocking (teleop, tests)
  void drive(int left, int right);      // power at vref: scaled for the battery (Batt), autonomous
  void arcade(int power, int steer);    // power/steer -100..100 (teleop)

  // Gyro-assisted motions. They run asynchronously and poll `abort` every
  // few ms; return false if aborted (robot is stopped in that case).
  //
  // The library documents MoveGyro*/TurnGyro's target as an absolute IMU yaw,
  // but the motor board zeroes its yaw when each command starts. Drive zeroes
  // it first, keeps heading() continuous with an offset and sends the target
  // relative to the current heading (robot.cpp, boardTarget). Callers keep
  // one target heading and think in relative turns:
  //   forward*()  holds the current target heading
  //   turn(+90)   moves the target heading 90 deg (yaw-positive direction)
  void resetHeading();                  // target = current yaw (call at activation)
  bool forwardDegs(int speed, int degrees, AbortFn abort = nullptr);  // speed<0 = back
  bool forwardTime(int speed, float seconds, AbortFn abort = nullptr);
  bool turn(int speed, int degrees, bool pivot, AbortFn abort = nullptr);
  int  targetHeading();
  void shiftTarget(float yawDeg);       // move the held heading without driving (after own-loop arcs)

  void resetCounter();
  long encoderDegs();                   // average encoder degrees since resetCounter()
  long leftDegs();                      // per-wheel encoder, forward = positive
  long rightDegs();
  float heading();                      // IMU yaw, -180..180
}

// The servos with the gripper / arm role (servos.h), by position name:
// gripper OPEN / CLOSED, arm UP / DOWN / DIP. A missing servo or position
// makes the call do nothing.
namespace Gripper {
  void open(bool wait = true);
  void close(bool wait = true);
  bool isClosed();          // last sent to CLOSED
  int  moveMs();
}

// Hardware watchdog (~5 s): if the code hangs (e.g. heap exhausted), the
// board reboots into READY instead of freezing. Every loop that can run for
// seconds must call kick() (main loop, Auto::shouldStop, drive waits).
namespace Watchdog {
  void begin();          // end of setup(); cannot be stopped once started
  void kick();
  bool causedReset();    // the last reboot was a watchdog reset
}

namespace Arm {
  void up(bool wait = true);
  void down(bool wait = true);
  void dip();               // lower than down: prongs at the floor
  bool isDown();            // at DOWN or DIP
  int  moveMs();
  bool canDip();            // arm has DIP and there is a gripper

  // Grab, the way the driver means it: arm down and gripper open -> dip-grab
  // (dip, close, rise back to down), never blocking; otherwise a plain close.
  // Call update() every loop to run the sequence.
  void gripClose();
  void update();
  bool grabbing();          // a dip-grab is running
  void cancelGrab();        // another command took the servos
}

namespace Sensors {
  bool setup();            // returns false if any sensor is missing
  bool colorOk();          // detected at boot
  bool laserOk();
  int  colorId();          // -1 none, 0 black, 1 violet, 3 blue, 4 cyan,
                           //  6 green, 7 yellow, 9 red, 10 white
  const char* colorName(int id);
  int  hue();              // 0..360
  int  distanceMm();
  bool objectNear();       // distanceMm() < OBJECT_NEAR_MM
}

namespace Gamepad {
  void setup();
  bool update();                 // read the joystick; call once per loop
  bool connected();         // the receiver answers (it does with the pad switched off too)
  bool live();              // and the pad sent something other than "centred, no buttons" in the last 15 s
  int  lx(); int ly();           // -100..100, right / up = positive
  int  rx(); int ry();
  bool held(uint16_t mask);      // button currently down (PSB_* mask)
  bool pressed(uint16_t mask);   // went down since previous update()
  uint16_t buttons();            // all held buttons (PSB_* bits), for the site
  uint16_t ignored();            // bits held since the pad was first seen, ignored until released
}

namespace UI {
  // OLED is 128x32: up to 4 lines of size-1 text.
  void show(const String& l1, const String& l2 = "", const String& l3 = "",
            const String& l4 = "");
  void beep(uint16_t freq = 1000, uint32_t ms = 100);
  void led(uint8_t r, uint8_t g, uint8_t b);
  bool upPressed();              // controller's on-board buttons (or a press from the app)
  bool downPressed();
  // App buttons (/btn): one press of UP (1) or DOWN (2), read once by
  // upPressed()/downPressed() like a press + release. Expires after 1 s.
  void press(int which);
  // What the OLED shows now (line 0..3, at most 21 chars), for the app.
  const char* line(int i);
  float battery();               // volts, from the motor chip (0 = no reading)
  void showBattery();
  void showSensors(const String& title);
}
