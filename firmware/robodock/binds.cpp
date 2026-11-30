#include "binds.h"
#include "robot.h"
#include "store.h"

namespace {
  const int ADDR = 3456;
  const uint32_t MAGIC = 0x4442474D;     // "MGBD"
  const int STEP = 3;                    // op, arg lo, arg hi
  struct Saved {
    uint32_t magic;
    uint8_t map[Binds::BUTTONS];
    uint8_t mac[Binds::MACROS][Binds::MACRO_STEPS * STEP];
  };
  Saved cur;

  // Running macro.
  int runI = -1, runK = 0;
  unsigned long waitUntil = 0;
  unsigned long lastUpdate = 0;          // update() is only called while driving

  const char* const BUTTON_NAMES[Binds::BUTTONS] = {
    "select", "l3", "r3", "start", "up", "right", "down", "left",
    "l2", "r2", "l1", "r1", "triangle", "circle", "cross", "square"
  };
  const char* const ACTION_NAMES[Binds::ACTION_COUNT] = {
    "none", "grip_open", "grip_close", "arm_up", "arm_down", "ascend", "grab", "slow",
    "sensor_view", "macro1", "macro2", "macro3", "macro4"
  };
  const char* const OP_NAMES[Binds::OP_COUNT] = {
    "end", "open", "close", "arm_up", "arm_down", "ascend", "grab", "wait", "beep"
  };

  int hexVal(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  }
  bool validMap() {
    for (int b = 0; b < Binds::BUTTONS; b++)
      if (cur.map[b] >= Binds::ACTION_COUNT || (Binds::fixed(b) && cur.map[b])) return false;
    for (int m = 0; m < Binds::MACROS; m++)
      for (int k = 0; k < Binds::MACRO_STEPS; k++)
        if (cur.mac[m][k * STEP] >= Binds::OP_COUNT) return false;
    return true;
  }
}

void Binds::defaults() {
  memset(&cur, 0, sizeof cur);
  cur.magic = MAGIC;
  cur.map[10] = ARM_UP;                  // L1
  cur.map[8]  = ARM_DOWN;                // L2
  cur.map[11] = GRIP_CLOSE;              // R1 (arm down: dip-grab)
  cur.map[9]  = GRIP_OPEN;               // R2
  cur.map[6]  = ASCEND;                  // d-pad down: hang on the rails
  cur.map[15] = SLOW;                    // square
  cur.map[0]  = SENSOR_VIEW;             // select
  cancelMacro();
}

void Binds::load() {
  Store::get(ADDR, cur);
  if (cur.magic != MAGIC || !validMap()) defaults();
}
bool Binds::save() { return Store::put(ADDR, cur); }

bool Binds::fixed(int b) { return b == FIXED_ACTIVATE || b == FIXED_ESTOP; }
uint8_t Binds::action(int b) { return b >= 0 && b < BUTTONS ? cur.map[b] : NONE; }

bool Binds::bind(int b, uint8_t a) {
  if (b < 0 || b >= BUTTONS || a >= ACTION_COUNT || fixed(b)) return false;
  cur.map[b] = a;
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
  return true;
}

void Binds::macroHex(int i, char* out) {
  *out = 0;
  if (i < 0 || i >= MACROS) return;
  for (int k = 0; k < MACRO_STEPS && cur.mac[i][k * STEP] != M_END; k++)
    for (int j = 0; j < STEP; j++) { sprintf(out, "%02x", cur.mac[i][k * STEP + j]); out += 2; }
}

bool Binds::held(Action a) {
  for (int b = 0; b < BUTTONS; b++) if (cur.map[b] == a && Gamepad::held(1u << b)) return true;
  return false;
}
bool Binds::pressed(Action a) {
  for (int b = 0; b < BUTTONS; b++) if (cur.map[b] == a && Gamepad::pressed(1u << b)) return true;
  return false;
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
      case M_OPEN:     Gripper::open(false); break;
      case M_CLOSE:    Gripper::close(false); break;
      case M_ARM_UP:   Arm::up(false); break;
      case M_ARM_DOWN: Arm::down(false); break;
      case M_ASCEND:   Arm::ascend(); break;
      case M_GRAB:     Arm::gripClose(); break;
      case M_BEEP:     UI::beep(1000, constrain(arg, 20, 1000)); break;
      case M_WAIT:     waitUntil = millis() + constrain(arg, 1, 10000); if (!waitUntil) waitUntil = 1; return;
    }
  }
  runI = -1;
}

const char* Binds::buttonName(int b) { return b >= 0 && b < BUTTONS ? BUTTON_NAMES[b] : ""; }
const char* Binds::actionName(int a) { return a >= 0 && a < ACTION_COUNT ? ACTION_NAMES[a] : ""; }
const char* Binds::opName(int op) { return op >= 0 && op < OP_COUNT ? OP_NAMES[op] : ""; }
