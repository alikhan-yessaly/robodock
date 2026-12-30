#pragma once
/*
 * stickmix.h: sticks (-100..100) to wheel powers for teleop. Plain C++, so the
 * host tests can run it (tests/stickmix_test.cpp).
 */
struct WheelPower { int left, right; };

// Power asked of the drive pair: forward and turning, before they are mixed.
struct StickPower { int drive, turn; };

// drivePct / turnPct: wheel power with that stick fully pushed (tele_drive,
// tele_turn). slowPct scales both on top (100 = slow mode off).
inline StickPower stickPower(int fwd, int turn, int drivePct, int turnPct, int slowPct) {
  return { fwd * drivePct / 100 * slowPct / 100, turn * turnPct / 100 * slowPct / 100 };
}

// Driving and turning at once never asks a wheel for more than the larger of the two settings.
inline WheelPower wheelMix(StickPower p, int drivePct, int turnPct) {
  int cap = drivePct > turnPct ? drivePct : turnPct;
  auto lim = [cap](int v) { return v > cap ? cap : v < -cap ? -cap : v; };
  return { lim(p.drive + p.turn), lim(p.drive - p.turn) };
}

// Acceleration limit for the sticks (tele_ramp). Driving and turning are ramped
// separately, so a turn started while driving doesn't disturb the driving.
// Speeding up from 0 to 100 takes rampS; slowing down is twice as fast. A
// reversal slows to 0 first, then speeds up the other way.
class StickRamp {
  float drive = 0, turn = 0;
  static float toward(float cur, float target, float up) {
    bool pos = cur > 0 || (cur == 0 && target > 0);
    float c = pos ? cur : -cur, t = pos ? target : -target;   // c >= 0
    if (t >= c) return pos ? (c + up < t ? c + up : t) : -(c + up < t ? c + up : t);
    if (t < 0) t = 0;
    c = c - 2 * up > t ? c - 2 * up : t;
    return pos ? c : -c;
  }
  static int round(float v) { return (int)(v < 0 ? v - 0.5f : v + 0.5f); }
public:
  void reset() { drive = turn = 0; }
  // dtMs: time since the last step. rampS <= 0: no limit.
  StickPower step(StickPower want, float rampS, unsigned long dtMs) {
    if (rampS <= 0) { drive = want.drive; turn = want.turn; return want; }
    float up = 100.0f * dtMs / 1000.0f / rampS;
    drive = toward(drive, want.drive, up);
    turn = toward(turn, want.turn, up);
    return { round(drive), round(turn) };
  }
};
