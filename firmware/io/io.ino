// Robodock v2: RA4M1 I/O middleman. M0 skeleton: says HELLO once a second.
#include <RobodockLink.h>

static const char FW[] = "io 0.0.0-m0";
static uint8_t frame[rdl::MAX_FRAME];

void setup() {
  Serial.begin(115200);
}

void loop() {
  static uint32_t last = 0;
  if (millis() - last >= 1000) {
    last = millis();
    rdl::Hello h{};
    h.linkVersion = rdl::VERSION;
    h.cycleMs = rdl::CYCLE_MS;
    strncpy(h.fw, FW, sizeof h.fw);
    size_t n = rdl::encodeFrame(rdl::T_HELLO, 0, &h, sizeof h, frame);
    Serial.write(frame, n);
  }
}
