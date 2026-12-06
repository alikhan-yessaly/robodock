// Simulated robot for host tests of the brain's path follower (tests/sim).
// A differential drive with first-order wheel lag on a flat field, a gyro,
// wheel encoders, a distance sensor looking at an optional wall, a colour
// tape band, a line with an optional junction, servos and a controller.
// The real autonomous.cpp, odom.cpp, params.cpp, slots.cpp and log.cpp run on it.
#pragma once
#include <string>
#include <vector>

namespace Sim {
  struct World {
    float x = 0, y = 0, th = 0;          // true pose: mm, mm, rad (CCW, start frame)
    float vl = 0, vr = 0;                // wheel speeds mm/s
    int   pl = 0, pr = 0;                // commanded power
    double el = 0, er = 0;               // wheel travel mm
    unsigned long ms = 0;
    // field
    bool  wall = false;  float wallX = 0;          // a wall across the field at x = wallX
    bool  tape = false;  float tapeX0 = 0, tapeX1 = 0; int tapeColor = 10;
    bool  line = false;  float lineY = 0;          // a line along x at y = lineY
    bool  junction = false; float junctionX = 0;   // a cross line at x = junctionX
    // fitted sensors
    bool laser = true, color = true, lineSensor = true;
    // operator
    long estopAt = -1;                    // ms: controller E-STOP held from then
    long webStopAt = -1;                  // ms: the site sends STOP
    // model
    float vmax = 700;                     // mm/s at power 100
    float tau = 0.06f;                    // wheel lag, s
    float wheelScale = 1.0f;              // real wheel / calibrated wheel (odometry error)
  };
  extern World w;

  struct Event { unsigned long ms; std::string what; };
  extern std::vector<Event> events;       // servo moves, beeps, turns ("turn p=..")

  void reset();                            // fresh world, params to defaults, odometry zeroed
  void step(unsigned long ms);
  float headingDeg();                      // true heading, deg -180..180
}
