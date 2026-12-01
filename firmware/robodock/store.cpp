#include "store.h"
#include "robot.h"

namespace { uint8_t scratchBuf[Store::SCRATCH]; }
uint8_t* Store::scratch() { return scratchBuf; }
bool Store::scratchHeld = false;

#ifndef SIMULATOR
#include <DataFlashBlockDevice.h>

namespace {
  const int BLOCK = FLASH_BLOCK_SIZE;      // 1024: the erase unit
  static_assert(BLOCK <= (int)Store::SCRATCH, "flash block bigger than the scratch buffer");
  DataFlashBlockDevice& df() { return DataFlashBlockDevice::getInstance(); }
}

void Store::read(int addr, void* out, size_t n) {
  if (addr < 0 || addr + (int)n > FLASH_TOTAL_SIZE) { memset(out, 0, n); return; }
  df().read(out, addr, n);
}

bool Store::write(int addr, const void* data, size_t n) {
  if (addr < 0 || addr + (int)n > FLASH_TOTAL_SIZE) return false;
  const uint8_t* src = (const uint8_t*)data;
  bool ok = true;
  // Static scratch, not malloc, unless the recorder is holding it: after a
  // long request the heap may have no free 1 KB in one piece, and a save must
  // not fail for that.
  uint8_t* own = scratchHeld ? (uint8_t*)malloc(BLOCK) : nullptr;
  if (scratchHeld && !own) scratchHeld = false;   // drop the recording, keep the save
  uint8_t* buf = own ? own : scratch();
  while (n) {
    int blk = addr & ~(BLOCK - 1), off = addr - blk;
    size_t k = min(n, (size_t)(BLOCK - off));
    df().read(buf, blk, BLOCK);
    if (memcmp(buf + off, src, k) != 0) {  // changed: one erase + one program
      memcpy(buf + off, src, k);
      Watchdog::kick();
      if (df().erase(blk, BLOCK) != 0 || df().program(buf, blk, BLOCK) != 0) ok = false;
      Watchdog::kick();
    }
    addr += k; src += k; n -= k;
  }
  free(own);
  return ok;
}

#else   // simulator: plain RAM
namespace { uint8_t mem[8192]; }
void Store::read(int addr, void* out, size_t n) { memcpy(out, mem + addr, n); }
bool Store::write(int addr, const void* data, size_t n) { memcpy(mem + addr, data, n); return true; }
#endif
