#include "ota.h"
#include "iolink.h"
#include "log.h"
#include <Update.h>
#include <LittleFS.h>
#include <MD5Builder.h>
#include <esp_ota_ops.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <esp_task_wdt.h>

const char* Ota::DATA_UUID = "6e400010-b5a3-f393-e0a9-e50e24dcca9e";

namespace {
  volatile bool on = false;
  volatile uint32_t total = 0, have = 0;
  Ota::Target tgt = Ota::BRAIN;
  File io;                            // TARGET io: the image goes to LittleFS first
  MD5Builder md5;
  char want[33] = "";
  char why[48] = "";
  const char* IO_TMP = "/io.bin.tmp";
  const char* IO_KEEP = "/io.bin";    // the last io image that flashed and answered: repairs a silent io at boot
  int32_t keptSize = -1;              // size of IO_KEEP, cached (/status asks every poll); -1 = look again
  const uint32_t IO_MAX = 240 * 1024; // RA4M1: 256 KB code flash minus the 16 KB bootloader
  void fail(const char* s) { strlcpy(why, s, sizeof why); }
  void drop() {
    if (!on) return;
    if (tgt == Ota::BRAIN) Update.abort();
    else { io.close(); LittleFS.remove(IO_TMP); }
    on = false;
  }
}

// Bluetooth writes arrive on NimBLE's host task, whose small stack can't take
// flash erase/write calls (it crashed the first demo). They are queued and
// written by an OTA task; a full queue makes the host task wait, which holds
// back the sender instead of losing data.
namespace {
  struct Piece { uint16_t n; uint8_t d[250]; };
  QueueHandle_t q = nullptr;
  void store(const uint8_t* p, size_t n);
  void otaTask(void*) {
    static Piece pc;
    for (;;) if (xQueueReceive(q, &pc, portMAX_DELAY) == pdTRUE) store(pc.d, pc.n);
  }
}

bool Ota::begin(uint32_t size, const char* md5hex, Target t) {
  if (!q) {
    q = xQueueCreate(24, sizeof(Piece));
    xTaskCreatePinnedToCore(otaTask, "ota", 8192, nullptr, 2, nullptr, 1);
  }
  idleWait();
  drop();
  have = 0; total = size; why[0] = 0; tgt = t;
  if (size == 0 || strlen(md5hex) != 32) { fail("bad size or md5"); return false; }
  if (t == BRAIN) {
    if (!Update.begin(size, U_FLASH)) { fail(Update.errorString()); return false; }
    if (!Update.setMD5(md5hex)) { Update.abort(); fail("bad md5"); return false; }
  } else {
    if (size > IO_MAX) { fail("io image too big"); return false; }
    io = LittleFS.open(IO_TMP, "w");
    if (!io) { fail("no room for the io image"); return false; }
    md5.begin();
    strlcpy(want, md5hex, sizeof want);
  }
  on = true;
  return true;
}

void Ota::chunk(const uint8_t* p, size_t n) {
  if (!on || n < 4 || n > sizeof(Piece::d)) return;
  if (!q) return;
  static Piece pc;                    // host task only
  pc.n = n; memcpy(pc.d, p, n);
  if (xQueueSend(q, &pc, pdMS_TO_TICKS(3000)) != pdTRUE && !why[0]) fail("busy, data lost");
}

void Ota::idleWait() {               // all queued data written (before end / status)
  for (int i = 0; i < 300 && q && uxQueueMessagesWaiting(q); i++) { if (esp_task_wdt_status(NULL) == ESP_OK) esp_task_wdt_reset(); delay(10); }
  delay(5);
}

namespace {
void store(const uint8_t* p, size_t n) {
  if (!on || n < 4) return;
  uint32_t off = p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t)p[3] << 24);
  if (off != have) return;           // after a lost chunk: skip until the sender resends from got()
  n -= 4;
  if (why[0]) return;
  if (have + n > total) { fail("too long"); return; }
  if (tgt == Ota::BRAIN) {
    if (Update.write((uint8_t*)p + 4, n) != n) { fail(Update.errorString()); return; }
  } else {
    if (io.write(p + 4, n) != n) { fail("io image: write failed"); return; }
    md5.add((uint8_t*)p + 4, n);
  }
  have += n;
}
}  // namespace

bool Ota::end() {
  idleWait();
  if (!on) { if (!why[0]) fail("not started"); return false; }
  if (why[0]) { drop(); return false; }
  if (have != total) { fail("incomplete"); return false; }
  on = false;
  if (tgt == BRAIN) {
    if (!Update.end()) { fail(Update.errorString()); return false; }   // checks MD5, sets boot slot
    return true;
  }
  io.close();
  md5.calculate();
  if (!md5.toString().equalsIgnoreCase(want)) { LittleFS.remove(IO_TMP); fail("io image: md5 mismatch"); return false; }
  File f = LittleFS.open(IO_TMP, "r");
  bool ok = f && Io::flashIo(f, why, sizeof why);
  f.close();
  if (ok) { LittleFS.remove(IO_KEEP); LittleFS.rename(IO_TMP, IO_KEEP); keptSize = -1; }   // keep it for repairs
  else LittleFS.remove(IO_TMP);
  return ok;
}

uint32_t Ota::ioKept() {
  if (keptSize >= 0) return keptSize;
  keptSize = 0;
  if (!LittleFS.begin(true) || !LittleFS.exists(IO_KEEP)) return 0;
  File f = LittleFS.open(IO_KEEP, "r");
  keptSize = f ? f.size() : 0;
  f.close();
  return keptSize;
}

bool Ota::repairIo(uint32_t waitMs) {
  for (uint32_t t0 = millis(); millis() - t0 < waitMs; delay(50))
    if (Io::linked() || Io::helloSeen()) return false;        // the io is fine
  if (!ioKept()) { Log.println("io silent, and no kept io image to repair it with"); return false; }
  Log.println("io silent: flashing the kept io image");
  File f = LittleFS.open(IO_KEEP, "r");
  char e[48] = "";
  bool ok = f && Io::flashIo(f, e, sizeof e);
  f.close();
  Log.println(ok ? "io repaired" : (String("io repair failed: ") + e).c_str());
  return ok;
}

void Ota::abort() { idleWait(); drop(); }
bool Ota::active() { return on; }
Ota::Target Ota::target() { return tgt; }
uint32_t Ota::got() { return have; }
uint32_t Ota::size() { return total; }
const char* Ota::err() { return why; }

void Ota::markGood() { esp_ota_mark_app_valid_cancel_rollback(); }
