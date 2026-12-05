#include "teleop.h"
#include "net.h"
#include "binds.h"
#include "params.h"

static bool slowOn = false;
// Param value -> stick reading: 1 LX, 2 LY, 3 RX, 4 RY; negative reverses, 0 = none.
static int stickAxis(int a) {
  int n = a < 0 ? -a : a;
  int v = n == 1 ? Gamepad::lx() : n == 2 ? Gamepad::ly() : n == 3 ? Gamepad::rx() : n == 4 ? Gamepad::ry() : 0;
  return a < 0 ? -v : v;
}
bool Teleop::slow() { return slowOn; }

void Teleop::step(bool allowWeb) {
  if (allowWeb) Net::runServoCmd();   // servo buttons on the website (free play only)

  if (!Gamepad::connected()) {  // fail-safe
    Binds::cancelMacro();         // (no update(): a macro can't be started either)
    Robot::stopAll();
    return;
  }

  // Buttons do what the bindings say (binds.h); the sticks drive as the
  // stick_fwd / stick_turn params say.
  if (Binds::pressed(Binds::SLOW)) slowOn = !slowOn;
  int power = stickAxis(Params::get(Params::P_STICK_FWD));
  int steer = stickAxis(Params::get(Params::P_STICK_TURN));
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
