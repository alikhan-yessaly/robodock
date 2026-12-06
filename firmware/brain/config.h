/*
 * config.h — robot hardware configuration
 *
 * Every port, direction, button, and tuning constant lives here so wiring
 * changes never require touching logic code. Values default to the official
 * MatrixMiniR4 examples (library v1.2.6) — verify on your own robot.
 */
#pragma once

// ---------------------------------------------------------------------------
// Power
// ---------------------------------------------------------------------------
#define BATTERY_CELLS 2            // 18650 x2 (2S), as in every official example

// ---------------------------------------------------------------------------
// Drive base (two DC motors — LOM allows max 2 MATRIX TT / TT Encoder motors)
// Our robot: Right = M1, Left = M2 (both TT encoder motors).
// The *_ID and the MiniR4 member name must refer to the same port.
// ---------------------------------------------------------------------------
#define LEFT_MOTOR_ID   2
#define RIGHT_MOTOR_ID  1
#define LEFT_MOTOR      M2         // MiniR4.M2
#define RIGHT_MOTOR     M1         // MiniR4.M1

// Motor type — pick ONE (from the official MiniR4_DriveDC_Test example).
#define MOTOR_TYPE_TT    1         // Blue TT motors (PPR 545, 200 RPM)
#define MOTOR_TYPE_LEGO  2         // MATRIX LEGO motors (PPR 360, 300 RPM) — NOT LOM-legal
#define MOTOR_TYPE       MOTOR_TYPE_TT

// DEFAULTS ONLY. The live values are params (cal_*) set by the simulator
// app's Robot tab calibration and saved in EEPROM — no re-upload needed.
#define WHEEL_DIAMETER_MM  64.42f  // MATRIX TT wheel, effective -> cal_wheel
                                   // (ADDD wizard 2026-12-03: 501 counted = 496.5 taped)
#define TRACK_WIDTH_MM     196.6f  // effective, from the spin test -> cal_track
                                   // (MA321 kit, robot ADDD 2026-12-03, two runs 196.4/196.6;
                                   //  wider than the 130 mm contact width: the tyres scrub)

// Sign conventions (defaults for cal_imu / cal_enc_l / cal_enc_r):
//   turn the robot LEFT by hand: yaw should increase  -> IMU_YAW_LEFT_POSITIVE 1
//   push it FORWARD by hand: both encoders should rise -> ENC_*_SIGN 1
#ifndef SIMULATOR
#define IMU_YAW_LEFT_POSITIVE 0   // measured on our robot 2026-11-18: yaw falls turning left
#define ENC_LEFT_SIGN   -1        // measured 2026-11-18: encoders count down driving forward
#define ENC_RIGHT_SIGN  -1
#else                             // the simulator's sensors follow the textbook convention
#define IMU_YAW_LEFT_POSITIVE 1
#define ENC_LEFT_SIGN   1
#define ENC_RIGHT_SIGN  1
#endif

// Default autonomous speeds (power, -100..100)
#define DRIVE_SPEED      50
#define TURN_SPEED       35        // tested 2026-12-03: ends ~1.5 deg past 90

// ---------------------------------------------------------------------------
// Servos: factory defaults only. A fresh robot starts with these two; names,
// ports, positions and angles are then set on the website (Setup / Tuning)
// and kept in flash (servos.h).
// ---------------------------------------------------------------------------
#define GRIPPER_SERVO_PORT   4      // RC4: "GRIPPER", positions OPEN / CLOSED
#define GRIPPER_OPEN_ANGLE   90
#define GRIPPER_CLOSE_ANGLE  20
#define GRIPPER_MOVE_MS      400    // time to let the servo reach position
#define ARM_SERVO_PORT       3      // RC3: "ARM", positions UP / DOWN / DIP / ASCEND
#define ARM_UP_ANGLE         90
#define ARM_DOWN_ANGLE       45
#define ARM_DIP_ANGLE        35     // below DOWN: prongs at the floor (Grab)
#define ARM_ASCEND_ANGLE     160    // past UP: arm swung forward to hang
#define ARM_MOVE_MS          400
// Grab with the arm at DOWN = dip-grab: arm dips to DIP, waits GRAB_DIP_MS,
// closes the gripper, waits GRAB_CLOSE_MS, then rises back to DOWN with the
// object. Driving keeps working during it in teleop.
#define GRAB_DIP_MS         300
#define GRAB_CLOSE_MS       350

// ---------------------------------------------------------------------------
// Which optional devices are installed (0 = not fitted: the code skips them
// and nothing reports NOT FOUND). Set to 1 when you plug one in.
// ---------------------------------------------------------------------------
#define HAS_COLOR_SENSOR    0
#define HAS_DISTANCE_SENSOR 0
#define HAS_JOYSTICK        1       // MJ5/MJ2: needed for matches (teleop)

// ---------------------------------------------------------------------------
// Sensors (I2C ports). I2C2 is reserved for the MJ5 receiver (official note).
// Set *_IS_V3 / *_IS_V2 to 0 if you have the older sensor without the
// "V3"/"V2" label — the library uses a different class for those.
// ---------------------------------------------------------------------------
#define COLOR_PORT        I2C1      // MiniR4.I2C1
#define COLOR_SENSOR_IS_V3 1

#define DISTANCE_PORT     I2C3      // MiniR4.I2C3
#define DISTANCE_SENSOR_IS_V2 1

// Distance (mm) below which an object is considered "in front / grabbable"
#define OBJECT_NEAR_MM    80        // TODO: calibrate

// ---------------------------------------------------------------------------
// Joystick (LOM allows MATRIX MJ2 or MJ5 only)
//   MJ5: receiver on I2C2 (official MiniR4_MJ5_MotorCtrl example)
//   MJ2: PS2 protocol, 4p wire to D2, 2p wire to D3 (official PS2 example)
// ---------------------------------------------------------------------------
#define JOYSTICK_MJ5   1
#define JOYSTICK_MJ2   2
#define JOYSTICK_TYPE  JOYSTICK_MJ5
#define MJ5_PORT       I2C2         // MiniR4.I2C2

#define STICK_DEADZONE 8            // raw units around center (128)

// Button mapping (PSB_* masks from the library; identical for MJ2 and MJ5)
#define BTN_ACTIVATE      PSB_TRIANGLE // LOM rule: △ = one-touch activation
#define BTN_ESTOP         PSB_CIRCLE   // emergency stop during autonomous (press without lifting)
// Every other button is set by the bindings (binds.h), from the website.

#define SLOW_PERCENT      40           // drive power scale while slow mode is on

// ---------------------------------------------------------------------------
// Bluetooth (BLE, on the UNO R4 WiFi's ESP32-S3) and the request protocol.
// The website connects over Bluetooth; tools/robodock over the USB cable.
// Match mode (radio off): power on with UP held. Radio back on: DOWN held.
// ---------------------------------------------------------------------------
#define PROTO_VERSION   3      // bump when requests or replies change shape (docs/protocol.md)
#define BLE_POLL_MS     100    // each BLE.poll() costs ~4.5 ms (ESP32 round trip): not every loop
#define BLE_CHUNK       244    // bytes per notification (the library cuts it to the link's MTU-3)
#define BLE_REPLY_CAP   8192   // reply buffer (ESP32: plenty of RAM). Bigger read-only replies are sent in windows,
                               // regenerated per window: a reply that changes between windows (/status) breaks, so keep it bigger
#define BLE_LINE_MAX    512    // longest request line

// Firmware version: build_id.h is written by tools/robodock (git describe).
#if __has_include("build_id.h")
  #include "build_id.h"
#endif
#if __has_include("fw_version.h")
  #include "fw_version.h"     // tools/robodock2 build brain --version X
#endif
#ifndef FW_VERSION
  #define FW_VERSION "2.0.0-alpha.1"   // brain firmware version (OLED at boot, /hello, /status)
#endif
#ifndef BUILD_ID
  #define BUILD_ID __DATE__ " " __TIME__
#endif

// ---------------------------------------------------------------------------
// Match timing (MARC LOM 2027 Season Rules §3.1)
// ---------------------------------------------------------------------------
#define MATCH_AUTO_MS        30000UL   // Exploration Period
#define AUTO_SAFETY_MS       28500UL   // robot stops itself before this (rule: within 30 s)
#define MATCH_TOTAL_MS       150000UL  // 2:30 match
#define MATCH_OCCUPATION_MS  120000UL  // last 30 s = Occupation Period
