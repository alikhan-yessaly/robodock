#include "tests.h"
#include "robot.h"
#include "autonomous.h"
#include "params.h"
#include "odom.h"
#include "log.h"
#include "store.h"

// ===========================================================================
// Recorder: filled from Odom::update (which already reads both encoders and
// the yaw), so recording costs no extra trips to the lower controller.
// 100 samples x 10 B = 1 KB (2 s at 20 ms; pass a longer period for longer
// tests), kept in the flash write buffer (Store::scratch) to save RAM.
// ===========================================================================
namespace {
  const int REC_N = 100;
  static_assert(REC_N * sizeof(Rec::Sample) <= Store::SCRATCH, "recorder does not fit the scratch buffer");
  // Samples live in Store's shared 1 KB buffer; a flash write may take it back.
  Rec::Sample* buf() { return (Rec::Sample*)Store::scratch(); }
  int recN = 0;
  bool recOn = false;
  unsigned long recT0 = 0, recLast = 0;
  long recL0 = 0, recR0 = 0;
  bool recFirst = true;
  uint16_t recPeriod = 20;
  int8_t markL = 0, markR = 0;
}

void Rec::start(uint16_t periodMs) {
  recN = 0;
  Store::scratchHeld = true;
  recOn = true;
  recPeriod = periodMs;
  recT0 = millis();
  recLast = 0;
  recFirst = true;
  markL = markR = 0;
  Odom::update(true);   // first sample right away
}
void Rec::stop() { recOn = false; }
void Rec::mark(int l, int r) { markL = (int8_t)constrain(l, -100, 100); markR = (int8_t)constrain(r, -100, 100); }
int Rec::count() {
  if (!Store::scratchHeld) recN = 0, recOn = false;   // a flash write took the buffer
  return recN;
}
const Rec::Sample& Rec::at(int i) { return buf()[constrain(i, 0, REC_N - 1)]; }

void Rec::sample(long l, long r, float yaw) {
  if (!recOn || !Store::scratchHeld || recN >= REC_N) return;
  unsigned long t = millis() - recT0;
  if (recN && t - recLast < recPeriod) return;
  if (recFirst) { recFirst = false; recL0 = l; recR0 = r; }
  recLast = t;
  buf()[recN++] = { (uint16_t)t, markL, markR, (int16_t)constrain(l - recL0, -32000L, 32000L),
                  (int16_t)constrain(r - recR0, -32000L, 32000L), (int16_t)lroundf(yaw * 10) };
}

// ===========================================================================
// Tests
// ===========================================================================
namespace {
  const char* NAMES[Tests::T_COUNT] = { "", "straight", "turn", "spin", "steps", "still", "pulse", "grip", "arc", "breakaway" };
  int    testSeq = 0, testLast = 0;
  String testRes;

  float wrap(float a) { while (a > 180) a -= 360; while (a <= -180) a += 360; return a; }
  float yawL() { return Cal::imuSign() * Drive::heading(); }   // left-turn positive
  float mmL(long degs) { return degs / Cal::degPerMm(); }

  // key=value with fixed decimals
  void kv(String& s, const char* k, float v, int d = 0) {
    if (s.length()) s += ' ';
    s += k; s += '='; s += String(v, d);
  }

  // Unwrapped recorded yaw relative to the first sample.
  float recYaw(int i, float& acc, float& prev) {
    float y = Rec::at(i).yaw10 / 10.0f;
    if (i == 0) { acc = 0; prev = y; return 0; }
    acc += wrap(y - prev);
    prev = y;
    return acc;
  }

  // ---------------------------------------------------------------------
  void straight(int mm, int speed) {
    if (!mm) mm = 1000;
    if (!speed) speed = Params::get(Params::P_DRIVE_SPEED);
    Drive::resetHeading();
    Odom::reset();
    Rec::start(20);
    Rec::mark(mm > 0 ? speed : -speed, mm > 0 ? speed : -speed);
    unsigned long t0 = millis();
    bool ok = Drive::forwardDegs(mm > 0 ? speed : -speed, (int)lroundf(abs(mm) * Cal::degPerMm()), Auto::shouldStop);
    float tMove = (millis() - t0) / 1000.0f;
    Rec::mark(0, 0);
    if (ok) Auto::wait(500);
    Odom::update(true);
    kv(testRes, "cmd_mm", mm);
    kv(testRes, "enc_mm", Odom::distance());
    kv(testRes, "side_mm", Odom::y());
    kv(testRes, "hdg_err", Odom::heading(), 1);
    kv(testRes, "time", tMove, 2);
  }

  void turn(int deg, int speed) {
    if (!deg) deg = 90;
    if (!speed) speed = Params::get(Params::P_TURN_SPEED);
    Drive::resetHeading();
    Odom::reset();
    Rec::start(20);
    Rec::mark(-speed, speed);
    unsigned long t0 = millis();
    bool ok = Drive::turn(speed, Cal::imuSign() * deg, true, Auto::shouldStop);
    float tMove = (millis() - t0) / 1000.0f;
    Rec::mark(0, 0);
    if (ok) Auto::wait(800);
    Odom::update(true);
    Rec::stop();
    // overshoot and settle time from the recording
    float acc = 0, prev = 0, peak = 0, settle = 0;
    int sgn = deg > 0 ? 1 : -1;
    for (int i = 0; i < Rec::count(); i++) {
      float y = recYaw(i, acc, prev);
      if (sgn * y > peak) peak = sgn * y;
      if (fabsf(y - deg) > 2) settle = Rec::at(i).t / 1000.0f;
    }
    kv(testRes, "cmd_deg", deg);
    kv(testRes, "err", deg - Odom::heading(), 1);
    kv(testRes, "overshoot", fmaxf(0.0f, peak - fabsf((float)deg)), 1);
    kv(testRes, "settle", settle, 2);
    kv(testRes, "time", tMove, 2);
    kv(testRes, "drift_mm", sqrtf(Odom::x() * Odom::x() + Odom::y() * Odom::y()));
  }

  // Effective track width: spin in place on raw power, then
  // track = (right - left wheel travel) / turned angle.
  void spin(int turns, int power) {
    if (turns <= 0) turns = 3;
    if (!power) power = 40;
    Odom::reset();
    Rec::start(30);
    long l0 = Drive::leftDegs(), r0 = Drive::rightDegs();
    float acc = 0, prev = yawL();
    Rec::mark(-power, power);
    Drive::move(-power, power);   // left back, right forward = left turn
    bool ok = true;
    while (fabsf(acc) < turns * 360.0f - 10) {
      if (Auto::shouldStop()) { ok = false; break; }
      float y = yawL();
      acc += wrap(y - prev);
      prev = y;
      delay(5);
    }
    Drive::stop();
    Rec::mark(0, 0);
    if (ok) Auto::wait(500);
    float y = yawL();
    acc += wrap(y - prev);
    float dl = mmL(Drive::leftDegs() - l0), dr = mmL(Drive::rightDegs() - r0);
    kv(testRes, "turned", acc, 1);
    kv(testRes, "mm_l", dl);
    kv(testRes, "mm_r", dr);
    if (fabsf(acc) > 90) kv(testRes, "track", (dr - dl) / (acc * (float)DEG_TO_RAD), 1);
  }

  // Raw power steps: dead band on a slow ramp, then steady speed per power.
  void steps() {
    struct Seg { int8_t p; uint16_t ms; };
    static const Seg SEQ[] = { {30, 1000}, {0, 600}, {60, 1000}, {0, 600}, {100, 600}, {0, 800},
                               {-100, 600}, {0, 800}, {-60, 1000}, {0, 600}, {-30, 1000}, {0, 600} };
    Odom::reset();
    Rec::start(35);
    // 1) ramp 0 -> 40 % until each wheel moves
    long l0 = Drive::leftDegs(), r0 = Drive::rightDegs();
    int deadL = -1, deadR = -1;
    for (int p = 0; p <= 40 && (deadL < 0 || deadR < 0); p++) {
      Rec::mark(p, p);
      Drive::move(p, p);
      if (!Auto::wait(100)) return;
      if (deadL < 0 && labs(Drive::leftDegs() - l0) > 4) deadL = p;
      if (deadR < 0 && labs(Drive::rightDegs() - r0) > 4) deadR = p;
    }
    Drive::stop();
    Rec::mark(0, 0);
    if (!Auto::wait(600)) return;
    kv(testRes, "dead_l", deadL);
    kv(testRes, "dead_r", deadR);
    // 2) steps; steady speed over the last 300 ms of each driving segment
    for (const Seg& s : SEQ) {
      Rec::mark(s.p, s.p);
      Drive::move(s.p, s.p);
      if (!Auto::wait(s.ms - 300)) return;
      long a = Drive::leftDegs() + Drive::rightDegs();
      if (!Auto::wait(300)) return;
      if (s.p > 0) {   // report the forward steps (backward ones mirror them)
        char k[8];
        snprintf(k, sizeof k, "v%d", s.p);
        kv(testRes, k, mmL(Drive::leftDegs() + Drive::rightDegs() - a) / 2 / 0.3f);
      }
    }
    Drive::stop();
    Rec::mark(0, 0);
    Auto::wait(300);
    kv(testRes, "hdg_drift", Odom::heading(), 1);
  }

  void still(int seconds) {
    if (seconds <= 0 || seconds > 25) seconds = 20;
    Rec::start(50);
    float acc = 0, prev = yawL();
    unsigned long t0 = millis();
    while (millis() - t0 < (unsigned long)seconds * 1000) {
      if (!Auto::wait(50)) return;
      float y = yawL();
      acc += wrap(y - prev);
      prev = y;
    }
    kv(testRes, "drift_deg", acc, 2);
    kv(testRes, "per_min", acc * 60 / seconds, 2);
  }

  void pulse(int power) {
    if (!power) power = 25;
    Rec::start(20);
    long l0 = Drive::leftDegs(), r0 = Drive::rightDegs();
    Rec::mark(power, 0);
    Drive::move(power, 0);
    if (!Auto::wait(400)) return;
    Drive::stop();
    Rec::mark(0, 0);
    if (!Auto::wait(400)) return;
    long l1 = Drive::leftDegs(), r1 = Drive::rightDegs();
    Rec::mark(0, power);
    Drive::move(0, power);
    if (!Auto::wait(400)) return;
    Drive::stop();
    Rec::mark(0, 0);
    if (!Auto::wait(400)) return;
    long l2 = Drive::leftDegs(), r2 = Drive::rightDegs();
    kv(testRes, "L_l", l1 - l0);  // left command: left / right encoder
    kv(testRes, "L_r", r1 - r0);
    kv(testRes, "R_l", l2 - l1);  // right command
    kv(testRes, "R_r", r2 - r1);
  }
}

// Arcs on raw power: wheel powers for radius R, one segment per power, 90 deg
// each, no stop in between (one circle for 4 powers). In the second half of
// each segment: turned angle from the gyro vs from the wheels (grip = their
// ratio; < 0.9 means the tyres slide sideways) and the radius really driven.
// arc_k = the highest power that still holds, scaled to R = 100 mm.
namespace {
  void arc(int rMm, int pMax) {
    if (rMm <= 0) rMm = 200;
    if (pMax <= 0) pMax = 75;
    const float R = rMm, t = Cal::trackMm();
    Odom::reset();
    Rec::start(25);
    float okP = 0;
    for (int p = 30; p <= pMax; p += 15) {
      int pl = (int)lroundf(p * (1 - t / (2 * R))), pr = (int)lroundf(p * (1 + t / (2 * R)));
      Rec::mark(pl, pr);
      Drive::move(pl, pr);
      float acc = 0, prev = yawL(), accMid = 0;
      long lMid = 0, rMid = 0;
      bool mid = false;
      unsigned long t0 = millis();
      while (acc < 90 && millis() - t0 < 3000) {
        if (Auto::shouldStop()) return;
        float y = yawL();
        acc += wrap(y - prev);
        prev = y;
        if (!mid && acc >= 40) { mid = true; accMid = acc; lMid = Drive::leftDegs(); rMid = Drive::rightDegs(); }
        delay(5);
      }
      if (!mid) { kv(testRes, "stalled_p", p); break; }
      float dl = mmL(Drive::leftDegs() - lMid), dr = mmL(Drive::rightDegs() - rMid);
      float gyro = (acc - accMid) * (float)DEG_TO_RAD, wheels = (dr - dl) / t;
      float grip = wheels > 0.01f ? gyro / wheels : 0;
      float rMeas = gyro > 0.01f ? (dl + dr) / 2 / gyro : 0;
      char k[8];
      snprintf(k, sizeof k, "g%d", p); kv(testRes, k, grip, 2);
      snprintf(k, sizeof k, "r%d", p); kv(testRes, k, rMeas);
      if (grip > 0.9f) okP = p;          // radius error at low power is the dead band, not skid
    }
    Drive::stop();
    Rec::mark(0, 0);
    Auto::wait(400);
    kv(testRes, "ok_p", okP);
    if (okP > 0) kv(testRes, "arc_k", okP / sqrtf(R / 100.0f));
  }
}

// Breakaway power: from standing, raise the power by 1 every 80 ms until both
// wheels have really moved, once driving straight and once spinning on the
// spot. The powers are reported as measured and "at vref" (divided by the
// battery factor, + 2 margin) for min_pow / min_pow_turn.
namespace {
  int rampUntilMoving(bool spin) {
    long l0 = Drive::leftDegs(), r0 = Drive::rightDegs();
    float y0 = yawL();
    for (int p = 5; p <= 80; p++) {
      Rec::mark(spin ? -p : p, p);
      Drive::move(spin ? -p : p, p);           // spin: left back, right forward
      if (!Auto::wait(80)) return -2;
      bool l = labs(Drive::leftDegs() - l0) > 6, r = labs(Drive::rightDegs() - r0) > 6;
      if (l && r && (!spin || fabsf(wrap(yawL() - y0)) > 1)) { Drive::stop(); return p; }
    }
    Drive::stop();
    return -1;
  }
  void breakaway() {
    Odom::reset();
    Rec::start(40);
    float f = Batt::factor();
    int fwd = rampUntilMoving(false);
    Rec::mark(0, 0);
    if (fwd == -2 || !Auto::wait(600)) return;
    int spin = rampUntilMoving(true);
    Rec::mark(0, 0);
    if (spin == -2) return;
    Auto::wait(300);
    kv(testRes, "volts", Batt::volts(), 2);
    kv(testRes, "fwd", fwd);
    kv(testRes, "spin", spin);
    if (fwd > 0) kv(testRes, "min_pow", ceilf(fwd / f) + 2);
    if (spin > 0) kv(testRes, "min_pow_turn", ceilf(spin / f) + 2);
  }
}

const char* Tests::name(int id) { return (id > 0 && id < T_COUNT) ? NAMES[id] : ""; }
int Tests::find(const char* n) {
  for (int i = 1; i < T_COUNT; i++) if (strcmp(n, NAMES[i]) == 0) return i;
  return -1;
}
int Tests::seq() { return testSeq; }
int Tests::lastId() { return testLast; }
const String& Tests::result() { return testRes; }

void Tests::run(int id, int a, int b) {
  if (id <= 0 || id >= T_COUNT) return;
  testRes = "";
  testLast = id;
  Drive::applyParams();
  Auto::guard(millis());
  Log.print("TEST ");
  Log.print(NAMES[id]);
  Log.println(" start");
  switch (id) {
    case T_STRAIGHT: straight(a, b); break;
    case T_TURN:     turn(a, b); break;
    case T_SPIN:     spin(a, b); break;
    case T_STEPS:    steps(); break;
    case T_STILL:    still(a); break;
    case T_PULSE:    pulse(a); break;
    case T_ARC:      arc(a, b); break;
    case T_BREAK:    breakaway(); break;
    case T_GRIP:     if (a == 2) Gripper::close(); else Gripper::open(); kv(testRes, "closed", a == 2); break;
  }
  Robot::stopAll();
  Rec::stop();
  if (Auto::stoppedEarly()) testRes = String("stopped ") + testRes;
  testSeq++;
  Log.print("TEST ");
  Log.print(NAMES[id]);
  Log.print(": ");
  Log.println(testRes);
}
