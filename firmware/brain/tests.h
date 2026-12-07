/*
 * tests.h — one-button robot tests for bring-up, calibration and tuning.
 * Started from the simulator app (Robot tab), the robot's web page
 * (/test?id=..&a=..&b=..) or `tools/robodock console "<name> [a] [b]"`.
 * The same code runs in the simulator, so a test can be compared 1:1.
 *
 *   straight  a=mm (1000)  b=speed      gyro straight drive: distance, heading error
 *   turn      a=deg (90)   b=speed      gyro turn in place: error, overshoot, settle time
 *   spin      a=turns (3)  b=power (40) raw spin in place: effective track width
 *   steps     -                         raw power steps (+ramp): dead band, speed per power
 *   still     a=s (20)                  robot still: gyro drift
 *   pulse     a=power (25)              each wheel alone: direction + port check
 *   grip      a=1 open / 2 close
 *   arc       a=radius mm (200) b=max power (75)  raw-power arcs at rising power, 90 deg each:
 *                                      gyro vs encoder turn per power = where it starts to skid -> arc_k
 *   breakaway -                         slow power ramps from standing, straight then spin on the spot:
 *                                      the power where the wheels break free -> min_pow, min_pow_turn
 *
 * Every test stops on the web STOP, joystick ○, or after 28.5 s.
 * Result: a "key=value ..." line (status "test", Serial "TEST name: ...").
 * Recorded (100 samples, 20-50 ms apart): time, commanded power, both encoders, yaw — read it
 * with GET /rec (CSV) for plots and for fitting the simulator's physics.
 */
#pragma once
#include <Arduino.h>

namespace Tests {
  enum Id { T_NONE, T_STRAIGHT, T_TURN, T_SPIN, T_STEPS, T_STILL, T_PULSE, T_GRIP, T_ARC, T_BREAK, T_COUNT };
  const char* name(int id);
  int  find(const char* name);           // -1 if unknown
  void run(int id, int a, int b);        // blocking; leaves the robot stopped
  int  seq();                            // increments when a test finishes
  int  lastId();
  const String& result();
}

namespace Rec {
  // 10 bytes: ms since start, commanded power, encoder degrees since start, yaw x10
  struct Sample { uint16_t t; int8_t cl, cr; int16_t el, er; int16_t yaw10; };
  void start(uint16_t periodMs);
  void stop();
  void mark(int left, int right);        // commanded power, stored with each sample
  void sample(long encL, long encR, float yawDeg);   // called by Odom::update
  int  count();
  const Sample& at(int i);
}
