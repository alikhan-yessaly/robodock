#include "slots.h"
#include "store.h"
#include "log.h"

namespace {
  const int ADDR = 1024;
  const uint16_t MAGIC = 0x5351;         // "QS": servo steps (protocol 2)
  struct Header { uint16_t magic; uint8_t n; uint8_t pad; uint32_t crc; char name[Slots::NAME_LEN + 1]; };
  const int SLOT_BYTES = sizeof(Header) + Slots::MAX_STEPS * Slots::STEP_BYTES;   // 24 + 280

  char names[Slots::SLOTS][Slots::NAME_LEN + 1];
  uint8_t counts[Slots::SLOTS];

  int base(int slot) { return ADDR + slot * SLOT_BYTES; }
  int stepAddr(int slot, int k) { return base(slot) + sizeof(Header) + k * Slots::STEP_BYTES; }
  bool okSlot(int s) { return s >= 0 && s < Slots::SLOTS; }

  uint32_t crc32(uint32_t c, uint8_t b) {
    c ^= b;
    for (int i = 0; i < 8; i++) c = (c >> 1) ^ (0xEDB88320UL & (0UL - (c & 1)));
    return c;
  }
  int hexVal(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  }
  void markEmpty(int slot) {
    Header h; Store::get(base(slot), h);
    if (h.magic != 0) { h.magic = 0; Store::put(base(slot), h); }
    names[slot][0] = 0; counts[slot] = 0;
  }
}

// Names are English only: the OLED font has printable ASCII, so anything else
// (a UTF-8 byte of a Cyrillic letter, say) is shown and kept as '_'.
static void asciiName(char* n) { for (; *n; n++) if (*n < 0x20 || *n > 0x7E) *n = '_'; }

void Slots::load() {
  for (int s = 0; s < SLOTS; s++) {
    Header h; Store::get(base(s), h);
    bool ok = h.magic == MAGIC && h.n > 0 && h.n <= MAX_STEPS;
    counts[s] = ok ? h.n : 0;
    h.name[NAME_LEN] = 0;
    strcpy(names[s], ok ? h.name : "");
    asciiName(names[s]);
  }
}

int Slots::used() { int u = 0; for (int s = 0; s < SLOTS; s++) if (counts[s]) u++; return u; }
int Slots::slotOf(int k) {
  for (int s = 0; s < SLOTS; s++) if (counts[s] && k-- == 0) return s;
  return -1;
}
const char* Slots::name(int slot) { return okSlot(slot) ? names[slot] : ""; }
int Slots::steps(int slot) { return okSlot(slot) ? counts[slot] : 0; }

bool Slots::write(int slot, int at, const char* hex) {
  int len = strlen(hex);
  if (!okSlot(slot) || at < 0 || len == 0 || len % (2 * STEP_BYTES)) return false;
  int k = len / (2 * STEP_BYTES);
  if (at + k > MAX_STEPS) return false;
  uint8_t bytes[20 * Slots::STEP_BYTES];  // one request: at most 20 steps
  if (len / 2 > (int)sizeof bytes) return false;
  for (int i = 0; i < len / 2; i++) {
    int hi = hexVal(hex[2 * i]), lo = hexVal(hex[2 * i + 1]);
    if (hi < 0 || lo < 0) return false;
    bytes[i] = hi << 4 | lo;
  }
  markEmpty(slot);                        // not runnable until commit checks it
  return Store::write(stepAddr(slot, at), bytes, len / 2);
}

int Slots::commit(int slot, int n, uint32_t crc, const char* nm) {
  if (!okSlot(slot) || n <= 0 || n > MAX_STEPS) return -1;
  uint32_t c = 0xFFFFFFFFUL;
  uint8_t b[Slots::STEP_BYTES];
  for (int k = 0; k < n; k++) {
    Slots::rawStep(slot, k, b);
    for (int i = 0; i < STEP_BYTES; i++) c = crc32(c, b[i]);
  }
  c ^= 0xFFFFFFFFUL;
  if (c != crc) { markEmpty(slot); return -2; }
  Header h;
  memset(&h, 0, sizeof h);
  h.magic = MAGIC; h.n = n; h.crc = crc;
  strncpy(h.name, nm && *nm ? nm : "Path", NAME_LEN);
  asciiName(h.name);
  Store::put(base(slot), h);
  strcpy(names[slot], h.name);
  counts[slot] = n;
  Log.print("slot "); Log.print(slot); Log.print(" saved: "); Log.println(h.name);
  return 0;
}

void Slots::clear(int slot) { if (okSlot(slot)) markEmpty(slot); }

void Slots::rawStep(int slot, int k, uint8_t out[STEP_BYTES]) {
  Store::read(stepAddr(slot, k), out, STEP_BYTES);
}

int Slots::read(int slot, Auto::PathStep* out) {
  int n = steps(slot);
  for (int k = 0; k < n; k++) {
    uint8_t b[STEP_BYTES];
    rawStep(slot, k, b);
    out[k].op = b[0];
    out[k].flags = b[1];
    out[k].a = (int16_t)(b[2] | b[3] << 8);
    out[k].b = (int16_t)(b[4] | b[5] << 8);
    out[k].speed = (int8_t)b[6];
    if (out[k].op >= Auto::S_OP_COUNT) return 0;   // unknown op (newer site?): don't run it
  }
  return n;
}
