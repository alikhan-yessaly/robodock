#include "matchmode.h"
#include "store.h"

namespace {
  const int ADDR = 428;
  const uint32_t ON_MAGIC = 0x4D474F4E;   // "MGON"; anything else (blank EEPROM too) = off
  bool active = false;

  bool readSaved() { uint32_t v; Store::get(ADDR, v); return v == ON_MAGIC; }
}

MatchMode::Boot MatchMode::atBoot(bool upHeld, bool downHeld) {
  Boot b = KEPT;
  if (upHeld && !downHeld)      { save(true);  b = TURNED_ON; }
  else if (downHeld && !upHeld) { save(false); b = TURNED_OFF; }
  else if (upHeld && downHeld)  b = BOTH_HELD;
  active = readSaved();
  return b;
}

bool MatchMode::on() { return active; }
bool MatchMode::saved() { return readSaved(); }

void MatchMode::save(bool on) {
  if (readSaved() == on) return;          // write only on change (EEPROM wear)
  Store::put(ADDR, on ? ON_MAGIC : (uint32_t)0);
}
