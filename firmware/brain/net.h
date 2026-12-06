#pragma once
/**
 * @file net.h
 * @brief One request API, two links: the USB cable and Bluetooth (BLE).
 *
 * Both links carry the same requests and replies:
 *
 *     request:  @@G /path?key=value&key=value\n
 *     reply:    @@R <code> <content-type>\n<body>\n@@E\n
 *
 * Requests and endpoints are listed in docs/protocol.md. The website talks to
 * the robot over Bluetooth; tools/robodock talks over USB.
 *
 * Bluetooth rules (measured on the UNO R4 WiFi, where the radio lives on the
 * ESP32 and every BLE.poll() is a ~4.5 ms round trip to it):
 *  - polled at most every BLE_POLL_MS (100 ms) while idle or driving,
 *  - polled every loop only while a reply is being sent (one chunk per loop),
 *  - never polled while an autonomous program or a test runs,
 *  - never started at all in match mode (see Net::begin).
 * The USB cable is read every loop in every state.
 */
#include <Arduino.h>
namespace UI { const char* line(int i); }   // robot.h: OLED text, for Out::oled

namespace Net {

  /// Streaming output for JSON replies (no big Strings: the heap is 8 KB).
  struct Out {
    virtual void put(const char* s, size_t n) = 0;
    void raw(const char* s) { put(s, strlen(s)); }
    void ch(char c) { put(&c, 1); }
    void num(long v) { char b[12]; snprintf(b, sizeof(b), "%ld", v); raw(b); }
    void flt(float v, int dec) {               // no printf %f in newlib-nano
      if (v != v) { raw("0"); return; }        // NaN is not valid JSON
      long m = 1;
      for (int i = 0; i < dec; i++) m *= 10;
      long t = (long)(v * m + (v < 0 ? -0.5f : 0.5f));
      if (t < 0) { ch('-'); t = -t; }
      num(t / m);
      if (dec) { char b[12]; snprintf(b, sizeof(b), ".%0*ld", dec, t % m); raw(b); }
    }
    void boolean(bool b) { raw(b ? "true" : "false"); }
    void oled() {                              // ,"oled":[the 4 lines on the OLED now]
      raw(",\"oled\":[");
      for (int i = 0; i < 4; i++) { if (i) ch(','); str(UI::line(i)); }
      ch(']');
    }
    void str(const char* s) {                  // quoted, escaped JSON string
      ch('"');
      for (; *s; s++) {
        char c = *s;
        if (c == '"' || c == '\\') { ch('\\'); ch(c); }
        else if ((unsigned char)c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); raw(b); }
        else ch(c);
      }
      ch('"');
    }
  };
  // Writes JSON to `o` (set by the main sketch): the live status, and the
  // parameter table + program list (/params, refetched when "pver" changes).
  // Bytes are the cost: the RA4M1 -> ESP32 link moves ~512 B per 40 ms.
  typedef void (*StatusFn)(Out& o);

  /// Commands for the main loop (queued, taken with take()).
  enum CmdType { CMD_NONE, CMD_SELECT, CMD_RUN, CMD_STOP, CMD_FREEPLAY, CMD_TEST, CMD_DRIVE, CMD_MOTOR };
  struct Cmd { CmdType type; int arg; int a; int b; };

  /**
   * Start the links. `radio` false = match mode: Bluetooth is never started
   * (the radio stays off until the robot is powered on with DOWN held).
   * statusFn / paramsFn / describeFn write the /status, /params, /describe JSON.
   */
  void begin(StatusFn statusFn, StatusFn paramsFn, StatusFn describeFn, bool radio);
  void poll();                     ///< call every loop (and from long-running code)
  /// /stream: telemetry lines "@@S {json}\n" pushed at the rate the site asks
  /// (1..25 Hz) on the link that asked, between replies, until 10 s after its
  /// last /stream request (the site renews it) or /stream?hz=0. fn writes the JSON.
  void setStreamFn(StatusFn fn);
  Cmd take();                      ///< next queued command, CMD_NONE if none
  String takeConsoleLine();        ///< a USB line that is not an API request
  void setRunning(const char* state);  ///< non-null: busy, Bluetooth not polled
  /// Run the servo move the site asked for (/servo), if any. Main loop: READY and free play.
  void runServoCmd();

  const char* mode();              ///< "off", "ble" (advertising) or "ble-linked"
  bool linked();                   ///< a phone / laptop is connected over Bluetooth
  const char* name();              ///< "robodock-XXXX" (last 4 hex of the BLE address)
}
