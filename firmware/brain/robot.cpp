#include "robot.h"
#include "params.h"
#include "servos.h"
#include "odom.h"
#include "line.h"
#include "log.h"
#include "iolink.h"
#include <esp_task_wdt.h>
#include <esp_system.h>

// The hardware lives on the RA4M1 now (firmware/io): reads come from the latest
// STATE it sent (at most 10 ms old), writes go into the next CMD or a request.
static rdl::State S() { return Io::state(); }

// Wait until the RA4M1 has sent a STATE that started after now (fresh reads).
static void freshState() {
  uint32_t t0 = millis();
  uint32_t mark = S().tUs;
  int seen = 0;
  while (millis() - t0 < 60 && seen < 2) {
    uint32_t t = S().tUs;
    if (t != mark) { mark = t; seen++; }
    Io::heartbeat();
    delay(2);
  }
}

// ===========================================================================
// Robot
// ===========================================================================
bool Robot::init() {
  // the RA4M1 boots in ~1-3 s (it waits for the motor chip): wait for its STATE
  for (uint32_t t0 = millis(); !Io::linked() && millis() - t0 < 6000;) { Io::heartbeat(); delay(10); }
  if (!Io::linked()) Log.println("[WARN] no STATE from the I/O chip");
  Params::load();                       // tuned values saved from the web page
  Ports::load();                        // wiring: read once, a restart applies changes
  Drive::setup();
  Servos::load();                       // every servo to its boot position
  Gamepad::setup();
  bool ok = Sensors::setup();
  Drive::resetHeading();
  Odom::reset();
  return ok;
}

void Robot::stopAll() {
  Drive::stop();
}

// ===========================================================================
// Drive — based on the official MiniR4_DriveDC_Test example
// ===========================================================================
// Motor direction and PID gains are params (cal_mot_*, pid_*), so the
// calibration wizard and live tuning can change them without an upload.
// Ports come from Ports (params port_*), so the library's MMLower calls are
// used with the port number instead of the fixed MiniR4.M1..M4 objects
// (those only store the number; the I2C command to the motor board is the same).
static int32_t motorDegs(uint8_t id) { return (id >= 1 && id <= 4) ? S().encDeg[id - 1] : 0; }
static void servoAngle(uint8_t id, int a) { if (id >= 1 && id <= 4) Io::servo(id - 1, a); }
void Robot::servo(uint8_t port, int angle) { servoAngle(port, angle); }
static unsigned appliedVer = 0;
static int appliedRevL = -1, appliedRevR = -1;

static float gain(Params::Id id) { return Params::get(id) / 1000.0f; }

static void pid(uint8_t kind, float p, float i, float d) {
  rdl::PidSet x{kind, p, i, d};
  if (Io::req(rdl::OP_PID, &x, sizeof x) != rdl::S_OK) Log.println("[WARN] PID not set");
}
// The gyro move and turn PIDs output power, so they are scaled for the battery
// like every other power (Batt): the same heading error gets the same push.
static float pidFactor = 1;
static void applyPid() {
  using namespace Params;
  float f = pidFactor = Batt::factor();
  pid(rdl::PID_SYNC, gain(P_PID_SYNC_P), gain(P_PID_SYNC_I), gain(P_PID_SYNC_D));
  pid(rdl::PID_MOVE, f * gain(P_PID_MOVE_P), f * gain(P_PID_MOVE_I), f * gain(P_PID_MOVE_D));
  pid(rdl::PID_TURN, f * gain(P_PID_TURN_P), f * gain(P_PID_TURN_I), f * gain(P_PID_TURN_D));
}
// Before a gyro move: resend the gains if the battery moved them by more than 3 %.
static void refreshPid() {
  if (fabsf(Batt::factor() - pidFactor) > 0.03f) applyPid();
}
static long baseL = 0, baseR = 0;      // encoderDegs() zero (resetCounter)

void Drive::setup() {
  bool revL = Params::get(Params::P_CAL_MOT_L) != 0;
  bool revR = Params::get(Params::P_CAL_MOT_R) != 0;
#if MOTOR_TYPE == MOTOR_TYPE_TT
  const uint16_t ppr = 545, rpm = 200;
#elif MOTOR_TYPE == MOTOR_TYPE_LEGO
  const uint16_t ppr = 360, rpm = 300;
#else
  #error "Unknown MOTOR_TYPE in config.h"
#endif
  // The RA4M1 sets PPR, both motor directions and the DriveDC pair in one go,
  // the same flag for the motor and the DriveDC side as the official example.
  rdl::DriveSetup d{Ports::motL, Ports::motR, (uint8_t)revL, (uint8_t)revR, ppr, rpm};
  if (Io::req(rdl::OP_DRIVE_SETUP, &d, sizeof d, nullptr, 0, nullptr, 1500) != rdl::S_OK)
    Log.println("[WARN] drive setup failed (motor chip)");
  applyPid();
  appliedRevL = revL; appliedRevR = revR;
  appliedVer = Params::version();
  stop();
}

void Drive::applyParams() {
  if (appliedVer == Params::version()) return;
  if (appliedRevL != (Params::get(Params::P_CAL_MOT_L) != 0) ||
      appliedRevR != (Params::get(Params::P_CAL_MOT_R) != 0)) {
    setup();  // direction changed: re-register the drive pair
    return;
  }
  applyPid();
  appliedVer = Params::version();
}

void Drive::stop(bool brake) {
  Io::drive(brake ? rdl::D_BRAKE : rdl::D_COAST);
}

void Drive::move(int left, int right) {
  Io::drive(rdl::D_POWER, constrain(left, -100, 100), constrain(right, -100, 100));
}

void Drive::drive(int left, int right) { move(Batt::scale(left), Batt::scale(right)); }

// Same mixing as the official MiniR4_MJ5_MotorCtrl / PS2_MotorCtrl examples.
void Drive::arcade(int power, int steer) { move(power + steer, power - steer); }

// Start a closed-loop move on the motor chip (through the RA4M1). The drive
// pair is left to the task (D_KEEP) until it ends; a stop() cancels it.
static uint8_t taskSeq = 0;
static bool startTask(uint8_t kind, int a, int b, int amount, bool brake, uint8_t mode, bool zeroImu) {
  Io::drive(rdl::D_KEEP);
  rdl::DriveTask t{kind, (int16_t)a, (int16_t)b, (uint16_t)constrain(amount, 0, 65535), (uint8_t)brake, mode, (uint8_t)zeroImu};
  uint8_t st = Io::req(rdl::OP_DRIVE_TASK, &t, sizeof t, nullptr, 0, nullptr, 1000);
  taskSeq = Io::lastReqSeq();
  if (st != rdl::S_OK) { Log.println("[WARN] drive task refused"); Drive::stop(); return false; }
  return true;
}

// Wait for the task, aborting if requested.
static bool waitDrive(AbortFn abort) {
  // the task's STATEs carry its seq; until one arrives, readings are from before it
  for (uint32_t t0 = millis(); S().driveTaskSeq != taskSeq && millis() - t0 < 200;) { Watchdog::kick(); delay(2); }
  for (;;) {
    rdl::State s = S();
    if (s.driveTaskSeq == taskSeq && s.driveTask != rdl::TS_RUNNING)
      return s.driveTask == rdl::TS_DONE;
    if (!Io::linked()) { Drive::stop(); return false; }
    Watchdog::kick();
    Odom::update();
    if (abort && abort()) {
      Drive::stop();
      return false;
    }
    delay(5);
  }
}

static float targetYaw = 0;    // held heading, in heading() terms
static float yawOffset = 0;    // heading() = board yaw + yawOffset
static bool imuZeroed = false; // boardTarget() moved the offset; the zero lands with the task

static float wrap180(float a) {
  while (a > 180) a -= 360;
  while (a <= -180) a += 360;
  return a;
}

// The motor board (STM32 fw 6.00) zeroes its IMU yaw whenever a MoveGyro* or
// TurnGyro command starts, so the target it steers to is really relative to
// the heading at that moment. Zero it ourselves first (so boards that don't
// do this behave the same), keep heading() continuous with the offset, and
// send the held heading relative to here.
// The zeroing itself happens on the RA4M1, right before the task starts
// (DriveTask.zeroImu): call this just before startTask(..., zeroImu = true).
static int boardTarget() {
  float h = Drive::heading();
  yawOffset = h;
  imuZeroed = true;
  return (int)lroundf(wrap180(targetYaw - h));
}

void Drive::resetHeading() { targetYaw = heading(); }
int Drive::targetHeading() { return (int)lroundf(targetYaw); }
void Drive::shiftTarget(float yawDeg) { targetYaw = wrap180(targetYaw + yawDeg); }

// A gyro move rolls on after the board brakes, more the faster it goes (about
// linear in power above ~18). End it early by stop_mm (the overrun at power 50),
// scaled to this move's power, so it stops on the mark.
static int stopLeadDegs(int speed) {
  float p = abs(speed);
  float mm = Params::get(Params::P_STOP_MM) * (p - 18) / 32.0f;
  return mm > 0 ? (int)lroundf(mm * Cal::degPerMm()) : 0;
}

// Soft stop: braking hard from a fast move locks the wheels and the robot skids
// and twists (ADDD at power 75: 4 deg after the wheels stopped). A move faster
// than SOFT_FROM drives its last soft_mm at SOFT_POWER (no brake in between,
// so it slows down on the way) and brakes from there, like a slow move.
static const int SOFT_FROM = 40, SOFT_POWER = 30;

bool Drive::forwardDegs(int speed, int degrees, AbortFn abort) {
  refreshPid();
  int degs = abs(degrees);
  int soft = (int)lroundf(Params::get(Params::P_SOFT_MM) * Cal::degPerMm());
  if (abs(speed) > SOFT_FROM && soft > 0 && degs > 2 * soft) {
    if (!startTask(rdl::K_GYRO_DEGS, Batt::scale(speed), boardTarget(), degs - soft, false, 0, true)) return false;   // coast into the finish
    if (!waitDrive(abort)) return false;
    speed = speed > 0 ? SOFT_POWER : -SOFT_POWER;
    degs = soft;
  }
  // the lead is for the power at vref: scaled, the robot rolls at that speed whatever the battery
  degs = max(degs / 2, degs - stopLeadDegs(speed));   // a short move still drives at least half
  if (!startTask(rdl::K_GYRO_DEGS, Batt::scale(speed), boardTarget(), degs, true, 0, true)) return false;
  return waitDrive(abort);
}

bool Drive::forwardTime(int speed, float seconds, AbortFn abort) {
  refreshPid();
  if (!startTask(rdl::K_GYRO_TIME, Batt::scale(speed), boardTarget(), (int)lroundf(seconds * 1000), true, 0, true)) return false;
  return waitDrive(abort);
}

// Finish a turn on our own power: spin toward the held heading at no less than
// min_pow_turn (more while far off) until within half the tolerance, past it, or
// out of time. For a turn the motor chip left short of the target.
static bool nudgeTurn(int power, float tol, uint32_t maxMs, AbortFn abort) {
  float err0 = wrap180(targetYaw - Drive::heading());
  int pMin = Params::get(Params::P_MIN_POW_TURN);
  float stopAt = fmaxf(0.5f, tol / 2);
  uint32_t t0 = millis();
  bool ok = true;
  for (;;) {
    float err = wrap180(targetYaw - Drive::heading());
    if (fabsf(err) <= stopAt || (err > 0) != (err0 > 0) || millis() - t0 > maxMs) break;
    if (!Io::linked() || (abort && abort())) { ok = false; break; }
    Watchdog::kick();
    Odom::update();
    float p = pMin + max(0, power - pMin) * fminf(1.0f, fabsf(err) / 30.0f);
    bool left = (err > 0) == (Cal::imuSign() > 0);   // yaw grows turning left when imuSign is +1
    int q = (int)lroundf(p);
    Drive::drive(left ? -q : q, left ? q : -q);
    delay(5);
  }
  Drive::stop();
  return ok;
}

// Wait for a turn task. The chip's turn PID pushes less and less near the
// target; once that is below what the wheels need to break free the robot stops
// a few degrees short and the chip never reports done. So: a robot that has
// stopped turning within turn_tol counts as done; one that stopped further off is
// finished by nudgeTurn; and a turn that runs past its time (turn_ms) is ended too.
static bool waitTurn(int power, int degrees, AbortFn abort) {
  for (uint32_t t0 = millis(); S().driveTaskSeq != taskSeq && millis() - t0 < 200;) { Watchdog::kick(); delay(2); }
  const float tol = Params::get(Params::P_TURN_TOL) / 10.0f;
  const int perQuarter = Params::get(Params::P_TURN_MS);
  const uint32_t limit = perQuarter
      ? 500 + (uint32_t)(perQuarter * fabsf((float)degrees) / 90.0f * fmaxf(1.0f, 35.0f / max(power, 1)))
      : 0;
  const uint32_t t0 = millis();
  float anchor = Drive::heading();
  uint32_t movedAt = t0;
  for (;;) {
    rdl::State s = S();
    if (s.driveTaskSeq == taskSeq && s.driveTask != rdl::TS_RUNNING)
      return s.driveTask == rdl::TS_DONE;
    if (!Io::linked()) { Drive::stop(); return false; }
    Watchdog::kick();
    Odom::update();
    if (abort && abort()) { Drive::stop(); return false; }
    uint32_t now = millis();
    float h = Drive::heading(), err = wrap180(targetYaw - h);
    if (fabsf(wrap180(h - anchor)) > 0.4f) { anchor = h; movedAt = now; }
    bool still = now - t0 >= 300 && now - movedAt >= 150;
    if (tol > 0 && still) {
      Drive::stop();
      if (fabsf(err) <= tol) return true;
      Log.println("[TURN] stalled " + String(err, 1) + " deg off: nudging");
      return nudgeTurn(power, tol, limit ? max<int32_t>(400, (int32_t)(limit - (now - t0))) : 1500, abort);
    }
    if (limit && now - t0 > limit) {
      Drive::stop();
      Log.println("[WARN] turn timeout, " + String(err, 1) + " deg off");
      return fabsf(err) <= fmaxf(tol, 1.0f) || nudgeTurn(power, fmaxf(tol, 1.0f), 1000, abort);
    }
    delay(5);
  }
}

bool Drive::turn(int speed, int degrees, bool pivot, AbortFn abort) {
  refreshPid();
  targetYaw = wrap180(targetYaw + degrees);
  // mode 0 = single wheel, 1 = both wheels (spin in place)
  if (!startTask(rdl::K_TURN_GYRO, Batt::scale(abs(speed)), boardTarget(), 0, true, pivot ? 1 : 0, true)) return false;
  return waitTurn(abs(speed), degrees, abort);
}

// The drive counter is kept here: the per-wheel encoders never reset, so
// odometry never sees a jump; encoderDegs() counts from the last reset.
void Drive::resetCounter() {
  Odom::update(true);          // book the distance so far
  baseL = leftDegs(); baseR = rightDegs();
  Odom::rebase();
}
long Drive::encoderDegs() { return ((leftDegs() - baseL) + (rightDegs() - baseR)) / 2; }
long Drive::leftDegs() { return Cal::encL() * motorDegs(Ports::motL); }
long Drive::rightDegs() { return Cal::encR() * motorDegs(Ports::motR); }
float Drive::heading() {
  rdl::State s = S();
  // until the task's first STATE shows the zeroed yaw, the old reading + the new offset would double it
  if (imuZeroed) {
    if (s.driveTaskSeq != taskSeq) return wrap180(yawOffset);
    imuZeroed = false;
  }
  return wrap180(s.yawCdeg / 100.0f + yawOffset);
}

// ===========================================================================
// Gripper and Arm: the servos with those roles (servos.h), found by role and
// position name, so a team can rewire or rename the rest freely.
// ===========================================================================
static int gripS() { return Servos::findRole(Servos::R_GRIPPER); }
static int armS() { return Servos::findRole(Servos::R_ARM); }
static void goNamed(int s, const char* pos, bool wait) {
  if (s < 0) return;
  int p = Servos::findPos(s, pos);
  if (p >= 0) Servos::go(s, p, wait);
}

void Gripper::open(bool wait) { goNamed(gripS(), "OPEN", wait); }
void Gripper::close(bool wait) { goNamed(gripS(), "CLOSED", wait); }
bool Gripper::isClosed() { int s = gripS(); return s >= 0 && Servos::isAt(s, "CLOSED"); }
int Gripper::moveMs() { int s = gripS(); return s >= 0 ? Servos::moveMs(s) : 0; }

static uint8_t grabStep = 0;          // dip-grab: 0 idle, 1 dipping, 2 closing
static unsigned long grabT = 0;

void Arm::up(bool wait) { grabStep = 0; goNamed(armS(), "UP", wait); }
void Arm::down(bool wait) { grabStep = 0; goNamed(armS(), "DOWN", wait); }
void Arm::dip() { goNamed(armS(), "DIP", false); }
bool Arm::isDown() { int s = armS(); return s >= 0 && (Servos::isAt(s, "DOWN") || Servos::isAt(s, "DIP")); }
int Arm::moveMs() { int s = armS(); return s >= 0 ? Servos::moveMs(s) : 0; }
bool Arm::canDip() { int s = armS(); return s >= 0 && Servos::findPos(s, "DIP") >= 0 && gripS() >= 0; }

void Arm::gripClose() {
  if (!isDown() || Gripper::isClosed() || !canDip()) { Gripper::close(false); return; }
  if (grabStep) return;               // already running
  dip();
  grabStep = 1;
  grabT = millis();
}
void Arm::update() {
  if (!grabStep) return;
  if (grabStep == 1 && millis() - grabT >= GRAB_DIP_MS) {
    Gripper::close(false);
    grabStep = 2;
    grabT = millis();
  } else if (grabStep == 2 && millis() - grabT >= GRAB_CLOSE_MS) {
    grabStep = 0;
    goNamed(armS(), "DOWN", false);   // rise back with the object
  }
}
bool Arm::grabbing() { return grabStep != 0; }
void Arm::cancelGrab() { grabStep = 0; }

// ===========================================================================
// Sensors — official MiniR4_I2C_MXColorV3 / MiniR4_I2C_MXLaserV2 examples
// ===========================================================================
// Ports at runtime: the sensor objects of MiniR4.I2C1 are used and pointed at
// the chosen mux channel (_ch). I2C1..I2C4 all share Wire1, and _ch is the only
// thing that differs between MiniR4.I2C1.X and MiniR4.I2C3.X.
static bool colorFound = false, laserFound = false;

// Not-installed sensors (has_* params 0) are never touched: colorId() is -1,
// distanceMm() is 9999 (nothing near) and they don't count as missing.
// The RA4M1 starts the ones it is told about (OP_PORTS) and reports which answered.
bool Sensors::setup() {
  rdl::Ports p{};
  p.line = Ports::hasLine ? Ports::line + 1 : 0;
  p.pad = HAS_JOYSTICK ? Ports::mj5 + 1 : 0;
  p.color = Ports::hasColor ? Ports::color + 1 : 0;
  p.dist = Ports::hasDist ? Ports::dist + 1 : 0;
  p.colorV3 = COLOR_SENSOR_IS_V3;
  p.distV2 = DISTANCE_SENSOR_IS_V2;
  Io::req(rdl::OP_PORTS, &p, sizeof p, nullptr, 0, nullptr, 2000);
  freshState();
  rdl::State s = S();
  bool ok = true;
  if (Ports::hasColor) {
    colorFound = s.present & rdl::P_COLOR;
    if (!colorFound) Log.println("[WARN] colour sensor not found (port_color)");
    ok = ok && colorFound;
  }
  if (Ports::hasDist) {
    laserFound = s.present & rdl::P_DIST;
    if (!laserFound) Log.println("[WARN] distance sensor not found (port_dist)");
    ok = ok && laserFound;
  }
  if (Ports::hasLine && !Line::setup()) {
    Log.println("[WARN] line sensor not found (port_line)");
    ok = false;
  }
  return ok;
}
bool Sensors::colorOk() { return colorFound; }
bool Sensors::laserOk() { return laserFound; }

int Sensors::colorId() { return colorFound ? S().colorId : -1; }
// Hue from the colour sensor's normalised RGB (what MXColorV3::getH() computes on the RA4M1).
int Sensors::hue() {
  if (!colorFound) return 0;
  rdl::State s = S();
  float r = s.color[0], g = s.color[1], b = s.color[2];
  float mx = max(r, max(g, b)), mn = min(r, min(g, b)), d = mx - mn;
  if (d <= 0) return 0;
  float h = mx == r ? fmodf((g - b) / d, 6) : mx == g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return (int)h;
}
int Sensors::distanceMm() {
  if (!laserFound) return 9999;
  uint16_t d = S().distMm;
  return d == 0xFFFF ? 9999 : d;
}
bool Sensors::objectNear() { return distanceMm() < Params::get(Params::P_NEAR_MM); }

const char* Sensors::colorName(int id) {
  switch (id) {
    case 0:  return "Black";
    case 1:  return "Violet";
    case 3:  return "Blue";
    case 4:  return "Cyan";
    case 6:  return "Green";
    case 7:  return "Yellow";
    case 9:  return "Red";
    case 10: return "White";
    default: return "None";
  }
}

// ===========================================================================
// Gamepad — official MiniR4_MJ5_MotorCtrl / MiniR4_PS2_MotorCtrl examples.
// Both joysticks use the same PSB_* button masks.
// ===========================================================================
static bool     padOk = false;
static uint8_t  rawLX = 128, rawLY = 128, rawRX = 128, rawRY = 128;
static uint16_t padBtn = 0, padPrev = 0;
// START (0x0008) read as held on a real MJ5 with nothing pressed. A START that is
// already down when the pad is first seen (power-on, or the pad coming back) is
// ignored until it has been seen released once: otherwise it counts as a fresh
// press (padPrev starts at 0) and fires whatever is bound to START.
static const uint16_t GUARDED = PSB_START;
static uint16_t padIgnored = GUARDED;   // guarded bits not yet seen released
static bool     padSeen = false;
// The MJ5 receiver says "connected" (status bit 0) with the pad switched off too,
// and then reports exactly centred sticks (128) and no buttons. A pad that is on
// almost never rests at exactly that, so "live" = some other reading within LIVE_MS.
static const uint32_t LIVE_MS = 15000;
static uint32_t lastInputMs = 0;

void Gamepad::setup() {
  // The RA4M1 reads the MJ5 on port_mj5 (Sensors::setup sends the ports).
  // MJ2 (PS2 on D2/D3) is not read by the v2 I/O firmware yet.
}

bool Gamepad::update() {
  padPrev = padBtn;
#if !HAS_JOYSTICK
  padOk = false;
#else
  rdl::State st = S();
  padOk = Io::linked() && (st.present & rdl::P_PAD);
  if (padOk) {
    rawLX = st.padLx; rawLY = st.padLy;
    rawRX = st.padRx; rawRY = st.padRy;
    padBtn = st.padButtons;
  }
#endif
  if (!padOk) {  // fail-safe: centered sticks, no buttons
    rawLX = rawLY = rawRX = rawRY = 128;
    padBtn = 0;
    padSeen = false;
  } else {
    if (rawLX != 128 || rawLY != 128 || rawRX != 128 || rawRY != 128 || padBtn) lastInputMs = millis() | 1;
    if (!padSeen) { padSeen = true; padIgnored = GUARDED; }
    padIgnored &= padBtn;      // released: listen to that button from now on
    padBtn &= ~padIgnored;
  }
  return padOk;
}

static int axis(uint8_t raw, bool invert) {
  int v = (int)raw - 128;
  if (abs(v) <= STICK_DEADZONE) return 0;
  v = constrain(v * 100 / 127, -100, 100);
  return invert ? -v : v;
}

bool Gamepad::connected() { return padOk; }
bool Gamepad::live() { return padOk && lastInputMs && millis() - lastInputMs < LIVE_MS; }
int Gamepad::lx() { return axis(rawLX, false); }
int Gamepad::ly() { return axis(rawLY, true); }   // raw 0 = stick up
int Gamepad::rx() { return axis(rawRX, false); }
int Gamepad::ry() { return axis(rawRY, true); }
bool Gamepad::held(uint16_t mask) { return (padBtn & mask) != 0; }
bool Gamepad::pressed(uint16_t mask) { return (padBtn & mask) && !(padPrev & mask); }
uint16_t Gamepad::buttons() { return padBtn; }
uint16_t Gamepad::ignored() { return padOk ? padIgnored : 0; }   // 0 with no pad: nothing to ignore yet

// ===========================================================================
// UI — OLED (128x32), buttons, buzzer, LED (official Looks & Interactive examples)
// ===========================================================================
namespace {
  char oledText[4][22];                      // 128 px / 6 px per char = 21
  void keepLine(int i, const String& s) { strncpy(oledText[i], s.c_str(), 21); oledText[i][21] = 0; }
  int pressBtn = 0;                          // app press waiting: 1 up, 2 down
  unsigned long pressMs = 0;
  bool takePress(int which) {
    if (pressBtn != which) return false;
    pressBtn = 0;
    return millis() - pressMs < 1000;
  }
}
const char* UI::line(int i) { return (i >= 0 && i < 4) ? oledText[i] : ""; }
void UI::press(int which) { pressBtn = which; pressMs = millis(); }

void UI::show(const String& l1, const String& l2, const String& l3, const String& l4) {
  char before[4][22];
  memcpy(before, oledText, sizeof before);
  keepLine(0, l1); keepLine(1, l2); keepLine(2, l3); keepLine(3, l4);
  if (memcmp(before, oledText, sizeof before) == 0) return;   // the RA4M1 redraws only on change anyway
  Io::oled(oledText);
}

void UI::beep(uint16_t freq, uint32_t ms) { Io::buzz(freq, (uint16_t)min<uint32_t>(ms, 65535)); }
void UI::led(uint8_t r, uint8_t g, uint8_t b) {
  static int last = -1;
  int v = (r << 16) | (g << 8) | b;
  if (v == last) return;
  last = v;
  Io::led(r, g, b);
}
bool UI::upPressed() { return (S().buttons & rdl::B_UP) || takePress(1); }
bool UI::downPressed() { return (S().buttons & rdl::B_DOWN) || takePress(2); }

float UI::battery() { return S().battMv / 1000.0f; }

// ===========================================================================
// Batt: smoothed battery voltage and the power scale for it
// ===========================================================================
// The motor chip reports the voltage about once a second, sagging under load;
// that sag is what the motors see, so it is compensated too, smoothed over ~3 s.
namespace { float battF = 0; uint32_t battFAt = 0; }
float Batt::volts() {
  float v = UI::battery();
  uint32_t now = millis();
  if (v < 4.5f) return battF;              // no reading (motor chip silent)
  if (battF <= 0) battF = v;
  else battF += (v - battF) * fminf(1.0f, (now - battFAt) / 3000.0f);
  battFAt = now;
  return battF;
}
float Batt::factor() {
  int vref = Params::get(Params::P_VREF);
  float v = volts();
  if (vref <= 0 || v < 4.5f) return 1;
  return constrain(vref / 100.0f / v, 0.8f, 1.4f);
}
int Batt::scale(int power) {
  if (!power) return 0;
  return constrain((int)lroundf(power * factor()), -100, 100);
}

void UI::showBattery() {
  float v = battery();
  int pct = constrain((int)lroundf((v - 6.8f) / (8.4f - 6.8f) * 100), 0, 100);   // 2S pack
  show("Batt: " + String(v) + "V", String(pct) + "%");
}

void UI::showSensors(const String& title) {
  int id = Sensors::colorId();
  show(title,
       "Col " + String(Sensors::colorName(id)) + " H" + String(Sensors::hue()),
       "Dist " + String(Sensors::distanceMm()) + "mm",
       "Yaw " + String((int)Drive::heading()) + " Enc " + String(Drive::encoderDegs()));
}

// ===========================================================================
// Watchdog
// ===========================================================================
namespace { bool wdtReset = false, wdtOn = false; }

void Watchdog::begin() {
  esp_reset_reason_t r = esp_reset_reason();
  wdtReset = r == ESP_RST_TASK_WDT || r == ESP_RST_INT_WDT || r == ESP_RST_WDT;
  esp_task_wdt_config_t c = {};
  c.timeout_ms = 5000;
  c.idle_core_mask = 0;
  c.trigger_panic = true;               // panic = reboot
  esp_task_wdt_reconfigure(&c);
  esp_task_wdt_add(NULL);               // the loop task
  wdtOn = true;
}

void Watchdog::kick() {
  Io::heartbeat();                      // tells the link task the app is alive
  if (wdtOn) esp_task_wdt_reset();
}

bool Watchdog::causedReset() { return wdtReset; }
