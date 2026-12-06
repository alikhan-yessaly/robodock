/*
 * Robodock v2 brain (ESP32-S3). The match program of v0.2, moved off the RA4M1:
 * the hardware is reached through the I/O middleman (iolink.h, firmware/io).
 *
 * robodock — MATRIX Mini R4 (MA321 Mission Go) match program
 * for MARC LOM (League of Mecha-Clash) 2027.
 *
 * Hardware: 2 drive DC motors, front gripper, color sensor, distance sensor,
 *           MJ5 (or MJ2) joystick. Ports and buttons: see config.h.
 *
 * Match flow (Season Rules §3):
 *   READY     robot in Starting Zone, joystick on the floor
 *     │  joystick △  (one-touch activation)
 *   AUTO      selected routine, max 30 s, joystick ○ = emergency stop
 *     │  routine ends / time cap / e-stop  → robot stopped
 *   BUFFER    robot ignores joystick until 30 s after activation
 *     │
 *   TELEOP    driver control (Scramble Period, 2:00) with match timer
 *
 * On-robot buttons (READY screen):
 *   DOWN : choose autonomous routine     UP : free play (teleop, no timer)
 * During TELEOP / FREE PLAY, DOWN returns to READY.
 *
 * Bluetooth (see net.h): the robodock website builds paths and tunes
 * parameters. Match mode (matchmode.h) keeps the radio off: power on with
 * UP held to turn it on, DOWN held to turn it off.
 */
#include "config.h"
#include "iolink.h"
#include "robot.h"
#include "autonomous.h"
#include "teleop.h"
#include "params.h"
#include "net.h"
#include "odom.h"
#include "tests.h"
#include "log.h"
#include "matchmode.h"
#include "pair.h"
#include "line.h"
#include "slots.h"
#include "binds.h"
#include "store.h"
#include "ota.h"


enum State { READY, AUTO, BUFFER, TELEOP, FREEPLAY, TEST };

static State         state = READY;
static int           autoIndex = 0;
static unsigned long matchStart = 0;
static unsigned long lastScreen = 0;
static bool          sensorView = false;
static bool          occupationBeeped = false;
static bool          endBeeped = false;
static const char*   autoResult = "";
static int           testId = 0, testA = 0, testB = 0;
static int8_t        ledSlow = -1;      // speed mode the LEDs show in teleop (-1 = not yet)

// The chosen auto survives power-off. Kept by name: list positions move when
// an upload adds or drops autos. flash 400..419 (map: store.h).
struct SavedSel { uint32_t magic; char name[16]; };
static const int SEL_ADDR = 400;
static const uint32_t SEL_MAGIC = 0x4D47534C;   // "MGSL"

// While running, the pick follows the routine itself, not its menu position:
// saving a path into a lower empty slot moves the menu but keeps the pick.
// Key: a built-in routine's index, 1000 + slot for a path, -1 for "Match no auto".
static int selKey = 0;
static char selName[16] = "";            // what flash holds (to re-save a renamed pick)
static int keyOf(int i) {
  if (i < Auto::COUNT) return i;
  if (Auto::isNoAuto(i)) return -1;
  return 1000 + Slots::slotOf(i - Auto::COUNT);
}
static int indexOfKey(int k) {
  if (k == -1) return Auto::count() - 1;
  if (k < 1000) return k < Auto::COUNT ? k : -1;
  for (int j = Auto::COUNT; j < Auto::count() - 1; j++) if (keyOf(j) == k) return j;
  return -1;                             // the picked slot was cleared
}

static void selectAuto(int i) {
  if (i < 0 || i >= Auto::count()) return;
  autoIndex = i;
  selKey = keyOf(i);
  strncpy(selName, Auto::name(i), sizeof(selName) - 1);
  SavedSel s, old;
  memset(&s, 0, sizeof(s));
  s.magic = SEL_MAGIC;
  strncpy(s.name, Auto::name(i), sizeof(s.name) - 1);
  Store::get(SEL_ADDR, old);
  if (memcmp(&s, &old, sizeof(s)) != 0) Store::put(SEL_ADDR, s);   // write only on change
}

// "A match is running" mark, so a reset in the middle of one (brown-out, a
// knock, the RESET button) comes back with Manual drive picked: put the robot
// back, press START / triangle, drive. Set when a match auto starts, cleared
// when the match ends or the robot goes back to READY. EEPROM 424..427.
static const int MATCH_ADDR = 424;
static const uint32_t MATCH_MAGIC = 0x4D474D54;   // "MGMT"

static void markMatch(bool on) {
  uint32_t v = on ? MATCH_MAGIC : 0, old;
  Store::get(MATCH_ADDR, old);
  if (old != v && (on || old == MATCH_MAGIC)) Store::put(MATCH_ADDR, v);
}

static bool resetInMatch = false;

static void loadSelection() {
  strncpy(selName, Auto::name(0), sizeof(selName) - 1);   // matches autoIndex 0: no flash write until a pick
  uint32_t m;
  Store::get(MATCH_ADDR, m);
  if (m == MATCH_MAGIC) {             // rebooted mid-match: manual, saved pick untouched
    resetInMatch = true;
    autoIndex = 0; selKey = 0;
    Log.println("reset during a match: Manual drive picked");
    return;
  }
  SavedSel s;
  Store::get(SEL_ADDR, s);
  if (s.magic != SEL_MAGIC) return;
  s.name[sizeof(s.name) - 1] = 0;
  strncpy(selName, s.name, sizeof(selName) - 1);
  for (int i = 0; i < Auto::count(); i++)
    if (strcmp(Auto::name(i), s.name) == 0) { autoIndex = i; selKey = keyOf(i); return; }
  Log.print("saved auto not in this build: ");   // stays on the first one
  Log.println(s.name);
}

// ---------------------------------------------------------------------------
static String mmss(long ms) {
  if (ms < 0) ms = 0;
  long s = ms / 1000;
  char buf[8];
  snprintf(buf, sizeof(buf), "%ld:%02ld", s / 60, s % 60);
  return String(buf);
}

static bool screenDue() {
  if (millis() - lastScreen < 200) return false;  // OLED refresh is slow
  lastScreen = millis();
  return true;
}

static const char* stateName() {
  switch (state) {
    case READY: return "READY";   case AUTO: return "AUTO";
    case BUFFER: return "BUFFER"; case TELEOP: return "TELEOP";
    case FREEPLAY: return "FREE PLAY"; case TEST: return "TEST";
  }
  return "?";
}

// Loop timing for /status: loops in the last second and the slowest one (ms).
static unsigned long loopCount = 0, loopMax = 0, loopRate = 0, loopMaxShown = 0, loopWin = 0, loopPrev = 0;
static void loopStats() {
  unsigned long now = millis();
  if (loopPrev && now - loopPrev > loopMax) loopMax = now - loopPrev;
  loopPrev = now;
  loopCount++;
  if (now - loopWin >= 1000) { loopRate = loopCount; loopMaxShown = loopMax; loopCount = loopMax = 0; loopWin = now; }
}

// Low battery: the warning voltage is the batt_warn setting (0 = off). A reading
// of 0 V means the power chip didn't answer, which is not "low". Read at most
// every 2 s; the beep (idle only) repeats once a minute.
static float battV = 0;
static unsigned long battAt = 0, lowBeepAt = 0;
static bool battLow() {
  unsigned long now = millis();
  if (!battAt || now - battAt >= 2000) { battAt = now | 1; battV = UI::battery(); }
  int w = Params::get(Params::P_BATT_WARN);
  return w > 0 && battV > 1.0f && battV * 100 < w;
}

// /status for the website and tools/robodock, streamed (no big String:
// the RA4M1 heap is 8 KB and a 1.3 KB status String per poll hung the board).
static void statusJson(Net::Out& o) {
  o.raw("{\"state\":");  o.str(stateName());
  o.raw(",\"build\":");  o.str(BUILD_ID);
  o.raw(",\"batt\":");   o.flt(UI::battery(), 2);
  o.raw(",\"low\":");    o.boolean(battLow());      // below the batt_warn setting
  o.raw(",\"pad\":");    o.boolean(Gamepad::live());
  o.raw(",\"rcv\":");    o.boolean(Gamepad::connected());
  o.raw(",\"btns\":");   o.num(Gamepad::buttons());   // held MJ5 buttons, bit = button
  o.raw(",\"stuck\":"); o.num(Gamepad::ignored());   // bits ignored until released (see docs/protocol.md)
  o.raw(",\"macro\":");  o.num(Binds::macroRunning());
  int cid = Sensors::colorId();
  o.raw(",\"color\":");  o.str(Sensors::colorName(cid));
  o.raw(",\"hue\":");    o.num(Sensors::hue());
  o.raw(",\"dist\":");   o.num(Sensors::distanceMm());
  o.raw(",\"yaw\":");    o.num((int)Drive::heading());
  o.raw(",\"odom\":[");  o.flt(Odom::x(), 0); o.ch(','); o.flt(Odom::y(), 0); o.ch(',');
  o.flt(Odom::heading(), 1); o.ch(','); o.flt(Odom::slip(), 1); o.ch(']');
  o.raw(",\"ms\":");     o.num((long)millis());
  o.raw(",\"wdt\":");    o.boolean(Watchdog::causedReset());
  o.raw(",\"loop\":[");  o.num(loopRate); o.ch(','); o.num(loopMaxShown); o.ch(']');
  { uint32_t total = ESP.getHeapSize(), free = ESP.getFreeHeap();   // same shape as v0.2: used, free, total
    o.raw(",\"heap\":["); o.num(total - free); o.ch(','); o.num(free); o.ch(',');
    o.num(total); o.ch(']'); }
  o.raw(",\"io\":{\"fw\":"); o.str(Io::ioFirmware());
  { rdl::State s = Io::state();
    o.raw(",\"linked\":"); o.boolean(Io::linked());
    o.raw(",\"rate\":"); o.num(Io::statesPerSec());
    o.raw(",\"faults\":"); o.num(s.faults);
    o.raw(",\"loop_us\":"); o.num(s.loopUs);
    o.raw(",\"errors\":"); o.num(Io::linkErrors()); o.raw(",\"io_errors\":"); o.num(s.rxErrors);
    o.raw(",\"kept\":"); o.num((long)Ota::ioKept()); }   // io image kept for self-repair, bytes
  o.ch('}');
  o.raw(",\"enc\":");    o.num(Drive::encoderDegs());
  o.raw(",\"encL\":");   o.num(Drive::leftDegs());
  o.raw(",\"encR\":");   o.num(Drive::rightDegs());
  o.raw(",\"ok\":{");    // only installed sensors (has_* params)
  bool first = true;
  auto okField = [&](const char* k, bool v) {
    if (!first) o.ch(',');
    first = false;
    o.ch('"'); o.raw(k); o.raw("\":"); o.boolean(v);
  };
  if (Ports::hasColor) okField("color", Sensors::colorOk());
  if (Ports::hasDist)  okField("laser", Sensors::laserOk());
  if (Ports::hasLine)  okField("line", Line::ok());
  o.ch('}');
  o.raw(",\"inst\":["); o.num(Ports::hasColor); o.ch(','); o.num(Ports::hasDist); o.ch(',');
  o.num(HAS_JOYSTICK); o.ch(','); o.num(Ports::hasLine); o.ch(']');
  if (Line::ok() && Line::read()) {      // 10 values, error x100, junction
    o.raw(",\"line\":[");
    for (int i = 0; i < 10; i++) { if (i) o.ch(','); o.num(Line::values()[i]); }
    o.raw("],\"lerr\":"); o.num(lroundf(Line::error() * 100));
    o.raw(",\"ljn\":"); o.num(Line::junction());
  }
  if (Line::calibrating()) o.raw(",\"lcal\":true");
  o.raw(",\"test\":["); o.num(Tests::seq()); o.ch(',');
  o.str(Tests::name(Tests::lastId())); o.ch(',');
  o.str(Tests::result().c_str());
  o.raw("],\"rec\":");   o.num(Rec::count());
  o.raw(",\"net\":");    o.str(Net::mode());
  o.raw(",\"match\":");  o.boolean(MatchMode::on());
  o.raw(",\"servos\":[");                // where each servo is: [position (-1 = angle), angle]
  for (int s = 0; s < Servos::COUNT; s++) {
    if (s) o.ch(',');
    o.ch('['); o.num(Servos::at(s) == Servos::NONE ? -1 : Servos::at(s)); o.ch(','); o.num(Servos::angle(s)); o.ch(']');
  }
  o.raw("],\"sver\":"); o.num(Servos::version());   // changed -> refetch /servos
  o.raw(",\"sel\":");    o.num(autoIndex);
  o.raw(",\"pver\":");   o.num(Params::version());   // changed -> refetch /params
  o.raw(",\"psaved\":"); o.boolean(Params::saved() && Servos::saved());  // false: unsaved Tune / servo changes
  o.oled();                                              // what the OLED shows
  o.ch('}');
}

// /stream: one compact telemetry line (Net::setStreamFn), at most ~280 bytes.
//   t ms, st state, x/y mm h deg (odometry), sl slip, el/er encoders (deg, forward +),
//   yaw IMU deg, gz gyro deg/s, pl/pr drive power asked, m raw motor powers,
//   v battery V, pad [lx,ly,rx,ry] -100..100 + b buttons, d laser mm (-1 none),
//   c colour id, le line error x100 + lj junction (no line sensor: absent),
//   sv servo angles, f io faults, lr link rate, lu io loop us,
//   mt ms since the match started (AUTO, BUFFER, TELEOP only), low 1 = battery below batt_warn
static void streamJson(Net::Out& o) {
  rdl::State s = Io::state();
  rdl::Cmd w = Io::wanted();
  o.raw("{\"t\":"); o.num((long)millis());
  o.raw(",\"st\":"); o.str(stateName());
  o.raw(",\"x\":"); o.flt(Odom::x(), 0); o.raw(",\"y\":"); o.flt(Odom::y(), 0);
  o.raw(",\"h\":"); o.flt(Odom::heading(), 1); o.raw(",\"sl\":"); o.flt(Odom::slip(), 1);
  o.raw(",\"el\":"); o.num(Drive::leftDegs()); o.raw(",\"er\":"); o.num(Drive::rightDegs());
  o.raw(",\"yaw\":"); o.flt(Drive::heading(), 1); o.raw(",\"gz\":"); o.num(s.gyroZCdps / 100);
  bool drv = w.driveMode == rdl::D_POWER || w.driveMode == rdl::D_SYNC;
  o.raw(",\"pl\":"); o.num(drv ? w.driveL : 0); o.raw(",\"pr\":"); o.num(drv ? w.driveR : 0);
  o.raw(",\"m\":[");
  for (int i = 0; i < 4; i++) { if (i) o.ch(','); o.num(w.motorMask & (1 << i) ? w.power[i] : 0); }
  o.raw("],\"v\":"); o.flt(s.battMv / 1000.0f, 2);
  o.raw(",\"pad\":["); o.num(Gamepad::lx()); o.ch(','); o.num(Gamepad::ly()); o.ch(',');
  o.num(Gamepad::rx()); o.ch(','); o.num(Gamepad::ry()); o.raw("],\"b\":"); o.num(Gamepad::buttons());
  o.raw(",\"pa\":"); o.num(Gamepad::live() ? 1 : Gamepad::connected() ? 0 : -1);
  o.raw(",\"d\":"); o.num(Ports::hasDist && Sensors::laserOk() ? Sensors::distanceMm() : -1);
  o.raw(",\"c\":"); o.num(Ports::hasColor && Sensors::colorOk() ? Sensors::colorId() : -1);
  if (Line::ok() && Line::read()) {
    o.raw(",\"le\":"); o.num(lroundf(Line::error() * 100)); o.raw(",\"lj\":"); o.num(Line::junction());
  }
  o.raw(",\"sv\":[");
  for (int i = 0; i < 4; i++) { if (i) o.ch(','); o.num(s.servoDeg[i]); }
  o.raw("],\"f\":"); o.num(s.faults);
  o.raw(",\"lr\":"); o.num(Io::statesPerSec());
  o.raw(",\"lu\":"); o.num(s.loopUs);
  if (state == AUTO || state == BUFFER || state == TELEOP) { o.raw(",\"mt\":"); o.num((long)(millis() - matchStart)); }
  if (battLow()) o.raw(",\"low\":1");
  o.ch('}');
}

// Raw power from the site (/drive, /mot): READY only, ends by itself after its ms.
static unsigned long rawUntil = 0;
static int rawPort = 0;                    // 0 = the drive pair, 1..4 = one motor port
static void rawStop() {
  if (!rawUntil) return;
  rawUntil = 0;
  if (rawPort) Io::motorPower(rawPort, 0);
  Drive::stop();
}

// /params: parameter table and program list (big; fetched when "pver" changes)
static void paramsJson(Net::Out& o) {
  o.raw("{\"pver\":");   o.num(Params::version());
  o.raw(",\"autos\":[");
  for (int i = 0; i < Auto::count(); i++) { if (i) o.ch(','); o.str(Auto::name(i)); }
  o.raw("],\"params\":[");
  bool first = true;
  for (int i = 0; i < Params::COUNT; i++) {
    if (Params::hidden(i)) continue;
    if (!first) o.ch(','); first = false;
    o.ch('['); o.str(Params::key(i));
    o.ch(','); o.num(Params::get((Params::Id)i)); o.ch(','); o.num(Params::minOf(i));
    o.ch(','); o.num(Params::maxOf(i)); o.ch(','); o.num(Params::decOf(i));
    o.ch(','); o.num(Params::defOf(i)); o.ch(']');
  }
  o.raw("]}");
}

// /describe: what this firmware is and what it can do. The website builds its
// forms from this, so a fork's new params show up on the official site.
// kind "setup" = applied after a restart (ports, directions, geometry),
// "live" = applied at once (servo angles, speeds, gains).
static void describeJson(Net::Out& o) {
  o.raw("{\"name\":");  o.str(Net::name());
  o.raw(",\"proto\":"); o.num(PROTO_VERSION);
  o.raw(",\"fw\":");    o.str(BUILD_ID);
  o.raw(",\"ver\":");   o.str(FW_VERSION);
  o.raw(",\"params\":[");
  bool first = true;
  for (int i = 0; i < Params::COUNT; i++) {
    if (Params::hidden(i)) continue;
    if (!first) o.ch(','); first = false;
    o.raw("{\"k\":"); o.str(Params::key(i));
    o.raw(",\"min\":"); o.num(Params::minOf(i));
    o.raw(",\"max\":"); o.num(Params::maxOf(i));
    o.raw(",\"dec\":"); o.num(Params::decOf(i));
    o.raw(",\"def\":"); o.num(Params::defOf(i));
    o.raw(",\"kind\":"); o.str(Params::isSetup(i) ? "setup" : "live");
    o.ch('}');
  }
  o.raw("],\"ports\":{\"motor\":[\"port_mot_l\",\"port_mot_r\"],"
        "\"i2c\":[\"port_line\",\"port_mj5\",\"port_color\",\"port_dist\"]}");
  o.raw(",\"servos\":{\"n\":"); o.num(Servos::COUNT);
  o.raw(",\"positions\":"); o.num(Servos::POSITIONS);
  o.raw(",\"name\":"); o.num(Servos::NAME_LEN);
  o.raw(",\"roles\":[");
  for (int r = 0; r < Servos::ROLE_COUNT; r++) { if (r) o.ch(','); o.str(Servos::roleName(r)); }
  o.raw("],\"role_pos\":{\"gripper\":[\"OPEN\",\"CLOSED\"],\"arm\":[\"UP\",\"DOWN\",\"DIP\",\"ASCEND\"]}}");
  o.raw(",\"slots\":{\"n\":"); o.num(Slots::SLOTS);
  o.raw(",\"steps\":"); o.num(Slots::MAX_STEPS);
  o.raw(",\"name\":"); o.num(Slots::NAME_LEN);
  o.raw(",\"ops\":[\"move\",\"servo\",\"grab\",\"wait\",\"face\",\"arc\",\"until\",\"follow\",\"tpow\",\"pose\",\"macro\"]"
        ",\"flags\":{\"rev\":1,\"nowait\":2,\"flow\":4,\"angle\":8}"
        ",\"until\":[\"dist\",\"color\",\"line\",\"junction\"]}");
  o.raw(",\"binds\":{\"buttons\":[");
  for (int b = 0; b < Binds::BUTTONS; b++) { if (b) o.ch(','); o.str(Binds::buttonName(b)); }
  o.raw("],\"fixed\":{\"triangle\":\"activate\",\"circle\":\"estop\"},\"actions\":[");
  for (int a = 0; a < Binds::ACTION_COUNT; a++) { if (a) o.ch(','); o.str(Binds::actionName(a)); }
  o.raw("],\"ops\":[");
  for (int p = 0; p < Binds::OP_COUNT; p++) { if (p) o.ch(','); o.str(Binds::opName(p)); }
  o.raw("],\"macros\":"); o.num(Binds::MACROS);
  o.raw(",\"steps\":"); o.num(Binds::MACRO_STEPS); o.raw("}}");
}

static bool robotButton(bool (*btn)()) {  // press + release, debounced
  if (!btn()) return false;
  while (btn()) { Watchdog::kick(); delay(10); }
  delay(50);
  return true;
}

// Start of a run: odometry origin = where the robot stands now.
static void startRun(State next) {
  Pair::allowPairing(false);           // no pairing code while driving
  Drive::applyParams();
  Drive::resetCounter();
  Drive::resetHeading();
  Odom::reset();
  matchStart = millis();
  occupationBeeped = endBeeped = false;
  ledSlow = -1;
  state = next;
  if (next == AUTO) markMatch(true);
}

// Start what the menu shows: Manual drive = free driving now, anything else =
// a match (auto, then teleop on the match clock).
static void startSelected() {
  resetInMatch = false;
  if (Auto::isManual(autoIndex)) {
    startRun(FREEPLAY);
    UI::led(40, 20, 0);
    UI::beep(1000, 60);
    Log.println("FREE PLAY (manual drive)");
  } else {
    startRun(AUTO);
  }
}

static void enterReady() {
  Net::setRunning(nullptr);
  Robot::stopAll();
  markMatch(false);
  state = READY;
  sensorView = false;
  UI::led(0, 40, 0);
  Log.println("READY");
  Ota::markGood();                    // this firmware boots fine: keep it (rollback guard)
}

// ---------------------------------------------------------------------------
void setup() {
  Serial.setRxBufferSize(4096);   // /bridge pipes 4 KB bootloader pages through USB
  Serial.begin(115200);
  Io::begin();                 // start the RA4M1 link task before anything talks to hardware
  if (Ota::repairIo(4000)) Log.println("io firmware was silent: reflashed the kept image");
  UI::show("Robodock v2", FW_VERSION, "starting...");
  bool sensorsOk = Robot::init();

  if (sensorsOk) {
    UI::beep(1500, 80);
  } else {
    UI::led(40, 0, 0);  // red = check sensor cables / config.h
    UI::beep(400, 300);
    UI::show("SENSOR ERROR", "check cables/config", "continuing in 2s");
    delay(2000);
  }
  // Boot buttons, read once: UP held = match mode on, DOWN held = off.
  MatchMode::Boot mb = MatchMode::atBoot(UI::upPressed(), UI::downPressed());
  if (mb == MatchMode::BOTH_HELD) {
    Pair::forgetAll();
    UI::beep(600, 300);
    UI::show("PAIRING CLEARED", "every browser must", "pair again (code)", "release the buttons");
    while (UI::upPressed() || UI::downPressed()) delay(10);
    delay(800);
  } else if (mb != MatchMode::KEPT) {
    bool on = mb == MatchMode::TURNED_ON;
    UI::beep(on ? 2200 : 1200, 150);
    UI::show(on ? "MATCH ON" : "Bluetooth ON", on ? "radio off, saved" : "match mode off, saved",
             "release the button");
    while (UI::upPressed() || UI::downPressed()) delay(10);   // menu must not see it
    delay(800);
  }
  Net::begin(statusJson, paramsJson, describeJson, !MatchMode::on());
  Net::setStreamFn(streamJson);
  Log.print("Robodock ");
  Log.print(FW_VERSION);
  Log.print(" BUILD ");
  Log.println(BUILD_ID);
  Watchdog::begin();
  if (Watchdog::causedReset()) Log.println("WATCHDOG RESET: the code hung and the board rebooted");
  Slots::load();                       // before loadSelection: a saved pick may be a slot
  Binds::load();
  loadSelection();
  enterReady();
}

// Web commands. Driving commands are honoured only outside a real match.
static void handleWeb() {
  Net::poll();
  for (Net::Cmd c = Net::take(); c.type != Net::CMD_NONE; c = Net::take()) {
    switch (c.type) {
      case Net::CMD_SELECT:
        if (state == READY) selectAuto(c.arg);
        break;
      case Net::CMD_RUN:       // same as joystick triangle / START
        if (state == READY) startSelected();
        break;
      case Net::CMD_FREEPLAY:
        if (state == READY) { startRun(FREEPLAY); UI::led(40, 20, 0); }
        break;
      case Net::CMD_STOP:
        if (state != READY) enterReady();
        break;
      case Net::CMD_TEST:      // robot tests (tests.h), only from READY
        if (state == READY) { rawStop(); testId = c.arg; testA = c.a; testB = c.b; state = TEST; }
        break;
      case Net::CMD_DRIVE:     // /drive: raw drive power for c.arg ms
        if (state != READY) break;
        if (rawUntil && rawPort) Io::motorPower(rawPort, 0);
        if (c.arg <= 0 || (!c.a && !c.b)) { rawUntil = 1; rawPort = 0; rawStop(); break; }
        rawPort = 0; rawUntil = (millis() + c.arg) | 1;
        Drive::move(c.a, c.b);
        break;
      case Net::CMD_MOTOR:     // /mot: one port, raw power for c.b ms
        if (state != READY) break;
        if (rawUntil && rawPort && rawPort != c.arg) Io::motorPower(rawPort, 0);
        rawPort = c.arg;
        if (c.b <= 0 || !c.a) { rawUntil = 1; rawStop(); break; }
        Io::drive(rdl::D_KEEP);          // raw power on a drive port needs the pair left alone
        Io::motorPower(c.arg, c.a);
        rawUntil = (millis() + c.b) | 1;
        break;
      default: break;
    }
  }
}


// ---------------------------------------------------------------------------
// USB console: hardware checks and control over the cable.
// `tools/robodock console "<command>"` or type into `tools/robodock monitor`.
// Every reply line starts with "> "; the last one is "> ok" or "> error ...".
//   mot <port 1-4> <power> <ms>   one motor, raw power: encoder change
//   drive <left> <right> <ms>     both drive motors via Drive (cal signs)
//   servo <port 1-4> <angle>      any servo port
//   enc / imu                     encoders / 2 s of yaw readings
//   test <name> [a] [b]           same tests as the app (straight, turn, ...)
//   set <key> <value> / save / params / st (status JSON) / stop
// Motion commands only run in READY.
// ---------------------------------------------------------------------------
#ifndef SIMULATOR

static long motorDegs(int port) {
  return (port >= 1 && port <= 4) ? Io::state().encDeg[port - 1] : 0;
}
static void motorPower(int port, int p) {
  Io::drive(rdl::D_KEEP);              // raw power on a drive port needs the pair left alone
  Io::motorPower(port, p);
}
static void servoAngle(int port, int a) {
  if (port >= 1 && port <= 4) Io::servo(port - 1, a);
}
static void con(const String& s) { Serial.print("> "); Serial.println(s); }

static void conCommand(String line) {
  line.trim();
  if (!line.length()) return;
  char buf[64];
  line.toCharArray(buf, sizeof buf);
  char* w[4] = {nullptr, nullptr, nullptr, nullptr};
  int n = 0;
  for (char* t = strtok(buf, " "); t && n < 4; t = strtok(nullptr, " ")) w[n++] = t;
  String cmd = w[0];
  int a = n > 1 ? atoi(w[1]) : 0, b = n > 2 ? atoi(w[2]) : 0, c = n > 3 ? atoi(w[3]) : 0;
  bool ready = state == READY;

  if (cmd == "stop") { if (state != READY) enterReady(); Robot::stopAll(); con("ok"); return; }
  if (cmd == "st") {
    struct SerialOut : Net::Out {
      void put(const char* p, size_t n) override { Serial.write((const uint8_t*)p, n); }
    } o;
    Serial.print("> "); statusJson(o); Serial.println(); con("ok"); return;
  }
  if (cmd == "enc") {
    con("raw M1 " + String(motorDegs(1)) + "  M2 " + String(motorDegs(2)) +
        "  M3 " + String(motorDegs(3)) + "  M4 " + String(motorDegs(4)) +
        "  | drive L " + String(Drive::leftDegs()) + "  R " + String(Drive::rightDegs()));
    con("ok"); return;
  }
  if (cmd == "imu") {
    for (int i = 0; i < 10; i++) { con("yaw " + String(Drive::heading(), 1)); delay(200); }
    con("ok"); return;
  }
  if (cmd == "params") {
    for (int i = 0; i < Params::COUNT; i++)
      if (!Params::hidden(i)) con(String(Params::key(i)) + " " + String(Params::get((Params::Id)i)));
    con("ok"); return;
  }
  if (cmd == "set" && n == 3) {
    int i = Params::find(w[1]);
    if (i < 0) { con("error unknown parameter"); return; }
    Params::set(i, atoi(w[2]));
    con(String(w[1]) + " = " + String(Params::get((Params::Id)i))); con("ok"); return;
  }
  if (cmd == "save") { Params::save(); con("ok"); return; }
  if (cmd == "line") {   // line: 5 reads; line cal 1 / line cal 0: calibration
    if (!Line::ok()) { con("error no line sensor (has_line, port_line)"); return; }
    if (n == 3 && String(w[1]) == "cal") {
      if (a == 1) Line::calStart(); else Line::calEnd();
      con(a == 1 ? "calibrating: sweep over line and floor, then line cal 0" : "calibration saved");
      con("ok"); return;
    }
    for (int i = 0; i < 5; i++) {
      Watchdog::kick();
      if (!Line::read()) { con("read failed"); continue; }
      String l;
      for (int k = 0; k < 10; k++) { l += String(Line::values()[k]); l += ' '; }
      con(l + " err " + String(Line::error(), 2) + " jn " + String(Line::junction()));
      delay(200);
    }
    con("ok"); return;
  }
  if (cmd == "prof") {   // time each part of loop() (ms, average of 5)
    auto t = [](const char* name, void (*f)()) {
      unsigned long t0 = micros();
      for (int i = 0; i < 5; i++) { Watchdog::kick(); f(); }
      con(String(name) + " " + String((micros() - t0) / 5000.0f, 1) + " ms");
    };
    t("gamepad", [] { Gamepad::update(); });
    t("odom", [] { Odom::update(true); });
    t("net.poll", [] { Net::poll(); });
    t("batt", [] { UI::battery(); });
    t("heading", [] { Drive::heading(); });
    t("encoders", [] { Drive::leftDegs(); Drive::rightDegs(); });
    t("screen", [] { UI::show("READY  8.1V", "Auto: x", "Pad NOT connected", "robodock-ABCD"); });
    t("upBtn", [] { UI::upPressed(); UI::downPressed(); });
    struct NullOut : Net::Out { void put(const char*, size_t) override {} };
    t("statusJson", [] { NullOut o; statusJson(o); });
    t("applyParams", [] { Drive::applyParams(); });
    con("ok"); return;
  }
  if (cmd == "servo" && n == 3) {
    if (a < 1 || a > 4) { con("error port 1-4"); return; }
    servoAngle(a, constrain(b, 0, 180)); con("RC" + String(a) + " -> " + String(constrain(b, 0, 180))); con("ok"); return;
  }
  if (!ready) { con("error busy (" + String(stateName()) + "), send stop first"); return; }
  if (cmd == "mot" && n >= 3) {
    if (a < 1 || a > 4) { con("error port 1-4"); return; }
    int ms = constrain(c ? c : 1000, 50, 5000);
    long d0 = motorDegs(a);
    motorPower(a, constrain(b, -100, 100));
    for (unsigned long t0 = millis(); millis() - t0 < (unsigned long)ms;) { Watchdog::kick(); delay(10); }
    motorPower(a, 0);
    delay(200);
    con("M" + String(a) + " power " + String(b) + " for " + String(ms) + " ms: encoder " +
        String(motorDegs(a) - d0) + " deg");
    con("ok"); return;
  }
  if (cmd == "drive" && n >= 3) {
    int ms = constrain(c ? c : 1000, 50, 5000);
    long l0 = Drive::leftDegs(), r0 = Drive::rightDegs();
    float y0 = Drive::heading();
    Drive::move(constrain(a, -100, 100), constrain(b, -100, 100));
    for (unsigned long t0 = millis(); millis() - t0 < (unsigned long)ms;) { Watchdog::kick(); delay(10); }
    Drive::stop();
    delay(300);
    float dy = Drive::heading() - y0;
    if (dy > 180) dy -= 360; if (dy < -180) dy += 360;
    con("left " + String(Drive::leftDegs() - l0) + " deg  right " + String(Drive::rightDegs() - r0) +
        " deg  yaw " + String(dy, 1));
    con("ok"); return;
  }
  if (cmd == "test" && n >= 2) {
    int id = Tests::find(w[1]);
    if (id < 0) { con("error unknown test"); return; }
    con("running " + String(w[1]) + " (send stop to abort)");
    testId = id; testA = n > 2 ? b : 0; testB = n > 3 ? c : 0;
    Net::setRunning("TEST");
    Tests::run(testId, testA, testB);
    enterReady();
    con(String(Tests::name(id)) + ": " + Tests::result());
    con("ok"); return;
  }
  con("error unknown command (mot, drive, servo, enc, imu, line, test, set, save, params, st, stop)");
}

static void conPoll() {
  String l = Net::takeConsoleLine();   // Net::poll reads USB (handleWeb)
  if (l.length()) conCommand(l);
}
#else
static void conPoll() {}
#endif

void loop() {
  Watchdog::kick();
  loopStats();
  Gamepad::update();
  Odom::update();
  handleWeb();
  conPoll();
  if (rawUntil && (state != READY || (long)(millis() - rawUntil) >= 0)) rawStop();
  Arm::update();                       // dip-grab sequence (grip close with the arm down)
  unsigned long now = millis();
  // keep the pick on its routine when paths are added, cleared or renamed
  if (state == READY) {
    int j = indexOfKey(selKey);
    if (j < 0) selectAuto(0);                                   // picked slot cleared: Manual drive
    else if (j != autoIndex || strncmp(Auto::name(j), selName, sizeof(selName) - 1) != 0) selectAuto(j);
  }

  switch (state) {
    // -----------------------------------------------------------------------
    case READY:
      Drive::applyParams();            // live direction / PID changes
      if (robotButton(UI::downPressed)) {
        resetInMatch = false;
        selectAuto((autoIndex + 1) % Auto::count());
        UI::beep(2000, 30);
      }
      if (robotButton(UI::upPressed)) {
        startRun(FREEPLAY);
        UI::led(40, 20, 0);
        UI::beep(1000, 60);
        Log.println("FREE PLAY");
        break;
      }
      if (Binds::pressed(Binds::SENSOR_VIEW)) sensorView = !sensorView;
      Net::runServoCmd();               // servo buttons on the website

      if (Gamepad::pressed(BTN_ACTIVATE)) {   // △ one-touch activation
        startSelected();
        break;
      }

      if (!battLow()) lowBeepAt = 0;
      else if (!lowBeepAt || now - lowBeepAt >= 60000) {   // idle only: AUTO never gets here
        lowBeepAt = now | 1;
        UI::beep(1500, 100); delay(170); UI::beep(1000, 100); delay(170); UI::beep(600, 200);
      }

      Pair::allowPairing(true);
      if (screenDue()) {
        if (const char* pc = Pair::codeShown()) {
          UI::show("PAIRING CODE", String("    ") + pc, "type it on the site", Net::name());
        } else if (sensorView) {
          UI::showSensors("READY (sensors)");
        } else {
          String l4 = MatchMode::on() ? String("MATCH  (BT off)")
                    : Net::linked()   ? String(Net::name()) + " *"
                                      : String(Net::name());
          UI::show("READY  " + String(UI::battery(), 2) + "V" + (battLow() ? " LOW!" : ""),
                   resetInMatch ? String("RESET: Manual drive")
                   : Auto::isManual(autoIndex) ? String("Manual drive")
                   : Auto::isNoAuto(autoIndex) ? String("Match, no auto")
                                               : "Auto: " + String(Auto::name(autoIndex)),
                   Gamepad::live() ? "Pad OK  \x1e=start" : Gamepad::connected() ? "Pad off? touch it" : "No pad receiver", l4);
        }
      }
      break;

    // -----------------------------------------------------------------------
    case AUTO: {
      UI::led(0, 0, 60);
      UI::show("AUTO", Auto::name(autoIndex), "O = E-STOP");
      Log.print("AUTO start: ");
      Log.println(Auto::name(autoIndex));

      Net::setRunning("AUTO");
      Auto::Result r = Auto::run(autoIndex, matchStart);
      Net::setRunning(nullptr);

      autoResult = Auto::resultName(r);
      Log.print("AUTO end (");
      Log.print(autoResult);
      Log.print(") at ");
      Log.print((millis() - matchStart) / 1000.0f, 2);
      Log.println(" s");
      UI::led(40, 0, 40);
      UI::beep(r == Auto::DONE ? 1200 : 500, 150);
      state = BUFFER;
      break;
    }

    // -----------------------------------------------------------------------
    case TEST:    // one robot test (tests.h), then back to READY
      UI::led(40, 40, 0);
      UI::show("TEST", Tests::name(testId), "O / STOP = abort");
      Net::setRunning("TEST");
      Tests::run(testId, testA, testB);
      UI::beep(1200, 80);
      enterReady();
      break;

    // -----------------------------------------------------------------------
    case BUFFER:  // robot must stay still until the Scramble Period signal
      Robot::stopAll();
      if (now - matchStart >= MATCH_AUTO_MS) {
        state = TELEOP;
        UI::led(0, 40, 40);
        UI::beep(1800, 120);
        Log.println("TELEOP");
        break;
      }
      if (screenDue()) {
        UI::show("AUTO " + String(autoResult),
                 "Teleop in " + mmss(MATCH_AUTO_MS - (now - matchStart)),
                 "Don't touch joystick");
      }
      break;

    // -----------------------------------------------------------------------
    case TELEOP:
    case FREEPLAY:
      Teleop::step(state == FREEPLAY);  // phone joystick only in free play
      if (ledSlow != (int8_t)Teleop::slow()) {   // LEDs: red = full speed, blue = slow (□)
        ledSlow = Teleop::slow();
        if (ledSlow) UI::led(0, 0, 60); else UI::led(60, 0, 0);
      }

      if (robotButton(UI::downPressed)) { enterReady(); break; }
      if (Binds::pressed(Binds::SENSOR_VIEW)) sensorView = !sensorView;

      if (state == TELEOP) {
        unsigned long t = now - matchStart;
        if (!occupationBeeped && t >= MATCH_OCCUPATION_MS) {
          occupationBeeped = true;          // last 30 s: hanging / zone line
          UI::beep(2200, 200);
        }
        if (t >= MATCH_TOTAL_MS) {          // match over: robot stops, back to the menu
          UI::beep(800, 400);
          Log.println("MATCH END");
          enterReady();
          break;
        }
      }

      if (screenDue()) {
        if (sensorView) {
          UI::showSensors(state == TELEOP ? "TELEOP (sensors)" : "FREE (sensors)");
        } else {
          String head = state == TELEOP
                            ? "TELEOP  " + mmss((long)MATCH_TOTAL_MS - (long)(now - matchStart))
                            : String("FREE PLAY");
          if (battLow()) head += " LOW BATT";
          UI::show(head,
                   Gamepad::connected() ? "Pad OK" : "PAD LOST - stopped",
                   String(Gripper::isClosed() ? "Grip CLOSED" : "") +
                       (Teleop::slow() ? "  SLOW" : ""),
                   "DOWN = back to READY");
        }
      }
      break;
  }

  delay(10);
}
