#include "robot.h"
#include "params.h"
#include "servos.h"
#include "odom.h"
#include "line.h"
#include "log.h"
#ifndef SIMULATOR
#include <WDT.h>
#endif

// ===========================================================================
// Robot
// ===========================================================================
bool Robot::init() {
  MiniR4.begin();                       // motors, servos, IMU, LED, buzzer, OLED, PS2
  MiniR4.PWR.setBattCell(BATTERY_CELLS);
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
static void motorReverse(uint8_t id, bool rev) {
  mmL.SetDCMotorDir(id, rev ? MMLower::DIR::REVERSE : MMLower::DIR::FORWARD);
}
static int32_t motorDegs(uint8_t id) { int32_t d = 0; mmL.GetEncoderDegrees(id, d); return d; }
static void servoAngle(uint8_t id, int a) { mmL.SetServoAngle(id, a); }
void Robot::servo(uint8_t port, int angle) { servoAngle(port, angle); }
static unsigned appliedVer = 0;
static int appliedRevL = -1, appliedRevR = -1;

static float gain(Params::Id id) { return Params::get(id) / 1000.0f; }

static void applyPid() {
  using namespace Params;
  MiniR4.DriveDC.setMoveSyncPID(gain(P_PID_SYNC_P), gain(P_PID_SYNC_I), gain(P_PID_SYNC_D));
  MiniR4.DriveDC.setMoveGyroPID(gain(P_PID_MOVE_P), gain(P_PID_MOVE_I), gain(P_PID_MOVE_D));
  MiniR4.DriveDC.setTurnGyroPID(gain(P_PID_TURN_P), gain(P_PID_TURN_I), gain(P_PID_TURN_D));
}

void Drive::setup() {
  bool revL = Params::get(Params::P_CAL_MOT_L) != 0;
  bool revR = Params::get(Params::P_CAL_MOT_R) != 0;
#if MOTOR_TYPE == MOTOR_TYPE_TT
  mmL.SetEncode_PPR_MaxRPM(Ports::motL, 545, 200);
  mmL.SetEncode_PPR_MaxRPM(Ports::motR, 545, 200);
#elif MOTOR_TYPE == MOTOR_TYPE_LEGO
  mmL.SetEncode_PPR_MaxRPM(Ports::motL, 360, 300);
  mmL.SetEncode_PPR_MaxRPM(Ports::motR, 360, 300);
#else
  #error "Unknown MOTOR_TYPE in config.h"
#endif
  // Same flag for the motor and the DriveDC side, as the official example does.
  motorReverse(Ports::motL, revL);
  motorReverse(Ports::motR, revR);
  MiniR4.DriveDC.begin(Ports::motL, Ports::motR, revL, revR);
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
  MiniR4.DriveDC.Move(0, 0);
  MiniR4.DriveDC.brake(brake);
}

void Drive::move(int left, int right) {
  MiniR4.DriveDC.Move(constrain(left, -100, 100), constrain(right, -100, 100));
}

// Same mixing as the official MiniR4_MJ5_MotorCtrl / PS2_MotorCtrl examples.
void Drive::arcade(int power, int steer) { move(power + steer, power - steer); }

// Wait for an async DriveDC task, aborting if requested.
static bool waitDrive(AbortFn abort) {
  delay(5);  // let the lower controller register the new task
  while (!MiniR4.DriveDC.isPrevTaskDone()) {
    Watchdog::kick();
    Odom::update();
    if (abort && abort()) {
      Drive::stop();
      return false;
    }
    delay(5);
  }
  return true;
}

static float targetYaw = 0;    // held heading, in heading() terms
static float yawOffset = 0;    // heading() = board yaw + yawOffset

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
static int boardTarget() {
  float h = Drive::heading();
  MiniR4.Motion.resetIMUValues();
  yawOffset = h;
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
  int degs = abs(degrees);
  int soft = (int)lroundf(Params::get(Params::P_SOFT_MM) * Cal::degPerMm());
  if (abs(speed) > SOFT_FROM && soft > 0 && degs > 2 * soft) {
    MiniR4.DriveDC.MoveGyroDegs(speed, boardTarget(), degs - soft, false, true);   // coast into the finish
    if (!waitDrive(abort)) return false;
    speed = speed > 0 ? SOFT_POWER : -SOFT_POWER;
    degs = soft;
  }
  degs = max(degs / 2, degs - stopLeadDegs(speed));   // a short move still drives at least half
  MiniR4.DriveDC.MoveGyroDegs(speed, boardTarget(), degs, true, true);
  return waitDrive(abort);
}

bool Drive::forwardTime(int speed, float seconds, AbortFn abort) {
  MiniR4.DriveDC.MoveGyroTime(speed, boardTarget(), seconds, true, true);
  return waitDrive(abort);
}

bool Drive::turn(int speed, int degrees, bool pivot, AbortFn abort) {
  targetYaw = wrap180(targetYaw + degrees);
  // mode 0 = single wheel, 1 = both wheels (spin in place)
  MiniR4.DriveDC.TurnGyro(abs(speed), boardTarget(), pivot ? 1 : 0, true, true);
  return waitDrive(abort);
}

void Drive::resetCounter() {
  Odom::update(true);          // book the distance so far
  MiniR4.DriveDC.resetCounter();
  Odom::rebase();              // the library may zero the motor counters too
}
long Drive::encoderDegs() { return MiniR4.DriveDC.getDegrees(); }
long Drive::leftDegs() { return Cal::encL() * motorDegs(Ports::motL); }
long Drive::rightDegs() { return Cal::encR() * motorDegs(Ports::motR); }
float Drive::heading() { return wrap180(MiniR4.Motion.getEuler(MiniR4Motion::AxisType::Yaw) + yawOffset); }

// ===========================================================================
// Gripper and Arm: the servos and positions picked for Grab (servos.h grabCfg),
// by slot, so a team can name and arrange its servos freely.
// ===========================================================================
static const Servos::GrabCfg& grabCfg_() { return Servos::grabCfg(); }
static bool grabSet(uint8_t s, uint8_t p) { return s != Servos::NONE && p != Servos::NONE && Servos::used(s) && Servos::posUsed(s, p); }
static void goTo(uint8_t s, uint8_t p, bool wait) { if (grabSet(s, p)) Servos::go(s, p, wait); }

void Gripper::open(bool wait) { goTo(grabCfg_().gs, grabCfg_().open, wait); }
void Gripper::close(bool wait) { goTo(grabCfg_().gs, grabCfg_().close, wait); }
bool Gripper::isClosed() { return grabSet(grabCfg_().gs, grabCfg_().close) && Servos::at(grabCfg_().gs) == grabCfg_().close; }
int Gripper::moveMs() { return Servos::used(grabCfg_().gs) ? Servos::moveMs(grabCfg_().gs) : 0; }

static uint8_t grabStep = 0;          // dip-grab: 0 idle, 1 dipping, 2 closing
static unsigned long grabT = 0;

void Arm::down(bool wait) { grabStep = 0; goTo(grabCfg_().as, grabCfg_().down, wait); }
void Arm::dip() { goTo(grabCfg_().as, grabCfg_().dip, false); }
// "Down" for Grab: at the return position or the dip one. With only = 0 the
// arm counts as down wherever it is, so Grab always dips.
bool Arm::isDown() {
  const auto& g = grabCfg_();
  if (!Servos::used(g.as)) return false;
  if (!g.only) return true;
  uint8_t a = Servos::at(g.as);
  return a != Servos::NONE && (a == g.down || a == g.dip);
}
int Arm::moveMs() { return Servos::used(grabCfg_().as) ? Servos::moveMs(grabCfg_().as) : 0; }
bool Arm::canDip() { return grabSet(grabCfg_().as, grabCfg_().dip) && grabSet(grabCfg_().gs, grabCfg_().close); }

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
    goTo(grabCfg_().as, grabCfg_().down, false);    // rise back with the object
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
#if COLOR_SENSOR_IS_V3
  #define COLOR_SENSOR MiniR4.I2C1.MXColorV3
#else
  #define COLOR_SENSOR MiniR4.I2C1.MXColor
#endif

#if DISTANCE_SENSOR_IS_V2
  #define DISTANCE_SENSOR MiniR4.I2C1.MXLaserV2
#else
  #define DISTANCE_SENSOR MiniR4.I2C1.MXLaser
#endif

static bool colorFound = false, laserFound = false;

// Not-installed sensors (HAS_* 0 in config.h) are never touched: colorId()
// is -1, distanceMm() is 9999 (nothing near) and they don't count as missing.
bool Sensors::setup() {
  bool ok = true;
  COLOR_SENSOR._ch = Ports::color;
  DISTANCE_SENSOR._ch = Ports::dist;
  if (Ports::hasColor) {
    colorFound = COLOR_SENSOR.begin();
    if (!colorFound) Log.println("[WARN] colour sensor not found (port_color)");
    ok = ok && colorFound;
  }
  if (Ports::hasDist) {
    laserFound = DISTANCE_SENSOR.begin();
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

int Sensors::colorId() { return colorFound ? COLOR_SENSOR.getColorID() : -1; }
int Sensors::hue() { return colorFound ? (int)COLOR_SENSOR.getH() : 0; }
int Sensors::distanceMm() { return laserFound ? DISTANCE_SENSOR.getDistance() : 9999; }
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

void Gamepad::setup() {
#if !HAS_JOYSTICK
  return;
#elif JOYSTICK_TYPE == JOYSTICK_MJ5
  MiniR4.I2C1.MJ5._ch = Ports::mj5;     // port_mj5 (default I2C2)
  MiniR4.I2C1.MJ5.begin();
#endif
  // MJ2 (PS2) is configured inside MiniR4.begin() on D2/D3.
}

bool Gamepad::update() {
  padPrev = padBtn;
#if !HAS_JOYSTICK
  padOk = false;
#elif JOYSTICK_TYPE == JOYSTICK_MJ5
  MiniR4.I2C1.MJ5.update();
  padOk = MiniR4.I2C1.MJ5.isConnected();
  if (padOk) {
    rawLX = MiniR4.I2C1.MJ5.getLX();
    rawLY = MiniR4.I2C1.MJ5.getLY();
    rawRX = MiniR4.I2C1.MJ5.getRX();
    rawRY = MiniR4.I2C1.MJ5.getRY();
    padBtn = MiniR4.I2C1.MJ5.getButtons();
  }
#elif JOYSTICK_TYPE == JOYSTICK_MJ2
  padOk = MiniR4.PS2.read_gamepad(false, 0);
  if (padOk) {
    rawLX = MiniR4.PS2.Analog(PSS_LX);
    rawLY = MiniR4.PS2.Analog(PSS_LY);
    rawRX = MiniR4.PS2.Analog(PSS_RX);
    rawRY = MiniR4.PS2.Analog(PSS_RY);
    padBtn = MiniR4.PS2.ButtonDataByte();
  }
#else
  #error "Unknown JOYSTICK_TYPE in config.h"
#endif
  if (!padOk) {  // fail-safe: centered sticks, no buttons
    rawLX = rawLY = rawRX = rawRY = 128;
    padBtn = 0;
    padSeen = false;
  } else {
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
  keepLine(0, l1); keepLine(1, l2); keepLine(2, l3); keepLine(3, l4);
  MiniR4.OLED.clearDisplay();
  MiniR4.OLED.setTextSize(1);
  MiniR4.OLED.setCursor(0, 0);  MiniR4.OLED.print(l1);
  MiniR4.OLED.setCursor(0, 8);  MiniR4.OLED.print(l2);
  MiniR4.OLED.setCursor(0, 16); MiniR4.OLED.print(l3);
  MiniR4.OLED.setCursor(0, 24); MiniR4.OLED.print(l4);
  MiniR4.OLED.display();
}

void UI::beep(uint16_t freq, uint32_t ms) { MiniR4.Buzzer.Tone(freq, ms); }
void UI::led(uint8_t r, uint8_t g, uint8_t b) {
  MiniR4.LED.setColor(1, r, g, b);
  MiniR4.LED.setColor(2, r, g, b);
}
bool UI::upPressed() { return MiniR4.BTN_UP.getState() || takePress(1); }
bool UI::downPressed() { return MiniR4.BTN_DOWN.getState() || takePress(2); }

void UI::showBattery() {
  show("Batt: " + String(MiniR4.PWR.getBattVoltage()) + "V",
       String(MiniR4.PWR.getBattPercentage()) + "%");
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
#ifndef SIMULATOR
  wdtReset = R_SYSTEM->RSTSR1_b.WDTRF;
  if (wdtReset) R_SYSTEM->RSTSR1_b.WDTRF = 0;   // clear for next time
  WDT.begin(5000);
  wdtOn = true;
#endif
}

void Watchdog::kick() {
#ifndef SIMULATOR
  if (wdtOn) WDT.refresh();   // a refresh would also START the RA4M1 watchdog
#endif
}

bool Watchdog::causedReset() { return wdtReset; }
