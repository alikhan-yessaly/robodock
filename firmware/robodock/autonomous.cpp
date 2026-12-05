#include "autonomous.h"
#include "slots.h"
#include "config.h"
#include "params.h"
#include "net.h"
#include "odom.h"
#include "log.h"
#include "line.h"
#include "binds.h"

using Params::get;

// ---------------------------------------------------------------------------
// Runner state
// ---------------------------------------------------------------------------
static unsigned long autoStart = 0;
static Auto::Result  autoResult = Auto::DONE;
static bool          stopped = false;

bool Auto::shouldStop() {
  Watchdog::kick();               // every wait/drive loop comes through here
  if (stopped) return true;
  Gamepad::update();
  Odom::update();

  // USB STOP (practice). Polled every 250 ms; Bluetooth is not polled while
  // an auto runs (Net::setRunning), so this only reads the USB cable.
  // The joystick E-STOP below is checked on every call.
  static unsigned long lastNet = 0;
  bool webStop = false;
  if (millis() - lastNet > 250) {
    lastNet = millis();
    Net::poll();
    for (Net::Cmd c = Net::take(); c.type != Net::CMD_NONE; c = Net::take())
      if (c.type == Net::CMD_STOP) webStop = true;
    if (Net::takeConsoleLine() == "stop") webStop = true;   // USB console "stop"
  }

  if (Gamepad::held(BTN_ESTOP) || webStop) {
    autoResult = ESTOP;
    stopped = true;
  } else if (millis() - autoStart >= AUTO_SAFETY_MS) {
    autoResult = TIMEOUT;
    stopped = true;
  }
  if (stopped) Robot::stopAll();
  else Servos::tick();            // servo sweeps (S_SERVO F_SWEEP) run from every wait/drive loop
  return stopped;
}

// Abort the current routine as soon as any step reports a stop.
#define STEP(call) do { if (!(call)) return; } while (0)

// ---------------------------------------------------------------------------
// Abortable building blocks
// ---------------------------------------------------------------------------
static bool waitMs(unsigned long ms);

void Auto::guard(unsigned long startMs) {
  autoStart = startMs;
  autoResult = DONE;
  stopped = false;
}
bool Auto::stoppedEarly() { return autoResult != DONE; }
bool Auto::wait(unsigned long ms) { return waitMs(ms); }

static bool waitMs(unsigned long ms) {
  unsigned long t0 = millis();
  while (millis() - t0 < ms) {
    if (Auto::shouldStop()) return false;
    delay(5);
  }
  Servos::tick();                 // a sweep timed to end with this wait lands on its target
  return true;
}

static bool fwd(int degs, int speed = 0) {
  if (!speed) speed = get(Params::P_DRIVE_SPEED);
  return Drive::forwardDegs(speed, degs, Auto::shouldStop);
}

static bool back(int degs, int speed = 0) {
  if (!speed) speed = get(Params::P_DRIVE_SPEED);
  return Drive::forwardDegs(-speed, degs, Auto::shouldStop);
}

static int turnPow = 0;   // S_TPOW: power for the path's turns on the spot, 0 = turn_speed

static bool turn(int degs, int speed = 0) {
  if (!speed) speed = turnPow > 0 ? turnPow : get(Params::P_TURN_SPEED);
  return Drive::turn(speed, degs, true, Auto::shouldStop);
}

// Grip close with the arm down = dip-grab (same as the driver's R1): dip,
// close, rise back to down. With the arm up: a plain close.
static bool dipGrab() {
  Arm::cancelGrab();
  if (!Arm::isDown() || Gripper::isClosed() || !Arm::canDip()) { Gripper::close(false); return waitMs(Gripper::moveMs()); }
  Arm::dip();
  if (!waitMs(GRAB_DIP_MS)) return false;
  Gripper::close(false);
  if (!waitMs(GRAB_CLOSE_MS)) return false;
  Arm::down(false);
  return waitMs(Arm::moveMs());
}

static bool grab() { return dipGrab(); }

// A controller macro as a path step: same steps, but each one waits.
static bool runMacro(int i) {
  Arm::cancelGrab();
  unsigned long until = millis();
  for (int k = 0; k < Binds::MACRO_STEPS; k++) {
    uint8_t lo, hi, op = Binds::step(i, k, lo, hi);
    uint16_t arg = lo | hi << 8;
    if (op == Binds::M_END) break;
    if (op == Binds::M_SERVO) {
      Servos::go(lo, hi);
      unsigned long u = millis() + Servos::moveMs(lo);
      if ((long)(u - until) > 0) until = u;
    } else if (op == Binds::M_GRAB) { if (!dipGrab()) return false; }
    else if (op == Binds::M_WAIT) { if (!waitMs(constrain(arg, 1, 10000))) return false; }
    else if (op == Binds::M_BEEP) UI::beep(1000, constrain(arg, 20, 1000));
    else if (op == Binds::M_SKIP) { if (Servos::at(lo) != (hi & 15)) k += hi >> 4; }
  }
  long left = (long)(until - millis());
  return left <= 0 || waitMs(left);
}

static bool release() {
  Gripper::open(false);
  return waitMs(Gripper::moveMs());
}

// Creep forward until the distance sensor sees something (or maxDegs).
// Returns false on abort; `found` tells whether an object was reached.
static bool driveUntilNear(int speed, long maxDegs, bool& found) {
  Drive::resetCounter();
  found = false;
  while (labs(Drive::encoderDegs()) < maxDegs) {
    if (Auto::shouldStop()) return false;
    if (Sensors::objectNear()) { found = true; break; }
    Drive::move(speed, speed);
    delay(10);
  }
  Drive::stop();
  return true;
}

// Drive until the color sensor reads `colorId` (e.g. 10 = white tape).
static bool driveUntilColor(int colorId, int speed, long maxDegs, bool& found) {
  Drive::resetCounter();
  found = false;
  while (labs(Drive::encoderDegs()) < maxDegs) {
    if (Auto::shouldStop()) return false;
    if (Sensors::colorId() == colorId) { found = true; break; }
    Drive::move(speed, speed);
    delay(5);
  }
  Drive::stop();
  return true;
}

// ---------------------------------------------------------------------------
// Path follower (see autonomous.h). Headings here are odometry headings:
// start frame, CCW positive, the same frame the simulator's editor uses.
// ---------------------------------------------------------------------------
static float wrapDeg(float a) {
  while (a > 180) a -= 360;
  while (a <= -180) a += 360;
  return a;
}

static float cmdHeading = 0;   // heading Drive is holding, start frame
static float flowP = 0;        // power the robot is still rolling at (0 = stopped)

static bool turnTo(float heading) {
  float d = wrapDeg(heading - cmdHeading);
  cmdHeading = wrapDeg(cmdHeading + d);
  if (fabsf(d) < 1) return true;
  int yawDeg = (int)lroundf(Cal::imuSign() * d);
  return turn(yawDeg);
}

// After an own-loop move: the robot now points at `heading`. Keep Drive's held
// heading in step so the next library turn / straight starts from it.
static void setCmd(float heading) {
  Drive::shiftTarget(Cal::imuSign() * wrapDeg(heading - cmdHeading));
  cmdHeading = wrapDeg(heading);
}

static void flowStop() {
  if (flowP > 0) { Drive::stop(); flowP = 0; }
}

static const float FLOW_PMIN = 18;    // slowest power that still rolls reliably

// Arc power for a radius: arc_k at 100 mm, growing with sqrt(R) (constant side grip).
static float arcPower(float rMm) {
  return constrain(get(Params::P_ARC_K) * sqrtf(fmaxf(rMm, 20) / 100.0f), FLOW_PMIN, 100.0f);
}

// Drive straight to (tx, ty) on the own loop, steering at the point, power
// ramped from the current rolling power up to `cruise` and down to `pEnd`.
// stopAtEnd: brake there; otherwise keep rolling at pEnd (an arc follows).
static bool flowStraight(float tx, float ty, bool rev, float cruise, float pEnd, bool stopAtEnd, float& hold) {
  Odom::update(true);
  float dx = tx - Odom::x(), dy = ty - Odom::y(), L = sqrtf(dx * dx + dy * dy);
  hold = cmdHeading;
  if (L < 5) { if (stopAtEnd) flowStop(); return true; }
  const float ux = dx / L, uy = dy / L;
  hold = wrapDeg(atan2f(dy, dx) * (float)RAD_TO_DEG + (rev ? 180 : 0));
  const float ramp = get(Params::P_FLOW_RAMP) / 100.0f;      // power per mm
  const float kp = get(Params::P_FLOW_KP) / 100.0f;
  const float pStart = fmaxf(flowP, FLOW_PMIN);
  pEnd = fmaxf(pEnd, FLOW_PMIN);
  const float d0 = Odom::distance();
  for (;;) {
    if (Auto::shouldStop()) return false;          // also updates odometry
    float ex = tx - Odom::x(), ey = ty - Odom::y();
    float along = ex * ux + ey * uy;
    if (along <= (stopAtEnd ? 0.4f * flowP : 0)) break;
    float trav = fabsf(Odom::distance() - d0);
    // into a stop: end at the slowest power and brake a little early (coasting);
    // the caller's settle move fixes what's left
    float p = fminf(cruise, fminf(pStart + ramp * trav, pEnd + ramp * along));
    p = fmaxf(p, FLOW_PMIN);
    if (along > 60) hold = wrapDeg(atan2f(ey, ex) * (float)RAD_TO_DEG + (rev ? 180 : 0));   // aim at the point
    float steer = constrain(kp * wrapDeg(hold - Odom::heading()), -25.0f, 25.0f);
    float sp = rev ? -p : p;
    Drive::move((int)lroundf(sp - steer), (int)lroundf(sp + steer));
    flowP = p;
    delay(4);
  }
  if (stopAtEnd) flowStop();
  return true;
}

// Arc of radius |rMm| (rMm > 0: heading grows, a left turn) until the gyro
// reads `endHdg`. The wheel powers follow the radius; the heading is kept on
// the arc (expected turn from the distance driven) by arc_kp.
static bool flowArc(float endHdg, float rMm, bool rev, float p) {
  const float d = rMm > 0 ? 1 : -1, R = fabsf(rMm);
  const float h0 = cmdHeading;
  float total = d * wrapDeg(endHdg - h0);
  if (total < 0) total += 360;
  if (total < 1 || R < 1) { setCmd(endHdg); return true; }
  const float w = p * Cal::trackMm() / (2 * R) * d;   // half the wheel power difference
  const float kp = get(Params::P_ARC_KP) / 100.0f;
  const float sp = rev ? -p : p;
  const float d0 = Odom::distance();
  const float maxTrav = 1.6f * R * total * (float)DEG_TO_RAD + 60;
  for (;;) {
    if (Auto::shouldStop()) return false;
    float done = d * wrapDeg(Odom::heading() - h0);
    if (done < -90) done += 360;
    if (done >= total - 0.5f) break;
    float trav = fabsf(Odom::distance() - d0);
    if (trav > maxTrav) break;                          // never circle forever
    float e = trav / R * (float)RAD_TO_DEG - done;      // > 0: turning too little
    float corr = constrain(kp * e, -20.0f, 20.0f) * d;
    Drive::move((int)lroundf(sp - w - corr), (int)lroundf(sp + w + corr));
    flowP = p;
    delay(4);
  }
  setCmd(endHdg);
  return true;
}

// Radius of the arc that comes after step i (skipping no-wait servo steps), 0 if none.
static float nextArcR(const Auto::PathStep* steps, int i, int n) {
  using namespace Auto;
  for (int j = i + 1; j < n; j++) {
    const PathStep& s = steps[j];
    if (s.op == S_ARC) return fabsf((float)s.b);
    if (!(s.op == S_SERVO && (s.flags & F_NOWAIT))) return 0;
  }
  return 0;
}

// S_UNTIL: straight drive on the library's gyro move; its abort callback also
// watches the sensor (every UNTIL_POLL_MS: each read is an I2C transaction).
static const unsigned UNTIL_POLL_MS = 20;
static uint8_t untilCond = 0;
static int     untilArg = 0;
static bool    untilHit = false;

static bool untilAbort() {
  if (Auto::shouldStop()) return true;
  static unsigned long last = 0;
  if (millis() - last < UNTIL_POLL_MS) return false;
  last = millis();
  bool hit = false;
  switch (untilCond) {
    case Auto::U_DIST:  hit = Sensors::distanceMm() < (untilArg > 0 ? untilArg : get(Params::P_NEAR_MM)); break;
    case Auto::U_COLOR: hit = Sensors::colorId() == untilArg; break;
    case Auto::U_LINE:  hit = Line::read() && Line::online(); break;
    case Auto::U_JUNCTION: hit = Line::read() && Line::junction() != 0; break;
  }
  if (hit) untilHit = true;
  return hit;
}

static bool sensorFitted(uint8_t cond) {
  switch (cond) {
    case Auto::U_DIST:  return Sensors::laserOk();
    case Auto::U_COLOR: return Sensors::colorOk();
    default:            return Line::ok();
  }
}

// Returns false only when the run was stopped (e-stop / time cap).
static bool driveUntil(const Auto::PathStep& p, float degPerMm) {
  using namespace Auto;
  const uint8_t cond = (p.flags >> F_COND_SHIFT) & F_COND_MASK;
  const bool rev = p.flags & F_REV;
  const int speed = p.speed ? p.speed : get(Params::P_DRIVE_SPEED);
  flowStop();
  Log.print("  until cond "); Log.print((int)cond); Log.print(" val "); Log.print(p.b);
  Log.print(" limit "); Log.print(p.a); Log.println(" mm");
  if (cond > U_JUNCTION || !sensorFitted(cond)) { Log.println("  until: sensor not fitted, step skipped"); return true; }
  int degs = (int)lroundf(fabsf((float)p.a) * degPerMm);
  if (degs <= 0) return true;
  untilCond = cond; untilArg = p.b; untilHit = false;
  Odom::update(true);
  const float d0 = Odom::distance();
  bool ok = rev ? Drive::forwardDegs(-speed, degs, untilAbort) : Drive::forwardDegs(speed, degs, untilAbort);
  if (!ok && Auto::stoppedEarly()) return false;       // e-stop / time cap
  Odom::update(true);
  Log.print(untilHit ? "  until: hit after " : "  until: limit reached, no trigger after ");
  Log.print(fabsf(Odom::distance() - d0), 0); Log.println(" mm");
  return true;
}

// S_FOLLOW: own loop, P-D steering on the line error. Returns false only when
// the run was stopped (e-stop / time cap).
static bool followLine(const Auto::PathStep& p) {
  flowStop();
  Log.print("  follow limit "); Log.print(p.a); Log.print(" mm gain "); Log.println(p.b);
  if (!Line::ok()) { Log.println("  follow: line sensor not fitted, step skipped"); return true; }
  const float kp = (p.b > 0 ? p.b : 80) / 10.0f, kd = 0.6f * kp;
  const float sp = fminf((float)(p.speed ? p.speed : get(Params::P_DRIVE_SPEED)), 40.0f);
  const float lim = fabsf((float)p.a), armAt = 30;      // a junction under the start is not "the next one"
  const char* why = "distance";
  Odom::update(true);
  const float d0 = Odom::distance();
  float prev = 0, steer = 0;
  unsigned long tPrev = millis(), tSeen = millis();
  for (;;) {
    if (Auto::shouldStop()) return false;
    const unsigned long now = millis();
    float trav = fabsf(Odom::distance() - d0);
    if (trav >= lim) break;
    if (Line::read()) {
      if (trav > armAt && Line::junction() != 0) { why = "junction"; break; }
      if (Line::online()) {
        float e = Line::error(), dt = fmaxf((float)(now - tPrev), 1.0f);
        steer = constrain(kp * e + kd * (e - prev) * 10.0f / dt, -sp, sp);   // D per 10 ms
        prev = e; tSeen = now;
      } else if (now - tSeen > 300) { why = "line lost"; break; }
      tPrev = now;
    }
    Drive::move((int)lroundf(sp + steer), (int)lroundf(sp - steer));   // line on the left (e < 0): turn left
    delay(4);
  }
  Drive::stop();
  Odom::update(true);
  setCmd(Odom::heading());          // Drive holds the heading the line gave us
  Log.print("  follow: stopped by "); Log.print(why); Log.print(" after ");
  Log.print(fabsf(Odom::distance() - d0), 0); Log.println(" mm");
  return true;
}

void Auto::followPath(const PathStep* steps, int n) {
  using namespace Auto;
  const float DEG_PER_MM = Cal::degPerMm();
  cmdHeading = 0;              // Drive::resetHeading() ran at activation
  flowP = 0;
  turnPow = 0;
  unsigned long servoUntil = 0; // a no-wait servo move still running until then
  for (int i = 0; i < n; i++) {
    const PathStep& p = steps[i];
    const bool noWait = p.flags & F_NOWAIT;
    Log.print("STEP "); Log.println(i);   // the path builder times each step from these
    switch (p.op) {
      case S_MOVE: {
        const bool rev = p.flags & F_REV, flowOut = p.flags & F_FLOW;
        int speed = p.speed ? p.speed : get(Params::P_DRIVE_SPEED);
        Odom::update(true);
        float dx = p.a - Odom::x(), dy = p.b - Odom::y();
        float bearing = atan2f(dy, dx) * (float)RAD_TO_DEG + (rev ? 180 : 0);
        if (flowP > 0 && fabsf(wrapDeg(bearing - Odom::heading())) > 35) flowStop();   // way off: stop, turn
        if (flowOut || flowP > 0) {            // smooth section: own loop, no stop
          if (flowP <= 0 && sqrtf(dx * dx + dy * dy) > 8) STEP(turnTo(bearing));
          float pEnd = flowOut ? fminf((float)speed, arcPower(nextArcR(steps, i, n))) : 0;
          Log.print("  at "); Log.print(Odom::x(), 0); Log.print(','); Log.print(Odom::y(), 0);
          Log.print(" hdg "); Log.print(Odom::heading(), 1);
          Log.print(flowOut ? " -> flow to " : " -> flow, stop at "); Log.print(p.a); Log.print(','); Log.print(p.b);
          Log.print(" p "); Log.print(flowP, 0); Log.print('>'); Log.println(pEnd, 0);
          float hold;
          STEP(flowStraight(p.a, p.b, rev, speed, pEnd, !flowOut, hold));
          setCmd(hold);
          if (!flowOut) {          // stopped at a sharp point: fix the rest along the heading (no turn)
            Odom::update(true);
            float h = cmdHeading * (float)DEG_TO_RAD;
            float left = (p.a - Odom::x()) * cosf(h) + (p.b - Odom::y()) * sinf(h);
            if (fabsf(left) > 10) {
              Log.print("  settle "); Log.print(left, 0); Log.println(" mm");
              int degs = (int)lroundf(fabsf(left) * DEG_PER_MM), sp = get(Params::P_DRIVE_SPEED) / 2;
              STEP(left > 0 ? fwd(degs, sp) : back(degs, sp));
            }
          }
          break;
        }
        if (sqrtf(dx * dx + dy * dy) <= 8) break;   // already there
        STEP(turnTo(bearing));
        Odom::update(true);      // the turn moved the axle a little: re-aim the distance
        dx = p.a - Odom::x(); dy = p.b - Odom::y();
        // project on the driving direction so a small sideways error doesn't add distance
        float along = dx * cosf(cmdHeading * (float)DEG_TO_RAD) + dy * sinf(cmdHeading * (float)DEG_TO_RAD);
        int degs = (int)lroundf(fabsf(along) * DEG_PER_MM);
        Log.print("  at "); Log.print(Odom::x(), 0); Log.print(','); Log.print(Odom::y(), 0);
        Log.print(" hdg "); Log.print(Odom::heading(), 1);
        Log.print(" -> "); Log.print(cmdHeading, 1);
        Log.print(rev ? ", back " : ", fwd "); Log.print(fabsf(along), 0); Log.println(" mm");
        if (degs > 0) STEP(rev ? back(degs, speed) : fwd(degs, speed));
        break;
      }
      case S_ARC: {
        int speed = p.speed ? p.speed : get(Params::P_DRIVE_SPEED);
        float pw = fminf((float)speed, arcPower(fabsf((float)p.b)));
        Log.print("  arc r "); Log.print(p.b); Log.print(" to "); Log.print(p.a / 10.0f, 1);
        Log.print(" from "); Log.print(Odom::heading(), 1); Log.print(" p "); Log.println(pw, 0);
        STEP(flowArc(p.a / 10.0f, p.b, p.flags & F_REV, pw));
        break;
      }
      case S_SERVO: {
        const uint8_t tu = (uint8_t)p.speed;   // servo time, 20 ms units (int8_t field, read unsigned)
        unsigned long ms = tu ? tu * 20UL : (unsigned long)Servos::moveMs(p.a);
        if (!noWait) flowStop();
        Arm::cancelGrab();
        if (p.flags & F_SWEEP) {         // tick() runs it from shouldStop()
          if (p.flags & F_ANGLE) Servos::sweepTo(p.a, p.b, ms);
          else Servos::sweepToPos(p.a, p.b, ms);   // a deleted position: nothing, like go()
        } else if (p.flags & F_ANGLE) Servos::goAngle(p.a, p.b);
        else Servos::go(p.a, p.b);
        if (noWait) { if (millis() + ms > servoUntil) servoUntil = millis() + ms; }
        else STEP(waitMs(ms));
        break;
      }
      case S_GRAB: flowStop(); STEP(dipGrab()); break;
      case S_WAIT: flowStop(); STEP(waitMs(p.a)); break;
      case S_FACE: flowStop(); STEP(turnTo(p.a)); break;
      case S_UNTIL: STEP(driveUntil(p, DEG_PER_MM)); break;
      case S_FOLLOW: STEP(followLine(p)); break;
      case S_TPOW: turnPow = constrain(p.a, 0, 100); break;
      case S_POSE: break;          // for the site only (where the path starts on the field)
      case S_MACRO: flowStop(); STEP(runMacro(p.a)); break;
      default: break;
    }
  }
  flowStop();
  long left = (long)(servoUntil - millis());   // let a last no-wait servo move finish
  if (servoUntil && left > 0) waitMs(left);
  if (!stopped) Servos::tick();    // finish a sweep that ended between ticks
}

#include "paths.h"   // built-in path routines: PATH_ROUTINES

const Auto::Routine Auto::LIST[] = {
  { "Manual drive", nullptr },          // first: see Auto::isManual
  PATH_ROUTINES
};
const int Auto::COUNT = sizeof(Auto::LIST) / sizeof(Auto::LIST[0]);

// Menu: LIST, the used slots, then "Match no auto" last.
int Auto::count() { return COUNT + Slots::used() + 1; }
bool Auto::isNoAuto(int i) { return i == count() - 1; }
const char* Auto::name(int i) {
  if (i < COUNT) return LIST[i].name;
  if (isNoAuto(i)) return "Match no auto";
  return Slots::name(Slots::slotOf(i - COUNT));
}

// ---------------------------------------------------------------------------
Auto::Result Auto::run(int index, unsigned long activatedAt) {
  guard(activatedAt);

  if (index < COUNT) {
    if (LIST[index].run) LIST[index].run();
  } else if (!isNoAuto(index)) {                                // a path slot from the website
    static PathStep steps[Slots::MAX_STEPS];   // static: 320 B off the stack
    int n = Slots::read(Slots::slotOf(index - COUNT), steps);
    if (n) followPath(steps, n);
  }

  Robot::stopAll();
  stopped = true;
  return autoResult;
}

const char* Auto::resultName(Result r) {
  switch (r) {
    case DONE:    return "done";
    case ESTOP:   return "E-STOP";
    case TIMEOUT: return "time cap";
  }
  return "?";
}
