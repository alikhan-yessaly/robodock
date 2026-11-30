#include "odom.h"
#include "robot.h"
#include "params.h"
#include "tests.h"

#ifdef SIMULATOR
void simOdomReset();  // sim/core/runtime.cpp
#endif

namespace {
  float px = 0, py = 0, th0 = 0, yaw0 = 0, thNow = 0, dist = 0, slipDeg = 0;
  long  lastL = 0, lastR = 0;
  unsigned long lastMs = 0;

  float wrap180(float a) {
    while (a > 180) a -= 360;
    while (a <= -180) a += 360;
    return a;
  }

  float yawDeg() {
    return Cal::imuSign() * Drive::heading();
  }
}

void Odom::reset(float xMm, float yMm, float headingDeg) {
  px = xMm;
  py = yMm;
  th0 = headingDeg;
  thNow = headingDeg;
  yaw0 = yawDeg();
  lastL = Drive::leftDegs();
  lastR = Drive::rightDegs();
  dist = 0;
  slipDeg = 0;
  lastMs = millis();
#ifdef SIMULATOR
  simOdomReset();  // lets the simulator draw odometry on the field
#endif
}

void Odom::rebase() {
  lastL = Drive::leftDegs();
  lastR = Drive::rightDegs();
}

void Odom::update(bool force) {
  if (!force && millis() - lastMs < ODOM_PERIOD_MS) return;
  lastMs = millis();

  long l = Drive::leftDegs(), r = Drive::rightDegs();
  // A counter that jumped back to ~0 was reset behind our back (e.g. inside a
  // library motion): count only what it moved since the reset.
  long jl = l - lastL, jr = r - lastR;
  if (labs(jl) > 400 && labs(l) < 100) jl = l;
  if (labs(jr) > 400 && labs(r) < 100) jr = r;
  const float MM_PER_DEG = 1.0f / Cal::degPerMm();
  float dL = jl * MM_PER_DEG;
  float dR = jr * MM_PER_DEG;
  lastL = l;
  lastR = r;

  float yawNow = yawDeg();
  Rec::sample(l, r, yawNow);
  float thPrev = thNow;
  thNow = wrap180(th0 + yawNow - yaw0);
  float d = (dL + dR) / 2;

  // Integrate along the mid-step heading (better than the start heading on curves).
  float thMid = (thPrev + wrap180(thNow - thPrev) / 2) * (float)DEG_TO_RAD;
  px += d * cosf(thMid);
  py += d * sinf(thMid);
  dist += d;

  float wheelTurn = (dR - dL) / Cal::trackMm() * (float)RAD_TO_DEG;
  slipDeg = fabsf(wheelTurn - wrap180(thNow - thPrev));
}

float Odom::x() { return px; }
float Odom::y() { return py; }
float Odom::heading() { return thNow; }
float Odom::distance() { return dist; }
float Odom::slip() { return slipDeg; }
