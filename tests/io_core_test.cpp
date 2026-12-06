// Host tests for firmware/io/core.h: servo ramps, guards, watchdog, schedule.
#include "../firmware/io/core.h"
#include <cstdio>

static int failures = 0;
#define CHECK(c) do { if (!(c)) { std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); failures++; } } while (0)

static void testRamps() {
  io::Ramps r;
  CHECK(r.step(0.01f) == 0);                      // nothing commanded: nothing sent
  uint8_t deg[4] = {0, 0, 120, 0}, rate[4] = {0, 0, 25, 0};   // servo 3: 100 deg/s
  r.set(0x04, deg, rate);
  CHECK(r.step(0.01f) == 0x04);                   // first command: sent once at its angle
  CHECK(r.angle(2) == 120);
  CHECK(r.step(0.01f) == 0);
  deg[2] = 20;
  r.set(0x04, deg, rate);
  int steps = 0;
  while (r.angle(2) != 20 && steps < 1000) { r.step(0.01f); steps++; }
  CHECK(steps >= 99 && steps <= 101);             // 100 degrees at 100 deg/s = 1 s
  rate[2] = 0; deg[2] = 180;
  r.set(0x04, deg, rate);
  r.step(0.01f);
  CHECK(r.angle(2) == 180);                       // rate 0 jumps
  deg[2] = 250; r.set(0x04, deg, rate); r.step(0.01f);
  CHECK(r.angle(2) == 180);                       // clamped
}

static void testGuards() {
  rdl::State s{};
  s.present = rdl::P_LINE | rdl::P_DIST;
  for (auto& v : s.line) v = 90;
  s.distMm = 500;
  io::Guards g;
  rdl::Guard any{0, rdl::G_LINE_ANY, 0, rdl::G_BELOW, 40, 1};
  rdl::Guard near{3, rdl::G_DIST, 0, rdl::G_BELOW, 150, 0};
  g.define(any); g.define(near);
  bool stop;
  CHECK(g.check(0x09, s, stop) == 0 && !stop);
  s.line[7] = 30;
  CHECK(g.check(0x00, s, stop) == 0);             // not armed: nothing
  CHECK(g.check(0x09, s, stop) == 0x01 && stop);
  CHECK(g.check(0x09, s, stop) == 0);             // latched: fires once
  CHECK(g.fired == 0x01);
  s.distMm = 100;
  CHECK(g.check(0x09, s, stop) == 0x08 && !stop); // near guard does not stop
  s.present = 0;
  g.fired = 0;
  CHECK(g.check(0x09, s, stop) == 0);             // sensors gone: guards don't fire
  rdl::Guard btn{5, rdl::G_BUTTON, rdl::B_UP, rdl::G_ABOVE, 0, 1};
  g.define(btn);
  s.buttons = rdl::B_UP;
  CHECK(g.check(0x20, s, stop) == 0x20 && stop);
}

static void testWatchdog() {
  io::Watchdog w;
  CHECK(!w.trip(100000));                          // never fed: never trips
  w.feed(1000);
  CHECK(!w.trip(1099));
  CHECK(w.trip(1100));
  CHECK(!w.trip(1200));                            // once
  w.feed(1300);
  CHECK(!w.trip(1350));
  CHECK(w.trip(1400));
  w.feed(0xFFFFFFF0u);                             // millis() wrap
  CHECK(!w.trip(0x00000010u));
  CHECK(w.trip(0x00000060u));
}

static void testSchedule() {
  int counts[10] = {0};
  for (uint32_t c = 0; c < 100; c++) counts[io::slowSlot(c)]++;
  for (int i = 0; i < 10; i++) CHECK(counts[i] == 10);
}

static void testEncAcc() {
  io::EncAcc e;
  CHECK(e.feed(1000) == 0);                 // first read only primes
  CHECK(e.feed(1010) == 10);
  CHECK(e.feed(5) == 15);                   // reset to ~0: count the 5 moved since
  CHECK(e.feed(20) == 30);
  // a garbled read and back: nothing counted, either way (the old rule ratcheted up)
  for (int i = 0; i < 50; i++) { CHECK(e.feed(103748192) == 30); CHECK(e.feed(20) == 30); }
  CHECK(e.glitches == 50);
  CHECK(e.feed(25) == 35);
  // a real jump that persists (counter re-based by the chip): accepted after 3 reads, no step
  e.feed(90000); e.feed(90005); CHECK(e.feed(90010) == 35);
  CHECK(e.feed(90020) == 45);
  // negative motion
  CHECK(e.feed(90000) == 25);
}

static void testYaw() {
  io::YawFilter f;
  uint32_t t = 0;
  CHECK(f.feed(1000, t) == 1000);                        // first read primes
  // slow turn: 0.5 deg per 20 ms read, all accepted
  for (int i = 1; i <= 40; i++) CHECK(f.feed(1000 + 50 * i, t += 20) == 1000 + 50 * i);
  // a lone 0 and a lone spike: ignored
  CHECK(f.feed(0, t += 20) == 3000);
  CHECK(f.feed(3050, t += 20) == 3050);
  CHECK(f.feed(-12345, t += 20) == 3050);
  CHECK(f.feed(3100, t += 20) == 3100);
  CHECK(f.glitches == 2);
  // across the +-180 wrap
  f.feed(17900, t += 1000); CHECK(f.feed(-17950, t += 20) == -17950);
  // out of range: never taken
  CHECK(f.feed(40000, t += 20) == -17950);
  // a real jump that stays: taken after 3 agreeing reads
  f.feed(9000, t += 20); f.feed(9010, t += 20); CHECK(f.feed(9020, t += 20) == 9020);
  // zeroed: an old reading, then 0, both taken at once; later a lone spike is filtered again
  f.zeroed(t += 20);
  CHECK(f.feed(9030, t += 20) == 9030);
  CHECK(f.feed(0, t += 20) == 0);
  t += 200;
  CHECK(f.feed(20, t += 20) == 20);
  CHECK(f.feed(15000, t += 20) == 20);
  // a fast spin (400 deg/s) is followed, not filtered
  for (int i = 0; i < 20; i++) { int32_t want = io::YawFilter::diff(20 + 800 * (i + 1), 0); CHECK(f.feed(want, t += 20) == want); }
}

static void testSched() {
  // 3 reads: fast (20 ms, 4 ms), slow (1000 ms, 3 ms), mid (50 ms, 3 ms); 7 ms budget per 10 ms cycle
  io::ReadSched<3> r;
  r.set(0, 20); r.set(1, 1000); r.set(2, 50);
  uint32_t cost[3] = {4000, 3000, 3000};
  int runs[3] = {0, 0, 0};
  for (uint32_t now = 0; now < 2000; now += 10) {
    uint32_t spent = 0; bool first = true;
    for (int k; (k = r.next(now, spent, 7000, first)) >= 0; first = false) {
      runs[k]++; spent += cost[k]; r.done(k, now, cost[k]);
      CHECK(spent <= 7000 || first);
    }
  }
  CHECK(runs[0] >= 95 && runs[0] <= 101);     // every 20 ms over 2 s
  CHECK(runs[1] == 2);
  CHECK(runs[2] >= 38 && runs[2] <= 41);
  // an off read never runs; a timeout's cost is capped
  r.set(1, 1000, false);
  CHECK(r.next(5000, 0, 7000, true) != 1);
  r.done(0, 0, 100000);
  CHECK(r.it[0].costUs <= 4000 * 3 / 4 + 20000 / 4 + 1);
}

int main() {
  testRamps(); testGuards(); testWatchdog(); testSchedule(); testEncAcc(); testYaw(); testSched();
  if (failures) { std::printf("%d check(s) failed\n", failures); return 1; }
  std::printf("io_core_test: all passed\n");
  return 0;
}
