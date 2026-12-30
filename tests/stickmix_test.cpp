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
  if (fails) return 1;
  puts("stickmix: ok");
  return 0;
}
