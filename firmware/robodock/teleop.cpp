#include "teleop.h"
#include "net.h"
#include "binds.h"

static bool slowOn = false;
bool Teleop::slow() { return slowOn; }

void Teleop::step(bool allowWeb) {
  if (allowWeb) Net::runServoCmd();   // servo buttons on the website (free play only)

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

  Binds::servoButtons();          // servo go / toggle / grab: one move per press
}
