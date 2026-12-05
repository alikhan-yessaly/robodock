#include "binds.h"
#include "robot.h"
#include "store.h"
#include "config.h"
#include "teleop.h"

namespace {
  const int ADDR = 3456;
  const uint32_t MAGIC = 0x4642474D;     // "MGBF": 12-step named macros
  const uint32_t OLD_MAGIC = 0x4542474D; // "MGBE": 8 steps, no names (up to beta.8)
  const int STEP = 3;                    // op, arg lo, arg hi
  const int BIND = 4;                    // action, servo, position, second position
  const int OLD_STEPS = 8;
  struct Saved {
    uint32_t magic;
    uint8_t map[Binds::BUTTONS][BIND];
    uint8_t mac[Binds::MACROS][Binds::MACRO_STEPS * STEP];
    char name[Binds::MACROS][Binds::NAME_LEN + 1];
  };
  struct OldSaved {
    uint32_t magic;
    uint8_t map[Binds::BUTTONS][BIND];
    uint8_t mac[Binds::MACROS][OLD_STEPS * STEP];
  };
  Saved cur;

  // The example macros (servos.cpp factory positions: arm 1 DOWN, 2 DIP;
  // gripper 0 OPEN, 1 CLOSED). GRAB = the dip-grab (Arm::gripClose).
  void putStep(uint8_t* m, int k, uint8_t op, uint8_t lo, uint8_t hi) { m[k * STEP] = op; m[k * STEP + 1] = lo; m[k * STEP + 2] = hi; }
  void exampleGrab(int i) {
    const uint8_t arm = ARM_SERVO_PORT - 1, grip = GRIPPER_SERVO_PORT - 1;
    uint8_t* m = cur.mac[i];
    memset(m, 0, sizeof cur.mac[i]);
    putStep(m, 0, Binds::M_SKIP, arm, 1 | 5 << 4);   // arm not at DOWN: skip to the plain close
    putStep(m, 1, Binds::M_SERVO, arm, 2);           // DIP
    putStep(m, 2, Binds::M_WAIT, GRAB_DIP_MS & 255, GRAB_DIP_MS >> 8);
    putStep(m, 3, Binds::M_SERVO, grip, 1);          // CLOSED
    putStep(m, 4, Binds::M_WAIT, GRAB_CLOSE_MS & 255, GRAB_CLOSE_MS >> 8);
    putStep(m, 5, Binds::M_SERVO, arm, 1);           // back to DOWN
    putStep(m, 6, Binds::M_SERVO, grip, 1);          // CLOSED (already, after a dip)
    strcpy(cur.name[i], "GRAB");
  }
  void exampleRelease(int i) {
    uint8_t* m = cur.mac[i];
    memset(m, 0, sizeof cur.mac[i]);
    putStep(m, 0, Binds::M_SERVO, GRIPPER_SERVO_PORT - 1, 0);   // OPEN
    strcpy(cur.name[i], "RELEASE");
  }

  // SERVO_BTN: which are down, since when (ms, low 16 bits), which became holds;
  // the angle a hold is moving each servo to (fractions kept).
  uint16_t btnDown = 0, btnHold = 0;
  uint16_t downMs[Binds::BUTTONS];
  float jog[Servos::COUNT];
  unsigned long jogMs = 0;

  // Running macro.
  int runI = -1, runK = 0;
  unsigned long waitUntil = 0;
  unsigned long lastUpdate = 0;          // update() is only called while driving

  const char* const BUTTON_NAMES[Binds::BUTTONS] = {
    "select", "l3", "r3", "start", "up", "right", "down", "left",
    "l2", "r2", "l1", "r1", "triangle", "circle", "cross", "square"
  };
  const char* const ACTION_NAMES[Binds::ACTION_COUNT] = {
    "none", "servo_go", "servo_toggle", "grab", "slow", "sensor_view",
    "macro1", "macro2", "macro3", "macro4", "servo_btn"
  };
  const char* const OP_NAMES[Binds::OP_COUNT] = { "end", "servo", "grab", "wait", "beep", "skip" };
  static_assert(ADDR + sizeof(Saved) <= 3712, "bindings overlap the servos (store.h)");

  int hexVal(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  }
  bool validMap() {
    for (int b = 0; b < Binds::BUTTONS; b++)
      if (cur.map[b][0] >= Binds::ACTION_COUNT || (Binds::fixed(b) && cur.map[b][0])) return false;
    for (int m = 0; m < Binds::MACROS; m++)
      for (int k = 0; k < Binds::MACRO_STEPS; k++)
        if (cur.mac[m][k * STEP] >= Binds::OP_COUNT) return false;
    for (int m = 0; m < Binds::MACROS; m++) cur.name[m][Binds::NAME_LEN] = 0;
    return true;
  }
  bool cleanName(const char* in, char* out) {   // A-Z 0-9 _, upper-cased; out zero-filled
    memset(out, 0, Binds::NAME_LEN + 1);
    int n = strlen(in);
    if (n > Binds::NAME_LEN) return false;
    for (int i = 0; i < n; i++) {
      char c = toupper(in[i]);
      if (!((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_')) return false;
      out[i] = c;
    }
    return true;
  }
  // Bindings saved by beta.8 and earlier: keep them. Buttons on the built-in
  // GRAB get the GRAB macro instead (in the first empty macro), like a new robot.
  bool loadOld() {
    OldSaved o;
    Store::get(ADDR, o);
    if (o.magic != OLD_MAGIC) return false;
    memset(&cur, 0, sizeof cur);
    cur.magic = MAGIC;
    memcpy(cur.map, o.map, sizeof cur.map);
    for (int m = 0; m < Binds::MACROS; m++) memcpy(cur.mac[m], o.mac[m], sizeof o.mac[m]);
    int g = -1;
    for (int m = 0; m < Binds::MACROS && g < 0; m++) if (cur.mac[m][0] == Binds::M_END) g = m;
    if (g >= 0) {
      bool used = false;
      for (int b = 0; b < Binds::BUTTONS; b++)
        if (cur.map[b][0] == Binds::GRAB) { cur.map[b][0] = Binds::MACRO1 + g; used = true; }
      if (used) exampleGrab(g);
    }
    return true;
  }
}

void Binds::defaults() {
  memset(&cur, 0, sizeof cur);
  cur.magic = MAGIC;
  // Factory servos (servos.cpp): arm 0 UP, 1 DOWN, 3 ASCEND; gripper 0 OPEN.
  const uint8_t arm = ARM_SERVO_PORT - 1, grip = GRIPPER_SERVO_PORT - 1;
  exampleGrab(0);
  exampleRelease(1);
  // Servo buttons: tap steps / acts, hold moves. Directions from the factory angles.
  const uint8_t armUp = ARM_UP_ANGLE > ARM_DOWN_ANGLE ? BTN_UP : 0;
  const uint8_t gripClose = GRIPPER_CLOSE_ANGLE > GRIPPER_OPEN_ANGLE ? BTN_UP : 0;
  bind(10, SERVO_BTN, arm, 0, armUp | BTN_HOLD | TAP_STEP << TAP_SHIFT);              // L1: arm step up
  bind(8,  SERVO_BTN, arm, 0, (armUp ^ BTN_UP) | BTN_HOLD | TAP_STEP << TAP_SHIFT);   // L2: arm step down
  bind(11, SERVO_BTN, grip, 0, gripClose | BTN_HOLD | TAP_MACRO << TAP_SHIFT);        // R1: GRAB, hold closes
  bind(9,  SERVO_BTN, grip, 0, (gripClose ^ BTN_UP) | BTN_HOLD | TAP_POS << TAP_SHIFT); // R2: OPEN, hold opens
  bind(6,  SERVO_GO, arm, 3);            // d-pad down: arm ASCEND (hang on the rails)
  bind(15, SLOW);                        // square
  bind(0,  SENSOR_VIEW);                 // select
  cancelMacro();
}

namespace {
  uint32_t storedSum = 0;                // checksum of what flash holds
  uint32_t fnv(const void* p, size_t n) {
    uint32_t h = 2166136261u;
    const uint8_t* q = (const uint8_t*)p;
    for (size_t i = 0; i < n; i++) h = (h ^ q[i]) * 16777619u;
    return h;
  }
}
void Binds::load() {
  Store::get(ADDR, cur);
  if (cur.magic == MAGIC && validMap()) { storedSum = fnv(&cur, sizeof cur); return; }
  if (!loadOld() || !validMap()) defaults();
  storedSum = ~fnv(&cur, sizeof cur);    // not saved in this layout yet
}
bool Binds::save() {
  if (!Store::put(ADDR, cur)) return false;
  storedSum = fnv(&cur, sizeof cur);
  return true;
}
bool Binds::saved() { return fnv(&cur, sizeof cur) == storedSum; }

bool Binds::fixed(int b) { return b == FIXED_ACTIVATE || b == FIXED_ESTOP; }
uint8_t Binds::action(int b) { return b >= 0 && b < BUTTONS ? cur.map[b][0] : NONE; }
uint8_t Binds::arg(int b, int k) { return b >= 0 && b < BUTTONS && k >= 0 && k < BIND - 1 ? cur.map[b][k + 1] : 0; }

bool Binds::bind(int b, uint8_t a, uint8_t s, uint8_t p, uint8_t q) {
  if (b < 0 || b >= BUTTONS || a >= ACTION_COUNT || fixed(b)) return false;
  if ((a == SERVO_GO || a == SERVO_TOGGLE) &&
      (s >= Servos::COUNT || p >= Servos::POSITIONS || q >= Servos::POSITIONS)) return false;
  if (a == SERVO_BTN) {
    uint8_t tap = q >> TAP_SHIFT & 3;
    if (s >= Servos::COUNT || q >= 16 || (tap == TAP_POS && p >= Servos::POSITIONS) || (tap == TAP_MACRO && p >= MACROS)) return false;
  }
  cur.map[b][0] = a; cur.map[b][1] = s; cur.map[b][2] = p; cur.map[b][3] = q;
  return true;
}

bool Binds::setMacro(int i, const char* hex) {
  if (i < 0 || i >= MACROS) return false;
  int len = strlen(hex);
  if (len % (2 * STEP) || len / (2 * STEP) > MACRO_STEPS) return false;
  uint8_t m[MACRO_STEPS * STEP] = {0};
  for (int j = 0; j < len / 2; j++) {
    int hi = hexVal(hex[2 * j]), lo = hexVal(hex[2 * j + 1]);
    if (hi < 0 || lo < 0) return false;
    m[j] = hi << 4 | lo;
  }
  for (int k = 0; k < MACRO_STEPS; k++) if (m[k * STEP] >= OP_COUNT) return false;
  if (runI == i) cancelMacro();
  memcpy(cur.mac[i], m, sizeof m);
  if (!len) memset(cur.name[i], 0, sizeof cur.name[i]);
  return true;
}

bool Binds::setName(int i, const char* n) {
  char c[NAME_LEN + 1];
  if (i < 0 || i >= MACROS || !cleanName(n, c)) return false;
  memcpy(cur.name[i], c, sizeof c);
  return true;
}
const char* Binds::macroName(int i) { return i >= 0 && i < MACROS ? cur.name[i] : ""; }
uint8_t Binds::step(int i, int k, uint8_t& lo, uint8_t& hi) {
  lo = hi = 0;
  if (i < 0 || i >= MACROS || k < 0 || k >= MACRO_STEPS) return M_END;
  const uint8_t* s = &cur.mac[i][k * STEP];
  lo = s[1]; hi = s[2];
  return s[0];
}

void Binds::macroHex(int i, char* out) {
  *out = 0;
  if (i < 0 || i >= MACROS) return;
  for (int k = 0; k < MACRO_STEPS && cur.mac[i][k * STEP] != M_END; k++)
    for (int j = 0; j < STEP; j++) { sprintf(out, "%02x", cur.mac[i][k * STEP + j]); out += 2; }
}

bool Binds::pressed(Action a) {
  for (int b = 0; b < BUTTONS; b++) if (cur.map[b][0] == a && Gamepad::pressed(1u << b)) return true;
  return false;
}

// SERVO_BTN tap: on release, so a hold never jumps first.
static void servoTap(const uint8_t* m) {
  uint8_t s = m[1], tap = m[3] >> Binds::TAP_SHIFT & 3;
  if (tap == Binds::TAP_MACRO) {
    if (Binds::macroRunning() == m[2]) Binds::cancelMacro();   // tap again: stop it
    else Binds::runMacro(m[2]);
    return;
  }
  uint8_t p = tap == Binds::TAP_STEP ? Servos::stepFrom(s, m[3] & Binds::BTN_UP) : tap == Binds::TAP_POS ? m[2] : Servos::NONE;
  if (p == Servos::NONE) return;
  Arm::cancelGrab();
  Servos::go(s, p);
}

void Binds::servoButtons() {
  unsigned long now = millis();
  if (!jogMs || now - jogMs > 300) btnDown = btnHold = 0;   // teleop just (re)started: no stale presses
  float dt = jogMs ? (now - jogMs) / 1000.0f : 0;
  if (dt > 0.2f) dt = 0.2f;                // a slow loop must not jump the servo
  jogMs = now;
  for (int b = 0; b < BUTTONS; b++) {
    const uint8_t* m = cur.map[b];
    const uint16_t bit = 1u << b;
    if (m[0] == SERVO_BTN) {
      bool held = Gamepad::held(bit);
      uint8_t s = m[1];
      if (held && !(btnDown & bit)) { btnDown |= bit; btnHold &= ~bit; downMs[b] = (uint16_t)now; }
      else if (held) {
        if ((m[3] & BTN_HOLD) && !(btnHold & bit) && (uint16_t)((uint16_t)now - downMs[b]) >= HOLD_MS) {
          btnHold |= bit;                  // a hold: move from where the servo is
          jog[s] = Servos::angle(s);
          Arm::cancelGrab();
          cancelMacro();
        }
        if (btnHold & bit) {
          float v = Servos::holdSpeed(s) * (Teleop::slow() ? 0.5f : 1.0f) * dt;
          jog[s] = constrain(jog[s] + ((m[3] & BTN_UP) ? v : -v), (float)Servos::lo(s), (float)Servos::hi(s));
          int a = lroundf(jog[s]);
          if (a != Servos::angle(s)) Servos::goAngle(s, a);
        }
      } else if (btnDown & bit) {
        btnDown &= ~bit;
        if (!(btnHold & bit)) servoTap(m);
        btnHold &= ~bit;
      }
      continue;
    }
    if ((m[0] != SERVO_GO && m[0] != SERVO_TOGGLE && m[0] != GRAB) || !Gamepad::pressed(bit)) continue;
    if (m[0] == GRAB) { Arm::gripClose(); continue; }
    Arm::cancelGrab();
    uint8_t p = m[2];
    if (m[0] == SERVO_TOGGLE && Servos::at(m[1]) == p) p = m[3];
    Servos::go(m[1], p);
  }
}

bool Binds::runMacro(int i) {
  if (i < 0 || i >= MACROS || cur.mac[i][0] == M_END) return false;
  if (!lastUpdate || millis() - lastUpdate > 300) return false;   // not driving: don't queue it
  runI = i; runK = 0; waitUntil = 0;
  return true;
}
void Binds::cancelMacro() { runI = -1; }
int Binds::macroRunning() { return runI; }

void Binds::update() {
  lastUpdate = millis();
  if (lastUpdate == 0) lastUpdate = 1;
  if (runI < 0) return;
  if (waitUntil && (long)(millis() - waitUntil) < 0) return;
  waitUntil = 0;
  while (runK < MACRO_STEPS) {           // instant steps run in one go, a wait ends the loop
    const uint8_t* s = &cur.mac[runI][runK * STEP];
    uint16_t arg = s[1] | s[2] << 8;
    runK++;
    switch (s[0]) {
      case M_END:      runI = -1; return;
      case M_SERVO:    Arm::cancelGrab(); Servos::go(s[1], s[2]); break;
      case M_GRAB:     Arm::gripClose(); break;
      case M_BEEP:     UI::beep(1000, constrain(arg, 20, 1000)); break;
      case M_WAIT:     waitUntil = millis() + constrain(arg, 1, 10000); if (!waitUntil) waitUntil = 1; return;
      case M_SKIP:     if (Servos::at(s[1]) != (s[2] & 15)) runK += s[2] >> 4; break;
    }
  }
  runI = -1;
}

const char* Binds::buttonName(int b) { return b >= 0 && b < BUTTONS ? BUTTON_NAMES[b] : ""; }
const char* Binds::actionName(int a) { return a >= 0 && a < ACTION_COUNT ? ACTION_NAMES[a] : ""; }
const char* Binds::opName(int op) { return op >= 0 && op < OP_COUNT ? OP_NAMES[op] : ""; }
