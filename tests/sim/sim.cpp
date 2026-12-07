// The simulated robot (sim.h) and host fakes for everything the brain's
// path follower calls outside the files under test.
#include "sim.h"
#include "../../firmware/brain/robot.h"
#include "../../firmware/brain/params.h"
#include "../../firmware/brain/odom.h"
#include "../../firmware/brain/line.h"
#include "../../firmware/brain/net.h"
#include "../../firmware/brain/binds.h"
#include "../../firmware/brain/store.h"
#include "../../firmware/brain/tests.h"
#include "../../firmware/brain/autonomous.h"

SimSerial Serial;
Sim::World Sim::w;
std::vector<Sim::Event> Sim::events;

static float wrap(float a) { while (a > 180) a -= 360; while (a <= -180) a += 360; return a; }
static float thDeg() { return Sim::w.th * (float)RAD_TO_DEG; }      // continuous
static void ev(const std::string& s) { Sim::events.push_back({Sim::w.ms, s}); }

unsigned long millis() { return Sim::w.ms; }
unsigned long micros() { return Sim::w.ms * 1000UL; }
void delay(unsigned long ms) { Sim::step(ms); }

float Sim::headingDeg() { return wrap(thDeg()); }

void Sim::step(unsigned long ms) {
  const float dt = 0.001f;
  for (unsigned long i = 0; i < ms; i++) {
    auto target = [&](int p) { return abs(p) < 8 ? 0.0f : p * w.vmax / 100.0f; };   // deadband
    w.vl += (target(w.pl) - w.vl) * dt / w.tau;
    w.vr += (target(w.pr) - w.vr) * dt / w.tau;
    float T = Cal::trackMm();
    float dl = w.vl * dt * w.wheelScale, dr = w.vr * dt * w.wheelScale;
    float d = (dl + dr) / 2, dth = (dr - dl) / T;
    w.x += d * cosf(w.th + dth / 2);
    w.y += d * sinf(w.th + dth / 2);
    w.th += dth;
    w.el += w.vl * dt; w.er += w.vr * dt;    // encoders count the calibrated wheel
    w.ms++;
  }
}

// ------------------------------------------------------------------ Drive
namespace {
  float tgt = 0;              // held heading, CCW deg, continuous
  long baseL = 0, baseR = 0;
  bool runStraight(int speed, long degs, AbortFn abort) {
    long e0 = Drive::encoderDegs();
    for (int guard = 0; guard < 30000; guard++) {
      if (abort && abort()) { Drive::stop(); return false; }
      if (labs(Drive::encoderDegs() - e0) >= degs) break;
      float steer = constrain(1.5f * (tgt - thDeg()), -30.0f, 30.0f);
      Drive::move((int)lroundf(speed - steer), (int)lroundf(speed + steer));
      delay(2);
    }
    Drive::stop();
    return true;
  }
}

void Drive::setup() {}
void Drive::applyParams() {}
void Drive::stop(bool) { Sim::w.pl = Sim::w.pr = 0; Sim::w.vl = Sim::w.vr = 0; }
void Drive::move(int l, int r) { Sim::w.pl = constrain(l, -100, 100); Sim::w.pr = constrain(r, -100, 100); }
void Drive::drive(int l, int r) { move(l, r); }   // battery compensation is a no-op here
void Drive::arcade(int p, int s) { move(p + s, p - s); }
void Drive::resetHeading() { tgt = thDeg(); }
bool Drive::forwardDegs(int speed, int degrees, AbortFn abort) { return runStraight(speed, degrees, abort); }
bool Drive::forwardTime(int speed, float seconds, AbortFn abort) {
  unsigned long t0 = millis();
  while (millis() - t0 < seconds * 1000) { if (abort && abort()) { stop(); return false; } move(speed, speed); delay(2); }
  stop(); return true;
}
bool Drive::turn(int speed, int degrees, bool, AbortFn abort) {
  tgt += Cal::imuSign() * degrees;
  ev("turn p=" + std::to_string(speed));
  for (int guard = 0; guard < 2500; guard++) {
    if (abort && abort()) { stop(); return false; }
    float e = tgt - thDeg();
    if (fabsf(e) < 0.8f) break;
    float p = constrain(2.0f * fabsf(e), 12.0f, (float)speed) * (e > 0 ? 1 : -1);
    move((int)lroundf(-p), (int)lroundf(p));
    delay(2);
  }
  stop();
  return true;
}
int  Drive::targetHeading() { return (int)lroundf(Cal::imuSign() * tgt); }
void Drive::shiftTarget(float yawDeg) { tgt += Cal::imuSign() * yawDeg; }
void Drive::resetCounter() { Odom::update(true); baseL = leftDegs(); baseR = rightDegs(); Odom::rebase(); }
long Drive::encoderDegs() { return ((leftDegs() - baseL) + (rightDegs() - baseR)) / 2; }
long Drive::leftDegs() { return lround(Sim::w.el * Cal::degPerMm()); }
long Drive::rightDegs() { return lround(Sim::w.er * Cal::degPerMm()); }
float Drive::heading() { return wrap(Cal::imuSign() * thDeg()); }

bool Robot::init() { return true; }
void Robot::stopAll() { Drive::stop(); }
void Robot::servo(uint8_t, int) {}

// ------------------------------------------------------------------ servos
namespace {
  uint8_t servoAt[4] = {Servos::NONE, Servos::NONE, Servos::NONE, Servos::NONE};
  bool armDown = false, gripClosed = false;
}
void Servos::go(int s, int p, bool) { servoAt[s] = p; ev("servo " + std::to_string(s) + " pos " + std::to_string(p)); }
void Servos::goAngle(int s, int a, bool) { servoAt[s] = NONE; ev("servo " + std::to_string(s) + " angle " + std::to_string(a)); }
int Servos::moveMs(int) { return 300; }
uint8_t Servos::at(int s) { return servoAt[s]; }

void Gripper::open(bool) { gripClosed = false; ev("gripper open"); }
void Gripper::close(bool) { gripClosed = true; ev("gripper close"); }
bool Gripper::isClosed() { return gripClosed; }
int  Gripper::moveMs() { return 300; }
void Arm::up(bool) { armDown = false; ev("arm up"); }
void Arm::down(bool) { armDown = true; ev("arm down"); }
void Arm::dip() { armDown = true; ev("arm dip"); }
bool Arm::isDown() { return armDown; }
int  Arm::moveMs() { return 300; }
bool Arm::canDip() { return true; }
void Arm::cancelGrab() {}

// ------------------------------------------------------------------ sensors
namespace {
  void front(float& fx, float& fy, float ahead) { fx = Sim::w.x + ahead * cosf(Sim::w.th); fy = Sim::w.y + ahead * sinf(Sim::w.th); }
}
bool Sensors::colorOk() { return Sim::w.color; }
bool Sensors::laserOk() { return Sim::w.laser; }
int  Sensors::colorId() {
  float fx, fy; front(fx, fy, 60);
  return Sim::w.tape && fx >= Sim::w.tapeX0 && fx <= Sim::w.tapeX1 ? Sim::w.tapeColor : 0;
}
int  Sensors::distanceMm() {
  if (!Sim::w.wall) return 2000;
  float c = cosf(Sim::w.th);
  if (c < 0.2f) return 2000;
  float fx, fy; front(fx, fy, 100);
  float d = (Sim::w.wallX - fx) / c;
  return d < 0 ? 0 : (d > 2000 ? 2000 : (int)d);
}
bool Sensors::objectNear() { return distanceMm() < Params::get(Params::P_NEAR_MM); }

namespace { float lineErr = 0; bool lineOn = false; uint8_t lineJ = 0; }
bool Line::ok() { return Sim::w.lineSensor; }
bool Line::read() {
  float fx, fy; front(fx, fy, 80);
  float off = Sim::w.lineY - fy;               // > 0: line on the robot's left (y left)
  lineOn = Sim::w.line && fabsf(off) < 45;
  lineErr = lineOn ? constrain(-off / 10.0f, -4.5f, 4.5f) : 0;
  lineJ = Sim::w.junction && fabsf(fx - Sim::w.junctionX) < 10 ? 1 : 0;
  return true;
}
float Line::error() { return lineErr; }
bool Line::online() { return lineOn; }
uint8_t Line::junction() { return lineJ; }

// ------------------------------------------------------------------ operator
bool Gamepad::update() { return true; }
bool Gamepad::held(uint16_t m) { return (m & BTN_ESTOP) && Sim::w.estopAt >= 0 && (long)Sim::w.ms >= Sim::w.estopAt; }
void Net::poll() {}
Net::Cmd Net::take() {
  static long sent = -2;
  if (Sim::w.webStopAt >= 0 && (long)Sim::w.ms >= Sim::w.webStopAt && sent != Sim::w.webStopAt) {
    sent = Sim::w.webStopAt; return {Net::CMD_STOP, 0, 0, 0};
  }
  return {Net::CMD_NONE, 0, 0, 0};
}
String Net::takeConsoleLine() { return String(); }
void Watchdog::kick() {}
void UI::beep(uint16_t f, uint32_t ms) { ev("beep " + std::to_string(f) + " " + std::to_string(ms)); }
const char* UI::line(int) { return ""; }
void Rec::sample(long, long, float) {}

// Macro 0: servo 1 to pos 2, wait 200 ms, beep. Macro 1: grab.
uint8_t Binds::step(int i, int k, uint8_t& lo, uint8_t& hi) {
  static const uint8_t M[2][3][3] = {{{M_SERVO, 1, 2}, {M_WAIT, 200, 0}, {M_BEEP, 100, 0}},
                                     {{M_GRAB, 0, 0}, {M_END, 0, 0}, {M_END, 0, 0}}};
  if (i > 1 || k > 2) { lo = hi = 0; return M_END; }
  lo = M[i][k][1]; hi = M[i][k][2];
  return M[i][k][0];
}

// ------------------------------------------------------------------ storage (RAM)
namespace { uint8_t flash[8192]; uint8_t scratchBuf[Store::SCRATCH]; }
bool Store::scratchHeld = false;
void Store::read(int addr, void* out, size_t n) { memcpy(out, flash + addr, n); }
bool Store::write(int addr, const void* d, size_t n) { memcpy(flash + addr, d, n); return true; }
uint8_t* Store::scratch() { return scratchBuf; }

void Sim::reset() {
  w = World();
  events.clear();
  memset(flash, 0xFF, sizeof flash);
  Params::resetDefaults();
  for (auto& a : servoAt) a = Servos::NONE;
  armDown = gripClosed = false;
  Drive::resetHeading();
  Odom::reset();
  Drive::resetCounter();
}
