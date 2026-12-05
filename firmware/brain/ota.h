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
 *   /ota?begin=<size>&md5=<32 hex>   start; erases as it goes
 *   write DATA_UUID: [u32 offset LE][data]   in order (with or without response)
 *   /ota                              {"active","got","size","err"}
 *   /ota?end=1                        check MD5, set boot slot, then reboot
 *   /ota?abort=1
 */
#include <Arduino.h>

namespace Ota {
  extern const char* DATA_UUID;
  bool begin(uint32_t size, const char* md5hex);   ///< false: err() says why
  void chunk(const uint8_t* p, size_t n);          ///< from the BLE task
  bool end();
  void abort();
  bool active();
  uint32_t got();
  uint32_t size();
  const char* err();                               ///< "" when fine
  void markGood();                                 ///< boot reached READY: keep this slot
}
