// Pure logic of the I/O middleman: no Arduino calls, so tests/io_core_test.cpp
// runs it on the host. Servo ramps, guards, the CMD watchdog and the slow-read
// schedule live here; io.ino wires them to the hardware.
#pragma once
#include <stdint.h>
#include <math.h>
#include "RobodockLink.h"

namespace io {

// ---- servo ramps ------------------------------------------------------------------
// Each servo moves from its current angle toward its target at rate*4 deg/s
// (rate 0 = jump). step() returns a bit per servo whose whole-degree angle changed.
struct Ramps {
  float cur[4] = {90, 90, 90, 90};
  uint8_t target[4] = {90, 90, 90, 90};
  uint8_t rate[4] = {0, 0, 0, 0};
  bool known[4] = {false, false, false, false};   // angle never commanded yet

  void set(uint8_t mask, const uint8_t deg[4], const uint8_t r[4]) {
    for (int i = 0; i < 4; i++) {
      if (!(mask & (1 << i))) continue;
      target[i] = deg[i] > 180 ? 180 : deg[i];
      rate[i] = r[i];
      if (!known[i]) { cur[i] = target[i]; known[i] = true; }   // first command: no ramp from a guess
    }
  }
  uint8_t step(float dtS) {
    uint8_t changed = 0;
    for (int i = 0; i < 4; i++) {
      if (!known[i]) continue;
      int before = (int)lroundf(cur[i]);
      float t = target[i];
      if (rate[i] == 0) cur[i] = t;
      else {
        float maxStep = rate[i] * 4.0f * dtS;
        float d = t - cur[i];
        cur[i] = (fabsf(d) <= maxStep) ? t : cur[i] + (d > 0 ? maxStep : -maxStep);
      }
      if ((int)lroundf(cur[i]) != before || !sent[i]) { changed |= 1 << i; sent[i] = true; }
    }
    return changed;
  }
  uint8_t angle(int i) const { return (uint8_t)lroundf(cur[i]); }
  bool sent[4] = {false, false, false, false};
};

// ---- guards ------------------------------------------------------------------------
// line values: 0..100 from the MATRIX line tracer, low = dark (Robodock's line.cpp)
inline bool guardHolds(const rdl::Guard& g, const rdl::State& s) {
  auto past = [&](int v) { return g.cmp == rdl::G_ABOVE ? v > (int)g.threshold : v < (int)g.threshold; };
  switch (g.source) {
    case rdl::G_LINE_ANY:
      if (!(s.present & rdl::P_LINE)) return false;
      for (int i = 0; i < 10; i++) if (past(s.line[i])) return true;
      return false;
    case rdl::G_LINE_CH:
      return (s.present & rdl::P_LINE) && g.channel < 10 && past(s.line[g.channel]);
    case rdl::G_DIST:
      return (s.present & rdl::P_DIST) && s.distMm != 0xFFFF && past(s.distMm);
    case rdl::G_BUTTON:
      return (s.buttons & g.channel) != 0;
    default:
      return false;
  }
}

struct Guards {
  rdl::Guard g[8] = {};
  bool defined[8] = {};
  uint8_t fired = 0;     // latched until CMD_CLEAR_GUARDS
  void define(const rdl::Guard& x) { if (x.id < 8) { g[x.id] = x; defined[x.id] = true; } }
  // Returns the guards that fired this cycle (newly), and whether one of them asks for a stop.
  uint8_t check(uint8_t armed, const rdl::State& s, bool& stop) {
    uint8_t now = 0;
    stop = false;
    for (int i = 0; i < 8; i++) {
      if (!(armed & (1 << i)) || !defined[i] || (fired & (1 << i))) continue;
      if (guardHolds(g[i], s)) { now |= 1 << i; if (g[i].stop) stop = true; }
    }
    fired |= now;
    return now;
  }
};

// ---- CMD watchdog ---------------------------------------------------------------------
struct Watchdog {
  uint32_t lastCmdMs = 0;
  bool everFed = false, tripped = false;
  void feed(uint32_t now) { lastCmdMs = now; everFed = true; tripped = false; }
  // true once, at the moment the brain went quiet for WATCHDOG_MS
  bool trip(uint32_t now) {
    if (!everFed || tripped) return false;
    if ((uint32_t)(now - lastCmdMs) < rdl::WATCHDOG_MS) return false;
    tripped = true;
    return true;
  }
};

// ---- slow-read schedule -------------------------------------------------------------------
// The motor chip link (57600 baud, bit-banged) costs ~2 ms per call, so a 10 ms
// cycle reads the drive encoders and yaw every time and spreads the rest over
// ten cycles.
enum Slow : uint8_t { S_BATTERY, S_BUTTONS, S_PAD, S_ENC_A, S_COLOR, S_GYRO, S_BUTTONS2, S_PAD2, S_ENC_B, S_DIST };
inline Slow slowSlot(uint32_t cycle) { return (Slow)(cycle % 10); }

// ---- encoder accumulator ------------------------------------------------------------------
// Turns the motor chip's raw degree counter into one that never jumps:
//  - a counter reset (the library zeroes it when a drive task starts): raw drops to ~0
//    from far away, so count only what it moved since the reset;
//  - a garbled read (seen on the bench when the motor chip times out): one value far
//    from the last is held back; if the next reads agree with it, it was real.
// TT motors at full speed turn < 15 deg per 10 ms cycle, so 1500 deg is never real motion.
struct EncAcc {
  static constexpr int32_t RESET_FROM = 400, RESET_NEAR = 100, MAX_STEP = 1500;
  int32_t total = 0, last = 0, held = 0;
  uint8_t heldCount = 0;
  bool primed = false;
  uint16_t glitches = 0;
  void clear() { total = 0; primed = false; heldCount = 0; }
  int32_t feed(int32_t raw) {
    if (!primed) { last = raw; primed = true; return total; }
    int32_t d = raw - last;
    int32_t ad = d < 0 ? -d : d, ar = raw < 0 ? -raw : raw;
    if (ad > RESET_FROM && ar < RESET_NEAR) { total += raw; last = raw; heldCount = 0; return total; }
    if (ad > MAX_STEP) {
      int32_t dh = raw - held; if (dh < 0) dh = -dh;
      if (heldCount && dh <= MAX_STEP) {
        if (++heldCount >= 3) { last = raw; heldCount = 0; }   // three agreeing reads: accept, no step counted
      } else { held = raw; heldCount = 1; glitches++; }
      return total;
    }
    heldCount = 0;
    total += d; last = raw;
    return total;
  }
};

}  // namespace io
