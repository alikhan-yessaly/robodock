#pragma once
/**
 * @file pair.h
 * @brief Bluetooth pairing: a code on the OLED once, then a saved key.
 *
 * Over Bluetooth every request except /hello, /pair and /auth needs an
 * authenticated link. The USB cable is always trusted (physical access).
 *
 * First time (robot in READY):
 *   1. site: `/pair`                -> robot shows a 6-digit code on the OLED for 60 s
 *   2. site: `/pair?code=123456`    -> `{"slot":n,"key":"<32 hex>"}`; the link is authenticated.
 *      The site keeps {slot, key} in localStorage under the robot's name.
 *      5 wrong codes cancel the code (start again with /pair).
 * Every later connection (even after a PC or robot restart):
 *   1. site: `/hello`               -> `{..., "nonce":"<32 hex>"}` (new, single use)
 *   2. site: `/auth?slot=n&mac=<64 hex>` where mac = HMAC-SHA256(key, nonce as text)
 *      -> 200 OK: the link is authenticated, no code needed. The key itself
 *      never goes over the radio again.
 *
 * Up to SLOTS browsers are remembered; pairing a new one replaces the oldest.
 * Forget all: power on with UP and DOWN both held, or `/unpair` (authenticated).
 * EEPROM 448..535 (magic, next slot, seed, SLOTS x 16-byte keys).
 */
#include <Arduino.h>

namespace Pair {
  const int SLOTS = 4;

  void onLink(bool linked);             ///< call when a BLE link starts or ends (drops auth)
  bool authed();                        ///< this BLE link may use every request

  const char* newNonce();               ///< for /hello: 32 hex chars, replaces the previous one
  bool start();                         ///< /pair: show a code; false if not allowed now
  int  tryCode(const char* code, char keyHex[33]);  ///< slot (>=0) on success, -1 wrong, -2 no code active
  bool tryAuth(int slot, const char* macHex);       ///< /auth
  void forgetAll();
  void stir(uint32_t v);                ///< feed timing into the random pool (every BLE write)

  /// Code to show on the OLED, or nullptr (expired / none). Main loop draws it.
  const char* codeShown();
  void allowPairing(bool ok);           ///< main loop: true only in READY
}
