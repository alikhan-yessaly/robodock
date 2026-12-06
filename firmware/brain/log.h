/*
 * log.h — Log.print / Log.println: same as Serial, plus a ring buffer the
 * simulator app reads over WiFi (GET /log?since=N), so the robot's log shows
 * up on the laptop without a USB cable.
 */
#pragma once
#include <Arduino.h>

class LogOut {
 public:
  template <class T> void print(const T& v) { Serial.print(v); add(String(v)); }
  void print(float v, int d) { Serial.print(v, d); add(String(v, d)); }
  void print(double v, int d) { print((float)v, d); }
  template <class T> void println(const T& v) { print(v); println(); }
  void println(float v, int d) { print(v, d); println(); }
  void println() { Serial.println(); add(String("\n")); }

  // Bytes [from, to) of everything ever written that are still in the ring:
  // `from` is clamped (reboot, overwritten), `to` = total written. Read them
  // with at(i). No String copy: the robot's heap is only 8 KB.
  void range(unsigned long& from, unsigned long& to);
  char at(unsigned long i);

 private:
  void add(const String& s);
};

extern LogOut Log;
