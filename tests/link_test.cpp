// Host tests for RobodockLink.h. Build and run: tests/run.sh
//   link_test            run the tests
//   link_test --vectors  print test frames as hex, one per line (the Python
//                        twin decodes them in tests/test_rdlink.py)
#include "RobodockLink.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>
#include <random>

using namespace rdl;

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

static std::vector<uint8_t> frame(uint8_t type, uint8_t seq, const void* p, size_t n) {
  std::vector<uint8_t> out(MAX_FRAME);
  size_t m = encodeFrame(type, seq, p, n, out.data());
  out.resize(m);
  return out;
}

static void testCrc() {
  const uint8_t s[] = {'1','2','3','4','5','6','7','8','9'};
  CHECK(crc16(s, sizeof s) == 0x29B1);  // CRC-16/CCITT-FALSE check value
}

static void testCobsRoundTrip() {
  std::mt19937 rng(42);
  for (size_t n : {0, 1, 2, 253, 254, 255, 256, 300}) {
    for (int trial = 0; trial < 50; trial++) {
      std::vector<uint8_t> in(n);
      for (auto& b : in) b = (rng() % 4 == 0) ? 0 : (uint8_t)rng();
      if (trial == 0) std::fill(in.begin(), in.end(), 0);
      if (trial == 1) std::fill(in.begin(), in.end(), 0xAB);
      std::vector<uint8_t> enc(n + n / 254 + 2), dec(n + 1);
      size_t e = cobsEncode(in.data(), n, enc.data());
      CHECK(e <= n + n / 254 + 1);
      for (size_t i = 0; i < e; i++) CHECK(enc[i] != 0);
      size_t d = cobsDecode(enc.data(), e, dec.data(), dec.size());
      CHECK(d == n);
      CHECK(n == 0 || std::memcmp(in.data(), dec.data(), n) == 0);
    }
  }
}

static void testFrameRoundTrip() {
  State s{};
  s.tUs = 123456789; s.cmdSeq = 7; s.faults = F_WATCHDOG; s.buttons = B_UP;
  for (int i = 0; i < 4; i++) s.encDeg[i] = -1000 * (i + 1);
  s.yawCdeg = -9000; s.battMv = 7400; s.distMm = 0xFFFF; s.colorId = -1;
  for (int i = 0; i < 10; i++) s.line[i] = (uint8_t)(i * 25);
  auto f = frame(T_STATE, 200, &s, sizeof s);
  CHECK(f.back() == 0);
  for (size_t i = 0; i + 1 < f.size(); i++) CHECK(f[i] != 0);
  Decoder d;
  int got = 0;
  for (auto b : f) if (d.feed(b)) got++;
  CHECK(got == 1);
  CHECK(d.type() == T_STATE && d.seq() == 200);
  State r{};
  CHECK(d.as(r));
  CHECK(std::memcmp(&r, &s, sizeof s) == 0);
  Cmd wrongSize{};
  CHECK(!d.as(wrongSize));
}

static void testEmptyAndMaxPayload() {
  Decoder d;
  auto f = frame(T_REQ, 1, nullptr, 0);
  int got = 0;
  for (auto b : f) if (d.feed(b)) got++;
  CHECK(got == 1 && d.len() == 0);
  std::vector<uint8_t> big(MAX_PAYLOAD, 0x5A);
  f = frame(T_LOG, 2, big.data(), big.size());
  CHECK(f.size() <= MAX_FRAME);
  got = 0;
  for (auto b : f) if (d.feed(b)) got++;
  CHECK(got == 1 && d.len() == MAX_PAYLOAD);
  std::vector<uint8_t> out(MAX_FRAME);
  std::vector<uint8_t> tooBig(MAX_PAYLOAD + 1);
  CHECK(encodeFrame(T_LOG, 3, tooBig.data(), tooBig.size(), out.data()) == 0);
}

static void testCorruptionAndResync() {
  Cmd c{}; c.driveMode = D_POWER; c.driveL = 50; c.driveR = -50;
  auto good = frame(T_CMD, 9, &c, sizeof c);
  std::mt19937 rng(7);
  int detected = 0, trials = 2000;
  for (int t = 0; t < trials; t++) {
    auto bad = good;
    size_t i = rng() % (bad.size() - 1);           // never the delimiter
    uint8_t flip = (uint8_t)(1u << (rng() % 8));
    bad[i] ^= flip;
    if (bad[i] == 0) { detected++; continue; }     // a new delimiter: that is two frames, not one corrupted one
    Decoder d;
    bool ok = false;
    for (auto b : bad) ok |= d.feed(b);
    if (!ok) detected++;
    // the next good frame always decodes
    bool next = false;
    for (auto b : good) next |= d.feed(b);
    CHECK(next);
  }
  if (detected != trials) std::printf("undetected %d of %d\n", trials - detected, trials);
  CHECK(detected == trials);  // CRC-16 catches every single-bit error
  // garbage before a frame, and a dropped byte in the middle of one
  Decoder d;
  const uint8_t junk[] = {0x12, 0x34, 0x00, 0xFF, 0xFF, 0x00};
  int got = 0;
  for (auto b : junk) got += d.feed(b);
  auto dropped = good; dropped.erase(dropped.begin() + 4);
  for (auto b : dropped) got += d.feed(b);
  CHECK(got == 0);
  CHECK(d.errors >= 2);
  for (auto b : good) got += d.feed(b);
  CHECK(got == 1);
}

static void testVersionMismatch() {
  Cmd c{};
  auto f = frame(T_CMD, 1, &c, sizeof c);
  // Re-encode with version 99 by hand
  uint8_t raw[MAX_RAW];
  raw[0] = 99; raw[1] = T_CMD; raw[2] = 1;
  std::memcpy(raw + 3, &c, sizeof c);
  uint16_t crc = crc16(raw, 3 + sizeof c);
  raw[3 + sizeof c] = crc & 0xFF; raw[4 + sizeof c] = crc >> 8;
  std::vector<uint8_t> enc(MAX_FRAME);
  size_t n = cobsEncode(raw, 5 + sizeof c, enc.data());
  enc[n++] = 0;
  Decoder d;
  bool ok = false;
  for (size_t i = 0; i < n; i++) ok |= d.feed(enc[i]);
  CHECK(!ok);
  CHECK(d.versionErrors == 1);
}

static void testOverflow() {
  Decoder d;
  for (size_t i = 0; i < MAX_FRAME * 3; i++) d.feed(0x41);
  CHECK(!d.feed(0));
  CHECK(d.errors == 1);
  Cmd c{};
  auto f = frame(T_CMD, 5, &c, sizeof c);
  bool ok = false;
  for (auto b : f) ok |= d.feed(b);
  CHECK(ok);
}

static void printHex(const std::vector<uint8_t>& f) {
  for (auto b : f) std::printf("%02x", b);
  std::printf("\n");
}

static void vectors() {
  // Must match tests/test_rdlink.py
  State s{};
  s.tUs = 0x01020304; s.cmdSeq = 3; s.faults = F_I2C; s.present = P_LINE | P_PAD; s.buttons = B_DOWN;
  for (int i = 0; i < 4; i++) s.encDeg[i] = (i - 2) * 3600;
  s.yawCdeg = 4500; s.gyroZCdps = -120; s.battMv = 8123;
  for (int i = 0; i < 10; i++) s.line[i] = (uint8_t)(255 - i);
  s.padLx = 128; s.padLy = 0; s.padRx = 255; s.padRy = 127; s.padButtons = 0x0402;
  s.distMm = 0xFFFF; s.color[0] = 10; s.color[1] = -20; s.color[2] = 300; s.color[3] = 0; s.colorId = -1;
  s.servoDeg[0] = 90; s.servoDeg[3] = 180; s.guardsFired = 0x81; s.loopUs = 4321; s.rxErrors = 2; s.driveTask = TS_RUNNING; s.driveTaskSeq = 77;
  printHex(frame(T_STATE, 17, &s, sizeof s));
  Cmd c{};
  c.driveMode = D_SYNC; c.driveL = -100; c.driveR = 100; c.motorMask = 0x0C; c.power[2] = 42; c.power[3] = -42;
  c.servoMask = 0x05; c.servoDeg[0] = 10; c.servoDeg[2] = 170; c.servoRate[0] = 45; c.guardsArmed = 0x02;
  c.flags = CMD_CLEAR_GUARDS;
  printHex(frame(T_CMD, 255, &c, sizeof c));
  Hello h{}; h.linkVersion = VERSION; h.resetCause = RC_PIN; h.cycleMs = CYCLE_MS;
  std::strncpy(h.fw, "io 0.0.1-alpha", sizeof h.fw);
  printHex(frame(T_HELLO, 0, &h, sizeof h));
}

int main(int argc, char** argv) {
  if (argc > 1 && std::strcmp(argv[1], "--vectors") == 0) { vectors(); return 0; }
  testCrc();
  testCobsRoundTrip();
  testFrameRoundTrip();
  testEmptyAndMaxPayload();
  testCorruptionAndResync();
  testVersionMismatch();
  testOverflow();
  if (failures) { std::printf("%d check(s) failed\n", failures); return 1; }
  std::printf("link_test: all passed\n");
  return 0;
}
