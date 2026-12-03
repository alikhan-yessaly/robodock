// The robot's servos and named positions (firmware servos.h), as the site
// knows them: from the connected robot (/servos), else the last robot seen,
// else the factory set. Paths keep servo and position NAMES; ids are looked up
// here when a path is sent, so a path still works after a servo is moved to
// another port or a position slot changes.
//
// cat = [{ name, role, boot, lo, hi, ms, at, angle, pos: [[name, angle] x6] } x4]
// Servo s is the one on RC(s+1); an empty name = not used.

export const ROLES = ["none", "gripper", "arm"];
export const ROLE_POS = { gripper: ["OPEN", "CLOSED"], arm: ["UP", "DOWN", "DIP", "ASCEND"] };
export const NAME_RE = /^[A-Z0-9_]{1,8}$/;

const empty = () => ({ name: "", role: 0, boot: 0, lo: 0, hi: 180, ms: 400, at: -1, angle: 90, pos: Array.from({ length: 6 }, () => ["", 0]) });
export function factory() {
  const c = [empty(), empty(), empty(), empty()];
  Object.assign(c[2], { name: "ARM", role: 2, at: 0, angle: 90 });
  [["UP", 90], ["DOWN", 45], ["DIP", 35], ["ASCEND", 160]].forEach((p, k) => c[2].pos[k] = p);
  Object.assign(c[3], { name: "GRIPPER", role: 1, at: 0, angle: 90 });
  [["OPEN", 90], ["CLOSED", 20]].forEach((p, k) => c[3].pos[k] = p);
  return c;
}

let cat = (() => { try { const v = JSON.parse(localStorage.getItem("robodock.servos")); return Array.isArray(v) && v.length === 4 ? v : factory(); } catch (e) { return factory(); } })();
const listeners = new Set();
export const getCat = () => cat;
export function setCat(c) {
  cat = c;
  try { localStorage.setItem("robodock.servos", JSON.stringify(c)); } catch (e) {}
  listeners.forEach(f => f());
}
export const onCat = f => listeners.add(f);

export const used = () => cat.map((s, i) => ({ ...s, i })).filter(s => s.name);
export const byName = n => cat.findIndex(s => s.name && s.name === n);
export const byRole = r => cat.findIndex(s => s.name && s.role === ROLES.indexOf(r));
export const posIndex = (s, n) => s < 0 ? -1 : cat[s].pos.findIndex(p => p[0] && p[0] === n);
export const posNames = s => s < 0 ? [] : cat[s].pos.filter(p => p[0]).map(p => p[0]);

// A servo act on the map -> { s, p } or { s, angle }, or null if its names
// aren't on this robot.
export function resolve(a) {
  const s = byName(a.sv);
  if (s < 0) return null;
  if (a.ang != null) return { s, angle: Math.max(0, Math.min(180, a.ang | 0)) };
  const p = posIndex(s, a.pos);
  return p < 0 ? null : { s, p };
}
// Angle an act sends the servo to (for the map's robot drawing), or null.
export function actAngle(a) {
  const r = resolve(a);
  if (!r) return null;
  const c = cat[r.s];
  return Math.max(c.lo, Math.min(c.hi, r.angle != null ? r.angle : c.pos[r.p][1]));
}
// Map robot drawing: arm value f (robotgeo.js: -1 dip, 0 down, 1 up, 2 ascend)
// for an arm servo angle, piecewise between the named positions it has.
export function armF(angle) {
  const s = byRole("arm");
  if (s < 0) return 1;
  const pts = [["DIP", -1], ["DOWN", 0], ["UP", 1], ["ASCEND", 2]]
    .map(([n, f]) => { const p = posIndex(s, n); return p < 0 ? null : [cat[s].pos[p][1], f]; }).filter(Boolean);
  if (!pts.length) return 1;
  if (pts.length === 1) return pts[0][1];
  // positions sorted by f; angles may run either way
  let best = null;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [a0, f0] = pts[k], [a1, f1] = pts[k + 1];
    if (a1 === a0) continue;
    const u = (angle - a0) / (a1 - a0);
    if (u >= 0 && u <= 1) return f0 + u * (f1 - f0);
    const d = Math.min(Math.abs(angle - a0), Math.abs(angle - a1));
    if (!best || d < best.d) best = { d, f: Math.abs(angle - a0) < Math.abs(angle - a1) ? f0 : f1 };
  }
  return best ? best.f : 1;
}
// Gripper closed for an angle: nearer CLOSED than OPEN.
export function gripClosed(angle) {
  const s = byRole("gripper");
  if (s < 0) return false;
  const o = posIndex(s, "OPEN"), c = posIndex(s, "CLOSED");
  if (c < 0) return false;
  if (o < 0) return angle === cat[s].pos[c][1];
  return Math.abs(angle - cat[s].pos[c][1]) < Math.abs(angle - cat[s].pos[o][1]);
}
export const moveMs = name => { const s = byName(name); return s < 0 ? 400 : cat[s].ms; };

// The robot's controller macros (firmware binds.h), for path "macro" steps:
// [{ name, hex }] x4, from the connected robot (/binds), else the last robot
// seen, else the two examples a new robot has. Paths keep the macro's NAME
// (and its number for unnamed ones); the number is looked up when sent.
const exampleMacros = () => [{ name: "GRAB", hex: "050251010202032c01010301035e01010201010301" }, { name: "RELEASE", hex: "010300" }, { name: "", hex: "" }, { name: "", hex: "" }];
let macros = (() => { try { const v = JSON.parse(localStorage.getItem("robodock.macros")); return Array.isArray(v) ? v : exampleMacros(); } catch (e) { return exampleMacros(); } })();
export const getMacros = () => macros;
export function setMacros(binds) {
  macros = (binds.macros || []).map((hex, i) => ({ name: binds.names?.[i] || "", hex: hex || "" }));
  try { localStorage.setItem("robodock.macros", JSON.stringify(macros)); } catch (e) {}
  listeners.forEach(f => f());
}
// A path act { a: "macro", name, m } -> macro index, or -1 if this robot has no such macro.
export function macroIndex(a) {
  if (a.name) return macros.findIndex(m => m.hex && m.name === a.name);
  return macros[a.m]?.hex ? a.m : -1;
}
export const macroLabel = (a, t) => a.name || t("act.macro" + ((a.m | 0) + 1));
// Macro steps: [{ op, lo, hi }] (op names from firmware binds.h order).
export const MACRO_OPS = ["end", "servo", "grab", "wait", "beep", "skip"];
export const macroSteps = hex => (hex.match(/.{6}/g) || []).map(s => ({ op: parseInt(s.slice(0, 2), 16), lo: parseInt(s.slice(2, 4), 16), hi: parseInt(s.slice(4, 6), 16) }));
