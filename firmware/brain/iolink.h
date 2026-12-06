/*
 * iolink.h — the brain's side of the link to the RA4M1 I/O middleman.
 *
 * A FreeRTOS task on core 0 owns Serial2: every STATE the RA4M1 sends is kept
 * as the latest snapshot, and a CMD goes straight back built from what the app
 * asked for (drive, motor powers, servos, guards). The app (Arduino loop, core 1)
 * never talks to the serial port for the 100 Hz traffic, so a blocking wait in
 * the app (a drive task, a delay) does not starve the RA4M1's watchdog.
 *
 * Safety: the app must call Io::heartbeat() (Watchdog::kick does) at least every
 * HEARTBEAT_MS. If it goes quiet, the link task brakes the drive pair and zeroes
 * the motor powers itself, then the RA4M1's own watchdog is the last line.
 */
#pragma once
#include <Arduino.h>
#include <FS.h>
#include <RobodockLink.h>

namespace Io {
  const uint32_t HEARTBEAT_MS = 300;

  void begin();
  void heartbeat();

  // ---- latest STATE (a copy; safe from any task)
  rdl::State state();
  bool linked();                 // STATE in the last 100 ms
  bool takeLog(char* out, size_t cap);   // next LOG line from the io, for the USB console (loop task)
  uint32_t stateAgeMs();
  bool helloSeen();
  const char* ioFirmware();      // RA4M1 firmware name from HELLO, "" before it
  uint32_t statesPerSec();
  uint32_t linkErrors();

  // ---- what the next CMD carries
  void drive(uint8_t mode, int l = 0, int r = 0);   // rdl::DriveMode, -100..100
  rdl::Cmd wanted();             // what the brain is asking the io for now (telemetry)
  void motorPower(uint8_t port, int power);         // a non-drive port 1..4
  void servo(uint8_t index, int deg, int degPerSec = 0);   // servo 0..3; 0 deg/s = jump
  void armGuards(uint8_t bits);
  void clearGuards();
  void clearFaults();

  // ---- requests: block up to timeoutMs for the RSP; return its status
  // (rdl::Status, or 0xFF on timeout). out gets the RSP data after op+status.
  uint8_t req(uint8_t op, const void* args = nullptr, size_t n = 0,
              void* out = nullptr, size_t outCap = 0, size_t* outLen = nullptr,
              uint32_t timeoutMs = 400);
  uint8_t lastReqSeq();          // seq the last req() used (a drive task's id)

  // ---- convenience
  bool oled(const char lines[4][22]);
  void buzz(uint16_t hz, uint16_t ms);
  void led(uint8_t r, uint8_t g, uint8_t b);

  // ---- RA4M1 control pins (GPIO4 = reset, GPIO9 = boot mode)
  void resetIo(bool toBootloader);
  // USB <-> RA4M1 bootloader pass-through for flashing the io firmware. Never returns (restarts).
  [[noreturn]] void bridge();
  // Write an io firmware image (.bin, from the start of the sketch area) to the
  // RA4M1 through its bootloader, page by page with CRC checks; ~10 s for 100 KB.
  // The link is parked meanwhile. false: err says why.
  bool flashIo(File& f, char* err, size_t errCap);
}
