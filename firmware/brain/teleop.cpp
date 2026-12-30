#include "teleop.h"
#include "net.h"
#include "binds.h"
#include "params.h"
#include "stickmix.h"

static bool slowOn = false;
static StickRamp ramp;
static unsigned long lastStep = 0;
static const unsigned long RAMP_MAX_STEP_MS = 50;    // a slow loop never makes one big power step
static const unsigned long RAMP_RESTART_MS  = 500;   // not stepped for this long: driving (re)started, from 0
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
    ramp.reset();                 // stop at once, and ramp up again when it is back
    Robot::stopAll();
    return;
  }

  // Buttons do what the bindings say (binds.h); the sticks drive as the
  // stick_fwd / stick_turn params say, up to tele_drive / tele_turn power,
  // speeding up no faster than tele_ramp allows.
  if (Binds::pressed(Binds::SLOW)) slowOn = !slowOn;
  int drivePct = Params::get(Params::P_TELE_DRIVE), turnPct = Params::get(Params::P_TELE_TURN);
  StickPower want = stickPower(stickAxis(Params::get(Params::P_STICK_FWD)), stickAxis(Params::get(Params::P_STICK_TURN)),
                               drivePct, turnPct, slowOn ? SLOW_PERCENT : 100);
  unsigned long now = millis(), dt = now - lastStep;
  lastStep = now;
  if (dt > RAMP_RESTART_MS) ramp.reset();
  if (dt > RAMP_MAX_STEP_MS) dt = RAMP_MAX_STEP_MS;
  WheelPower w = wheelMix(ramp.step(want, Params::get(Params::P_TELE_RAMP) / 100.0f, dt), drivePct, turnPct);
  Drive::move(w.left, w.right);

  for (int m = 0; m < Binds::MACROS; m++) {
    if (!Binds::pressed((Binds::Action)(Binds::MACRO1 + m))) continue;
    if (Binds::macroRunning() == m) Binds::cancelMacro();   // same button again: stop it
    else Binds::runMacro(m);
  }
  Binds::update();

  Binds::servoButtons();          // servo go / toggle / grab: one move per press
}
