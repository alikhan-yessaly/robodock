#include "iolink.h"
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <esp_task_wdt.h>

// ESP32-S3 pins wired to the RA4M1 (Arduino's uno-r4-wifi-usb-bridge)
static const int PIN_LINK_RX = 6, PIN_LINK_TX = 5;   // RA4M1 Serial2 (P501/P502)
static const int PIN_IO_RESET = 4, PIN_IO_BOOT = 9;

namespace {
  // Only a task the watchdog watches may kick it: from setup() (io self-repair at
  // boot) esp_task_wdt_reset() logs "task not found" every call, and those log
  // lines can land on UART0, the very wire to the RA4M1 bootloader.
  void wdtKick() { if (esp_task_wdt_status(NULL) == ESP_OK) esp_task_wdt_reset(); }
  portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;   // guards the small shared structs below
  SemaphoreHandle_t txLock;                           // one frame on the wire at a time
  SemaphoreHandle_t reqLock;                          // one request in flight
  SemaphoreHandle_t reqDone;

  rdl::State latest{};
  uint32_t latestMs = 0;
  rdl::Hello ioHello{};
  bool gotHello = false;
  rdl::Cmd want{};                // what the app asked for
  const uint8_t LOG_LINES = 4;    // io LOG lines waiting for the loop task
  char logRing[LOG_LINES][rdl::MAX_PAYLOAD + 1];
  uint8_t logHead = 0, logTail = 0;
  uint8_t clearFlags = 0;         // one-shot flags for the next CMD
  uint32_t lastBeat = 0;
  uint8_t cmdSeq = 0, reqSeq = 0, lastSeq = 0;
  uint8_t pendingSeq = 0;
  bool pending = false;
  uint8_t rspBuf[rdl::MAX_PAYLOAD];
  size_t rspLen = 0;
  uint32_t states = 0, rate = 0, rateWin = 0;
  rdl::Decoder dec;

  void writeFrame(uint8_t type, uint8_t seq, const void* p, size_t n) {
    uint8_t buf[rdl::MAX_FRAME];
    size_t k = rdl::encodeFrame(type, seq, p, n, buf);
    if (!k) return;
    xSemaphoreTake(txLock, portMAX_DELAY);
    Serial2.write(buf, k);
    xSemaphoreGive(txLock);
  }

  void sendCmd() {
    rdl::Cmd c;
    taskENTER_CRITICAL(&mux);
    c = want;
    c.flags = clearFlags;
    clearFlags = 0;
    bool alive = millis() - lastBeat < Io::HEARTBEAT_MS;
    taskEXIT_CRITICAL(&mux);
    if (!alive) {                             // the app stopped: hold everything still
      c.driveMode = rdl::D_BRAKE; c.driveL = c.driveR = 0;
      for (int i = 0; i < 4; i++) c.power[i] = 0;
      c.guardsArmed = 0;
    }
    writeFrame(rdl::T_CMD, cmdSeq++, &c, sizeof c);
  }

  void onFrame() {
    switch (dec.type()) {
      case rdl::T_STATE: {
        rdl::State s;
        if (!dec.as(s)) return;
        taskENTER_CRITICAL(&mux);
        latest = s; latestMs = millis() | 1; states++;
        taskEXIT_CRITICAL(&mux);
        sendCmd();                               // answer every STATE with a CMD
        break;
      }
      case rdl::T_HELLO: {
        rdl::Hello h;
        if (!dec.as(h)) return;
        taskENTER_CRITICAL(&mux);
        ioHello = h; gotHello = true;
        taskEXIT_CRITICAL(&mux);
        break;
      }
      case rdl::T_RSP:
        if (pending && dec.seq() == pendingSeq) {
          rspLen = dec.len() > sizeof rspBuf ? sizeof rspBuf : dec.len();
          memcpy(rspBuf, dec.payload(), rspLen);
          pending = false;
          xSemaphoreGive(reqDone);
        }
        break;
      case rdl::T_LOG: {
        char line[rdl::MAX_PAYLOAD + 1];
        memcpy(line, dec.payload(), dec.len());
        line[dec.len()] = 0;
        taskENTER_CRITICAL(&mux);              // printed by the loop task (Io::takeLog), never inside a reply
        if ((uint8_t)(logHead - logTail) < LOG_LINES) { strlcpy(logRing[logHead % LOG_LINES], line, sizeof logRing[0]); logHead++; }
        taskEXIT_CRITICAL(&mux);
        break;
      }
      case rdl::T_EVT:
      default:
        break;
    }
  }

  volatile bool bridging = false;   // Io::bridge(): the link is parked for good

  void linkTask(void*) {
    uint32_t lastHello = 0;
    for (;;) {
      if (bridging) { vTaskDelay(100); continue; }
      int n = Serial2.available();
      while (n-- > 0) if (dec.feed((uint8_t)Serial2.read())) onFrame();
      uint32_t now = millis();
      // No STATE flowing (RA4M1 just booted, or reset): say HELLO so it makes us its owner.
      if (now - latestMs > 100 && now - lastHello > 200) {
        lastHello = now;
        rdl::Hello h{};
        h.linkVersion = rdl::VERSION;
        h.cycleMs = rdl::CYCLE_MS;
        strncpy(h.fw, "brain", sizeof h.fw);
        writeFrame(rdl::T_HELLO, 0, &h, sizeof h);
      }
      if (now - rateWin >= 1000) {
        taskENTER_CRITICAL(&mux);
        rate = states; states = 0; rateWin = now;
        taskEXIT_CRITICAL(&mux);
      }
      vTaskDelay(1);
    }
  }
}

void Io::begin() {
  pinMode(PIN_IO_BOOT, OUTPUT);
  pinMode(PIN_IO_RESET, OUTPUT);
  digitalWrite(PIN_IO_BOOT, HIGH);
  digitalWrite(PIN_IO_RESET, HIGH);
  txLock = xSemaphoreCreateMutex();
  reqLock = xSemaphoreCreateMutex();
  reqDone = xSemaphoreCreateBinary();
  Serial2.setRxBufferSize(4096);
  Serial2.begin(rdl::BAUD, SERIAL_8N1, PIN_LINK_RX, PIN_LINK_TX);
  want.driveMode = rdl::D_KEEP;
  lastBeat = millis();
  xTaskCreatePinnedToCore(linkTask, "iolink", 4096, nullptr, configMAX_PRIORITIES - 2, nullptr, 0);
}

void Io::heartbeat() { lastBeat = millis(); }

rdl::State Io::state() {
  taskENTER_CRITICAL(&mux);
  rdl::State s = latest;
  taskEXIT_CRITICAL(&mux);
  return s;
}
bool Io::linked() { return latestMs && millis() - latestMs < 100; }   // 0 = no STATE yet
bool Io::takeLog(char* out, size_t cap) {
  bool got = false;
  taskENTER_CRITICAL(&mux);
  if (logTail != logHead) { strlcpy(out, logRing[logTail % LOG_LINES], cap); logTail++; got = true; }
  taskEXIT_CRITICAL(&mux);
  return got;
}
uint32_t Io::stateAgeMs() { return millis() - latestMs; }
bool Io::helloSeen() { return gotHello; }
const char* Io::ioFirmware() { return gotHello ? ioHello.fw : ""; }
uint32_t Io::statesPerSec() { return rate; }
uint32_t Io::linkErrors() { return dec.errors; }

void Io::drive(uint8_t mode, int l, int r) {
  taskENTER_CRITICAL(&mux);
  want.driveMode = mode;
  want.driveL = (int8_t)constrain(l, -100, 100);
  want.driveR = (int8_t)constrain(r, -100, 100);
  taskEXIT_CRITICAL(&mux);
}
rdl::Cmd Io::wanted() {
  taskENTER_CRITICAL(&mux);
  rdl::Cmd c = want;
  taskEXIT_CRITICAL(&mux);
  return c;
}
void Io::motorPower(uint8_t port, int power) {
  if (port < 1 || port > 4) return;
  taskENTER_CRITICAL(&mux);
  want.motorMask |= 1 << (port - 1);
  want.power[port - 1] = (int8_t)constrain(power, -100, 100);
  taskEXIT_CRITICAL(&mux);
}
void Io::servo(uint8_t index, int deg, int degPerSec) {
  if (index > 3) return;
  taskENTER_CRITICAL(&mux);
  want.servoMask |= 1 << index;
  want.servoDeg[index] = (uint8_t)constrain(deg, 0, 180);
  want.servoRate[index] = degPerSec <= 0 ? 0 : (uint8_t)constrain((degPerSec + 3) / 4, 1, 255);
  taskEXIT_CRITICAL(&mux);
}
void Io::armGuards(uint8_t bits) { taskENTER_CRITICAL(&mux); want.guardsArmed = bits; taskEXIT_CRITICAL(&mux); }
void Io::clearGuards() { taskENTER_CRITICAL(&mux); clearFlags |= rdl::CMD_CLEAR_GUARDS; taskEXIT_CRITICAL(&mux); }
void Io::clearFaults() { taskENTER_CRITICAL(&mux); clearFlags |= rdl::CMD_CLEAR_FAULTS; taskEXIT_CRITICAL(&mux); }

uint8_t Io::req(uint8_t op, const void* args, size_t n, void* out, size_t outCap, size_t* outLen, uint32_t timeoutMs) {
  if (n + 1 > rdl::MAX_PAYLOAD) return rdl::S_BAD_ARGS;
  xSemaphoreTake(reqLock, portMAX_DELAY);
  uint8_t p[rdl::MAX_PAYLOAD];
  p[0] = op;
  if (n) memcpy(p + 1, args, n);
  xSemaphoreTake(reqDone, 0);                 // drop a stale give
  taskENTER_CRITICAL(&mux);
  uint8_t seq = ++reqSeq;
  pendingSeq = seq; pending = true; lastSeq = seq;
  taskEXIT_CRITICAL(&mux);
  writeFrame(rdl::T_REQ, seq, p, n + 1);
  uint8_t status = 0xFF;
  uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) {
    heartbeat();                              // a slow request is not a hung app
    if (xSemaphoreTake(reqDone, pdMS_TO_TICKS(20)) == pdTRUE) {
      if (rspLen >= 2) {
        status = rspBuf[1];
        size_t k = rspLen - 2;
        if (out) { if (k > outCap) k = outCap; memcpy(out, rspBuf + 2, k); }
        if (outLen) *outLen = k;
      }
      break;
    }
  }
  pending = false;
  xSemaphoreGive(reqLock);
  return status;
}
uint8_t Io::lastReqSeq() { return lastSeq; }

bool Io::oled(const char lines[4][22]) {
  uint8_t a[1 + 4 * 21];
  a[0] = 0xFF;                                // all four rows
  for (int i = 0; i < 4; i++) {
    memset(a + 1 + i * 21, 0, 21);
    strncpy((char*)a + 1 + i * 21, lines[i], 21);
  }
  return req(rdl::OP_OLED, a, sizeof a) == rdl::S_OK;
}
void Io::buzz(uint16_t hz, uint16_t ms) { uint16_t a[2] = {hz, ms}; req(rdl::OP_BUZZ, a, 4); }
void Io::led(uint8_t r, uint8_t g, uint8_t b) {
  uint8_t a[4] = {1, r, g, b};
  req(rdl::OP_LED, a, 4);
  a[0] = 2;
  req(rdl::OP_LED, a, 4);
}

void Io::resetIo(bool toBootloader) {
  digitalWrite(PIN_IO_BOOT, HIGH);
  digitalWrite(PIN_IO_RESET, LOW); delay(100);
  digitalWrite(PIN_IO_RESET, HIGH);
  if (toBootloader) {                         // a double tap enters the R4 bootloader
    delay(100);
    digitalWrite(PIN_IO_RESET, LOW); delay(100);
    digitalWrite(PIN_IO_RESET, HIGH);
  }
}

// USB <-> RA4M1 bootloader pass-through, so the host can flash the io firmware
// with bossac while the brain is on the ESP32 (what Arduino's bridge does on a
// 1200-baud touch; the USB Serial/JTAG port can't see baud changes, so the host
// asks for it with /bridge first). The RA4M1's bootloader talks on its Serial
// (P109/P110 <-> GPIO44/43) at 230400. Never returns: once the host has been
// quiet for 5 s after talking (or 60 s with no traffic), restart everything.
void Io::bridge() {
  bridging = true;                            // the io's watchdog brakes the motors within 100 ms
  delay(150);
  Serial0.setRxBufferSize(8192);
  Serial0.begin(230400, SERIAL_8N1, 44, 43);
  resetIo(true);
  delay(100);
  while (Serial0.available()) Serial0.read();
  static uint8_t buf[1024];
  uint32_t start = millis(), lastHost = 0;
  for (;;) {
    size_t n = Serial.available();
    if (n) {
      n = Serial.read(buf, n > sizeof buf ? sizeof buf : n);
      Serial0.write(buf, n);
      lastHost = millis();
    }
    n = Serial0.available();
    if (n) {
      n = Serial0.read(buf, n > sizeof buf ? sizeof buf : n);
      Serial.write(buf, n);
    }
    uint32_t now = millis();
    if ((lastHost && now - lastHost > 5000) || (!lastHost && now - start > 60000)) break;
    wdtKick();
    vTaskDelay(1);
  }
  Serial.flush();
  resetIo(false);
  delay(100);
  ESP.restart();
  for (;;) {}                                 // not reached
}

// ---------------------------------------------------------------- io firmware update
// Same SAM-BA steps as tools/samba.py (see there for the bootloader's commands).
namespace {
  uint16_t crc16x(const uint8_t* p, size_t n) {
    uint16_t c = 0;
    while (n--) { c ^= (uint16_t)(*p++) << 8; for (int i = 0; i < 8; i++) c = (c & 0x8000) ? (c << 1) ^ 0x1021 : c << 1; }
    return c;
  }
  bool waitFor(const char* end, uint32_t ms, char* got = nullptr, size_t cap = 0) {
    char b[64]; size_t n = 0; size_t el = strlen(end);
    uint32_t t = millis();
    while (millis() - t < ms) {
      while (Serial0.available()) {
        char c = (char)Serial0.read();
        if (n < sizeof b - 1) b[n++] = c; else { memmove(b, b + 1, sizeof b - 2); b[sizeof b - 2] = c; }
        b[n] = 0;
        if (n >= el && memcmp(b + n - el, end, el) == 0) { if (got) strlcpy(got, b, cap); return true; }
      }
      wdtKick();
      vTaskDelay(1);
    }
    return false;
  }
  bool cmd(const char* s, const char* end, uint32_t ms = 2000, char* got = nullptr, size_t cap = 0) {
    Serial0.write((const uint8_t*)s, strlen(s));
    return waitFor(end, ms, got, cap);
  }
}

bool Io::flashIo(File& f, char* err, size_t errCap) {
  auto fail = [&](const char* s) { strlcpy(err, s, errCap); return false; };
  bridging = true;                            // park the link (the io brakes on its watchdog)
  delay(150);
  Serial0.setRxBufferSize(1024);
  Serial0.begin(230400, SERIAL_8N1, 44, 43);
  bool ok = false;
  for (int attempt = 0; attempt < 3 && !ok; attempt++) {   // a crashed or blank io can need a second try
    resetIo(true);
    delay(600 + 500 * attempt);
    while (Serial0.available()) Serial0.read();
    Serial0.write('#'); delay(10);
    while (Serial0.available()) Serial0.read();
    ok = cmd("N#", "\n\r", 1000) && cmd("V#", "\n\r");
  }
  if (!ok) { fail("io bootloader did not answer"); }
  static uint8_t page[4096];
  char line[40];
  for (uint32_t addr = 0; ok && f.available(); addr += sizeof page) {
    size_t n = f.read(page, sizeof page);
    if (n < sizeof page) memset(page + n, 0xFF, sizeof page - n);
    snprintf(line, sizeof line, "S%08X,%08X#", 0u, (unsigned)sizeof page);
    Serial0.write((const uint8_t*)line, strlen(line));
    Serial0.flush(); delay(10);               // let its loop take the command before the data
    Serial0.write(page, sizeof page);
    Serial0.flush();
    snprintf(line, sizeof line, "Y%08X,0#", 0u);
    if (!cmd(line, "Y\n\r")) { ok = fail("io: no answer to Y"); break; }
    snprintf(line, sizeof line, "Y%08X,%08X#", (unsigned)addr, (unsigned)sizeof page);
    if (!cmd(line, "Y\n\r", 3000)) { ok = fail("io: write failed"); break; }
    // (no per-page CRC: the bootloader on these boards does not answer Z#;
    //  the io saying HELLO with the new build below is the check)
  }
  if (ok) { Serial0.write((const uint8_t*)"K#", 2); Serial0.flush(); }
  delay(100);
  if (!ok) resetIo(false);
  Serial0.end();
  pinMode(44, INPUT); pinMode(43, INPUT);
  // The bootloader stays reachable (double tap), so a failed write can simply be retried.
  taskENTER_CRITICAL(&mux); gotHello = false; taskEXIT_CRITICAL(&mux);
  bridging = false;                            // HELLO again; the new io answers in ~1 s
  if (!ok) return false;
  for (int i = 0; i < 40; i++) {               // up to 4 s for the new io to say hello
    bool h; taskENTER_CRITICAL(&mux); h = gotHello; taskEXIT_CRITICAL(&mux);
    if (h) return true;
    wdtKick();
    delay(100);
  }
  strlcpy(err, "io written but does not start", errCap);
  return false;
}
