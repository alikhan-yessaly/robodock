#include "params.h"
#include "store.h"
#include "config.h"

namespace {
  struct Row { const char* key; int def; int lo; int hi; uint8_t dec; uint8_t setup; };

  // Lower-controller PID defaults: the official MiniR4_DriveDC_Test example.
#if MOTOR_TYPE == MOTOR_TYPE_LEGO
  const int TP = 22750, TI = 20, TD = 1540, MP = 520, MI = 0, MD = 150, SP = 2, SI = 0, SD = 4;
  const int MOT_L_REV = 1, MOT_R_REV = 0;
#else
  const int TP = 22750, TI = 80, TD = 250, MP = 6010, MI = 0, MD = 2150, SP = 20, SI = 0, SD = 40;
  const int MOT_L_REV = 0, MOT_R_REV = 1;
#endif

  // Order must match Params::Id.
  const Row TABLE[Params::COUNT] = {
    { "drive_speed",    DRIVE_SPEED,    10,  100, 0 },
    { "turn_speed",     TURN_SPEED,     10,  100, 0 },
    { "near_mm",        OBJECT_NEAR_MM, 20,  500, 0 },
    { "cal_wheel",  (int)(WHEEL_DIAMETER_MM * 100), 3000, 12000, 2, 1 },
    { "cal_track",  (int)(TRACK_WIDTH_MM * 10),      500,  3500, 1, 1 },
    { "cal_imu",    IMU_YAW_LEFT_POSITIVE ? 1 : -1,   -1,     1, 0, 1 },
    { "cal_enc_l",  ENC_LEFT_SIGN,                    -1,     1, 0, 1 },
    { "cal_enc_r",  ENC_RIGHT_SIGN,                   -1,     1, 0, 1 },
    { "cal_mot_l",  MOT_L_REV,                         0,     1, 0, 1 },
    { "cal_mot_r",  MOT_R_REV,                         0,     1, 0, 1 },
    { "pid_turn_p", TP, 0, 100000, 3 },
    { "pid_turn_i", TI, 0,  20000, 3 },
    { "pid_turn_d", TD, 0,  50000, 3 },
    { "pid_move_p", MP, 0,  50000, 3 },
    { "pid_move_i", MI, 0,  10000, 3 },
    { "pid_move_d", MD, 0,  20000, 3 },
    { "pid_sync_p", SP, 0,   1000, 3 },
    { "pid_sync_i", SI, 0,   1000, 3 },
    { "pid_sync_d", SD, 0,   1000, 3 },
    { "arc_k",      53, 10,  100, 0 },   // arc test, robot ADDD 2026-12-03
    { "flow_ramp",  60,  5,  200, 0 },
    { "flow_kp",   150,  0, 1000, 2 },
    { "arc_kp",    200,  0, 1000, 2 },
    // Defaults follow the MARC LOM example robot: line sensor I2C1, MJ5 I2C2,
    // colour I2C3, distance I2C4.
    { "port_mot_l",  LEFT_MOTOR_ID,      1, 4, 0, 1 },
    { "port_mot_r",  RIGHT_MOTOR_ID,     1, 4, 0, 1 },
    { "port_line",   1, 1, 4, 0, 1 },
    { "port_mj5",    2, 1, 4, 0, 1 },
    { "port_color",  3, 1, 4, 0, 1 },
    { "port_dist",   4, 1, 4, 0, 1 },
    { "has_line",    1, 0, 1, 0, 1 },
    { "has_color",   HAS_COLOR_SENSOR,    0, 1, 0, 1 },
    { "has_dist",    HAS_DISTANCE_SENSOR, 0, 1, 0, 1 },
    { "line_thr",    50, 0, 100, 0, 0 },
    { "stick_fwd",    2, -4, 4, 0, 0 },
    { "stick_turn",   3, -4, 4, 0, 0 },
    // 2S 18650 pack: 8.4 V full, 6.8 V empty (MatrixMiniR4 setBattCell(2)). 7.00 V is
    // about 3.5 V a cell: roughly 15 % left, time to swap or charge.
    { "batt_warn",  700, 0, 1500, 2, 0 },
    // Measured on robot ADDD: the overrun grows about linearly with power above ~18
    // (4 mm at 30, 11 at 50, 19 at 75). 0 = no correction; Setup > Calibration measures it.
    { "stop_mm",     11, 0,  100, 0, 0 },   // taped on robot ADDD 2026-12-03
    // A hard brake from power 75 locks the wheels and the robot twists ~4 deg (ADDD);
    // 100 mm lands 75 and 50 within ~4 mm by tape, 60 left 75 about 12 mm long.
    { "soft_mm",    100, 0,  300, 0, 0 },
    { "tele_drive", 100, 10, 100, 0, 0 },   // 100 / 100: the sticks as they were before these settings
    { "tele_turn",  100, 10, 100, 0, 0 },
    // A turn whose PID output drops below the power the wheels need to break free stops
    // a few degrees short and the chip never reports done: 2.0 deg and still = done.
    { "turn_tol",    20, 0,  100, 1, 0 },
    { "turn_ms",   1500, 0, 10000, 0, 0 },
    // 7.60 V: a 2S pack in the middle of its range. 8.4 V -> power x0.90, 6.0 V -> x1.27.
    { "vref",       760, 0,  900, 2, 0 },
    { "min_pow",     18, 5,   60, 0, 0 },   // the fixed floor own-loop moves used before
    { "min_pow_turn", 25, 5,  80, 0, 0 },
    { "tele_ramp",   30, 0,  200, 2, 0 },
  };

  int values[Params::COUNT];
  uint32_t storedSum = 0;      // checksum of what flash holds (= what the next boot loads)
  uint32_t sum() {             // FNV-1a over values (RAM is tight: no second copy)
    uint32_t h = 2166136261u;
    const uint8_t* b = (const uint8_t*)values;
    for (size_t i = 0; i < sizeof values; i++) h = (h ^ b[i]) * 16777619u;
    return h;
  }
  unsigned ver = 1;

  // EEPROM layout: magic, count, values[]. Bump MAGIC when TABLE changes meaning.
  // Starts at 128: the MatrixMiniR4 library keeps its IMU calibration at
  // EEPROM 50..73 (MiniR4Motion.h), which a table starting at 0 would
  // overwrite once it grows past 10 parameters.
  const uint32_t MAGIC = 0x4D474F34;  // "MGO4"
  const int ADDR = 128;
}

void Params::resetDefaults() {
  for (int i = 0; i < COUNT; i++) values[i] = TABLE[i].def;
  ver++;
}

void Params::load() {
  resetDefaults();
  uint32_t magic = 0;
  int count = 0;
  Store::get(ADDR, magic);
  Store::get(ADDR + 4, count);
  // Empty or different layout: defaults. Rows are only ever appended, so a
  // shorter table from an older build loads its rows and keeps the new defaults.
  if (magic != MAGIC || count <= 0 || count > COUNT) return;
  for (int i = 0; i < count; i++) {
    int v;
    Store::get(ADDR + 8 + i * (int)sizeof(int), v);
    set(i, v);
  }
  storedSum = count < COUNT ? ~sum() : sum();   // new rows: not saved yet
}

static_assert(128 + 8 + 4 * Params::COUNT <= 400, "params overlap the picked-auto bytes (store.h)");

bool Params::save() {
  struct { uint32_t magic; int count; int v[COUNT]; } blk = { MAGIC, (int)COUNT, {} };
  memcpy(blk.v, values, sizeof(values));
  if (!Store::put(ADDR, blk)) return false;   // one flash block write, not one per byte
  storedSum = sum();
  return true;
}

int Params::get(Id id) { return values[id]; }

bool Params::set(int idx, int value) {
  if (idx < 0 || idx >= COUNT) return false;
  int v = constrain(value, TABLE[idx].lo, TABLE[idx].hi);
  if (TABLE[idx].lo == -1 && TABLE[idx].hi == 1 && v == 0) v = 1;  // signs: never 0
  if (values[idx] != v) { values[idx] = v; ver++; }
  return true;
}

const char* Params::key(int idx) { return (idx >= 0 && idx < COUNT) ? TABLE[idx].key : ""; }
int Params::minOf(int idx) { return TABLE[idx].lo; }
int Params::maxOf(int idx) { return TABLE[idx].hi; }
int Params::decOf(int idx) { return TABLE[idx].dec; }
int Params::defOf(int idx) { return TABLE[idx].def; }
bool Params::hidden(int idx) { return idx >= 0 && idx < COUNT && TABLE[idx].key[0] == '_'; }
bool Params::isSetup(int idx) { return idx >= 0 && idx < COUNT && TABLE[idx].setup; }

uint8_t Ports::motL, Ports::motR;
int8_t  Ports::line, Ports::mj5, Ports::color, Ports::dist;
bool    Ports::hasLine, Ports::hasColor, Ports::hasDist;
void Ports::load() {
  using namespace Params;
  motL = get(P_PORT_MOT_L); motR = get(P_PORT_MOT_R);
  line = get(P_PORT_LINE) - 1; mj5 = get(P_PORT_MJ5) - 1;
  color = get(P_PORT_COLOR) - 1; dist = get(P_PORT_DIST) - 1;
  hasLine = get(P_HAS_LINE); hasColor = get(P_HAS_COLOR); hasDist = get(P_HAS_DIST);
}
unsigned Params::version() { return ver; }
bool Params::saved() { return sum() == storedSum; }

int Params::find(const char* k) {
  for (int i = 0; i < COUNT; i++)
    if (strcmp(k, TABLE[i].key) == 0) return i;
  return -1;
}
