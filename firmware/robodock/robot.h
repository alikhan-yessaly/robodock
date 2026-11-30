/*
 * robot.h — thin, named wrappers around the MatrixMiniR4 library.
 *
 * Autonomous/teleop code should only call these functions, never MiniR4.*
 * directly, so ports, sensor versions and joystick type stay swappable from
 * config.h.
 */
#pragma once
#include <MatrixMiniR4.h>
#include "config.h"

// Called repeatedly while a motion runs; return true to abort it.
typedef bool (*AbortFn)();

namespace Robot {
  // Call once in setup(): MiniR4.begin(), battery, drive, gripper, sensors,
  // joystick. Returns false if a sensor failed to initialise.
  bool init();
  void stopAll();  // drive + gripper motor off (safe state)
}

namespace Drive {
  void setup();                         // motor type, direction, PID (from params)
  void applyParams();                   // re-send direction/PID if params changed (cheap)
  void stop(bool brake = true);
  void move(int left, int right);       // raw power, non-blocking
  void arcade(int power, int steer);    // power/steer -100..100 (teleop)

  // Gyro-assisted motions. They run asynchronously and poll `abort` every
  // few ms; return false if aborted (robot is stopped in that case).
  //
  // The library's MoveGyro*/TurnGyro take an ABSOLUTE IMU yaw target
  // (MiniR4DriveDC.h: "Target Degree of the IMU Yaw"). Drive keeps a target
  // heading so callers can think in relative turns:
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

namespace Gripper {
  void setup();
  void open(bool wait = true);
  void close(bool wait = true);
  bool isClosed();
  // Teleop: call every loop with the open/close button states.
  void teleop(bool openBtn, bool closeBtn);
  void applyParams();   // grip_open/close changed: move the servo there now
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
  void setup();             // goes to UP at boot
  void up(bool wait = true);
  void down(bool wait = true);
  void dip();               // lower than down: prongs at the floor (arm_dip)
  void ascend();            // past up, swung forward: hang on the rails (arm_ascend)
  bool isUp();              // up only (not down, dipped or ascend)
  bool isDown();            // down or dipped
  const char* name();       // "up" / "down" / "dip" / "ascend"
  void teleop(bool upBtn, bool downBtn);
  void applyParams();       // arm_up/down/dip changed: move the servo there now

  // Grip close, the way the driver means it: arm down and gripper open ->
  // dip-grab (dip, close, rise back to down), never blocking; otherwise a plain
  // close. Call update() every loop to run the sequence.
  void gripClose();
  void update();
  bool grabbing();          // a dip-grab is running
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
  bool connected();
  int  lx(); int ly();           // -100..100, right / up = positive
  int  rx(); int ry();
  bool held(uint16_t mask);      // button currently down (PSB_* mask)
  bool pressed(uint16_t mask);   // went down since previous update()
  uint16_t buttons();            // all held buttons (PSB_* bits), for the site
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
  void showBattery();
  void showSensors(const String& title);
}
