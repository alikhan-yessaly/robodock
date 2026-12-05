#include "servos.h"
#include "robot.h"
#include "store.h"
#include "config.h"

namespace {
  using namespace Servos;
  const int ADDR = 3712;
  const uint32_t MAGIC = 0x4F565253;     // "SRVO"

  struct Pos { char name[NAME_LEN + 1]; uint8_t angle; };
  struct Cfg {
    char name[NAME_LEN + 1];
    uint8_t role, boot, lo, hi, _pad;
    uint16_t ms;
    Pos pos[POSITIONS];
  };
  struct Saved { uint32_t magic; Cfg s[COUNT]; };
  static_assert(ADDR + sizeof(Saved) <= 4032, "servos overlap the next flash area (store.h)");

  Saved cur;
  // Hold speeds and step lists: their own small record (the servo area is full).
  const int EXTRA_ADDR = 536;
  const uint32_t EXTRA_MAGIC = 0x4C445348;   // "HSDL"
  const uint8_t HOLD_DEFAULT = 60;
  struct Extra { uint32_t magic; uint8_t speed[COUNT]; uint8_t mask[COUNT]; };
  static_assert(EXTRA_ADDR + sizeof(Extra) <= 1024, "servo extras overlap block 1 (store.h)");
  Extra ext;
  uint32_t storedExtraSum = 0;
  void extraDefaults() {
    ext.magic = EXTRA_MAGIC;
    for (int s = 0; s < COUNT; s++) { ext.speed[s] = HOLD_DEFAULT; ext.mask[s] = (1 << POSITIONS) - 1; }
  }
  // Grab: its own record after the extras.
  const int GRAB_ADDR = 548;
  const uint32_t GRAB_MAGIC = 0x42415247;    // "GRAB"
  struct GrabRec { uint32_t magic; GrabCfg g; uint8_t _pad; };
  static_assert(GRAB_ADDR + sizeof(GrabRec) <= 1024, "grab overlaps block 1 (store.h)");
  GrabRec grab;
  uint32_t storedGrabSum = 0;
  uint32_t storedSum = 0;                // checksum of what flash holds (RAM is tight: no copy)
  uint32_t fnv(const void* p, size_t n) {   // FNV-1a
    uint32_t h = 2166136261u;
    const uint8_t* b = (const uint8_t*)p;
    for (size_t i = 0; i < n; i++) h = (h ^ b[i]) * 16777619u;
    return h;
  }
  uint32_t sum(const Saved& v) { return fnv(&v, sizeof v); }
  uint8_t atPos[COUNT];
  uint8_t atAngle[COUNT];
  unsigned ver = 1;

  const char* const ROLE_NAMES[ROLE_COUNT] = { "none", "gripper", "arm" };

  bool ok(int s) { return s >= 0 && s < COUNT; }
  bool okP(int p) { return p >= 0 && p < POSITIONS; }

  // Upper-cases; false if empty, too long or a character outside A-Z 0-9 _.
  // out (NAME_LEN + 1) is zero-filled: it is copied whole into the saved table.
  bool cleanName(const char* in, char* out) {
    memset(out, 0, NAME_LEN + 1);
    int n = strlen(in);
    if (n < 1 || n > NAME_LEN) return false;
    for (int i = 0; i < n; i++) {
      char c = toupper(in[i]);
      if (!((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_')) return false;
      out[i] = c;
    }
    out[n] = 0;
    return true;
  }

  void setDefaultServo(Cfg& c, const char* name, uint8_t role, int moveMs) {
    memset(&c, 0, sizeof c);
    strncpy(c.name, name, NAME_LEN);
    c.role = role; c.lo = 0; c.hi = 180; c.ms = moveMs;
  }
  void setDefaultPos(Cfg& c, int p, const char* name, int angle) {
    strncpy(c.pos[p].name, name, NAME_LEN);
    c.pos[p].angle = angle;
  }

  // Names are cut at NAME_LEN rather than rejected: builds up to beta.8 saved
  // stack bytes after a name typed on the site, and those tables load again.
  bool valid() {
    for (int s = 0; s < COUNT; s++) {
      Cfg& c = cur.s[s];
      if (c.role >= ROLE_COUNT || c.boot >= POSITIONS || c.lo > c.hi || c.hi > 180) return false;
      c.name[NAME_LEN] = 0;
      for (int p = 0; p < POSITIONS; p++) c.pos[p].name[NAME_LEN] = 0;
    }
    return true;
  }
}

void Servos::defaults() {
  extraDefaults();
  memset(&cur, 0, sizeof cur);
  cur.magic = MAGIC;
  for (int s = 0; s < COUNT; s++) { cur.s[s].hi = 180; cur.s[s].ms = 400; }
  Cfg& arm = cur.s[ARM_SERVO_PORT - 1];
  setDefaultServo(arm, "ARM", R_ARM, ARM_MOVE_MS);
  setDefaultPos(arm, 0, "UP", ARM_UP_ANGLE);
  setDefaultPos(arm, 1, "DOWN", ARM_DOWN_ANGLE);
  setDefaultPos(arm, 2, "DIP", ARM_DIP_ANGLE);
  setDefaultPos(arm, 3, "ASCEND", ARM_ASCEND_ANGLE);
  Cfg& grip = cur.s[GRIPPER_SERVO_PORT - 1];
  setDefaultServo(grip, "GRIPPER", R_GRIPPER, GRIPPER_MOVE_MS);
  setDefaultPos(grip, 0, "OPEN", GRIPPER_OPEN_ANGLE);
  setDefaultPos(grip, 1, "CLOSED", GRIPPER_CLOSE_ANGLE);
  memset(&grab, 0, sizeof grab);
  grab.magic = GRAB_MAGIC;
  grab.g = { (uint8_t)(GRIPPER_SERVO_PORT - 1), 1, 0, (uint8_t)(ARM_SERVO_PORT - 1), 2, 1, 1 };
  ver++;
}

namespace {
  bool grabOk(const GrabCfg& g) {
    auto sv = [](uint8_t s) { return s == NONE || s < COUNT; };
    auto ps = [](uint8_t p) { return p == NONE || p < POSITIONS; };
    return sv(g.gs) && sv(g.as) && ps(g.close) && ps(g.open) && ps(g.dip) && ps(g.down) && g.only <= 1;
  }
  // Saved before Grab had its own setting: take it from the roles and names.
  void grabFromRoles() {
    memset(&grab, 0, sizeof grab);
    grab.magic = GRAB_MAGIC;
    auto pos = [](int s, const char* n) -> uint8_t { int p = s >= 0 ? findPos(s, n) : -1; return p < 0 ? NONE : p; };
    int gs = findRole(R_GRIPPER), as = findRole(R_ARM);
    grab.g = { (uint8_t)(gs < 0 ? NONE : gs), pos(gs, "CLOSED"), pos(gs, "OPEN"),
               (uint8_t)(as < 0 ? NONE : as), pos(as, "DIP"), pos(as, "DOWN"), 1 };
  }
}

void Servos::load() {
  Store::get(ADDR, cur);
  if (cur.magic != MAGIC || !valid()) {
    defaults();
    storedSum = ~sum(cur);                 // defaults: not saved yet
  } else {
    storedSum = sum(cur);
  }
  Store::get(GRAB_ADDR, grab);
  if (grab.magic != GRAB_MAGIC || !grabOk(grab.g)) grabFromRoles();   // same behaviour as before: counts as saved
  storedGrabSum = fnv(&grab, sizeof grab);
  Store::get(EXTRA_ADDR, ext);
  bool extOk = ext.magic == EXTRA_MAGIC;
  for (int s = 0; s < COUNT && extOk; s++) if (!ext.speed[s] || ext.mask[s] >= (1 << POSITIONS)) extOk = false;
  if (extOk) storedExtraSum = fnv(&ext, sizeof ext);
  else { extraDefaults(); storedExtraSum = ~fnv(&ext, sizeof ext); }
  for (int s = 0; s < COUNT; s++) {
    atPos[s] = NONE; atAngle[s] = 90;
    if (used(s)) go(s, cur.s[s].boot);
  }
}

bool Servos::save() {
  if (!Store::put(ADDR, cur) || !Store::put(EXTRA_ADDR, ext) || !Store::put(GRAB_ADDR, grab)) return false;
  storedSum = sum(cur);
  storedGrabSum = fnv(&grab, sizeof grab);
  storedExtraSum = fnv(&ext, sizeof ext);
  return true;
}
bool Servos::saved() { return sum(cur) == storedSum && fnv(&ext, sizeof ext) == storedExtraSum && fnv(&grab, sizeof grab) == storedGrabSum; }

const Servos::GrabCfg& Servos::grabCfg() { return grab.g; }
bool Servos::setGrab(int gs, int close, int open, int as, int dip, int down, int only) {
  GrabCfg g = grab.g;
  auto put = [](uint8_t& f, int v) { if (v >= 0) f = v > 255 ? 254 : v; };   // 254: out of range below
  put(g.gs, gs); put(g.close, close); put(g.open, open); put(g.as, as); put(g.dip, dip); put(g.down, down); put(g.only, only);
  if (!grabOk(g)) return false;
  grab.g = g;
  ver++;
  return true;
}

int Servos::holdSpeed(int s) { return ok(s) ? ext.speed[s] : HOLD_DEFAULT; }
uint8_t Servos::stepMask(int s) { return ok(s) ? ext.mask[s] : 0; }
bool Servos::setHold(int s, int speed, int mask) {
  if (!ok(s) || speed == 0 || speed > 255 || mask >= (1 << POSITIONS)) return false;
  if (speed > 0) ext.speed[s] = speed;
  if (mask >= 0) ext.mask[s] = mask;
  ver++;
  return true;
}
uint8_t Servos::stepFrom(int s, bool up) {
  if (!used(s)) return NONE;
  const Cfg& c = cur.s[s];
  int from = atAngle[s], best = NONE, bestA = 0;
  for (int p = 0; p < POSITIONS; p++) {
    if (!c.pos[p].name[0] || !(ext.mask[s] & (1 << p))) continue;
    int a = constrain(c.pos[p].angle, c.lo, c.hi);
    if (up ? a <= from : a >= from) continue;
    if (best == NONE || (up ? a < bestA : a > bestA)) { best = p; bestA = a; }
  }
  return best;
}
unsigned Servos::version() { return ver; }

bool Servos::used(int s) { return ok(s) && cur.s[s].name[0]; }
const char* Servos::name(int s) { return ok(s) ? cur.s[s].name : ""; }
uint8_t Servos::role(int s) { return ok(s) ? cur.s[s].role : R_NONE; }
uint8_t Servos::boot(int s) { return ok(s) ? cur.s[s].boot : 0; }
int Servos::lo(int s) { return ok(s) ? cur.s[s].lo : 0; }
int Servos::hi(int s) { return ok(s) ? cur.s[s].hi : 180; }
int Servos::moveMs(int s) { return ok(s) ? cur.s[s].ms : 0; }
const char* Servos::posName(int s, int p) { return ok(s) && okP(p) ? cur.s[s].pos[p].name : ""; }
int Servos::posAngle(int s, int p) { return ok(s) && okP(p) ? cur.s[s].pos[p].angle : 0; }
bool Servos::posUsed(int s, int p) { return ok(s) && okP(p) && cur.s[s].pos[p].name[0]; }
const char* Servos::roleName(int r) { return r >= 0 && r < ROLE_COUNT ? ROLE_NAMES[r] : ""; }

bool Servos::setName(int s, const char* n) {
  if (!ok(s)) return false;
  char c[NAME_LEN + 1];
  if (!*n) {                               // empty: servo not used
    memset(cur.s[s].name, 0, sizeof cur.s[s].name);
    cur.s[s].role = R_NONE;
    atPos[s] = NONE;
  } else {
    if (!cleanName(n, c)) return false;
    for (int o = 0; o < COUNT; o++) if (o != s && !strcmp(cur.s[o].name, c)) return false;
    bool wasUsed = used(s);
    memcpy(cur.s[s].name, c, sizeof c);
    if (!wasUsed && posUsed(s, cur.s[s].boot)) go(s, cur.s[s].boot);
  }
  ver++;
  return true;
}

bool Servos::setRole(int s, int r) {
  if (!ok(s) || r < 0 || r >= ROLE_COUNT) return false;
  if (r != R_NONE) for (int o = 0; o < COUNT; o++) if (cur.s[o].role == r) cur.s[o].role = R_NONE;
  cur.s[s].role = r;
  ver++;
  return true;
}

bool Servos::setBoot(int s, int p) {
  if (!ok(s) || !okP(p)) return false;
  cur.s[s].boot = p;
  ver++;
  return true;
}

bool Servos::setLimits(int s, int l, int h) {
  if (!ok(s) || l < 0 || h > 180 || l > h) return false;
  cur.s[s].lo = l; cur.s[s].hi = h;
  ver++;
  if (used(s) && (atAngle[s] < l || atAngle[s] > h)) {   // now out of range: pull it in
    uint8_t p = atPos[s];
    goAngle(s, atAngle[s]);
    atPos[s] = p;
  }
  return true;
}

bool Servos::setMoveMs(int s, int ms) {
  if (!ok(s) || ms < 0 || ms > 3000) return false;
  cur.s[s].ms = ms;
  ver++;
  return true;
}

bool Servos::setPos(int s, int p, const char* n, int a) {
  if (!ok(s) || !okP(p) || a < 0 || a > 180) return false;
  Pos& q = cur.s[s].pos[p];
  if (n) {
    char c[NAME_LEN + 1];
    if (!cleanName(n, c)) return false;
    for (int o = 0; o < POSITIONS; o++) if (o != p && !strcmp(cur.s[s].pos[o].name, c)) return false;
    memcpy(q.name, c, sizeof c);
  } else if (!q.name[0]) {
    return false;                          // an angle for an empty slot: name it first
  }
  q.angle = a;
  ver++;
  if (atPos[s] == p) go(s, p);             // tuning the position it is at: move there now
  return true;
}

bool Servos::clearPos(int s, int p) {
  if (!ok(s) || !okP(p)) return false;
  memset(&cur.s[s].pos[p], 0, sizeof(Pos));
  if (atPos[s] == p) atPos[s] = NONE;
  ver++;
  return true;
}

void Servos::go(int s, int p, bool wait) {
  if (!used(s) || !posUsed(s, p)) return;
  goAngle(s, cur.s[s].pos[p].angle, wait);
  atPos[s] = p;
}

void Servos::goAngle(int s, int a, bool wait) {
  if (!used(s)) return;
  a = constrain(a, cur.s[s].lo, cur.s[s].hi);
  Robot::servo(s + 1, a);
  atPos[s] = NONE;
  atAngle[s] = a;
  if (wait) {
    for (unsigned long t0 = millis(); millis() - t0 < cur.s[s].ms;) { Watchdog::kick(); delay(5); }
  }
}

uint8_t Servos::at(int s) { return ok(s) ? atPos[s] : NONE; }
int Servos::angle(int s) { return ok(s) ? atAngle[s] : 0; }

int Servos::findRole(uint8_t r) {
  for (int s = 0; s < COUNT; s++) if (used(s) && cur.s[s].role == r) return s;
  return -1;
}

int Servos::findPos(int s, const char* n) {
  if (!ok(s) || !*n) return -1;
  for (int p = 0; p < POSITIONS; p++) if (!strcmp(cur.s[s].pos[p].name, n)) return p;
  return -1;
}

bool Servos::isAt(int s, const char* n) {
  int p = findPos(s, n);
  return p >= 0 && atPos[s] == p;
}
