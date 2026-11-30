#include "teleop.h"
#include "net.h"
#include "binds.h"

static bool slowOn = false;
bool Teleop::slow() { return slowOn; }

void Teleop::step(bool allowWeb) {
  if (allowWeb) {  // servo "Go" buttons on the tuning page (free play only)
    int g = Net::takeAction();
    if (g == 1) Gripper::open(false);
    if (g == 2) Arm::gripClose();
    if (g == 3) Arm::up(false);
    if (g == 4) Arm::down(false);
    if (g == 5) Arm::ascend();
  }

  if (!Gamepad::connected()) {  // fail-safe
    Binds::cancelMacro();         // (no update(): a macro can't be started either)
    Robot::stopAll();
    return;
  }

  // Buttons do what the bindings say (binds.h); the sticks always drive.
  if (Binds::pressed(Binds::SLOW)) slowOn = !slowOn;
  int power = Gamepad::ly();
  int steer = Gamepad::rx();
  if (slowOn) {
    power = power * SLOW_PERCENT / 100;
    steer = steer * SLOW_PERCENT / 100;
  }
  Drive::arcade(power, steer);

  for (int m = 0; m < Binds::MACROS; m++) {
    if (!Binds::pressed((Binds::Action)(Binds::MACRO1 + m))) continue;
    if (Binds::macroRunning() == m) Binds::cancelMacro();   // same button again: stop it
    else Binds::runMacro(m);
  }
  Binds::update();

  bool closeBtn = Binds::held(Binds::GRIP_CLOSE);
  if (closeBtn && !Gripper::isClosed() && Arm::isDown()) {   // arm down: dip-grab
    Arm::gripClose();
    closeBtn = false;
  }
  if (Binds::pressed(Binds::GRAB)) Arm::gripClose();
  if (!Arm::grabbing()) Gripper::teleop(Binds::held(Binds::GRIP_OPEN), closeBtn);
  Arm::teleop(Binds::held(Binds::ARM_UP), Binds::held(Binds::ARM_DOWN));
  if (Binds::pressed(Binds::ASCEND)) Arm::ascend();   // arm forward: hang on the rails
}
