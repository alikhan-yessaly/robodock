// Robodock v2: ESP32-S3 brain. M0 skeleton: listens for the RA4M1's HELLO on
// Serial2 and reports it on USB.
#include <RobodockLink.h>

// ESP32-S3 pins wired to the RA4M1 (from Arduino's uno-r4-wifi-usb-bridge)
static const int PIN_LINK_RX = 6, PIN_LINK_TX = 5;   // RA4M1 Serial2 (P501/P502)
static const char FW[] = "brain 0.0.0-m0";
static rdl::Decoder dec;

void setup() {
  Serial.begin(115200);                                // USB serial/JTAG
  Serial2.setRxBufferSize(4096);
  Serial2.begin(rdl::BAUD, SERIAL_8N1, PIN_LINK_RX, PIN_LINK_TX);
}

void loop() {
  while (Serial2.available()) {
    if (dec.feed((uint8_t)Serial2.read()) && dec.type() == rdl::T_HELLO) {
      rdl::Hello h{};
      if (dec.as(h)) Serial.printf("HELLO link v%u fw %.24s\n", h.linkVersion, h.fw);
    }
  }
  static uint32_t last = 0;
  if (millis() - last >= 5000) {
    last = millis();
    Serial.printf("%s: frames %lu errors %lu\n", FW, (unsigned long)dec.frames, (unsigned long)dec.errors);
  }
}
