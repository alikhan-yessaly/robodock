// Host tests of the brain's path follower on the simulated robot (sim.h):
// every step type, e-stop, the time cap, odometry, and slots end to end.
// Build and run: tests/run.sh (or g++ -std=c++17 -I tests/sim ... see run.sh).
#include "sim.h"
#include "../../firmware/brain/autonomous.h"
#include "../../firmware/brain/odom.h"
#include "../../firmware/brain/params.h"
#include "../../firmware/brain/slots.h"
#include "../../firmware/brain/config.h"
#include <cstdio>
#include <vector>

using namespace Auto;
static int fails = 0, checks = 0;
#define CHECK(c, ...) do { checks++; if (!(c)) { fails++; printf("FAIL %s:%d: %s  ", __FILE__, __LINE__, #c); printf(__VA_ARGS__); printf("\n"); } } while (0)

static float dist(float ax, float ay, float bx, float by) { return hypotf(ax - bx, ay - by); }
static float angDiff(float a, float b) { float d = a - b; while (d > 180) d -= 360; while (d <= -180) d += 360; return fabsf(d); }

static Result go(const std::vector<PathStep>& s) {
  guard(millis());
  followPath(s.data(), (int)s.size());
  Robot::stopAll();
  return stoppedEarly() ? (Sim::w.ms >= AUTO_SAFETY_MS ? TIMEOUT : ESTOP) : DONE;
}
static bool sawEvent(const char* prefix) {
  for (auto& e : Sim::events) if (e.what.rfind(prefix, 0) == 0) return true;
  return false;
}
static void report(const char* name) {
  printf("  %-26s at %6.1f,%6.1f hdg %6.1f  odom %6.1f,%6.1f %6.1f  t=%lu ms\n", name, Sim::w.x, Sim::w.y,
         Sim::headingDeg(), Odom::x(), Odom::y(), Odom::heading(), Sim::w.ms);
}

static void testMoveSquare() {
  Sim::reset();
  Result r = go({{S_MOVE, 0, 500, 0, 0}, {S_MOVE, 0, 500, 500, 0}, {S_MOVE, 0, 0, 500, 0}, {S_MOVE, 0, 0, 0, 0}, {S_FACE, 0, 0, 0, 0}});
  report("square 500 mm");
  CHECK(r == DONE, "result %d", r);
  CHECK(dist(Sim::w.x, Sim::w.y, 0, 0) < 20, "end %.1f,%.1f", Sim::w.x, Sim::w.y);
  CHECK(angDiff(Sim::headingDeg(), 0) < 2, "hdg %.1f", Sim::headingDeg());
  CHECK(dist(Odom::x(), Odom::y(), Sim::w.x, Sim::w.y) < 5, "odom drift");
}

static void testReverse() {
  Sim::reset();
  go({{S_MOVE, F_REV, -400, 0, 0}});
  report("reverse 400 mm");
  CHECK(dist(Sim::w.x, Sim::w.y, -400, 0) < 15, "end %.1f,%.1f", Sim::w.x, Sim::w.y);
  CHECK(angDiff(Sim::headingDeg(), 0) < 3, "drove backwards without turning round: hdg %.1f", Sim::headingDeg());
}

static void testFlowArc() {
  Sim::reset();
  // straight to the start of a left quarter arc of r=300, arc to 90 deg, then on up
  go({{S_MOVE, F_FLOW, 400, 0, 0}, {S_ARC, 0, 900, 300, 0}, {S_MOVE, 0, 700, 700, 0}});
  report("flow + arc + move");
  CHECK(dist(Sim::w.x, Sim::w.y, 700, 700) < 30, "end %.1f,%.1f", Sim::w.x, Sim::w.y);
  CHECK(angDiff(Sim::headingDeg(), 90) < 6, "hdg %.1f", Sim::headingDeg());
}

static void testArcRight() {
  Sim::reset();
  go({{S_MOVE, F_FLOW, 300, 0, 0}, {S_ARC, 0, -900, -250, 0}, {S_MOVE, 0, 550, -500, 0}});
  report("right arc");
  CHECK(dist(Sim::w.x, Sim::w.y, 550, -500) < 30, "end %.1f,%.1f", Sim::w.x, Sim::w.y);
  CHECK(angDiff(Sim::headingDeg(), -90) < 6, "hdg %.1f", Sim::headingDeg());
}

static void testServoGrabWaitMacro() {
  Sim::reset();
  unsigned long t0 = millis();
  go({{S_SERVO, F_NOWAIT, 3, 0, 0}, {S_WAIT, 0, 500, 0, 0}, {S_SERVO, F_ANGLE, 2, 45, 0}, {S_GRAB, 0, 0, 0, 0}, {S_MACRO, 0, 0, 0, 0}});
  report("servo/wait/grab/macro");
  CHECK(sawEvent("servo 3 pos 0"), "no-wait servo");
  CHECK(sawEvent("servo 2 angle 45"), "angle servo");
  CHECK(sawEvent("gripper close"), "grab closes the gripper");
  CHECK(sawEvent("servo 1 pos 2") && sawEvent("beep"), "macro 0 ran");
  CHECK(millis() - t0 >= 500 + 300 + 300 + 200, "waits honoured: %lu ms", millis() - t0);
  CHECK(dist(Sim::w.x, Sim::w.y, 0, 0) < 2, "nothing drove");
}

static void testDipGrab() {
  Sim::reset();
  Arm::down(false);
  Sim::events.clear();
  go({{S_GRAB, 0, 0, 0, 0}});
  CHECK(Sim::events.size() >= 3 && Sim::events[0].what == "arm dip" && Sim::events[1].what == "gripper close" &&
        Sim::events[2].what == "arm down", "dip-grab order");
}

static void testTurnPower() {
  Sim::reset();
  go({{S_TPOW, 0, 33, 0, 0}, {S_FACE, 0, 90, 0, 0}, {S_TPOW, 0, 0, 0, 0}, {S_FACE, 0, 0, 0, 0}});
  report("turn power");
  CHECK(sawEvent("turn p=33"), "S_TPOW power used");
  char def[24]; snprintf(def, sizeof def, "turn p=%d", Params::get(Params::P_TURN_SPEED));
  CHECK(sawEvent(def), "S_TPOW 0 = turn_speed");
  CHECK(angDiff(Sim::headingDeg(), 0) < 2, "hdg %.1f", Sim::headingDeg());
}

static void testPose() {
  Sim::reset();
  go({{S_POSE, 0, 200, 300, 45}, {S_MOVE, 0, 300, 0, 0}});
  CHECK(dist(Sim::w.x, Sim::w.y, 300, 0) < 15, "pose is a no-op on the robot");
}

static void testUntilDistance() {
  Sim::reset();
  Sim::w.wall = true; Sim::w.wallX = 800;
  go({{S_UNTIL, (uint8_t)(U_DIST << F_COND_SHIFT), 1500, 150, 0}});
  report("until wall < 150");
  float frontGap = 800 - (Sim::w.x + 100);
  CHECK(frontGap < 170 && frontGap > 80, "stopped %.0f mm from the wall", frontGap);
}

static void testUntilLimit() {
  Sim::reset();
  go({{S_UNTIL, (uint8_t)(U_DIST << F_COND_SHIFT), 400, 150, 0}});
  CHECK(Sim::w.x > 380 && Sim::w.x < 430, "distance limit: x %.0f", Sim::w.x);
}

static void testUntilColor() {
  Sim::reset();
  Sim::w.tape = true; Sim::w.tapeX0 = 600; Sim::w.tapeX1 = 650;
  go({{S_UNTIL, (uint8_t)(U_COLOR << F_COND_SHIFT), 1500, 10, 0}});
  float fx = Sim::w.x + 60;
  CHECK(fx >= 590 && fx <= 680, "stopped on the tape: sensor at %.0f", fx);
}

static void testUntilNotFitted() {
  Sim::reset();
  Sim::w.laser = false;
  go({{S_UNTIL, (uint8_t)(U_DIST << F_COND_SHIFT), 1000, 150, 0}});
  CHECK(dist(Sim::w.x, Sim::w.y, 0, 0) < 1, "unfitted sensor: step skipped, never drives blind");
}

static void testFollowJunction() {
  Sim::reset();
  Sim::w.line = true; Sim::w.lineY = 20;        // line a little to the left
  Sim::w.junction = true; Sim::w.junctionX = 700;
  go({{S_FOLLOW, 0, 2000, 0, 0}});
  report("follow to junction");
  float fx = Sim::w.x + 80 * cosf(Sim::w.th), fy = Sim::w.y + 80 * sinf(Sim::w.th);
  CHECK(fabsf(fx - 700) < 30, "stopped at the junction: sensor x %.0f", fx);
  CHECK(fabsf(fy - 20) < 15, "on the line: sensor y %.0f", fy);
}

static void testFollowLimitAndLost() {
  Sim::reset();
  Sim::w.line = true; Sim::w.lineY = 0;
  go({{S_FOLLOW, 0, 500, 0, 0}});
  CHECK(Sim::w.x > 470 && Sim::w.x < 540, "follow distance limit: x %.0f", Sim::w.x);
  Sim::reset();                                  // no line at all: lost after 300 ms
  go({{S_FOLLOW, 0, 2000, 0, 0}});
  CHECK(Sim::w.x < 250, "line lost stops early: x %.0f", Sim::w.x);
}

static void testEstop() {
  Sim::reset();
  Sim::w.estopAt = 800;
  Result r = go({{S_MOVE, 0, 2000, 0, 0}, {S_SERVO, 0, 3, 1, 0}});
  report("e-stop at 0.8 s");
  CHECK(r == ESTOP, "result %d", r);
  CHECK(Sim::w.x < 700, "stopped quickly: x %.0f", Sim::w.x);
  CHECK(!sawEvent("servo 3 pos 1"), "no step after the stop");
  CHECK(Sim::w.pl == 0 && Sim::w.pr == 0, "motors off");
}

static void testWebStop() {
  Sim::reset();
  Sim::w.webStopAt = 600;
  Result r = go({{S_WAIT, 0, 5000, 0, 0}});
  CHECK(r == ESTOP && Sim::w.ms < 1000, "site STOP ends a wait: %lu ms", Sim::w.ms);
}

static void testTimeCap() {
  Sim::reset();
  Result r = go({{S_WAIT, 0, 20000, 0, 0}, {S_WAIT, 0, 20000, 0, 0}});
  CHECK(r == TIMEOUT, "result %d", r);
  CHECK(Sim::w.ms >= AUTO_SAFETY_MS && Sim::w.ms < AUTO_SAFETY_MS + 50, "stopped at the cap: %lu ms", Sim::w.ms);
}

static void testOdomWheelError() {
  Sim::reset();
  Sim::w.wheelScale = 1.03f;                    // real wheel 3 % bigger than calibrated
  go({{S_MOVE, 0, 1000, 0, 0}});
  CHECK(Odom::x() > 980 && Odom::x() < 1020, "odometry thinks %.0f", Odom::x());
  CHECK(Sim::w.x > 1010, "but the robot went %.0f (wheel error shows)", Sim::w.x);
}

// Upload a path into a slot the way the site does (hex, then commit with CRC) and run it from the menu.
static uint32_t crc32(const uint8_t* p, size_t n) {
  uint32_t c = 0xFFFFFFFF;
  for (size_t i = 0; i < n; i++) { c ^= p[i]; for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xEDB88320UL & (0UL - (c & 1))); }
  return ~c;
}
static void testSlotRun() {
  Sim::reset();
  Slots::load();
  const PathStep s[] = {{S_MOVE, 0, 300, 0, 0}, {S_FACE, 0, 90, 0, 0}, {S_MOVE, 0, 300, 300, 0}};
  std::vector<uint8_t> raw;
  for (auto& p : s) { raw.push_back(p.op); raw.push_back(p.flags); raw.push_back(p.a & 255); raw.push_back(p.a >> 8 & 255);
                      raw.push_back(p.b & 255); raw.push_back(p.b >> 8 & 255); raw.push_back((uint8_t)p.speed); }
  std::string hex; char b[3];
  for (uint8_t v : raw) { snprintf(b, sizeof b, "%02x", v); hex += b; }
  CHECK(Slots::write(2, 0, hex.c_str()), "slot write");
  CHECK(Slots::commit(2, 3, crc32(raw.data(), raw.size()) ^ 1, "bad") == -2, "a wrong CRC is refused");
  CHECK(Slots::write(2, 0, hex.c_str()), "slot write again");
  CHECK(Slots::commit(2, 3, crc32(raw.data(), raw.size()), "test path") == 0, "commit");
  int idx = -1;
  for (int i = 0; i < Auto::count(); i++) if (!strcmp(Auto::name(i), "test path")) idx = i;
  CHECK(idx >= 0, "slot in the menu");
  Result r = Auto::run(idx, millis());
  report("slot from the menu");
  CHECK(r == DONE, "result %d", r);
  CHECK(dist(Sim::w.x, Sim::w.y, 300, 300) < 20, "end %.1f,%.1f", Sim::w.x, Sim::w.y);
}

int main() {
  testMoveSquare(); testReverse(); testFlowArc(); testArcRight();
  testServoGrabWaitMacro(); testDipGrab(); testTurnPower(); testPose();
  testUntilDistance(); testUntilLimit(); testUntilColor(); testUntilNotFitted();
  testFollowJunction(); testFollowLimitAndLost();
  testEstop(); testWebStop(); testTimeCap(); testOdomWheelError(); testSlotRun();
  printf(fails ? "path_sim: %d of %d checks FAILED\n" : "path_sim: all %d checks passed\n", fails ? fails : checks, checks);
  return fails ? 1 : 0;
}
