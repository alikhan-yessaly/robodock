#include "log.h"

LogOut Log;

namespace {
  const unsigned long RING = 16384;  // ESP32: a whole match of log lines (the RA4M1 build had 512 B)
  char ring[RING];
  unsigned long total = 0;   // bytes ever written
}

void LogOut::add(const String& s) {
  for (unsigned i = 0; i < s.length(); i++) ring[(total++) % RING] = s[i];
}

void LogOut::range(unsigned long& from, unsigned long& to) {
  if (from > total) from = 0;                 // robot rebooted: send what we have
  if (total - from > RING) from = total - RING;
  to = total;
}

char LogOut::at(unsigned long i) { return ring[i % RING]; }
