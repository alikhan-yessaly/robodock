#pragma once
/**
 * @file servos.h
 * @brief Named servos and named positions, set from the website, kept in flash.
 *
 * Servo s (0..3) is the one plugged into RC(s+1). A servo with an empty name
 * is not used. Each has up to POSITIONS named angles ("OPEN" = 90); slots
 * are stable ids: deleting a position leaves its slot empty, so paths and
 * buttons that point at other positions keep working.
 *
 * Grab (dip, close, rise) and Release use the servos and positions picked in
 * its own setting (grabCfg), by slot, so any names work. Robots saved before
 * it existed get it from the old roles and names (gripper OPEN / CLOSED, arm
 * DOWN / DIP) once at boot. Roles are kept only so old backups still load.
 * Everything else is generic: "servo S to position P" or "servo S to angle A".
 *
 * Names: A-Z, 0-9 and _, up to 8 characters (the OLED shows only ASCII).
 * At boot every servo goes to its boot position, so "where is it" is known.
 *
 * Requests (net.cpp):
 *   `/servos`                           servo table + where each one is now
 *   `/servo?s=S&p=P` | `&a=ANGLE`       move now (READY / free play)
 *   `/servo?grab=1`                     run Grab now
 *   `/servocfg?s=S&name=&role=&boot=&lo=&hi=&ms=&hs=&sm=`   change a servo (any subset);
 *                                       hs = hold speed deg/s (1..255), sm = step list
 *                                       (bit p: position p is a step, 0..63)
 *   `/pos?s=S&p=P&name=&a=`             set a position; name= (empty) deletes it
 *   `/grabcfg?gs=&close=&open=&as=&dip=&down=&only=`   which servo / positions Grab
 *                                       uses (any subset; -1 = none). only=1: dip only when
 *                                       the arm is at its return position
 *   `/save`                             saves servos with the params
 *
 * Servo buttons (binds.h SERVO_BTN) step through a servo's positions in angle
 * order (only those in its step list) and fine-move it while held, at its
 * hold speed.
 *
 * Flash 3712..4031, hold speeds and step lists 536..547, Grab 548..559 (map: store.h).
 */
#include <Arduino.h>

namespace Servos {
  const int COUNT = 4;          ///< RC1..RC4
  const int POSITIONS = 6;
  const int NAME_LEN = 8;
  const uint8_t NONE = 255;     ///< "no position": at a raw angle, or not found
  enum Role : uint8_t { R_NONE, R_GRIPPER, R_ARM, ROLE_COUNT };

  void load();                  ///< at boot, then every used servo goes to its boot position
  bool save();
  void defaults();
  bool saved();                 ///< nothing to save

  bool used(int s);
  const char* name(int s);
  uint8_t role(int s);
  uint8_t boot(int s);
  int lo(int s);
  int hi(int s);
  int moveMs(int s);
  const char* posName(int s, int p);   ///< "" = empty slot
  int posAngle(int s, int p);
  bool posUsed(int s, int p);

  bool setName(int s, const char* n);  ///< false: bad characters / length
  bool setRole(int s, int r);          ///< a role is held by one servo at a time
  bool setBoot(int s, int p);
  bool setLimits(int s, int lo, int hi);
  bool setMoveMs(int s, int ms);
  bool setPos(int s, int p, const char* n, int angle);   ///< n == nullptr: keep the name
  bool clearPos(int s, int p);
  int holdSpeed(int s);                ///< deg/s while a servo button is held
  uint8_t stepMask(int s);             ///< bit p: position p is in the step list
  bool setHold(int s, int speed, int mask);   ///< speed 1..255, mask 0..63; < 0: keep
  /// Next step-list position above (up) or below the angle the servo is at,
  /// by angle (clamped to its limits); NONE if there is none.
  uint8_t stepFrom(int s, bool up);

  /// Move servo s to position p (no-op if unused). wait: block for moveMs.
  void go(int s, int p, bool wait = false);
  void goAngle(int s, int angle, bool wait = false);   ///< clamped to lo..hi
  uint8_t at(int s);            ///< position last commanded, NONE after goAngle
  int angle(int s);             ///< angle last commanded
  int findRole(uint8_t r);      ///< servo with role r, -1 if none
  int findPos(int s, const char* n);   ///< position index by name, -1 if none
  bool isAt(int s, const char* posName);
  unsigned version();           ///< bumped on every config change (site refetches)

  const char* roleName(int r);

  /// Grab's servos and positions (slots; NONE = not set).
  struct GrabCfg { uint8_t gs, close, open, as, dip, down, only; };
  const GrabCfg& grabCfg();
  /// Any subset; < 0 leaves a field, NONE (255) clears it. false: out of range.
  bool setGrab(int gs, int close, int open, int as, int dip, int down, int only);
}
