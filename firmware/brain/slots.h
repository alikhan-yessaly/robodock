#pragma once
/**
 * @file slots.h
 * @brief Path slots: paths sent from the website, kept in EEPROM, run as autos.
 *
 * SLOTS slots of up to MAX_STEPS steps each. A used slot appears in the auto
 * menu (robot DOWN button, /select) after the built-in routines.
 *
 * Step encoding (7 bytes, little-endian), the same fields as Auto::PathStep:
 *     op, flags, a (int16), b (int16), speed (int8)
 * See autonomous.h for what op / flags / a / b / speed mean.
 *
 * Upload (robot in READY; each request line stays under BLE_LINE_MAX):
 *   1. `/slot?i=S&at=K&d=<hex>`   write steps K.. (hex = 14 chars per step,
 *                                  at most 20 steps per request). The first
 *                                  write marks the slot empty until step 2.
 *   2. `/slot?i=S&n=N&crc=<8 hex>&name=<text>`  commit: the robot reads the N
 *      steps back from EEPROM and checks CRC-32 (the usual zlib/IEEE one) of
 *      their 7*N bytes. Mismatch: the slot stays empty (409), so a broken
 *      upload can never run.
 * Other requests:
 *   `/slots`                     list: [{"i":S,"name":..,"n":N}, ...] (used slots)
 *   `/slot?i=S`                  one slot: name, n, d (hex of the steps) for backup
 *   `/slot?i=S&clear=1`          empty a slot
 *
 * EEPROM 1024..(1024 + SLOTS * SLOT_BYTES).
 */
#include <Arduino.h>
#include "autonomous.h"

namespace Slots {
  const int SLOTS = 8;
  const int MAX_STEPS = 40;
  const int NAME_LEN = 15;               ///< longest name (fits the OLED with "Auto: ")
  const int STEP_BYTES = 7;

  void load();                           ///< at boot: read the names (cached in RAM)
  int  used();                           ///< number of used slots
  int  slotOf(int k);                    ///< k-th used slot -> slot number
  const char* name(int slot);            ///< "" if empty
  int  steps(int slot);                  ///< 0 if empty

  bool write(int slot, int at, const char* hex);           ///< upload step 1
  int  commit(int slot, int n, uint32_t crc, const char* name);  ///< 0 ok, -1 bad args, -2 crc
  void clear(int slot);
  /// Read the steps of a slot into `out` (MAX_STEPS long). Returns n, 0 if empty / bad.
  int  read(int slot, Auto::PathStep* out);
  /// Raw bytes of step k (STEP_BYTES), for /slot backups.
  void rawStep(int slot, int k, uint8_t out[STEP_BYTES]);
}
