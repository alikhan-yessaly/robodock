#pragma once
/*
 * stickmix.h: sticks (-100..100) to wheel powers for teleop. Plain C++, so the
 * host tests can run it (tests/stickmix_test.cpp).
 */
struct WheelPower { int left, right; };

// drivePct / turnPct: wheel power with that stick fully pushed (tele_drive,
// tele_turn). slowPct scales both on top (100 = slow mode off). Driving and
// turning at once never asks a wheel for more than the larger of the two.
inline WheelPower stickMix(int fwd, int turn, int drivePct, int turnPct, int slowPct) {
  int cap = drivePct > turnPct ? drivePct : turnPct;
  int power = fwd * drivePct / 100 * slowPct / 100;
  int steer = turn * turnPct / 100 * slowPct / 100;
  auto lim = [cap](int v) { return v > cap ? cap : v < -cap ? -cap : v; };
  return { lim(power + steer), lim(power - steer) };
}
