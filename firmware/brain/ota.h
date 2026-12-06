#pragma once
/**
 * ota.h: firmware updates of the brain over Bluetooth (v2 alpha).
 *
 * The ESP32 keeps two app slots (ota_0 / ota_1). A new image is written to the
 * slot not running; only when all of it arrived and its MD5 matches is it made
 * the boot slot. Anything short of that (lost link, wrong bytes, power cut)
 * leaves the running firmware untouched. USB flashing always works besides.
 *
 * Flow (all requests need a paired link, refused while a program runs):
 *   /ota?begin=<size>&md5=<32 hex>[&target=io]   start; erases as it goes
 *     target=io: an io (RA4M1) image instead. It is kept in LittleFS until
 *     complete and its MD5 matches, then written through the RA4M1 bootloader
 *     at /ota?end=1 (~10 s; the reply comes after). The brain keeps running.
 *   write DATA_UUID: [u32 offset LE][data]   in order (with or without response);
 *     a chunk not at got() is ignored, so after a loss the sender resends from got()
 *   /ota                              {"active","got","size","err"}
 *   /ota?end=1                        check MD5, set boot slot, then reboot (brain)
 *   /ota?abort=1
 */
#include <Arduino.h>

namespace Ota {
  extern const char* DATA_UUID;
  enum Target : uint8_t { BRAIN, IO };
  bool begin(uint32_t size, const char* md5hex, Target t = BRAIN);   ///< false: err() says why
  void chunk(const uint8_t* p, size_t n);          ///< from the BLE task
  bool end();
  void idleWait();                                 ///< until queued data is written
  void abort();
  bool active();
  Target target();
  uint32_t got();
  uint32_t size();
  const char* err();                               ///< "" when fine
  void markGood();                                 ///< boot reached READY: keep this slot
  /// io self-repair: an io image that flashed fine is kept in LittleFS (/io.bin).
  /// At boot, if the io sends nothing for waitMs, the brain flashes the kept image.
  bool repairIo(uint32_t waitMs);                  ///< true: it was silent and is now repaired
  uint32_t ioKept();                               ///< size of the kept io image, 0 = none
}
