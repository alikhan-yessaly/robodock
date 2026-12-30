// Teleop stick mixing (firmware/brain/stickmix.h).
#include "stickmix.h"
#include <cstdio>
#include <initializer_list>

static int fails = 0;
static void is(const char* what, WheelPower w, int l, int r) {
  if (w.left == l && w.right == r) return;
  fails++;
  printf("FAIL %s: got %d/%d, want %d/%d\n", what, w.left, w.right, l, r);
}
// What teleop did before the ramp: sticks straight to the wheels.
static WheelPower stickMix(int f, int t, int d, int tu, int slow) { return wheelMix(stickPower(f, t, d, tu, slow), d, tu); }
static void ok(const char* what, bool good) { if (!good) { fails++; printf("FAIL %s\n", what); } }
// Steps of 10 ms until the ramp gives exactly `want`.
static int msTo(StickRamp& r, StickPower want, float s) {
  for (int ms = 10; ms <= 5000; ms += 10) {
    StickPower p = r.step(want, s, 10);
    if (p.drive == want.drive && p.turn == want.turn) return ms;
  }
  return -1;
}
static bool near(int ms, int want) { return ms >= want - 10 && ms <= want + 10; }
static int clip(int v) { return v > 100 ? 100 : v < -100 ? -100 : v; }

int main() {
  // At the defaults (100 / 100) every stick position drives as it did before the settings.
  for (int slow : { 100, 40 })
    for (int f = -100; f <= 100; f++)
      for (int t = -100; t <= 100; t++) {
        int p = f * slow / 100, s = t * slow / 100;
        is("defaults", stickMix(f, t, 100, 100, slow), clip(p + s), clip(p - s));
      }
  is("forward",        stickMix(100, 0, 60, 40, 100), 60, 60);
  is("back",           stickMix(-100, 0, 60, 40, 100), -60, -60);
  is("spin",           stickMix(0, 100, 60, 40, 100), 40, -40);
  is("half stick",     stickMix(50, 0, 60, 40, 100), 30, 30);
  is("both: capped",   stickMix(100, 100, 60, 40, 100), 60, 20);
  is("both, reverse",  stickMix(-100, 100, 60, 40, 100), -20, -60);
  is("slow on top",    stickMix(100, 0, 60, 40, 40), 24, 24);
  is("centred",        stickMix(0, 0, 60, 40, 100), 0, 0);

  for (int sign : { 1, -1 }) {
    StickRamp r;
    ok("0 -> full in ramp time",      near(msTo(r, { 100 * sign, 0 }, 0.3f), 300));
    ok("full -> 0 twice as fast",     near(msTo(r, { 0, 0 }, 0.3f), 150));
    ok("turn ramps too",              near(msTo(r, { 0, 100 * sign }, 0.3f), 300));
    r.reset();
    msTo(r, { 100 * sign, 0 }, 0.3f);
    ok("reversal: down, then up",     near(msTo(r, { -100 * sign, 0 }, 0.3f), 450));
    ok("less power: down to it",      near(msTo(r, { -40 * sign, 0 }, 0.3f), 90));
    int last = -40 * sign;            // never a jump, never past the target
    for (int i = 0; i < 60; i++) {
      int d = r.step({ 100 * sign, 0 }, 0.3f, 10).drive, step = d > last ? d - last : last - d;
      ok("no jumps", step <= 8 && d <= 100 && d >= -100);
      last = d;
    }
  }
  {
    StickRamp r;
    StickPower p = r.step({ 100, -50 }, 0, 10);
    ok("ramp 0: at once", p.drive == 100 && p.turn == -50);
    msTo(r, { 100, 0 }, 0.3f);
    for (int i = 0; i < 20; i++) ok("turning leaves driving alone", r.step({ 100, 60 }, 0.3f, 10).drive == 100);
    r.reset();
    p = r.step({ 100, 100 }, 0.3f, 0);
    ok("reset: from 0", p.drive == 0 && p.turn == 0);
  }
  if (fails) return 1;
  puts("stickmix: ok");
  return 0;
}
