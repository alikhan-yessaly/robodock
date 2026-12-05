#include "store.h"
#include "robot.h"

namespace { uint8_t scratchBuf[Store::SCRATCH]; }
uint8_t* Store::scratch() { return scratchBuf; }
bool Store::scratchHeld = false;

// The brain keeps the same 8 KB address map as the RA4M1's data flash (so
// backups and the site work unchanged), as a RAM image saved to a LittleFS file.
// A write updates the image and rewrites the file (~20 ms); unchanged bytes skip it.
#include <LittleFS.h>

namespace {
  const int SIZE = 8192;
  const char* PATH = "/store.bin";
  uint8_t mem[SIZE];
  bool loaded = false;
  void load() {
    if (loaded) return;
    loaded = true;
    memset(mem, 0xFF, SIZE);             // erased flash reads 0xFF, as on the RA4M1
    if (!LittleFS.begin(true)) return;   // formats a blank partition on first boot
    File f = LittleFS.open(PATH, "r");
    if (f) { f.read(mem, SIZE); f.close(); }
  }
  bool save() {
    File f = LittleFS.open("/store.tmp", "w");
    if (!f) return false;
    bool ok = f.write(mem, SIZE) == (size_t)SIZE;
    f.close();
    return ok && LittleFS.rename("/store.tmp", PATH);   // a power cut mid-write keeps the old file
  }
}

void Store::read(int addr, void* out, size_t n) {
  load();
  if (addr < 0 || addr + (int)n > SIZE) { memset(out, 0, n); return; }
  memcpy(out, mem + addr, n);
}

bool Store::write(int addr, const void* data, size_t n) {
  load();
  if (addr < 0 || addr + (int)n > SIZE) return false;
  if (memcmp(mem + addr, data, n) == 0) return true;
  memcpy(mem + addr, data, n);
  Watchdog::kick();
  bool ok = save();
  Watchdog::kick();
  return ok;
}
