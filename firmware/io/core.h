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

// ---- yaw filter ---------------------------------------------------------------------
// The motor chip's IMU yaw comes over a 57600-baud software serial; now and then a
// read parses wrong (a 0, or a value far off) though the call says OK. A reading
// is accepted when it is within what the robot can turn since the last accepted
// one (MAX_RATE deg/s plus a margin, wrap-aware); a far reading is only taken
// once CONFIRM reads in a row agree with it (a real jump, e.g. after a reset not
// announced with zeroed()). zeroed(): the chip was just told to zero its yaw, so
// readings are taken as they are for a moment. Values in 1/100 degree, -18000..18000.
struct YawFilter {
  static constexpr int32_t MAX_RATE_CDEG_PER_MS = 60;   // 600 deg/s: faster than the robot can spin
  static constexpr int32_t MARGIN_CDEG = 300, AGREE_CDEG = 300;
  static constexpr uint8_t CONFIRM = 3;
  int16_t out = 0;
  int32_t held = 0;
  uint32_t lastMs = 0, freeUntil = 0;
  uint8_t heldCount = 0;
  bool primed = false, free = false;
  uint16_t glitches = 0;
  static int32_t diff(int32_t a, int32_t b) {          // a - b, wrapped to -18000..18000
    int32_t d = (a - b) % 36000;
    if (d > 18000) d -= 36000;
    if (d < -18000) d += 36000;
    return d;
  }
  // the chip may still report the old yaw for a read or two: take anything for 150 ms
  void zeroed(uint32_t nowMs) { free = true; freeUntil = nowMs + 150; heldCount = 0; }
  int16_t feed(int32_t raw, uint32_t nowMs) {
    if (raw < -18000 || raw > 18000) { glitches++; return out; }   // can't be a yaw at all
    if (free && (int32_t)(nowMs - freeUntil) >= 0) free = false;
    if (!primed || free) { out = (int16_t)raw; lastMs = nowMs; primed = true; heldCount = 0; return out; }
    int32_t d = diff(raw, out); if (d < 0) d = -d;
    uint32_t dt = nowMs - lastMs; if (dt > 1000) dt = 1000;
    if (d <= MARGIN_CDEG + MAX_RATE_CDEG_PER_MS * (int32_t)dt) {
      out = (int16_t)raw; lastMs = nowMs; heldCount = 0; return out;
    }
    int32_t dh = diff(raw, held); if (dh < 0) dh = -dh;
    if (heldCount && dh <= AGREE_CDEG) {
      if (++heldCount >= CONFIRM) { out = (int16_t)raw; lastMs = nowMs; heldCount = 0; }
    } else { held = raw; heldCount = 1; glitches++; }
    return out;
  }
};

// ---- read scheduler -------------------------------------------------------------------
// Each read has a period; every 10 ms cycle runs the most overdue reads that fit
// a time budget (the motor-chip link costs ~2-5 ms a call, and a call that times
// out costs 100 ms, so a fixed list per cycle overran). At least one read runs
// per cycle so nothing starves. Costs are learned (average, timeouts capped).
template <int N>
struct ReadSched {
  struct Item { uint16_t periodMs = 100; uint32_t dueMs = 0; uint32_t costUs = 1000; bool on = true; };
  Item it[N];
  void set(int i, uint16_t periodMs, bool on = true) { it[i].periodMs = periodMs; it[i].on = on; }
  // index of the read to run now, or -1; spentUs = time already used this cycle
  int next(uint32_t nowMs, uint32_t spentUs, uint32_t budgetUs, bool firstThisCycle) const {
    int best = -1; uint32_t bestLate = 0;
    for (int i = 0; i < N; i++) {
      const Item& x = it[i];
      if (!x.on || (int32_t)(nowMs - x.dueMs) < 0) continue;
      if (!firstThisCycle && spentUs + x.costUs > budgetUs) continue;
      // lateness in units of 1/16 period: a 20 ms read 10 ms late beats a 1 s read 10 ms late
      uint32_t late = ((nowMs - x.dueMs) * 16) / x.periodMs + 1;
      if (best < 0 || late > bestLate) { best = i; bestLate = late; }
    }
    return best;
  }
  void done(int i, uint32_t nowMs, uint32_t tookUs) {
    Item& x = it[i];
    x.dueMs = nowMs + x.periodMs;
    if (tookUs > 20000) tookUs = 20000;
    x.costUs = (x.costUs * 3 + tookUs) / 4;
  }
};

}  // namespace io
