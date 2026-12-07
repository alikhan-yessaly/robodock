// Robodock v2: RA4M1 I/O middleman.
//
// Owns the hardware the ESP32 brain cannot reach: the MATRIX motor chip (STM32,
// SoftwareSerial D8/D9 at 57600 through the MatrixMiniR4 library), the MATRIX
// I2C ports (line sensor, MJ5 gamepad, colour, laser), the OLED, buzzer and LED.
// Every CYCLE_MS it reads the hardware, sends a STATE frame and applies the
// latest CMD. It decides nothing about the match or paths: that is the brain's job.
// It keeps three reflexes that must not wait for the brain:
//   - the watchdog: no CMD for WATCHDOG_MS -> drive pair braked, motors off
//   - guards: conditions the brain armed (line seen, wall near) stop the drive
//   - servo ramps: smooth moves without a command every few ms
//
// The link (RobodockLink) runs on Serial2 to the brain at 1 Mbaud and on Serial
// (USB through the ESP32) at 230400, so the bench tool can drive this chip alone.
// STATE goes to whichever port last sent a valid frame.
#include <MatrixMiniR4.h>
#include <RobodockLink.h>
#include "core.h"

static const char FW[] = "io 0.1.1 " __TIME__;   // build time tells two builds apart (fits Hello.fw[24])
static const uint32_t USB_BAUD = 230400;

// ---------------------------------------------------------------- link ports
struct LinkPort {
  Stream* s;
  rdl::Decoder dec;
};
static LinkPort usb{&Serial, {}}, brain{&Serial2, {}};
static LinkPort* owner = nullptr;          // where STATE goes; null until someone talks
static uint8_t outSeq = 0;
static uint8_t frameBuf[rdl::MAX_FRAME];

static void sendTo(LinkPort* p, uint8_t type, uint8_t seq, const void* payload, size_t len) {
  size_t n = rdl::encodeFrame(type, seq, payload, len, frameBuf);
  if (n && p) p->s->write(frameBuf, n);
}
static void send(uint8_t type, const void* payload, size_t len) {
  if (owner) sendTo(owner, type, outSeq++, payload, len);
}
static void logLine(const char* text) {
  size_t n = strlen(text);
  if (n > rdl::MAX_PAYLOAD) n = rdl::MAX_PAYLOAD;
  if (owner) send(rdl::T_LOG, text, n);
  else { sendTo(&usb, rdl::T_LOG, outSeq, text, n); sendTo(&brain, rdl::T_LOG, outSeq++, text, n); }
}

// ---------------------------------------------------------------- profile
// Where the 10 ms cycle goes: max and average us per section over 5 s, sent
// as a LOG line (the brain prints it as "[io] prof ...").
enum Sec : uint8_t { PR_POLL, PR_FAST, PR_SLOW, PR_APPLY, PR_SERVO, PR_OLED, PR_SEND, PR_N };
static const char* const SEC_NAME[PR_N] = {"poll", "read", "-", "apply", "servo", "oled", "send"};
static uint32_t prMax[PR_N], prSum[PR_N], prCycles = 0, prMs = 0;
static inline void prAdd(uint8_t s, uint32_t us) { if (us > prMax[s]) prMax[s] = us; prSum[s] += us; }
static void logLine(const char* text);
static void prReport(uint32_t nowMs) {
  if (nowMs - prMs < 5000 || !prCycles) return;
  char b[rdl::MAX_PAYLOAD + 1]; int n = snprintf(b, sizeof b, "prof %lu cyc", (unsigned long)prCycles);
  for (int i = 0; i < PR_N && n < (int)sizeof b; i++)
    n += snprintf(b + n, sizeof b - n, " %s %lu/%lu", SEC_NAME[i], (unsigned long)(prSum[i] / prCycles), (unsigned long)prMax[i]);
  logLine(b);
  memset(prMax, 0, sizeof prMax); memset(prSum, 0, sizeof prSum); prCycles = 0; prMs = nowMs;
}

// ---------------------------------------------------------------- state
static rdl::State st;
static rdl::Cmd cmd;                      // last CMD applied
static bool haveCmd = false;
static io::Ramps ramps;
static io::Guards guards;
static io::Watchdog wd;
static rdl::Ports ports{1, 2, 0, 0, 1, 1}; // line I2C1, MJ5 I2C2; colour and laser off until asked
static rdl::DriveSetup drive{2, 1, 0, 0, 545, 200};  // Robodock default: left M2, right M1, TT motors
static bool driveReady = false;
static bool stmOk = false;
static uint8_t resetCause = rdl::RC_POWER;
static uint32_t cycle = 0;
static uint8_t lastButtons = 0;
static uint8_t lastDriveMode = 0xFF;
static int8_t lastDriveL = 0, lastDriveR = 0;
static uint32_t lastDriveSentMs = 0;
static int8_t lastPower[4] = {0, 0, 0, 0};
static uint8_t taskState = rdl::TS_IDLE, taskSeq = 0;
static uint32_t taskStartMs = 0;
static bool oledDirty = true;
static char oledRows[4][22] = {"Robodock io", "", "", ""};

// ---------------------------------------------------------------- hardware
static void fault(uint8_t bits) {
  uint8_t fresh = bits & ~st.faults;
  st.faults |= bits;
  if (fresh) { rdl::Evt e{rdl::E_FAULT, fresh, 0, micros()}; send(rdl::T_EVT, &e, sizeof e); }
}

// A motor chip that stops answering (no battery, cable) costs a full timeout per
// call, which would stretch the 10 ms cycle to 50+ ms. After 3 failures in a row
// it is "down": calls are skipped and one cycle every 500 ms probes it again.
static uint8_t stmFails = 0;
static bool stmDown = false;
static uint32_t stmProbeMs = 0;

static bool stmCall(MMLower::RESULT r) {
  if (r != MMLower::RESULT::OK) {
    fault(rdl::F_STM32_TIMEOUT);
    if (stmFails < 255) stmFails++;
    if (stmFails >= 3 && !stmDown) { stmDown = true; stmProbeMs = millis(); }
    return false;
  }
  stmFails = 0; stmDown = false;
  return true;
}

// true when the motor chip should be talked to this cycle
static bool stmLive() {
  if (!stmOk) return false;
  if (!stmDown) return true;
  uint32_t now = millis();
  if (now - stmProbeMs < 500) return false;
  stmProbeMs = now;
  return true;
}

static io::YawFilter yawF;   // IMU yaw without the odd garbled read
static io::EncAcc enc[4];   // raw motor-chip counters -> counters that never jump
static void readEnc(uint8_t port) {
  int32_t d = 0;
  if (port >= 1 && port <= 4 && stmCall(mmL.GetEncoderDegrees(port, d))) st.encDeg[port - 1] = enc[port - 1].feed(d);
}

// The library's isPrevTaskDone() ignores a failed read and returns whatever was in
// its uninitialised flag, which could end a turn early. A failed read here is "no
// news": the task keeps running (the brain's turn settle / timeout still ends it).
static bool driveTaskDone() {
  bool busy[2] = {true, true};
  MMLower::Drive_RESULT r = mmL.Get_Drive_isTaskDone(1, busy);   // MiniR4.DriveDC is drive 1
  if (r != MMLower::Drive_RESULT::OK) { fault(rdl::F_STM32_TIMEOUT); return false; }
  return !busy[0];
}

static void applyDriveSetup() {
  if (!stmOk) return;
  mmL.SetEncode_PPR_MaxRPM(drive.left, drive.ppr, drive.maxRpm);
  mmL.SetEncode_PPR_MaxRPM(drive.right, drive.ppr, drive.maxRpm);
  mmL.SetDCMotorDir(drive.left, drive.revLeft ? MMLower::DIR::REVERSE : MMLower::DIR::FORWARD);
  mmL.SetDCMotorDir(drive.right, drive.revRight ? MMLower::DIR::REVERSE : MMLower::DIR::FORWARD);
  MiniR4.DriveDC.begin(drive.left, drive.right, drive.revLeft, drive.revRight);
  MiniR4.DriveDC.Move(0, 0);
  driveReady = true;
  lastDriveMode = 0xFF;
}

static void stopAll(bool brake) {
  if (!stmOk) return;
  if (driveReady) { MiniR4.DriveDC.Move(0, 0); MiniR4.DriveDC.brake(brake); }
  for (int i = 0; i < 4; i++) {
    if (lastPower[i]) { mmL.SetDCMotorPower(i + 1, 0); lastPower[i] = 0; }
  }
  lastDriveMode = brake ? rdl::D_BRAKE : rdl::D_COAST;
  lastDriveL = lastDriveR = 0;
  if (taskState == rdl::TS_RUNNING) taskState = rdl::TS_CANCELLED;
}

static void setupSched();
static void beginSensors() {
  MiniR4.I2C1.MXLineTracer._ch = ports.line ? ports.line - 1 : 0;
  if (ports.line) MiniR4.I2C1.MXLineTracer.begin();
  MiniR4.I2C1.MJ5._ch = ports.pad ? ports.pad - 1 : 0;
  if (ports.pad) MiniR4.I2C1.MJ5.begin();
  st.present &= ~(rdl::P_COLOR | rdl::P_DIST);
  if (ports.color) {
    bool ok;
    if (ports.colorV3) { MiniR4.I2C1.MXColorV3._ch = ports.color - 1; ok = MiniR4.I2C1.MXColorV3.begin(); }
    else { MiniR4.I2C1.MXColor._ch = ports.color - 1; ok = MiniR4.I2C1.MXColor.begin(); }
    if (ok) st.present |= rdl::P_COLOR; else fault(rdl::F_I2C);
  }
  if (ports.dist) {
    bool ok;
    if (ports.distV2) { MiniR4.I2C1.MXLaserV2._ch = ports.dist - 1; ok = MiniR4.I2C1.MXLaserV2.begin(); }
    else { MiniR4.I2C1.MXLaser._ch = ports.dist - 1; ok = MiniR4.I2C1.MXLaser.begin(); }
    if (ok) st.present |= rdl::P_DIST; else fault(rdl::F_I2C);
  }
  setupSched();                 // which reads exist depends on the ports
}

static void oledRow(uint8_t row, const char* text) {
  if (row > 3) return;
  if (strncmp(oledRows[row], text, 21) == 0) return;
  strncpy(oledRows[row], text, 21);
  oledRows[row][21] = 0;
  oledDirty = true;
}

static bool oledRedraw() {   // ~10-40 ms on the I2C bus: only when the text changed
  if (!oledDirty) return false;
  oledDirty = false;
  MiniR4.OLED.clearDisplay();
  MiniR4.OLED.setTextSize(1);
  for (int i = 0; i < 4; i++) { MiniR4.OLED.setCursor(0, i * 8); MiniR4.OLED.print(oledRows[i]); }
  MiniR4.OLED.display();
  return true;
}

// The parts of MiniR4.begin() this firmware needs, without its endless
// "Init Error" loop: a missing motor chip becomes a fault the brain can show.
static void hardwareBegin() {
  MiniR4.LED.begin(7);
  MiniR4.LED.setColor(1, 0, 0, 0);
  MiniR4.LED.setColor(2, 0, 0, 0);
  MiniR4.Buzzer.begin(6);
  MiniR4.OLED = Adafruit_SSD1306(128, 32, &Wire1, -1);
  if (MiniR4.OLED.begin(SSD1306_SWITCHCAPVCC, MATRIXMINIR4_OLED_ADDRESS)) st.present |= rdl::P_OLED;
  MiniR4.OLED.setTextColor(SSD1306_WHITE);
  oledRow(1, "waiting for motors");
  oledRedraw();
  stmOk = mmL.Init() == MMLower::RESULT::OK;     // tries for a few seconds
  if (!stmOk) {
    fault(rdl::F_STM32_INIT);
    oledRow(1, "motor chip: no reply");
    return;
  }
  MiniR4.Motion.begin();                          // IMU calibration from data flash
  for (int i = 1; i <= 4; i++) {
    mmL.SetDCMotorSpeedRange(i, 0, 100);
    mmL.SetEncoderResetCounter(i);
    mmL.SetDCMotorPower(i, 0);
    mmL.SetDCMotorDir(i, MMLower::DIR::FORWARD);
    mmL.SetServoAngleRange(i, 0, 180);
  }
  applyDriveSetup();
  oledRow(1, "motor chip ok");
}

// ---------------------------------------------------------------- reads
// One read each; which run when is up to the scheduler (core.h ReadSched).
enum Rd : uint8_t { R_ENC, R_YAW, R_TASK, R_LINE, R_PAD, R_BTN, R_GYRO, R_COLOR, R_DIST, R_ENC_OTHER, R_BATT, R_N };
static io::ReadSched<R_N> sched;
static uint8_t otherIdx = 0;

static uint8_t otherPort(uint8_t which) {   // the non-drive motor ports, in order
  uint8_t k = 0;
  for (uint8_t p = 1; p <= 4; p++) {
    if (p == drive.left || p == drive.right) continue;
    if (k++ == which) return p;
  }
  return 0;
}

static void setupSched() {
  sched.set(R_ENC, 20);   sched.set(R_YAW, 20);   sched.set(R_TASK, 20, false);
  sched.set(R_LINE, 20, ports.line);  sched.set(R_PAD, 30, ports.pad);
  sched.set(R_BTN, 50);   sched.set(R_GYRO, 50);
  sched.set(R_COLOR, 50, ports.color); sched.set(R_DIST, 50, ports.dist);
  sched.set(R_ENC_OTHER, 100); sched.set(R_BATT, 1000);
}

static void readOne(uint8_t r) {
  switch (r) {
    case R_ENC:
      if (stmLive()) { readEnc(drive.left); readEnc(drive.right); }
      break;
    case R_YAW:
      if (stmLive()) { double ro, pi, y; if (stmCall(mmL.GetIMUEuler(ro, pi, y)) && y == y) st.yawCdeg = yawF.feed(lround(y * 100), millis()); }
      break;
    case R_TASK:
      // the motor chip needs a moment to register a new task before it reports it busy
      if (stmLive() && taskState == rdl::TS_RUNNING && millis() - taskStartMs >= 10 && driveTaskDone())
        taskState = rdl::TS_DONE;
      break;
    case R_LINE:
      if (MiniR4.I2C1.MXLineTracer.getAllSensors(st.line)) {   // selects the mux channel
        st.present |= rdl::P_LINE;
        st.lineJunction = MiniR4.I2C1.MXLineTracer.getJunctionType();
      } else {
        st.present &= ~rdl::P_LINE;
      }
      break;
    case R_BATT:
      if (stmLive()) { float v, pc; if (stmCall(mmL.GetPowerInfo(v, pc))) st.battMv = (uint16_t)lroundf(v * 1000); }
      break;
    case R_BTN:
      if (stmLive()) {
        bool b[2] = {false, false};
        if (stmCall(mmL.GetButtonsState(b))) {
          // MiniR4 numbering: button 1 = DOWN, button 2 = UP
          st.buttons = (b[1] ? rdl::B_UP : 0) | (b[0] ? rdl::B_DOWN : 0);
          if (st.buttons != lastButtons) {
            uint8_t changed = st.buttons ^ lastButtons;
            rdl::Evt e{rdl::E_BUTTON, changed, (uint8_t)((st.buttons & changed) ? 1 : 0), micros()};
            send(rdl::T_EVT, &e, sizeof e);
            lastButtons = st.buttons;
          }
        }
      }
      break;
    case R_PAD: {
      bool answered = MiniR4.I2C1.MJ5.update() || MiniR4.I2C1.MJ5.isConnected();
      { // what the receiver says, as a LOG line when it changes (at most ~3 a second):
        // to tell "receiver only, pad off" from "pad on" (MJ5 status bit 0 alone doesn't)
        static char last[48] = ""; static uint32_t lastMs = 0;
        char now[48];
        snprintf(now, sizeof now, "mj5 %s %u %u %u %u %04x", answered ? "on" : "off",
                 MiniR4.I2C1.MJ5.getLX(), MiniR4.I2C1.MJ5.getLY(), MiniR4.I2C1.MJ5.getRX(),
                 MiniR4.I2C1.MJ5.getRY(), MiniR4.I2C1.MJ5.getButtons());
        if (strcmp(now, last) && millis() - lastMs > 300) { strcpy(last, now); lastMs = millis(); logLine(now); }
      }
      if (MiniR4.I2C1.MJ5.isConnected()) {
        st.present |= rdl::P_PAD;
        st.padLx = MiniR4.I2C1.MJ5.getLX(); st.padLy = MiniR4.I2C1.MJ5.getLY();
        st.padRx = MiniR4.I2C1.MJ5.getRX(); st.padRy = MiniR4.I2C1.MJ5.getRY();
        st.padButtons = MiniR4.I2C1.MJ5.getButtons();
      } else {
        st.present &= ~rdl::P_PAD;
      }
      break;
    }
    case R_ENC_OTHER:
      if (stmLive()) {
        uint8_t p = otherPort(otherIdx); otherIdx ^= 1;
        if (p) readEnc(p);
      }
      break;
    case R_COLOR:
      if (st.present & rdl::P_COLOR) {
        if (ports.colorV3) {
          int16_t r, g, b, c;
          MiniR4.I2C1.MXColorV3.readNormalizedRGB(r, g, b, c);
          st.color[0] = r; st.color[1] = g; st.color[2] = b; st.color[3] = c;
          st.colorId = MiniR4.I2C1.MXColorV3.getColorID();
        } else {
          st.colorId = MiniR4.I2C1.MXColor.getColorID();
        }
      }
      break;
    case R_GYRO:
      if (stmLive()) { double x, y, z; if (stmCall(mmL.GetIMUGyro(x, y, z))) st.gyroZCdps = (int16_t)lround(z * 100); }
      break;
    case R_DIST:
      if (st.present & rdl::P_DIST) {
        st.distMm = ports.distV2 ? MiniR4.I2C1.MXLaserV2.getDistance() : MiniR4.I2C1.MXLaser.getDistance();
      }
      break;
  }
}

// Reads for this cycle: the most overdue first, within READ_BUDGET_US.
static const uint32_t READ_BUDGET_US = 6500;
static void readDue(uint32_t cycleStartUs) {
  sched.set(R_TASK, 20, taskState == rdl::TS_RUNNING);
  bool first = true;
  for (;;) {
    uint32_t nowMs = millis(), spent = micros() - cycleStartUs;
    int r = sched.next(nowMs, spent, READ_BUDGET_US, first);
    if (r < 0) break;
    uint32_t t = micros();
    readOne((uint8_t)r);
    sched.done(r, nowMs, micros() - t);
    first = false;
  }
  st.driveTask = taskState;
  st.driveTaskSeq = taskSeq;
}

// ---------------------------------------------------------------- writes
static void applyCmd(uint32_t nowMs) {
  if (!haveCmd || !stmLive()) return;
  // drive pair: send on change, and refresh every 200 ms in case a reply was lost
  bool refresh = nowMs - lastDriveSentMs >= 200;
  if (cmd.driveMode != rdl::D_KEEP && driveReady &&
      (cmd.driveMode != lastDriveMode || cmd.driveL != lastDriveL || cmd.driveR != lastDriveR || refresh)) {
    if (taskState == rdl::TS_RUNNING) taskState = rdl::TS_CANCELLED;   // a direct drive command ends the task
    switch (cmd.driveMode) {
      case rdl::D_COAST: MiniR4.DriveDC.Move(0, 0); MiniR4.DriveDC.brake(false); break;
      case rdl::D_BRAKE: MiniR4.DriveDC.Move(0, 0); MiniR4.DriveDC.brake(true); break;
      case rdl::D_POWER: MiniR4.DriveDC.Move(cmd.driveL, cmd.driveR); break;
      case rdl::D_SYNC:  MiniR4.DriveDC.MoveSync(cmd.driveL, cmd.driveR); break;
    }
    lastDriveMode = cmd.driveMode; lastDriveL = cmd.driveL; lastDriveR = cmd.driveR;
    lastDriveSentMs = nowMs;
  }
  for (int i = 0; i < 4; i++) {
    if (!(cmd.motorMask & (1 << i))) continue;
    // the drive pair is driven above, unless the brain hands it over (KEEP, no task)
    bool pair = (i + 1 == drive.left || i + 1 == drive.right);
    if (pair && (cmd.driveMode != rdl::D_KEEP || taskState == rdl::TS_RUNNING)) continue;
    if (cmd.power[i] != lastPower[i]) { stmCall(mmL.SetDCMotorPower(i + 1, cmd.power[i])); lastPower[i] = cmd.power[i]; }
  }
}

static void stepServos(float dtS) {
  uint8_t changed = ramps.step(dtS);
  if (!changed || !stmLive()) return;
  // one call moves all four (a single ~2 ms exchange); unknown servos keep 90
  stmCall(mmL.SetAllServoAngle(ramps.angle(0), ramps.angle(1), ramps.angle(2), ramps.angle(3)));
  for (int i = 0; i < 4; i++) st.servoDeg[i] = ramps.angle(i);
}

// ---------------------------------------------------------------- requests
static void answer(LinkPort* from, uint8_t seq, uint8_t op, uint8_t status, const void* data = nullptr, size_t len = 0) {
  uint8_t buf[rdl::MAX_PAYLOAD];
  buf[0] = op; buf[1] = status;
  if (len > sizeof buf - 2) len = sizeof buf - 2;
  if (len) memcpy(buf + 2, data, len);
  sendTo(from, rdl::T_RSP, seq, buf, 2 + len);
}

static rdl::Hello hello() {
  rdl::Hello h{};
  h.linkVersion = rdl::VERSION;
  h.resetCause = resetCause;
  h.cycleMs = rdl::CYCLE_MS;
  strncpy(h.fw, FW, sizeof h.fw);
  return h;
}

static void handleReq(LinkPort* from, uint8_t seq, const uint8_t* p, size_t n) {
  if (n < 1) { answer(from, seq, 0, rdl::S_BAD_ARGS); return; }
  uint8_t op = p[0];
  const uint8_t* a = p + 1;
  size_t an = n - 1;
  auto need = [&](size_t k) { if (an < k) { answer(from, seq, op, rdl::S_BAD_ARGS); return false; } return true; };
  auto ok = [&](bool good) { answer(from, seq, op, good ? rdl::S_OK : rdl::S_FAILED); };
  switch (op) {
    case rdl::OP_PING: { rdl::Hello h = hello(); answer(from, seq, op, rdl::S_OK, &h, sizeof h); break; }
    case rdl::OP_DRIVE_SETUP: {
      if (!need(sizeof(rdl::DriveSetup))) return;
      rdl::DriveSetup d; memcpy(&d, a, sizeof d);
      if (d.left < 1 || d.left > 4 || d.right < 1 || d.right > 4 || d.left == d.right) { answer(from, seq, op, rdl::S_BAD_ARGS); return; }
      drive = d; applyDriveSetup(); ok(stmOk); break;
    }
    case rdl::OP_MOTOR_DIR:
      if (!need(2) || a[0] < 1 || a[0] > 4) { if (an >= 2) answer(from, seq, op, rdl::S_BAD_ARGS); return; }
      ok(stmOk && mmL.SetDCMotorDir(a[0], a[1] ? MMLower::DIR::REVERSE : MMLower::DIR::FORWARD) == MMLower::RESULT::OK);
      break;
    case rdl::OP_ENC_RESET: {
      if (!need(1)) return;
      bool good = stmOk;
      for (int i = 0; i < 4; i++) if (a[0] & (1 << i)) {
        good &= mmL.SetEncoderResetCounter(i + 1) == MMLower::RESULT::OK;   // STATE counters stay continuous (EncAcc)
      }
      ok(good); break;
    }
    case rdl::OP_IMU_ZERO: yawF.zeroed(millis()); ok(stmOk && mmL.SetIMUToZero() == MMLower::RESULT::OK); break;
    case rdl::OP_PID: {
      if (!need(sizeof(rdl::PidSet))) return;
      rdl::PidSet s; memcpy(&s, a, sizeof s);
      bool good = stmOk && driveReady;
      if (good) {
        if (s.kind == rdl::PID_SYNC) good = MiniR4.DriveDC.setMoveSyncPID(s.kp, s.ki, s.kd);
        else if (s.kind == rdl::PID_MOVE) good = MiniR4.DriveDC.setMoveGyroPID(s.kp, s.ki, s.kd);
        else if (s.kind == rdl::PID_TURN) good = MiniR4.DriveDC.setTurnGyroPID(s.kp, s.ki, s.kd);
        else { answer(from, seq, op, rdl::S_BAD_ARGS); return; }
      }
      ok(good); break;
    }
    case rdl::OP_PORTS: {
      if (!need(sizeof(rdl::Ports))) return;
      memcpy(&ports, a, sizeof ports);
      st.faults &= ~rdl::F_I2C;
      beginSensors();
      ok(!(st.faults & rdl::F_I2C)); break;
    }
    case rdl::OP_GUARD_SET: {
      if (!need(sizeof(rdl::Guard))) return;
      rdl::Guard g; memcpy(&g, a, sizeof g);
      if (g.id >= 8) { answer(from, seq, op, rdl::S_BAD_ARGS); return; }
      guards.define(g); ok(true); break;
    }
    case rdl::OP_OLED: {
      if (!need(1)) return;
      if (a[0] == 0xFF) {                      // all four rows, 21 bytes each
        if (!need(1 + 4 * 21)) return;
        for (int r = 0; r < 4; r++) { char t[22] = {0}; memcpy(t, a + 1 + r * 21, 21); oledRow(r, t); }
        ok(true); break;
      }
      char t[22] = {0};
      size_t k = an - 1 > 21 ? 21 : an - 1;
      memcpy(t, a + 1, k);
      oledRow(a[0], t); ok(a[0] < 4); break;
    }
    case rdl::OP_BUZZ: {
      if (!need(4)) return;
      uint16_t hz, ms; memcpy(&hz, a, 2); memcpy(&ms, a + 2, 2);
      if (hz) MiniR4.Buzzer.Tone(hz, ms); else MiniR4.Buzzer.NoTone();
      ok(true); break;
    }
    case rdl::OP_LED:
      if (!need(4)) return;
      ok(MiniR4.LED.setColor(a[0], a[1], a[2], a[3]));
      break;
    case rdl::OP_SERVO_RANGE: {
      if (!need(5) || a[0] < 1 || a[0] > 4) { if (an >= 5) answer(from, seq, op, rdl::S_BAD_ARGS); return; }
      uint16_t lo, hi; memcpy(&lo, a + 1, 2); memcpy(&hi, a + 3, 2);
      ok(stmOk && mmL.SetServoPulseRange(a[0], lo, hi) == MMLower::RESULT::OK);
      break;
    }
    case rdl::OP_DRIVE_TASK: {
      if (!need(sizeof(rdl::DriveTask))) return;
      rdl::DriveTask t; memcpy(&t, a, sizeof t);
      if (!stmOk || !driveReady) { answer(from, seq, op, rdl::S_FAILED); return; }
      if (t.zeroImu) { yawF.zeroed(millis()); mmL.SetIMUToZero(); }
      bool br = t.brake != 0;
      uint8_t r = 0xFF;
      switch (t.kind) {
        case rdl::K_GYRO_DEGS: r = MiniR4.DriveDC.MoveGyroDegs(t.a, t.b, t.amount, br, true); break;
        case rdl::K_GYRO_TIME: r = MiniR4.DriveDC.MoveGyroTime(t.a, t.b, t.amount / 1000.0f, br, true); break;
        case rdl::K_TURN_GYRO: r = MiniR4.DriveDC.TurnGyro(t.a, t.b, t.mode, br, true); break;
        case rdl::K_DEGS:      r = MiniR4.DriveDC.MoveDegs(t.a, t.b, t.amount, br, true); break;
        case rdl::K_SYNC_DEGS: r = MiniR4.DriveDC.MoveSyncDegs(t.a, t.b, t.amount, br, true); break;
        default: answer(from, seq, op, rdl::S_BAD_ARGS); return;
      }
      if (r != 0) { taskState = rdl::TS_FAILED; taskSeq = seq; ok(false); return; }
      taskState = rdl::TS_RUNNING; taskSeq = seq;
      taskStartMs = millis();
      lastDriveMode = rdl::D_KEEP;   // the task owns the drive pair now: a CMD that
      cmd.driveMode = rdl::D_KEEP;   // came in before this REQ must not cancel it
      ok(true); break;
    }
    case rdl::OP_LINE_CAL:
      if (!need(1)) return;
      if (!(st.present & rdl::P_LINE)) { ok(false); return; }
      if (a[0]) MiniR4.I2C1.MXLineTracer.startCalibration(); else MiniR4.I2C1.MXLineTracer.endCalibration();
      ok(true); break;
    case rdl::OP_DRIVE_RESET:
      ok(stmOk && driveReady && MiniR4.DriveDC.resetCounter() == 0);
      break;
    default: answer(from, seq, op, rdl::S_UNKNOWN_OP); break;
  }
}

static void handleFrame(LinkPort* from) {
  rdl::Decoder& d = from->dec;
  owner = from;
  switch (d.type()) {
    case rdl::T_CMD: {
      rdl::Cmd c;
      if (!d.as(c)) { fault(rdl::F_RX_ERROR); return; }
      if (c.flags & rdl::CMD_CLEAR_FAULTS) st.faults = 0;
      if (c.flags & rdl::CMD_CLEAR_GUARDS) guards.fired = 0;
      ramps.set(c.servoMask, c.servoDeg, c.servoRate);
      cmd = c; haveCmd = true;
      st.cmdSeq = d.seq();
      wd.feed(millis());
      break;
    }
    case rdl::T_REQ: handleReq(from, d.seq(), d.payload(), d.len()); break;
    case rdl::T_HELLO: { rdl::Hello h = hello(); sendTo(from, rdl::T_HELLO, outSeq++, &h, sizeof h); break; }
    default: break;
  }
}

static void pollPort(LinkPort* p) {
  int budget = 512;                  // bytes per call, so a flood can't stall the cycle
  while (budget-- > 0 && p->s->available()) {
    uint32_t before = p->dec.errors;
    if (p->dec.feed((uint8_t)p->s->read())) handleFrame(p);
    else if (p->dec.errors != before) { st.rxErrors++; fault(rdl::F_RX_ERROR); }
  }
}

// ---------------------------------------------------------------- main
void setup() {
  st.distMm = 0xFFFF;
  st.colorId = -1;
  for (int i = 0; i < 4; i++) st.servoDeg[i] = 90;
  Serial.begin(USB_BAUD);
  Serial2.begin(rdl::BAUD);
  Wire1.begin();
  Wire1.setClock(400000);
  hardwareBegin();
  beginSensors();
  rdl::Hello h = hello();
  sendTo(&usb, rdl::T_HELLO, outSeq, &h, sizeof h);
  sendTo(&brain, rdl::T_HELLO, outSeq++, &h, sizeof h);
  logLine(stmOk ? "io: ready" : "io: ready, motor chip not answering");
}

void loop() {
  static uint32_t nextUs = micros();
  static uint32_t lastHelloMs = 0, lastStepUs = micros();
  static uint32_t pollUs = 0;             // poll time summed over the loop() calls of one cycle

  uint32_t p0 = micros();
  pollPort(&usb);
  pollPort(&brain);
  pollUs += micros() - p0;

  uint32_t now = micros();
  if ((int32_t)(now - nextUs) < 0) return;
  prAdd(PR_POLL, pollUs); pollUs = 0;
  nextUs += rdl::CYCLE_MS * 1000UL;
  if ((int32_t)(now - nextUs) > (int32_t)(rdl::CYCLE_MS * 1000UL)) nextUs = now + rdl::CYCLE_MS * 1000UL;  // fell behind: resync
  uint32_t nowMs = millis();

  st.tUs = now;
  uint32_t t = micros();
  readDue(now);             prAdd(PR_FAST, micros() - t);

  // reflexes, before the brain's command is applied
  if (wd.trip(nowMs)) {
    stopAll(true);
    haveCmd = false;
    fault(rdl::F_WATCHDOG);
    rdl::Evt e{rdl::E_WATCHDOG, 0, 0, now};
    send(rdl::T_EVT, &e, sizeof e);
  }
  bool stop = false;
  uint8_t fired = guards.check(haveCmd ? cmd.guardsArmed : 0, st, stop);
  if (fired) {
    if (stop) { stopAll(true); cmd.driveMode = rdl::D_BRAKE; cmd.driveL = cmd.driveR = 0; }
    for (int i = 0; i < 8; i++) if (fired & (1 << i)) {
      rdl::Evt e{rdl::E_GUARD, (uint8_t)i, 0, now};
      send(rdl::T_EVT, &e, sizeof e);
    }
  }
  st.guardsFired = guards.fired;

  t = micros();
  applyCmd(nowMs);          prAdd(PR_APPLY, micros() - t); t = micros();
  stepServos((now - lastStepUs) / 1e6f);
  prAdd(PR_SERVO, micros() - t);
  lastStepUs = now;
  t = micros();

  bool slowOled = false;
  if (owner == &brain) {           // the brain owns the screen
    slowOled = oledRedraw();
  } else if (cycle % 50 == 0) {    // standalone (bench): own status twice a second
    char row[22];
    snprintf(row, sizeof row, "%s %s", owner == &brain ? "brain" : owner == &usb ? "usb" : "no link",
             st.faults ? "FAULT" : "ok");
    oledRow(2, row);
    snprintf(row, sizeof row, "%.2fV f=%02X", st.battMv / 1000.0, st.faults);
    oledRow(3, row);
    slowOled = oledRedraw();
  }

  prAdd(PR_OLED, micros() - t);
  uint32_t used = micros() - now;
  st.loopUs = used > 65535 ? 65535 : (uint16_t)used;
  if (used > rdl::CYCLE_MS * 1000UL && !slowOled && cycle > 10) fault(rdl::F_OVERRUN);

  t = micros();
  if (owner) send(rdl::T_STATE, &st, sizeof st);
  else if (nowMs - lastHelloMs >= 1000) {
    lastHelloMs = nowMs;
    rdl::Hello h = hello();
    sendTo(&usb, rdl::T_HELLO, outSeq, &h, sizeof h);
    sendTo(&brain, rdl::T_HELLO, outSeq++, &h, sizeof h);
  }
  prAdd(PR_SEND, micros() - t);
  prCycles++;
  prReport(nowMs);
  cycle++;
}
