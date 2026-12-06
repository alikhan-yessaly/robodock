// Host shim of the few Arduino APIs the brain's logic files use (tests/sim).
#pragma once
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#ifndef PI
#define PI 3.14159265358979f
#endif
#define DEG_TO_RAD 0.017453292519943295
#define RAD_TO_DEG 57.29577951308232
template <class T, class L, class H> static inline T constrain(T v, L lo, H hi) { return v < (T)lo ? (T)lo : (v > (T)hi ? (T)hi : v); }

unsigned long millis();
unsigned long micros();
void delay(unsigned long ms);      // advances the simulated robot

class String {
  std::string s;
 public:
  String() {}
  String(const char* c) : s(c ? c : "") {}
  String(const std::string& c) : s(c) {}
  String(char c) : s(1, c) {}
  String(int v) : s(std::to_string(v)) {}
  String(long v) : s(std::to_string(v)) {}
  String(unsigned v) : s(std::to_string(v)) {}
  String(unsigned long v) : s(std::to_string(v)) {}
  String(float v, int d = 2) { char b[40]; snprintf(b, sizeof b, "%.*f", d, v); s = b; }
  String(double v, int d = 2) : String((float)v, d) {}
  unsigned length() const { return s.size(); }
  char operator[](unsigned i) const { return s[i]; }
  bool operator==(const char* o) const { return s == o; }
  bool operator==(const String& o) const { return s == o.s; }
  String operator+(const String& o) const { return String(s + o.s); }
  const char* c_str() const { return s.c_str(); }
};

struct SimSerial {
  bool echo = false;
  void out(const String& v) { if (echo) fputs(v.c_str(), stdout); }
  template <class T> void print(const T& v) { out(String(v)); }
  void print(float v, int d) { out(String(v, d)); }
  void println() { out("\n"); }
  template <class T> void println(const T& v) { print(v); println(); }
};
extern SimSerial Serial;
