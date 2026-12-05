#include "ota.h"
#include <Update.h>
#include <esp_ota_ops.h>

const char* Ota::DATA_UUID = "6e400010-b5a3-f393-e0a9-e50e24dcca9e";

namespace {
  volatile bool on = false;
  volatile uint32_t total = 0, have = 0;
  char why[48] = "";
  void fail(const char* s) { strncpy(why, s, sizeof why - 1); why[sizeof why - 1] = 0; }
}

bool Ota::begin(uint32_t size, const char* md5hex) {
  if (on) Update.abort();
  on = false; have = 0; total = size; why[0] = 0;
  if (size == 0 || strlen(md5hex) != 32) { fail("bad size or md5"); return false; }
  if (!Update.begin(size, U_FLASH)) { fail(Update.errorString()); return false; }
  if (!Update.setMD5(md5hex)) { Update.abort(); fail("bad md5"); return false; }
  on = true;
  return true;
}

void Ota::chunk(const uint8_t* p, size_t n) {
  if (!on || n < 4) return;
  uint32_t off = p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t)p[3] << 24);
  if (off != have) {                 // a chunk lost or repeated: stop, the page starts again
    if (!why[0]) fail("out of order");
    return;
  }
  n -= 4;
  if (have + n > total) { fail("too long"); return; }
  if (Update.write((uint8_t*)p + 4, n) != n) { fail(Update.errorString()); return; }
  have += n;
}

bool Ota::end() {
  if (!on) { if (!why[0]) fail("not started"); return false; }
  if (why[0]) { Update.abort(); on = false; return false; }
  if (have != total) { fail("incomplete"); return false; }
  on = false;
  if (!Update.end()) { fail(Update.errorString()); return false; }   // checks MD5, sets boot slot
  return true;
}

void Ota::abort() { if (on) Update.abort(); on = false; }
bool Ota::active() { return on; }
uint32_t Ota::got() { return have; }
uint32_t Ota::size() { return total; }
const char* Ota::err() { return why; }

void Ota::markGood() { esp_ota_mark_app_valid_cancel_rollback(); }
