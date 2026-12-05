#pragma once
/**
 * @file store.h
 * @brief Saved data (params, pairing keys, path slots...) in the R4's 8 KB data flash.
 *
 * Same addresses as the Arduino EEPROM library, so data saved by either is
 * read by the other. Why not EEPROM.put: on the UNO R4 the EEPROM library
 * rewrites the whole 1 KB flash block for every changed byte (erase +
 * program, ~47 ms and one wear cycle each) and allocates 1 KB on the heap
 * every time. Store::put changes a block in one static buffer and erases +
 * programs it once: a 280-byte path is one block write, not 280.
 *
 * Map (bytes):
 *     50..73      MatrixMiniR4 IMU calibration (the library's own, via EEPROM)
 *    128..       params (params.cpp)
 *    400..419    picked auto            424..427  mid-match mark
 *    428..431    match mode             432..447  robot name
 *    448..535    pairing keys (pair.h)  536..547  servo hold speeds + step lists (servos.cpp)
 *    548..559    Grab's servos and positions (servos.cpp)
 *   1024..3455   path slots (slots.h)  3456..3711  MJ5 bindings (binds.h)
 *   3712..4031   servos and positions (servos.h)
 */
#include <Arduino.h>

namespace Store {
  void read(int addr, void* out, size_t n);
  /// Write n bytes. Blocks whose bytes are unchanged are not touched.
  bool write(int addr, const void* data, size_t n);

  // One shared 1 KB buffer (RAM is tight): a write's copy of the flash block,
  // and between writes the test recorder's samples (tests.cpp). A write while
  // the recorder holds data mallocs its own copy; only if that fails does it
  // take the shared one, which clears scratchHeld (the recording is lost).
  const size_t SCRATCH = 1024;
  uint8_t* scratch();
  extern bool scratchHeld;

  template <class T> void get(int addr, T& v) { read(addr, &v, sizeof v); }
  template <class T> bool put(int addr, const T& v) { return write(addr, &v, sizeof v); }
}
