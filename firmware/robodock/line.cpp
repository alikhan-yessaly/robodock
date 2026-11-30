#include "line.h"
#include "robot.h"
#include "params.h"

namespace {
  bool found = false, cal = false;
  uint8_t vals[10] = {0};
  uint8_t junc = 0;
  float err = 0;
  bool on = false;

#ifndef SIMULATOR
  MatrixLineTracer& lt() { return MiniR4.I2C1.MXLineTracer; }   // _ch set to port_line
#endif

  const float W[10] = {-4.5f, -3.5f, -2.5f, -1.5f, -0.5f, 0.5f, 1.5f, 2.5f, 3.5f, 4.5f};

  void compute() {
    float sum = 0, total = 0;
    int thr = Params::get(Params::P_LINE_THR);
    for (int i = 0; i < 10; i++) {
      float dark = 100 - vals[i];
      if (dark > thr) { sum += dark * W[i]; total += dark; }
    }
    on = total > 0;
    err = on ? sum / total : 0;
  }
}

bool Line::setup() {
#ifndef SIMULATOR
  lt()._ch = Ports::line;
  lt().begin();
  found = lt().getAllSensors(vals);   // begin() has no result: a read tells
#endif
  return found;
}

bool Line::ok() { return found; }

bool Line::read() {
  if (!found || cal) return false;
#ifndef SIMULATOR
  if (!lt().getAllSensors(vals)) return false;   // selects the mux channel
  junc = lt().getJunctionType();                 // (library skips the select; still ours)
#endif
  compute();
  return true;
}

const uint8_t* Line::values() { return vals; }
float Line::error() { return err; }
bool Line::online() { return on; }
uint8_t Line::junction() { return junc; }

void Line::calStart() {
#ifndef SIMULATOR
  if (found) lt().startCalibration();
#endif
  cal = found;
}
void Line::calEnd() {
#ifndef SIMULATOR
  if (found) lt().endCalibration();
#endif
  cal = false;
}
bool Line::calibrating() { return cal; }
