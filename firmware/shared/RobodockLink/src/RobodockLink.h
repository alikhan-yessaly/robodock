// RobodockLink: the binary link between the brain (ESP32-S3) and the I/O
// middleman (RA4M1) on the MATRIX Mini R4.
//
// Header only, no Arduino calls: both firmwares and the host tests (tests/)
// compile this same file. tools/robodock2 has a Python twin (rdlink.py); the
// cross test in tests/ keeps the two byte-identical.
//
// Wire format, one frame:
//   COBS( ver | type | seq | payload... | crc16 lo | crc16 hi ) 0x00
// crc16 = CRC-16/CCITT-FALSE over ver..payload. COBS removes every 0x00 from
// the frame, so 0x00 only ever ends a frame: a lost byte costs one frame and
// the decoder is back in sync at the next 0x00.
//
// Both chips are little-endian and the structs are packed, so a payload is the
// struct's bytes as they sit in memory.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>

namespace rdl {

constexpr uint8_t  VERSION     = 1;      // bump when a struct below changes shape
constexpr size_t   MAX_PAYLOAD = 120;
constexpr size_t   HEADER      = 3;      // ver, type, seq
constexpr size_t   MAX_RAW     = HEADER + MAX_PAYLOAD + 2;
// COBS adds one byte per 254 plus one; then the 0x00 delimiter.
constexpr size_t   MAX_FRAME   = MAX_RAW + MAX_RAW / 254 + 2;
constexpr uint32_t BAUD        = 1000000;  // Serial2; USB Serial ignores it

enum Type : uint8_t {
  T_HELLO = 1,   // RA4M1 -> brain: at boot, then once a second until a CMD arrives
  T_STATE = 2,   // RA4M1 -> brain: every cycle (100 Hz)
  T_CMD   = 3,   // brain -> RA4M1: every cycle
  T_REQ   = 4,   // brain -> RA4M1: setup and slow actions
  T_RSP   = 5,   // RA4M1 -> brain: answer to a REQ, same seq
  T_EVT   = 6,   // RA4M1 -> brain: something happened (guard, watchdog, fault)
  T_LOG   = 7,   // either way: a line of text for the log
};

#pragma pack(push, 1)

// ---- HELLO ----------------------------------------------------------------
struct Hello {
  uint8_t  linkVersion;   // VERSION of the sender
  uint8_t  resetCause;    // RC_*
  uint16_t cycleMs;       // the sender's STATE period
  char     fw[24];        // firmware version, NUL padded
};
enum ResetCause : uint8_t { RC_POWER = 0, RC_PIN = 1, RC_WATCHDOG = 2, RC_SOFTWARE = 3, RC_OTHER = 4 };

// ---- STATE ----------------------------------------------------------------
// Faults (STATE.faults, latched until the brain clears them with CMD_CLEAR_FAULTS)
enum Fault : uint8_t {
  F_STM32_TIMEOUT = 1 << 0,  // a reply from the motor chip did not come in time
  F_WATCHDOG      = 1 << 1,  // no CMD for WATCHDOG_MS: motors were stopped
  F_I2C           = 1 << 2,  // a sensor stopped answering
  F_OVERRUN       = 1 << 3,  // a cycle took longer than its period
  F_RX_ERROR      = 1 << 4,  // a bad frame (CRC, size, version) arrived
  F_STM32_INIT    = 1 << 5,  // the motor chip never answered at boot
};
enum Buttons : uint8_t { B_UP = 1 << 0, B_DOWN = 1 << 1 };
enum Present : uint8_t {     // which optional sensors answered this cycle
  P_LINE = 1 << 0, P_PAD = 1 << 1, P_COLOR = 1 << 2, P_DIST = 1 << 3, P_OLED = 1 << 4,
};

struct State {
  uint32_t tUs;           // RA4M1 micros() when the cycle's reads began
  uint8_t  cmdSeq;        // seq of the last CMD applied
  uint8_t  faults;        // Fault bits
  uint8_t  present;       // Present bits
  uint8_t  buttons;       // Buttons bits (board UP / DOWN)
  int32_t  encDeg[4];     // encoder angle per motor port 1..4, degrees
  int16_t  yawCdeg;       // IMU yaw, 1/100 degree, -18000..18000
  int16_t  gyroZCdps;     // IMU gyro Z, 1/100 degree per second
  uint16_t battMv;        // battery voltage, mV
  uint8_t  line[10];      // line sensor channels, 0..255
  uint8_t  padLx, padLy, padRx, padRy;  // MJ5 sticks, 0..255, 128 centre
  uint16_t padButtons;    // MJ5 button bits as the library reports them
  uint16_t distMm;        // laser distance, 0xFFFF when not fitted
  int16_t  color[4];      // colour sensor R, G, B, C (normalised)
  int8_t   colorId;       // colour sensor's own colour id, -1 none
  uint8_t  servoDeg[4];   // servo angle being commanded now (after ramping)
  uint8_t  guardsFired;   // guard bits that fired since the last CMD_CLEAR_GUARDS
  uint16_t loopUs;        // how long the last cycle's work took
  uint16_t rxErrors;      // bad frames received, total (wraps)
  uint8_t  driveTask;     // TaskState of the last OP_DRIVE_TASK
  uint8_t  driveTaskSeq;  // REQ seq of that task, so the brain knows which one ended
  uint8_t  lineJunction;  // line tracer's junction type (getJunctionType), 0 none
};
enum TaskState : uint8_t { TS_IDLE = 0, TS_RUNNING = 1, TS_DONE = 2, TS_CANCELLED = 3, TS_FAILED = 4 };

// ---- CMD ------------------------------------------------------------------
enum DriveMode : uint8_t {
  D_KEEP  = 0,  // leave the drive pair as it is
  D_COAST = 1,  // stop, motors free
  D_BRAKE = 2,  // stop, motors braked
  D_POWER = 3,  // drive pair at driveL / driveR power, no sync (DriveDC.Move)
  D_SYNC  = 4,  // drive pair with the motor chip's left/right sync (DriveDC.MoveSync)
};
enum CmdFlags : uint8_t {
  CMD_CLEAR_FAULTS = 1 << 0,
  CMD_CLEAR_GUARDS = 1 << 1,
};
struct Cmd {
  uint8_t driveMode;      // DriveMode
  int8_t  driveL, driveR; // -100..100
  uint8_t motorMask;      // ports 1..4 (bit 0 = port 1) driven by power[] below
  int8_t  power[4];       // -100..100, ports not in motorMask are left alone
  uint8_t servoMask;      // servos 1..4 to move toward servoDeg[]
  uint8_t servoDeg[4];    // target angle, 0..180
  uint8_t servoRate[4];   // degrees per second / 4 (1..255 = 4..1020 deg/s), 0 = jump
  uint8_t guardsArmed;    // guard bits active this cycle (see Guard)
  uint8_t flags;          // CmdFlags
};

// ---- REQ / RSP --------------------------------------------------------------
// REQ payload: op, then the op's arguments. RSP payload: op, status, then data.
enum Op : uint8_t {
  OP_PING        = 1,   // -> RSP data: Hello
  OP_DRIVE_SETUP = 2,   // DriveSetup
  OP_MOTOR_DIR   = 3,   // port, reverse(0/1)
  OP_ENC_RESET   = 4,   // port mask
  OP_IMU_ZERO    = 5,   // (none)
  OP_PID         = 6,   // PidSet
  OP_PORTS       = 7,   // Ports
  OP_GUARD_SET   = 8,   // Guard
  OP_OLED        = 9,   // row (0..3), text (rest of payload, up to 21 chars)
  OP_BUZZ        = 10,  // hz (u16), ms (u16)
  OP_LED         = 11,  // index (1..2), r, g, b
  OP_SERVO_RANGE = 12,  // servo (1..4), minUs (u16), maxUs (u16)
  OP_STM32_RAW   = 13,  // reserved
  OP_DRIVE_TASK  = 14,  // DriveTask: a closed-loop move run by the motor chip; STATE.driveTask follows it
  OP_DRIVE_RESET = 15,  // (none): zero the drive pair's counter (DriveDC.resetCounter)
  OP_LINE_CAL    = 16,  // 1 = start the line tracer's calibration, 0 = end it
};
enum Status : uint8_t { S_OK = 0, S_BAD_ARGS = 1, S_FAILED = 2, S_UNKNOWN_OP = 3, S_BUSY = 4 };

struct DriveSetup {
  uint8_t  left, right;          // motor ports 1..4
  uint8_t  revLeft, revRight;    // 0/1
  uint16_t ppr;                  // encoder pulses per rev (TT: 545, LEGO: 360)
  uint16_t maxRpm;               // TT: 200, LEGO: 300
};
// Closed-loop moves the motor chip runs by itself (MatrixMiniR4 DriveDC, async).
// A CMD with a driveMode other than D_KEEP cancels a running task.
enum TaskKind : uint8_t {
  K_GYRO_DEGS = 1,   // MoveGyroDegs(a = power, b = target yaw, amount = degrees)
  K_GYRO_TIME = 2,   // MoveGyroTime(a = power, b = target yaw, amount = ms)
  K_TURN_GYRO = 3,   // TurnGyro(a = power, b = target yaw, mode: 0 one wheel, 1 both)
  K_DEGS      = 4,   // MoveDegs(a = left, b = right, amount = degrees)
  K_SYNC_DEGS = 5,   // MoveSyncDegs(a = left, b = right, amount = degrees)
};
struct DriveTask {
  uint8_t  kind;      // TaskKind
  int16_t  a, b;
  uint16_t amount;
  uint8_t  brake;     // 1 = brake at the end, 0 = coast
  uint8_t  mode;      // K_TURN_GYRO only
  uint8_t  zeroImu;   // 1 = zero the IMU yaw first (targets are then relative to here)
};
enum PidKind : uint8_t { PID_SYNC = 0, PID_MOVE = 1, PID_TURN = 2 };
struct PidSet { uint8_t kind; float kp, ki, kd; };
struct Ports {                   // which MATRIX port each sensor is on, 0 = none
  uint8_t line;                  // I2C1..4
  uint8_t pad;                   // I2C1..4 (MJ5 receiver)
  uint8_t color;                 // I2C1..4
  uint8_t dist;                  // I2C1..4
  uint8_t colorV3, distV2;       // 1 = the V3 colour / V2 laser model
};
// A guard is a reflex the RA4M1 checks every cycle while armed: when its
// condition holds, it stops the drive pair (if stop) and latches its bit in
// STATE.guardsFired. The brain arms guards per cycle in CMD.guardsArmed.
enum GuardSource : uint8_t {
  G_LINE_ANY = 1,   // any line channel past threshold
  G_LINE_CH  = 2,   // channel `channel` past threshold
  G_DIST     = 3,   // laser distance (mm) past threshold
  G_BUTTON   = 4,   // board button mask `channel` pressed
};
enum GuardCmp : uint8_t { G_ABOVE = 0, G_BELOW = 1 };
struct Guard {
  uint8_t  id;        // 0..7 -> bit in guardsArmed / guardsFired
  uint8_t  source;    // GuardSource
  uint8_t  channel;
  uint8_t  cmp;       // GuardCmp
  uint16_t threshold;
  uint8_t  stop;      // 1 = brake the drive pair when it fires
};

// ---- EVT ----------------------------------------------------------------------
enum EvtKind : uint8_t {
  E_GUARD = 1,       // a = guard id
  E_WATCHDOG = 2,    // motors stopped for lack of CMD
  E_FAULT = 3,       // a = fault bits newly set
  E_BUTTON = 4,      // a = button bits, b = 1 pressed / 0 released
};
struct Evt { uint8_t kind, a, b; uint32_t tUs; };

#pragma pack(pop)

static_assert(sizeof(Hello) <= MAX_PAYLOAD, "Hello too big");
static_assert(sizeof(State) <= MAX_PAYLOAD, "State too big");
static_assert(sizeof(Cmd)   <= MAX_PAYLOAD, "Cmd too big");
static_assert(sizeof(State) == 69, "State layout changed: bump VERSION and the Python twin");
static_assert(sizeof(Cmd)   == 19, "Cmd layout changed: bump VERSION and the Python twin");

constexpr uint16_t WATCHDOG_MS = 100;   // RA4M1 stops the motors this long after the last CMD
constexpr uint16_t CYCLE_MS    = 10;    // STATE period

// ---- CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) -----------------------------
inline uint16_t crc16(const uint8_t* p, size_t n, uint16_t crc = 0xFFFF) {
  while (n--) {
    crc ^= (uint16_t)(*p++) << 8;
    for (int i = 0; i < 8; i++) crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
  }
  return crc;
}

// ---- COBS -------------------------------------------------------------------------
// Encodes n bytes into out (room for n + n/254 + 1). Returns the encoded length,
// without the 0x00 delimiter.
inline size_t cobsEncode(const uint8_t* in, size_t n, uint8_t* out) {
  size_t w = 1, codeAt = 0;
  uint8_t code = 1;
  for (size_t i = 0; i < n; i++) {
    if (in[i] == 0) {
      out[codeAt] = code; codeAt = w++; code = 1;
    } else {
      out[w++] = in[i]; code++;
      if (code == 0xFF) { out[codeAt] = code; codeAt = w++; code = 1; }
    }
  }
  out[codeAt] = code;
  return w;
}

// Decodes n bytes (no delimiter) into out. Returns the decoded length, or
// SIZE_MAX when the input is not valid COBS or does not fit in cap.
inline size_t cobsDecode(const uint8_t* in, size_t n, uint8_t* out, size_t cap) {
  size_t r = 0, w = 0;
  while (r < n) {
    uint8_t code = in[r++];
    if (code == 0) return (size_t)-1;
    for (uint8_t i = 1; i < code; i++) {
      if (r >= n || in[r] == 0 || w >= cap) return (size_t)-1;
      out[w++] = in[r++];
    }
    if (code != 0xFF && r < n) {
      if (w >= cap) return (size_t)-1;
      out[w++] = 0;
    }
  }
  return w;
}

// ---- Frames --------------------------------------------------------------------------
// Builds one frame into out (MAX_FRAME bytes), delimiter included. Returns its
// length, or 0 when the payload is too big.
inline size_t encodeFrame(uint8_t type, uint8_t seq, const void* payload, size_t len, uint8_t* out) {
  if (len > MAX_PAYLOAD) return 0;
  uint8_t raw[MAX_RAW];
  raw[0] = VERSION; raw[1] = type; raw[2] = seq;
  if (len) memcpy(raw + HEADER, payload, len);
  uint16_t c = crc16(raw, HEADER + len);
  raw[HEADER + len] = (uint8_t)(c & 0xFF);
  raw[HEADER + len + 1] = (uint8_t)(c >> 8);
  size_t n = cobsEncode(raw, HEADER + len + 2, out);
  out[n++] = 0;
  return n;
}

// Byte-at-a-time decoder. feed() returns true when a whole, valid frame has
// arrived; type()/seq()/payload()/len() describe it until the next feed().
class Decoder {
 public:
  bool feed(uint8_t b) {
    if (b != 0) {
      if (n_ < sizeof(buf_)) buf_[n_++] = b; else overflow_ = true;
      return false;
    }
    size_t got = n_; bool over = overflow_;
    n_ = 0; overflow_ = false;
    if (got == 0) return false;                 // two delimiters in a row
    if (over) { errors++; return false; }
    size_t m = cobsDecode(buf_, got, raw_, sizeof(raw_));
    if (m == (size_t)-1 || m < HEADER + 2) { errors++; return false; }
    uint16_t c = crc16(raw_, m - 2);
    if ((uint8_t)(c & 0xFF) != raw_[m - 2] || (uint8_t)(c >> 8) != raw_[m - 1]) { errors++; return false; }
    if (raw_[0] != VERSION) { versionErrors++; errors++; return false; }
    len_ = m - HEADER - 2;
    frames++;
    return true;
  }
  uint8_t type() const { return raw_[1]; }
  uint8_t seq() const { return raw_[2]; }
  const uint8_t* payload() const { return raw_ + HEADER; }
  size_t len() const { return len_; }
  // Copies the payload into a struct when the sizes match exactly.
  template <class T> bool as(T& t) const {
    if (len_ != sizeof(T)) return false;
    memcpy(&t, payload(), sizeof(T));
    return true;
  }
  uint32_t frames = 0, errors = 0, versionErrors = 0;

 private:
  uint8_t buf_[MAX_FRAME];
  uint8_t raw_[MAX_RAW];
  size_t n_ = 0, len_ = 0;
  bool overflow_ = false;
};

}  // namespace rdl
