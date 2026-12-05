#include "line.h"
#include "robot.h"
#include "params.h"
#include "iolink.h"

// The line tracer is read by the RA4M1 every cycle (STATE.line, lineJunction);
// this keeps the same API as v0.2 on top of it.
namespace {
  bool found = false, cal = false;
  uint8_t vals[10] = {0};
  uint8_t junc = 0;
  float err = 0;
  bool on = false;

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
  found = (Io::state().present & rdl::P_LINE) != 0;
  return found;
}

bool Line::ok() { return found; }

bool Line::read() {
  if (!found || cal) return false;
  rdl::State s = Io::state();
  if (!(s.present & rdl::P_LINE)) return false;
  memcpy(vals, s.line, sizeof vals);
  junc = s.lineJunction;
  compute();
  return true;
}

const uint8_t* Line::values() { return vals; }
float Line::error() { return err; }
bool Line::online() { return on; }
uint8_t Line::junction() { return junc; }

void Line::calStart() {
  uint8_t a = 1;
  if (found) Io::req(rdl::OP_LINE_CAL, &a, 1);
  cal = found;
}
void Line::calEnd() {
  uint8_t a = 0;
  if (found) Io::req(rdl::OP_LINE_CAL, &a, 1);
  cal = false;
}
bool Line::calibrating() { return cal; }
