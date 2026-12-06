// Field map path editor (Paths page). Click the mat to add points, drag them,
// add servo / grab / wait / turn actions at each point; the robot's
// footprint is checked against the field (base legs, pillars, Center Line).
//
// A plan is a start pose plus points (axle centre, field metres):
//   { start: [x, y, heading deg], pts: [{ x, y, rev, speed, smooth, rmax, acts: [...] }] }
// pts[0] is the start. Field frame: origin at the Blue Base corner, x right,
// y up, CCW positive. planSteps() turns it into firmware steps in the start
// frame (x forward, y left, mm), the same list the step table shows.
//
// The robot runs it as Auto::followPath: for every point after the start, turn
// toward it and drive straight (backwards by default: the arm is on the back),
// then that point's actions. A smooth point is a rounded corner: the robot
// drives an arc there without stopping.
import { ic } from "./icons.js";
import FIELD from "./field-data.js";
import RG from "./robotgeo.js";
import { t } from "./i18n.js";
import * as SV from "./servos.js";

const F = FIELD.size, CUBE = 0.048, DEG = 180 / Math.PI, SNAP = 0.005;
const wrap180 = a => ((a + 180) % 360 + 360) % 360 - 180;
const snap = v => Math.round(v / SNAP) * SNAP;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Actions at a point (firmware step ops). servo: { sv: servo name, pos:
// position name } or { sv, ang: degrees }; the robot can wait for it or go on
// while it moves. Names, not ids: servos.js finds the ids when the path is sent.
const OP = { move: 0, servo: 1, grab: 2, wait: 3, face: 4, arc: 5, until: 6, follow: 7, tpow: 8, pose: 9, macro: 10 };
// The start pose as a step (op 9, ignored by the robot) so a path read back from the
// robot lands where it was drawn: a/b = x/y mm, speed = heading / 2, flags = odd degree.
export function poseStep(start) {
  const hd = Math.round(((start[2] % 360) + 540) % 360 - 180) || 0, half = Math.floor((hd === -180 ? 180 : hd) / 2);
  return { op: OP.pose, flags: (hd === -180 ? 180 : hd) - half * 2, a: Math.round(start[0] * 1000), b: Math.round(start[1] * 1000), speed: half };
}
// [start or null, the other steps]
export const splitPose = steps => steps[0]?.op === OP.pose
  ? [[steps[0].a / 1000, steps[0].b / 1000, (steps[0].speed * 2 + (steps[0].flags & 1)) || 0], steps.slice(1)] : [null, steps];
// macro: { name, m } runs the robot's controller macro by that name (m: its number, for an
// unnamed one). grab: the built-in grab of older paths; new paths use the GRAB macro.
const ACTIONS = { servo: { servo: true, op: OP.servo }, macro: { op: OP.macro }, grab: { op: OP.grab, old: true }, wait: { op: OP.wait }, face: { op: OP.face }, until: { sense: true, op: OP.until }, follow: { sense: true, op: OP.follow } };
// Sensor drives ("until", firmware S_UNTIL): straight on the held heading until the sensor
// triggers or `mm` is driven. { a: "until", cond, v, mm, rev, speed }. The map can't know
// where the sensor triggers, so it draws the limit (the planned leg) in magenta, dashed.
// cond -> firmware condition number (flags bits 4..6) and the sensor it needs (status.ok key).
const UNTIL = { dist: { n: 0, sensor: "laser" }, color: { n: 1, sensor: "color" }, line: { n: 2, sensor: "line" }, junction: { n: 3, sensor: "line" } };
const COLORS = [10, 0, 9, 3, 6, 7, 4, 1];   // colour ids the sensor reports (robot.h)
const isSense = a => ACTIONS[a.a]?.sense;
let opsFn = () => null;                      // () => the connected robot's path step ops, or null
let sensorsFn = () => null;                  // () => { laser, color, line } fitted, or null = unknown (no robot)
const hasSensor = k => { const s = sensorsFn(); return !s || !!s[k]; };
const untilOk = c => hasSensor(UNTIL[c].sensor);
const senseOk = a => a.a === "follow" ? hasSensor("line") : untilOk(a.cond);   // follow needs the line sensor
const senseText = a => a.a === "follow" ? `${actLabel("follow")} ≤ ${a.mm | 0} mm` : `${actLabel("until")} ${a.cond === "dist" ? `< ${a.v | 0} mm` : a.cond === "color" ? t("map.col." + a.v) : t("map.cond." + a.cond)} ≤ ${a.mm | 0} mm`;
// A new until act: the first condition whose sensor is fitted.
function newUntilAct() {
  const cond = Object.keys(UNTIL).find(untilOk) || "dist";
  return { a: "until", cond, v: cond === "dist" ? 80 : 10, mm: 300, rev: false, speed: 0 };
}
// A new follow act: the line to the next junction, at most 400 mm.
const newFollowAct = () => ({ a: "follow", mm: 400, gain: 0, speed: 0 });
function untilPick(a) {
  const opt = (v, cur, txt, off) => `<option value="${esc(v)}" ${v == cur ? "selected" : ""} ${off ? `disabled title="${esc(t("map.nosensor"))}"` : ""}>${esc(txt)}</option>`;
  return `<select data-op="cond" class="svsel" aria-label="${esc(t("map.act.until"))}" title="${actTip("until")}">${Object.keys(UNTIL).map(c => opt(c, a.cond, t("map.cond." + c), !untilOk(c) && c !== a.cond)).join("")}</select>` +
    (a.cond === "dist" ? `<span class="mut">&lt;</span><input type="number" data-op="v" value="${a.v | 0}" min="0" max="2000" step="10" title="${esc(t("map.until.dist.tip"))}"> mm` : "") +
    (a.cond === "color" ? `<select data-op="v" class="svsel">${COLORS.map(c => opt(c, a.v, t("map.col." + c))).join("")}</select>` : "");
}
const actLabel = a => t("map.act." + a);
const actTip = a => esc(t("map.tip." + a));
const servoText = a => `${a.sv || "?"} → ${a.ang != null ? a.ang + "°" : a.pos || "?"}`;
// Acts saved by older versions (open, close, arm up / down): the factory names.
const OLD_ACT = { open: ["GRIPPER", "OPEN"], close: ["GRIPPER", "CLOSED"], arm_up: ["ARM", "UP"], arm_down: ["ARM", "DOWN"] };
function normActs(p) {
  for (const q of p.pts) q.acts = q.acts.map(a => {
    if (!OLD_ACT[a.a]) return a;
    const r = OLD_ACT[a.a], role = r[0] === "ARM" ? "arm" : "gripper", s = SV.byRole(role);
    return { a: "servo", sv: s >= 0 ? SV.getCat()[s].name : r[0], pos: r[1], wait: a.wait };
  });
  return p;
}
// Servo act controls: [servo ▾] → [position ▾ | angle] (+ degrees box).
function servoPick(a) {
  const us = SV.used(), names = us.map(x => x.name);
  if (a.sv && !names.includes(a.sv)) names.push(a.sv);
  const s = SV.byName(a.sv), pos = SV.posNames(s);
  if (a.ang == null && a.pos && !pos.includes(a.pos)) pos.push(a.pos);
  const opt = (v, cur, txt = v) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(txt)}</option>`;
  return `<select data-op="sv" class="svsel" aria-label="${esc(t("map.act.servo"))}" title="${actTip("servo")}">${names.map(n => opt(n, a.sv)).join("")}</select><span class="mut">→</span>` +
    `<select data-op="pos" class="svsel" aria-label="${esc(t("map.sv.pos"))}">${pos.map(n => opt(n, a.ang == null ? a.pos : null)).join("")}${opt("°", a.ang != null ? "°" : null, t("map.sv.angle"))}</select>` +
    (a.ang != null ? `<input type="number" data-op="ang" value="${a.ang | 0}" min="0" max="180" step="5" style="width:4.2em"> °` : "");
}
// Macro act control: [macro ▾] (the robot's macros with steps; a missing one stays listed).
function macroPick(a) {
  const ms = SV.getMacros(), cur = SV.macroIndex(a);
  const opts = ms.map((m, i) => m.hex ? `<option value="${i}" ${i === cur ? "selected" : ""}>${esc(m.name || t("act.macro" + (i + 1)))}</option>` : "").join("");
  return `<select data-op="mac" class="svsel" aria-label="${esc(t("map.act.macro"))}" title="${actTip("macro")}">${opts}${cur < 0 ? `<option value="-1" selected>${esc(SV.macroLabel(a, t))}</option>` : ""}</select>`;
}
// A new macro act: GRAB if the robot has it, else its first macro.
function newMacroAct() {
  const ms = SV.getMacros(), i = Math.max(0, ms.findIndex(m => m.hex && m.name === "GRAB") >= 0 ? ms.findIndex(m => m.hex && m.name === "GRAB") : ms.findIndex(m => m.hex));
  return { a: "macro", name: ms[i]?.name || "", m: i };
}
const hasMacros = () => SV.getMacros().some(m => m.hex);
// A new servo act: the gripper's OPEN, else the first servo's first position.
function newServoAct() {
  const g = SV.byRole("gripper"), cat = SV.getCat();
  const s = g >= 0 ? g : SV.used()[0]?.i ?? -1;
  if (s < 0) return { a: "servo", sv: "", pos: "", wait: true };
  const pos = SV.posNames(s);
  return { a: "servo", sv: cat[s].name, pos: pos.includes("OPEN") ? "OPEN" : pos[0] || "", wait: true };
}
// Starting Zones (Season Rules Fig. 2): robot inside the zone, facing the field.
export const POSES = { redA: [1.09, 1.71, -90], redB: [1.71, 1.09, 180], blueA: [0.79, 0.17, 90], blueB: [0.17, 0.79, 0] };
const POSE_NAME = { redA: "Red A", redB: "Red B", blueA: "Blue A", blueB: "Blue B" };
// Smooth corners: arc radius limits and the straight bits they need.
const R_MIN = 0.08, R_CAP = 0.40, MIN_STRAIGHT = 0.02, APPROACH = 0.10;
const BACK_COL = "rgba(251,146,60,0.95)", FWD_COL = "rgba(250,204,21,0.95)";
const ALLY = { red: [229, 72, 77], blue: [59, 130, 246] };
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

let D = RG.dims(() => null);                // robot shape (robotgeo.js defaults: the LOM 2027 demo robot)
// The robot's own sizes (mm / deg by robotgeo.js key; missing keys keep the defaults).
export function setRobotShape(mm) { D = RG.dims(k => mm?.[k]); }
export const robotDims = () => D;

// Field items in 3D: footprint boxes with a height range (metres above the mat).
// Heights from the Season Rules and the field build guides (8 mm hole pitch);
// the Trident's are scaled from Season Rules Fig. 12, about ±2 cm.
const START_MAX = 0.32;                      // robot must fit 32 x 32 cm at the start (General Rules 3.1.1)
const Z = { leg: [0, 0.082], bar: [0.058, 0.082], pillar: [0, 0.10] };
const OBST = (() => {
  const out = [];
  for (const [kind, cx, cy, hx, hy, a] of FIELD.statics) {
    if (kind === "trident") continue;
    out.push({ kind, cx, cy, hx, hy, a, z: Z[kind] || [0, 0.3] });
  }
  for (const d of FIELD.deco) {
    const v = d.v;
    if (d.type === "beam" || d.type === "banner") {          // main beam halves / crossbars, overhead
      const [x0, y0, x1, y1] = v, L = Math.hypot(x1 - x0, y1 - y0);
      out.push({ kind: d.type === "beam" ? "beam" : "crossbar", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, hx: L / 2, hy: 0.012,
                 a: Math.atan2(y1 - y0, x1 - x0), z: d.type === "beam" ? [0.225, 0.258] : [0.258, 0.28] });
    } else if (d.type === "core") {
      out.push({ kind: "core", cx: v[0], cy: v[1], hx: 0.0435, hy: 0.0435, a: Math.PI / 4, z: [0.258, 0.32] });
      // the column: two uprights in a C beam on the mat, along the Center Line
      out.push({ kind: "trident", cx: v[0], cy: v[1], hx: 0.116, hy: 0.05, a: -Math.PI / 4, z: [0, 0.03] });
      out.push({ kind: "trident", cx: v[0], cy: v[1], hx: 0.05, hy: 0.02, a: -Math.PI / 4, z: [0, 0.26] });
    }
  }
  return out;
})();
const isRed = p => p.start[0] + p.start[1] > F;
const poseName = p => Object.keys(POSES).find(k => Math.abs(POSES[k][0] - p.start[0]) < 1e-3 && Math.abs(POSES[k][1] - p.start[1]) < 1e-3);
const isServo = a => ACTIONS[a.a]?.servo;
const newPt = (x, y, rev = false) => ({ x: snap(x), y: snap(y), rev, speed: 0, acts: [] });

// The field is symmetric by a 180 degree turn about its centre (Red A <-> Blue A,
// Red B <-> Blue B; POSES above), not by a mirror line. So the copy for the other
// side is that turn: points (x, y) -> (F - x, F - y), headings + 180. A turn keeps
// handedness, so left/right turns, arc directions and the start-relative steps are
// unchanged. Actions are copied as they are ("face" is an absolute heading, so it turns too).
// Pure: returns a new plan, the original is left alone.
const r4 = v => Math.round(v * 1e4) / 1e4;
const turn180 = h => { const w = wrap180(h + 180); return w === -180 ? 180 : w; };   // keeps 180 as 180
export function mirrorPlan(p, size = F) {
  const q = JSON.parse(JSON.stringify(p));
  q.start = [r4(size - p.start[0]), r4(size - p.start[1]), turn180(p.start[2])];
  for (const pt of q.pts) {
    pt.x = r4(size - pt.x); pt.y = r4(size - pt.y);
    for (const a of pt.acts || []) if (a.a === "face") a.deg = turn180(+a.deg || 0);
  }
  return q;
}
export const planSide = p => (isRed(p) ? "red" : "blue");
// Which base a start is at: { side: red|blue, letter: "A" | "B" | "" (not at a base) }.
export function startBase(start) {
  const k = Object.keys(POSES).find(k => Math.abs(POSES[k][0] - start[0]) < 0.02 && Math.abs(POSES[k][1] - start[1]) < 0.02);
  return { side: isRed({ start }) ? "red" : "blue", letter: k ? k.slice(-1) : "" };
}

export function newPlan(pose = "redA") {    // a base name or a start [x, y, heading]
  const [x, y, th] = Array.isArray(pose) ? pose : POSES[pose] || POSES.redA, s = newPt(x, y);
  if (SV.byRole("gripper") >= 0) s.acts.push(newServoAct());
  return { start: [x, y, th], pts: [s] };
}

// Why point i can't be a smooth corner (a t() key), or null.
function smoothBlock(pts, i) {
  if (i === 0 || i === pts.length - 1) return "map.sm.ends";
  if (pts[i].acts.some(a => !isServo(a) || a.wait !== false)) return "map.sm.waits";
  if (!!pts[i].rev !== !!pts[i + 1].rev) return "map.sm.dir";
  const L = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  if (L(pts[i - 1], pts[i]) < 0.01 || L(pts[i], pts[i + 1]) < 0.01) return "map.sm.short";
  return null;
}

// Per point: null (sharp) or its arc {r, rGeo, phi, tIn, tOut, c, hOut}.
// rOver (i -> m) tries a radius instead of the stored one.
function geometry(p, rOver) {
  const pts = p.pts, cand = pts.map((q, i) => !!q.smooth && !smoothBlock(pts, i));
  return pts.map((q, i) => {
    if (!cand[i]) return null;
    const a = pts[i - 1], c = pts[i + 1];
    const l1 = Math.hypot(q.x - a.x, q.y - a.y), l2 = Math.hypot(c.x - q.x, c.y - q.y);
    const u1 = [(q.x - a.x) / l1, (q.y - a.y) / l1], u2 = [(c.x - q.x) / l2, (c.y - q.y) / l2];
    const phi = Math.atan2(u1[0] * u2[1] - u1[1] * u2[0], u1[0] * u2[0] + u1[1] * u2[1]);
    const room = Math.min(l1 * (cand[i - 1] ? 0.5 : 1) - MIN_STRAIGHT, cand[i + 1] ? l2 * 0.5 - MIN_STRAIGHT : l2 - APPROACH);
    const th = Math.tan(Math.abs(phi) / 2);
    let rGeo = th < 1e-6 ? R_CAP : Math.min(R_CAP, room / th);
    if (q.rmax) rGeo = Math.min(rGeo, q.rmax / 1000);
    const r = rOver && rOver[i] != null ? Math.min(rGeo, rOver[i]) : q.r ? Math.min(rGeo, q.r / 1000) : rGeo;
    if (r < R_MIN || room <= 0) return null;
    const tt = r * th, sg = phi >= 0 ? 1 : -1;
    const tIn = [q.x - u1[0] * tt, q.y - u1[1] * tt], tOut = [q.x + u2[0] * tt, q.y + u2[1] * tt];
    return { r, rGeo, phi, tIn, tOut, c: [tIn[0] - u1[1] * r * sg, tIn[1] + u1[0] * r * sg],
             hOut: Math.atan2(u2[1], u2[0]) + (q.rev ? Math.PI : 0) };
  });
}

// ------------------------------------------------------------ plan -> steps
function toStart(start, x, y) {
  const th = start[2] / DEG, dx = x - start[0], dy = y - start[1], c = Math.cos(th), s = Math.sin(th);
  return [Math.round((dx * c + dy * s) * 1000), Math.round((-dx * s + dy * c) * 1000)];
}
// Firmware steps {op, flags, a, b, speed}, in the order they run: for each point
// after the start a move (to the arc's start if it's a smooth corner), then the
// point's actions, then the arc. `src` maps each step back to its point.
export function planSteps(p) {
  normActs(p);
  const out = [], geo = geometry(p), start = p.start;
  let tp = 0;                                  // turn power in force on the robot (0 = turn_speed)
  p.pts.forEach((q, i) => {
    const g = geo[i];
    if (i > 0) {
      if ((q.tp | 0) !== tp) { tp = q.tp | 0; out.push({ op: OP.tpow, flags: 0, a: tp, b: 0, speed: 0, src: i }); }
      const [x, y] = toStart(start, ...(g ? g.tIn : [q.x, q.y]));
      out.push({ op: 0, flags: (q.rev ? 1 : 0) | (g ? 4 : 0), a: x, b: y, speed: q.speed | 0, src: i });
    }
    for (const a of q.acts) {
      if (isServo(a)) {
        const r = SV.resolve(a);             // names not on this robot: no step (the check says so)
        if (r) out.push({ op: OP.servo, flags: (a.wait === false ? 2 : 0) | (r.angle != null ? 8 : 0), a: r.s, b: r.angle != null ? r.angle : r.p, speed: 0, src: i });
      } else if (a.a === "until") out.push({ op: OP.until, flags: ((UNTIL[a.cond]?.n | 0) << 4) | (a.rev ? 1 : 0), a: Math.max(0, Math.min(5000, a.mm | 0)), b: a.cond === "line" || a.cond === "junction" ? 0 : a.v | 0, speed: a.speed | 0, src: i });
      else if (a.a === "follow") out.push({ op: OP.follow, flags: 0, a: Math.max(0, Math.min(5000, a.mm | 0)), b: Math.max(0, Math.min(500, a.gain | 0)), speed: a.speed | 0, src: i });
      else if (a.a === "grab") out.push({ op: OP.grab, flags: 0, a: 0, b: 0, speed: 0, src: i });
      else if (a.a === "macro") { const m = SV.macroIndex(a); if (m >= 0) out.push({ op: OP.macro, flags: 0, a: m, b: 0, speed: 0, src: i }); }
      else if (a.a === "wait") out.push({ op: OP.wait, flags: 0, a: Math.max(0, Math.min(30000, a.ms | 0)), b: 0, speed: 0, src: i });
      else if (a.a === "face") out.push({ op: OP.face, flags: 0, a: Math.round(wrap180((a.deg | 0) - start[2])), b: 0, speed: 0, src: i });
    }
    if (g) {
      const h = wrap180(g.hOut * DEG - start[2]), r = Math.round(g.r * 1000) * (g.phi >= 0 ? 1 : -1);
      out.push({ op: OP.arc, flags: q.rev ? 1 : 0, a: Math.round(h * 10), b: r, speed: q.speed | 0, src: i });
    }
  });
  return out;
}

// Firmware steps back onto the map, from start pose `start`: each move is a
// point, servo / wait / face steps are its actions, and a move-then-arc pair
// becomes a smooth corner with that radius. Steps from planSteps() come back
// as the same path (up to rounding).
export function stepsToPlan(steps, start = POSES.redA) {
  start = [...start];
  const th = start[2] / DEG, c = Math.cos(th), sn = Math.sin(th);
  const toField = (a, b) => [start[0] + (a * c - b * sn) / 1000, start[1] + (a * sn + b * c) / 1000];
  let x = start[0], y = start[1], h = th, rev = true, tp = 0;
  const pts = [{ x, y, rev: true, speed: 0, acts: [] }];
  for (const s of steps) {
    const last = pts[pts.length - 1];
    if (s.op === 0) {
      const [fx, fy] = toField(s.a, s.b);
      rev = !!(s.flags & 1);
      if (Math.hypot(fx - x, fy - y) > 0.001) h = Math.atan2(fy - y, fx - x) + (rev ? Math.PI : 0);
      pts.push({ x: +fx.toFixed(4), y: +fy.toFixed(4), rev, speed: s.speed | 0, ...(tp ? { tp } : {}), acts: [] });
      x = fx; y = fy;
    } else if (s.op === OP.servo) {
      const c = SV.getCat()[s.a], sv = c?.name || "RC" + (s.a + 1);
      last.acts.push(s.flags & 8 ? { a: "servo", sv, ang: s.b, wait: !(s.flags & 2) }
        : { a: "servo", sv, pos: c?.pos[s.b]?.[0] || "#" + s.b, wait: !(s.flags & 2) });
    } else if (s.op === OP.tpow) tp = s.a | 0;
    else if (s.op === OP.grab) last.acts.push({ a: "grab" });
    else if (s.op === OP.macro) last.acts.push({ a: "macro", name: SV.getMacros()[s.a]?.name || "", m: s.a });
    else if (s.op === OP.wait) last.acts.push({ a: "wait", ms: s.a });
    else if (s.op === OP.until) last.acts.push({ a: "until", cond: Object.keys(UNTIL).find(k => UNTIL[k].n === ((s.flags >> 4) & 7)) || "dist", v: s.b, mm: s.a, rev: !!(s.flags & 1), speed: s.speed | 0 });
    else if (s.op === OP.follow) last.acts.push({ a: "follow", mm: s.a, gain: s.b, speed: s.speed | 0 });
    else if (s.op === OP.face) { last.acts.push({ a: "face", deg: Math.round(wrap180(s.a + start[2])) }); h = (s.a + start[2]) / DEG; }
    else if (s.op === OP.arc && pts.length > 1) {          // arc: move the last point out to the corner it rounds
      const r = Math.abs(s.b) / 1000, hEnd = (s.a / 10 + start[2]) / DEG;
      const phi = wrap180((hEnd - h) * DEG) / DEG, dir = h + (rev ? Math.PI : 0);
      const tt = r * Math.tan(Math.abs(phi) / 2);
      const cx = x + Math.cos(dir) * tt, cy = y + Math.sin(dir) * tt;
      Object.assign(last, { x: +cx.toFixed(4), y: +cy.toFixed(4), smooth: true, rmax: Math.round(r * 1000) });
      x = cx + Math.cos(dir + phi) * tt; y = cy + Math.sin(dir + phi) * tt; h = hEnd;
    }
  }
  return { start, pts };
}

// ------------------------------------------------- kinematics + footprint
// arm: 1 up (start), 0 down. The gripper only counts while down.
function robotBoxes(x, y, th, closed, arm = 1) {
  const c = Math.cos(th), s = Math.sin(th);
  return RG.boxes(D, arm, closed ? CUBE : 0.105, closed).map(b =>
    ({ cx: x + b.c[0] * c - b.c[1] * s, cy: y + b.c[0] * s + b.c[1] * c, hx: b.hx, hy: b.hy, a: th, z: b.z, what: b.what }));
}
function corners(b) {
  const c = Math.cos(b.a), s = Math.sin(b.a);
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([u, v]) => [b.cx + u * b.hx * c - v * b.hy * s, b.cy + u * b.hx * s + v * b.hy * c]);
}
function overlap(a, b) {   // separating axis test for two oriented boxes
  const ca = corners(a), cb = corners(b);
  for (const ang of [a.a, a.a + Math.PI / 2, b.a, b.a + Math.PI / 2]) {
    const ax = Math.cos(ang), ay = Math.sin(ang);
    const pa = ca.map(([x, y]) => x * ax + y * ay), pb = cb.map(([x, y]) => x * ax + y * ay);
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
  }
  return true;
}
const turnDeg = (from, to) => ((to - from) * DEG + 540) % 360 - 180;
// Rough speeds for Play's clock: only an estimate, the real robot depends on
// its settings, battery and floor.
const V_DRIVE = 0.30, W_TURN = 150, T_GRAB = 0.65;   // m/s, deg/s, s (+ the arm's move time)

// Arc speed. The firmware drives an arc of radius R at min(step power, arcPower(R)),
// arcPower = clamp(arc_k * sqrt(R / 100 mm), FLOW_PMIN, 100) (autonomous.cpp). We take
// speed as proportional to power: V_DRIVE is what a leg at the step's own power does,
// so an arc runs at V_DRIVE * min(1, arcPower / step power). A wide arc keeps full
// speed; a tight one is slower. Straight legs and turns stay on the fixed model.
// arc_k / drive_speed come from the connected robot (setMotion), else the defaults.
const FLOW_PMIN = 18;
const motion = { arcK: 40, drive: 50 };
const motionSubs = new Set();
export function setMotion(arcK, drive) {
  const a = +arcK > 0 ? +arcK : 40, d = +drive > 0 ? +drive : 50;
  if (a === motion.arcK && d === motion.drive) return;
  motion.arcK = a; motion.drive = d;
  motionSubs.forEach(f => f());
}
export const arcPower = rMm => Math.max(FLOW_PMIN, Math.min(100, motion.arcK * Math.sqrt(Math.max(rMm, 20) / 100)));
const arcSpeed = (rMm, stepPower) => {
  const p = stepPower > 0 ? stepPower : motion.drive;
  return V_DRIVE * Math.min(1, arcPower(rMm) / p);
};

function simulate(p, geo = geometry(p)) {
  const legs = [], samples = [];
  let [x, y] = [p.start[0], p.start[1]];
  // servos start at their boot positions, like the robot
  const boot = r => { const s = SV.byRole(r), c = SV.getCat()[s]; return s < 0 ? null : c.pos[c.boot]?.[1] ?? null; };
  let h = p.start[2] / DEG, closed = boot("gripper") != null && SV.gripClosed(boot("gripper")), flowing = false;
  let arm = boot("arm") != null ? SV.armF(boot("arm")) : 1;
  const at = SV.getCat().map(c => c.name ? c.boot : -1);   // position each servo is at (-1: an angle)
  const moved = (s, ang) => {                               // the drawing follows the gripper and the arm
    if (ang == null) return;
    if (s === SV.byRole("gripper")) closed = SV.gripClosed(ang);
    if (s === SV.byRole("arm")) arm = SV.armF(ang);
  };
  const push = (leg, arc, dt = 0) => samples.push({ x, y, th: h, leg, closed, arm, arc, dt });
  const turnTo = (target, leg) => {
    const d = turnDeg(h, target), n = Math.ceil(Math.abs(d) / 4);
    for (let k = 1; k <= n; k++) { h += d / DEG / n; push(leg, false, Math.abs(d / n) / W_TURN); }
    h = target; return d;
  };
  push(0); samples[0].first = true;
  p.pts.forEach((q, i) => {
    const g = geo[i], leg = { turn: 0, dist: 0, flow: flowing, from: [x, y], arm, sense: [] };
    if (i > 0) {
      const [tx, ty] = g ? g.tIn : [q.x, q.y];
      const dx = tx - x, dy = ty - y, dist = Math.hypot(dx, dy);
      if (dist > 0.008) {
        const bearing = Math.atan2(dy, dx) + (q.rev ? Math.PI : 0);
        if (flowing) h = bearing; else leg.turn = turnTo(bearing, i);
        leg.dist = dist;
        const n = Math.ceil(dist / 0.01), [x0, y0] = [x, y];
        for (let k = 1; k <= n; k++) { x = x0 + dx * k / n; y = y0 + dy * k / n; push(i, false, dist / n / V_DRIVE); }
      }
    }
    leg.to = [x, y];
    leg.heading = h;
    for (const a of q.acts) {
      if (isServo(a)) {
        const ang = SV.actAngle(a), s = SV.byName(a.sv), r = SV.resolve(a);
        moved(s, ang);
        if (r) at[r.s] = r.p ?? -1;
        push(i, false, a.wait === false ? 0 : SV.moveMs(a.sv) / 1000);
      }
      if (a.a === "macro") {                 // its steps, like the robot runs them in a path
        const m = SV.getMacros()[SV.macroIndex(a)], st = m ? SV.macroSteps(m.hex) : [], cat = SV.getCat();
        let left = 0;                          // servo still moving (s)
        for (let k = 0; k < st.length; k++) {
          const { op, lo, hi } = st[k], name = SV.MACRO_OPS[op];
          if (name === "end") break;
          if (name === "servo" && cat[lo]?.pos[hi]?.[0]) {
            at[lo] = hi; moved(lo, Math.max(cat[lo].lo, Math.min(cat[lo].hi, cat[lo].pos[hi][1])));
            push(i, false, 0); left = Math.max(left, cat[lo].ms / 1000);
          } else if (name === "wait") { const d = Math.min(10000, lo | hi << 8) / 1000; push(i, false, d); left = Math.max(0, left - d); }
          else if (name === "skip" && at[lo] !== (hi & 15)) k += hi >> 4;
          else if (name === "grab") { closed = true; push(i, false, 0.4); }
        }
        if (left) push(i, false, left);
      }
      if (a.a === "grab") {                  // arm down: dip, close, back to down; else a plain close
        closed = true;
        push(i, false, arm <= 0.05 ? T_GRAB + SV.moveMs(SV.getCat()[SV.byRole("arm")]?.name) / 1000 : 0.4);
      }
      if (a.a === "face") turnTo((+a.deg || 0) / DEG, i);
      if (a.a === "wait") push(i, false, (+a.ms || 0) / 1000);
      if (isSense(a)) {                      // planned drive: the limit; the sensor may stop it sooner
        const L = Math.max(0, +a.mm || 0) / 1000 * (a.a === "until" && a.rev ? -1 : 1), [x0, y0] = [x, y], n = Math.max(1, Math.ceil(Math.abs(L) / 0.01));
        for (let k = 1; k <= n; k++) { x = x0 + Math.cos(h) * L * k / n; y = y0 + Math.sin(h) * L * k / n; push(i, false, Math.abs(L) / n / V_DRIVE); }
        leg.sense.push({ from: [x0, y0], to: [x, y], a });
      }
    }
    if (g) {
      const a0 = Math.atan2(g.tIn[1] - g.c[1], g.tIn[0] - g.c[0]), n = Math.max(2, Math.ceil(Math.abs(g.phi) * g.r / 0.01));
      const h0 = h; leg.arcPts = [[x, y]];
      for (let k = 1; k <= n; k++) {
        const tt = g.phi * k / n;
        x = g.c[0] + g.r * Math.cos(a0 + tt); y = g.c[1] + g.r * Math.sin(a0 + tt); h = h0 + tt;
        push(i, true, Math.abs(g.phi) * g.r / n / arcSpeed(g.r * 1000, q.speed)); leg.arcPts.push([x, y]);
      }
      h = g.hOut; leg.arc = g;
    }
    flowing = !!g;
    legs.push(leg);
  });
  return { legs, samples, end: [x, y, h], geo };
}

const crossesCentre = (boxes, red) => boxes.some(b => corners(b).some(([cx, cy]) => (red ? cx + cy < F : cx + cy > F)));
function sampleHits(s, red, note) {
  let bad = false;
  const boxes = robotBoxes(s.x, s.y, s.th, s.closed, s.arm);
  for (const o of OBST) {
    for (const b of boxes) {
      if (b.z[1] <= o.z[0] || b.z[0] >= o.z[1]) continue;   // passes over or under it
      if (overlap(b, o)) { bad = true; note?.(s.leg, t("map.ck.hit", { what: t("map.part." + b.what), kind: t("map.kind." + o.kind) })); }
    }
  }
  if (s.first) {
    const e = RG.extent(D, s.arm, s.closed ? CUBE : 0.105);
    if (e[1] - e[0] > START_MAX + 1e-3 || e[3] - e[2] > START_MAX + 1e-3) {
      bad = true; note?.(s.leg, t("map.ck.size", { l: Math.round((e[1] - e[0]) * 100), w: Math.round((e[3] - e[2]) * 100) }));
    }
  }
  if (crossesCentre(boxes, red)) { bad = true; note?.(s.leg, t("map.ck.centre")); }
  if (s.x < 0 || s.y < 0 || s.x > F || s.y > F) { bad = true; note?.(s.leg, t("map.ck.off")); }
  return bad;
}

// A smooth corner's radius: the largest that fits its legs (and rmax), made
// smaller until the footprint on the arc is clear. Stored as q.r (mm).
function resolveRadii(p) {
  const base = geometry(p, Object.fromEntries(p.pts.map((q, i) => [i, Infinity])));
  const over = {};
  base.forEach((g, i) => { if (g) over[i] = g.rGeo; });
  for (const i of Object.keys(over).map(Number)) {
    for (let r = over[i]; ; r *= 0.85) {
      if (r < R_MIN) { over[i] = base[i].rGeo; break; }
      over[i] = r;
      const sim = simulate(p, geometry(p, over));
      if (!sim.samples.some(s => s.arc && s.leg === i && sampleHits(s, isRed(p)))) break;
    }
  }
  p.pts.forEach((q, i) => { if (over[i] != null) q.r = Math.round(over[i] * 1000); else delete q.r; });
}

export function checkPlan(p) { return check(p); }   // for tests: the map's footprint check
function check(p) {
  const sim = simulate(p), red = isRed(p), issues = new Map();
  const note = (leg, msg) => { const k = `${leg}|${msg}`; if (!issues.has(k)) issues.set(k, { leg, msg }); };
  for (const s of sim.samples) s.bad = sampleHits(s, red, note);
  const total = sim.legs.reduce((a, l) => a + l.dist + l.sense.reduce((m, q) => m + Math.hypot(q.to[0] - q.from[0], q.to[1] - q.from[1]), 0) + (l.arc ? Math.abs(l.arc.phi) * l.arc.r : 0), 0);
  const time = sim.samples.reduce((a, s) => a + s.dt, 0);
  return { ...sim, issues: [...issues.values()], badLegs: new Set([...issues.values()].map(x => x.leg)), total, time };
}

// =================================================================== editor
// root: an element to fill. plan: edited in place. onChange(plan) after each edit.
// Map editor. `root` gets the field canvas; `opts.tools` (toolbar) gets Play,
// speed, time, undo and redo; `opts.side` (inspector) gets the start pose and
// the point list. Returns commands for menus: play, smoothAll, clear, view.
export function fieldEditor(root, plan, onChange, opts = {}) {
  normActs(plan);
  const onServos = () => { if (!root.isConnected) return; P.ck = check(plan); renderSide(); draw(); onChange(plan); };
  SV.onCat(onServos);
  motionSubs.add(() => { if (root.isConnected) onServos(); });
  const P = { wp: 0, drag: null, hover: null, undo: [], redo: [], ck: null, foot: true, dist: true, play: null, speed: 1 };
  try { Object.assign(P, JSON.parse(localStorage.getItem("robodock.mapview") || "{}")); } catch (e) {}
  if (opts.sensors) sensorsFn = opts.sensors;
  if (opts.ops) opsFn = opts.ops;
  const toolsEl = opts.tools || document.createElement("div"), sideEl = opts.side || document.createElement("div");
  root.classList.add("map"); sideEl.classList.add("map");
  root.innerHTML = `<div class="map-stage"><canvas></canvas><div class="map-tip"></div>
    <div class="map-zoom" role="group" aria-label="${esc(t("map.zoom"))}"><button data-z="in" title="${esc(t("map.zoom.in"))} (+)" aria-label="${esc(t("map.zoom.in"))}">+</button><button data-z="fit" title="${esc(t("map.zoom.fit"))} (0)">100%</button><button data-z="out" title="${esc(t("map.zoom.out"))} (−)" aria-label="${esc(t("map.zoom.out"))}">−</button></div></div>`;
  toolsEl.innerHTML = `
      <button data-el="play" class="play">${ic("play")}<span>${t("map.play")}</span></button>
      <span class="seg" data-el="speed"><button data-s="1" class="on">1×</button><button data-s="2">2×</button><button data-s="4">4×</button></span>
      <span class="small tm" data-el="time"></span>
      <span class="sep"></span>
      <button data-el="undo" class="icob" title="${esc(t("map.undo"))} (⌘Z)" aria-label="${esc(t("map.undo"))}">${ic("undo")}</button><button data-el="redo" class="icob" title="${esc(t("map.redo"))} (⇧⌘Z)" aria-label="${esc(t("map.redo"))}">${ic("redo")}</button>`;
  sideEl.innerHTML = `
      <div class="map-start">
        <span class="seg" data-el="poses">${Object.entries(POSE_NAME).map(([k, n]) => `<button data-pose="${k}" class="${k.startsWith("red") ? "r" : "b"}">${n}</button>`).join("")}</span>
        <label class="small" title="${esc(t("map.head.tip"))}">${t("map.head")} <input type="number" data-el="head" step="5" style="width:4.5em"> °</label>
      </div>
      <div class="map-steps" data-el="steps"></div>
      <div class="map-check" data-el="check"></div>
      <div class="map-sideview"><div class="small mut" data-el="sidecap"></div><canvas data-el="side" height="170"></canvas></div>
      <details class="small mut"><summary>${t("map.help")}</summary><ul>${[1, 2, 3, 4, 5, 7, 6].map(i => `<li>${t("map.help." + i)}</li>`).join("")}</ul></details>`;
  const hosts = [root, toolsEl, sideEl];
  const $ = s => { for (const h of hosts) { const e = h.querySelector(`[data-el="${s}"]`); if (e) return e; } return null; };
  const qa = s => hosts.flatMap(h => [...h.querySelectorAll(s)]);
  const canvas = root.querySelector("canvas"), ctx = canvas.getContext("2d"), stage = root.querySelector(".map-stage");
  const tip = root.querySelector(".map-tip");

  // ---------------------------------------------------------------- view
  // The view: the whole mat at zoom 1; zoomed in, a square window of it
  // around (cx, cy), moved by dragging with the right button, Space + drag,
  // two fingers or the wheel. x0 = left edge, yT = top edge (field metres).
  const VIEW = { pad: 0.12, zoom: 1, cx: F / 2, cy: F / 2 };
  const ZMAX = 6;
  let scale = 300, dpr = 1, size = 0, staticLayer = null, x0 = -VIEW.pad, yT = F + VIEW.pad;
  const span = () => (F + 2 * VIEW.pad) / VIEW.zoom;
  function placeView() {
    const half = span() / 2, lo = -VIEW.pad + half, hi = F + VIEW.pad - half;
    VIEW.cx = Math.max(lo, Math.min(hi, VIEW.cx)); VIEW.cy = Math.max(lo, Math.min(hi, VIEW.cy));
    x0 = VIEW.cx - half; yT = VIEW.cy + half;
    if (size) scale = size / span();
  }
  const W2S = (x, y) => [(x - x0) * scale, (yT - y) * scale];
  const S2W = (px, py) => [px / scale + x0, yT - py / scale];
  const worldT = c => c.setTransform(dpr * scale, 0, 0, -dpr * scale, -dpr * x0 * scale, dpr * yT * scale);
  // zoom by a factor, keeping the world point under screen point sp (default: the middle) still
  function zoomBy(f, sp) {
    const z = Math.max(1, Math.min(ZMAX, VIEW.zoom * f));
    if (z === VIEW.zoom) return;
    const at = sp || [size / 2, size / 2], w = S2W(...at);
    VIEW.zoom = z; placeView();
    const w2 = S2W(...at);
    VIEW.cx += w[0] - w2[0]; VIEW.cy += w[1] - w2[1]; placeView();
    drawStatic(); draw(); zoomUi();
  }
  function panBy(dxPx, dyPx) {
    if (VIEW.zoom === 1) return;
    VIEW.cx -= dxPx / scale; VIEW.cy += dyPx / scale; placeView(); drawStatic(); draw();
  }
  function zoomUi() {
    const z = root.querySelector(".map-zoom");
    if (!z) return;
    // keep the buttons inside the map's bottom-right corner, wherever the square canvas sits
    z.style.right = Math.max(0, (stage.clientWidth - size) / 2) + 10 + "px";
    z.style.bottom = Math.max(0, (stage.clientHeight - size) / 2) + 10 + "px";
    z.querySelector("[data-z=out]").disabled = VIEW.zoom <= 1;
    z.querySelector("[data-z=in]").disabled = VIEW.zoom >= ZMAX;
    z.querySelector("[data-z=fit]").textContent = Math.round(VIEW.zoom * 100) + "%";
  }
  function resize() {
    const w = Math.floor(stage.clientHeight > 40 ? Math.min(stage.clientWidth, stage.clientHeight) : stage.clientWidth);
    if (!w || w === size) return;
    size = w; dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(w * dpr);
    canvas.style.height = w + "px"; canvas.style.width = w + "px";
    placeView();
    drawStatic(); draw(); zoomUi();
  }
  const ro = new ResizeObserver(resize); ro.observe(stage);

  function drawStatic() {
    staticLayer = document.createElement("canvas");
    staticLayer.width = canvas.width; staticLayer.height = canvas.height;
    const c = staticLayer.getContext("2d"), px = 1 / scale, deco = FIELD.deco;
    c.fillStyle = "#121418"; c.fillRect(0, 0, canvas.width, canvas.height);
    worldT(c);
    for (const d of deco.filter(d => d.type === "area")) {
      const [x0, y0, x1, y1] = d.v; c.fillStyle = rgba(ALLY[d.color], 0.13); c.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    const TILE = 0.30, EDGE = (F - 6 * TILE) / 2;   // EVA mat: 6x6 tiles of 30 cm
    c.fillStyle = "#1f2126"; c.fillRect(0, 0, F, F);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      c.fillStyle = (i + j) % 2 ? "#27292f" : "#25272d"; c.fillRect(EDGE + i * TILE, EDGE + j * TILE, TILE, TILE);
    }
    c.strokeStyle = "rgba(0,0,0,0.45)"; c.lineWidth = 1.2 * px;
    for (let i = 0; i <= 6; i++) {
      const k = EDGE + i * TILE;
      c.beginPath(); c.moveTo(k, 0); c.lineTo(k, F); c.stroke();
      c.beginPath(); c.moveTo(0, k); c.lineTo(F, k); c.stroke();
    }
    for (const d of deco.filter(d => d.type === "zone" || d.type === "base")) {
      const [x0, y0, x1, y1] = d.v;
      c.fillStyle = rgba(ALLY[d.color], d.type === "base" ? 0.16 : 0.07); c.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    for (const [x0, y0, x1, y1, w, col] of FIELD.tapes) {
      c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    }
    c.strokeStyle = "#4b5060"; c.lineWidth = 2 * px; c.strokeRect(0, 0, F, F);
    for (const [kind, x, y, hx, hy, a] of FIELD.statics) {
      c.save(); c.translate(x, y); c.rotate(a);
      c.fillStyle = { leg: "#9aa1ad", bar: "rgba(190,196,206,0.55)", pillar: "#7d7362", trident: "#5d6b7c" }[kind] || "#777";
      c.fillRect(-hx, -hy, 2 * hx, 2 * hy); c.restore();
    }
    for (const d of deco) {
      const v = d.v;
      if (d.type === "pillarcube") {
        c.save(); c.translate(v[0], v[1]); c.rotate(-Math.PI / 4); c.fillStyle = "#d9d4c7"; c.fillRect(-0.022, -0.022, 0.044, 0.044); c.restore();
      } else if (d.type === "hangcube") {
        c.save(); c.translate(v[0], v[1]); c.rotate(Math.PI / 4);
        c.strokeStyle = rgba(ALLY[d.color], 0.8); c.lineWidth = px; c.setLineDash([3 * px, 2 * px]);
        c.strokeRect(-0.02, -0.02, 0.04, 0.04); c.setLineDash([]); c.restore();
      }
    }
    for (const [x, y, a, col, off] of FIELD.cubes) {
      if (off) continue;
      c.save(); c.translate(x, y); c.rotate(a);
      c.fillStyle = "#e8e2d2"; c.fillRect(-CUBE / 2, -CUBE / 2, CUBE, CUBE);
      if (col) { c.fillStyle = col === 1 ? "#e5484d" : "#3b82f6"; c.fillRect(-CUBE / 2 + 0.008, -CUBE / 2 + 0.008, CUBE - 0.016, CUBE - 0.016); }
      c.restore();
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.font = "600 11px system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle";
    const label = (txt, x, y, col) => { const [sx, sy] = W2S(x, y); c.fillStyle = col; c.fillText(txt, sx, sy); };
    label(t("map.redbase"), 1.715, 1.715, "rgba(255,190,190,.8)"); label(t("map.bluebase"), 0.165, 0.165, "rgba(190,210,255,.8)");
  }

  const stroke = (pts, color, width, dash) => {
    if (pts.length < 2) return;
    ctx.strokeStyle = color; ctx.lineWidth = width / scale; ctx.setLineDash(dash ? dash.map(d => d / scale) : []);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(...pts[0]); for (let i = 1; i < pts.length; i++) ctx.lineTo(...pts[i]);
    ctx.stroke(); ctx.setLineDash([]);
  };
  function arrowHead(x, y, ux, uy, col) {
    const s = 7 / scale, nx = -uy, ny = ux;
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x + ux * s, y + uy * s);
    ctx.lineTo(x - ux * s + nx * s * 0.8, y - uy * s + ny * s * 0.8); ctx.lineTo(x - ux * s * 0.4, y - uy * s * 0.4);
    ctx.lineTo(x - ux * s - nx * s * 0.8, y - uy * s - ny * s * 0.8); ctx.fill();
  }
  const arcMid = g => { const a0 = Math.atan2(g.tIn[1] - g.c[1], g.tIn[0] - g.c[0]) + g.phi / 2; return [g.c[0] + g.r * Math.cos(a0), g.c[1] + g.r * Math.sin(a0)]; };
  const actText = a => a.a === "wait" ? `${actLabel("wait")} ${((+a.ms || 0) / 1000).toFixed(1)}s` : a.a === "face" ? `${actLabel("face")} ${+a.deg || 0}°` : a.a === "servo" ? servoText(a) : isSense(a) ? senseText(a) : actLabel(a.a);

  function draw() {
    if (!staticLayer) return;
    const p = plan, ck = P.ck, px = 1 / scale;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(staticLayer, 0, 0);
    worldT(ctx);
    const pl = P.play && ck ? ck.samples[P.play.i] : null;
    ctx.save(); ctx.translate(p.start[0], p.start[1]); ctx.rotate(p.start[2] / DEG); ctx.globalAlpha = pl ? 0.25 : 0.6;
    RG.draw(ctx, D, { px, flag: isRed(p) ? "#e5484d" : "#3b82f6" }); ctx.restore();
    {                                         // start: an arrow out of the robot's front
      const th = p.start[2] / DEG, ux = Math.cos(th), uy = Math.sin(th), x = p.start[0], y = p.start[1];
      const a = [x + ux * (D.rx + 0.015), y + uy * (D.rx + 0.015)], b = [x + ux * (D.rx + 0.10), y + uy * (D.rx + 0.10)];
      stroke([a, b], "rgba(255,255,255,0.85)", 2); arrowHead(b[0], b[1], ux, uy, "rgba(255,255,255,0.85)");
    }
    if (ck) {
      ck.samples.forEach((s, k) => {          // footprint every ~4 cm, always red where something is wrong
        if (!s.bad && (k % 4 || !P.foot)) return;
        for (const b of robotBoxes(s.x, s.y, s.th, s.closed, s.arm)) {
          const c = corners(b);
          ctx.strokeStyle = s.bad ? "rgba(239,68,68,0.55)" : "rgba(250,204,21,0.09)"; ctx.lineWidth = px;
          ctx.beginPath(); c.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
        }
      });
      if (P.foot) ck.legs.forEach(leg => {     // in-place turn sweeps
        if (Math.abs(leg.turn) < 3) return;
        ctx.strokeStyle = "rgba(250,204,21,0.22)"; ctx.lineWidth = px; ctx.setLineDash([3 * px, 3 * px]);
        ctx.beginPath(); ctx.arc(leg.from[0], leg.from[1], RG.sweep(D, leg.arm), 0, 7); ctx.stroke(); ctx.setLineDash([]);
      });
      p.pts.forEach((q, i) => { const g = ck.geo[i]; if (g) stroke([g.tIn, [q.x, q.y], g.tOut], "rgba(250,204,21,0.25)", 1, [3, 3]); });
      for (let i = 1; i < p.pts.length; i++) {
        const leg = ck.legs[i], b = p.pts[i], hot = P.hover?.leg === i;
        const col = ck.badLegs.has(i) ? "rgba(248,113,113,0.95)" : hot ? "#fff" : b.rev ? BACK_COL : FWD_COL;
        stroke([leg.from, leg.to], col, hot ? 3 : 2, b.rev ? [6, 4] : null);
        if (leg.arcPts) stroke(leg.arcPts, col, hot ? 3 : 2, b.rev ? [6, 4] : null);
        if (leg.dist > 0.03) {
          const ux = (leg.to[0] - leg.from[0]) / leg.dist, uy = (leg.to[1] - leg.from[1]) / leg.dist;
          for (const f of [0.3, 0.8]) arrowHead(leg.from[0] + ux * leg.dist * f, leg.from[1] + uy * leg.dist * f, ux, uy, col);
        }
      }
      ck.legs.forEach(leg => leg.sense.forEach(q => {   // sensor drive: planned limit, dashed magenta
        stroke([q.from, q.to], "#e879f9", 2.5, [2, 4]);
        const d = 4 / scale; ctx.fillStyle = "#e879f9";
        ctx.beginPath(); ctx.moveTo(q.to[0] + d, q.to[1]); ctx.lineTo(q.to[0], q.to[1] + d); ctx.lineTo(q.to[0] - d, q.to[1]); ctx.lineTo(q.to[0], q.to[1] - d); ctx.fill();
      }));
      p.pts.forEach((q, i) => {               // radius handle at the middle of each arc
        const g = ck.geo[i]; if (!g) return;
        const [hx, hy] = arcMid(g), d = 5 / scale;
        ctx.fillStyle = P.hover?.arc === i ? "#fff" : "#67e8f9";
        ctx.beginPath(); ctx.moveTo(hx + d, hy); ctx.lineTo(hx, hy + d); ctx.lineTo(hx - d, hy); ctx.lineTo(hx, hy - d); ctx.fill();
      });
    }
    if (pl) drawSideView(pl);
    if (pl) {                                 // Play: the trail so far and the robot, arm and gripper as they are
      stroke(ck.samples.slice(0, P.play.i + 1).map(s => [s.x, s.y]), "rgba(244,244,245,0.9)", 2.5);
      ctx.save(); ctx.translate(pl.x, pl.y); ctx.rotate(pl.th);
      RG.draw(ctx, D, { px, jaw: pl.closed ? CUBE : 0.105, arm: pl.arm, heldCol: pl.closed ? 0 : null, flag: isRed(p) ? "#e5484d" : "#3b82f6",
                        fill: pl.bad ? "#fecaca" : undefined });
      ctx.restore();
    }
    const hv = P.hover;                       // add-point preview from the last point
    if (hv?.add && !P.drag) { const a = p.pts[p.pts.length - 1]; stroke([[a.x, a.y], hv.w], "rgba(250,204,21,0.45)", 1.5, [4, 4]); }
    // labels and points, in screen space
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "600 10px ui-monospace, Menlo, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (P.dist && ck) p.pts.forEach((q, i) => {
      const leg = ck.legs[i];
      if (i > 0 && leg && leg.dist > 0.03) {
        const [mx, my] = W2S((leg.from[0] + leg.to[0]) / 2, (leg.from[1] + leg.to[1]) / 2);
        const tx = `${leg.flow || Math.abs(leg.turn) < 1 ? "" : `${leg.turn > 0 ? "+" : ""}${leg.turn.toFixed(0)}° `}${t(q.rev ? "map.back" : "map.fwd")} ${(leg.dist * 1000).toFixed(0)}`;
        const w = ctx.measureText(tx).width + 8;
        ctx.fillStyle = "rgba(15,17,21,0.8)"; ctx.fillRect(mx - w / 2, my - 7, w, 14);
        ctx.fillStyle = q.rev ? "#fdba74" : "#fde68a"; ctx.fillText(tx, mx, my + 0.5);
      }
      const g = ck.geo[i];
      if (g) {
        const [hx, hy] = W2S(...arcMid(g)), tx = `r ${Math.round(g.r * 1000)}`, w = ctx.measureText(tx).width + 8;
        ctx.fillStyle = "rgba(15,17,21,0.8)"; ctx.fillRect(hx + 8, hy - 7, w, 14);
        ctx.fillStyle = "#a5f3fc"; ctx.fillText(tx, hx + 8 + w / 2, hy + 0.5);
      }
    });
    p.pts.forEach((q, i) => {
      const [sx, sy] = W2S(q.x, q.y), sel = i === P.wp, sm = ck?.geo[i];
      ctx.fillStyle = i === 0 ? "#facc15" : "#1f2937";
      ctx.strokeStyle = sel ? "#fff" : sm ? "#67e8f9" : "#facc15"; ctx.lineWidth = sel ? 2.5 : 1.5;
      if (sm) ctx.setLineDash([3, 2]);
      ctx.beginPath(); ctx.arc(sx, sy, sel ? 9 : 8, 0, 7); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = i === 0 ? "#111" : "#facc15"; ctx.fillText(i === 0 ? "S" : String(i), sx, sy + 0.5);
      let ox = sx + 12; ctx.textAlign = "left";
      for (const a of q.acts) {               // green: the robot waits for it; cyan: happens while it drives on
        const go = isServo(a) && a.wait === false, sn = isSense(a);
        const tx = actText(a) + (go ? " ⇢" : ""), w = ctx.measureText(tx).width + 8;
        ctx.fillStyle = "rgba(15,17,21,0.85)"; ctx.fillRect(ox, sy - 17, w, 13);
        ctx.fillStyle = sn ? "#f0abfc" : go ? "#67e8f9" : "#86efac"; ctx.fillText(tx, ox + 4, sy - 10);
        ox += w + 3;
      }
      ctx.textAlign = "center";
    });
  }

  // ---------------------------------------------------------------- play
  // Drives the robot image through the path at the estimated speed (x the
  // speed buttons): which way it faces on each leg, where the arm and
  // gripper move, and where it would hit something.
  function stopPlay() {
    if (!P.play) return;
    cancelAnimationFrame(P.play.raf); P.play = null;
    qa(".pt.now").forEach(e => e.classList.remove("now"));
    $("play").innerHTML = ic("play") + `<span>${t("map.play")}</span>`; draw();
  }
  function startPlay() {
    stopPlay();
    const ck = P.ck = check(plan), S = ck.samples;
    if (S.length < 2) return;
    const T = []; let acc = 0; for (const s of S) { acc += s.dt; T.push(acc); }
    P.play = { i: 0, t0: performance.now(), raf: 0 };
    $("play").innerHTML = ic("stop") + `<span>${t("map.stop")}</span>`;
    const step = now => {
      if (!P.play) return;
      const el = (now - P.play.t0) / 1000 * P.speed;
      let i = P.play.i; while (i < S.length - 1 && T[i] < el) i++;
      P.play.i = i;
      qa(".pt").forEach(e => e.classList.toggle("now", +e.dataset.i === S[i].leg));
      $("time").textContent = `≈ ${Math.min(el, acc).toFixed(1)} / ${acc.toFixed(1)} s`;
      draw();
      if (i >= S.length - 1 && el >= acc) { P.play.raf = 0; setTimeout(() => { if (P.play && P.play.i === i) { P.play = null; $("play").innerHTML = ic("play") + `<span>${t("map.play")}</span>`; renderSide(); } }, 1200); return; }
      P.play.raf = requestAnimationFrame(step);
    };
    P.play.raf = requestAnimationFrame(step);
  }
  $("play").onclick = () => (P.play?.raf ? stopPlay() : startPlay());
  qa("[data-s]").forEach(b => b.onclick = () => {
    if (P.play) P.play.t0 -= 0;   // keep going at the new speed from here
    if (P.play) { const el = (performance.now() - P.play.t0) / 1000 * P.speed; P.speed = +b.dataset.s; P.play.t0 = performance.now() - el * 1000 / P.speed; }
    else P.speed = +b.dataset.s;
    qa("[data-s]").forEach(x => x.classList.toggle("on", x === b));
  });

  // ------------------------------------------------------------- editing
  const snapshot = () => JSON.stringify(plan);
  const restore = s => { const o = JSON.parse(s); for (const k of Object.keys(plan)) delete plan[k]; Object.assign(plan, o); };
  const edit = () => { P.undo.push(snapshot()); if (P.undo.length > 200) P.undo.shift(); P.redo = []; };
  const undo = () => { if (P.undo.length) { P.redo.push(snapshot()); restore(P.undo.pop()); changed(); } };
  const redo = () => { if (P.redo.length) { P.undo.push(snapshot()); restore(P.redo.pop()); changed(); } };
  function changed() {
    stopPlay();
    if (P.wp >= plan.pts.length) P.wp = plan.pts.length - 1;
    resolveRadii(plan);
    P.ck = check(plan);
    renderSide(); draw();
    onChange(plan);
  }
  function deletePoint(i) {
    if (i <= 0) return;
    edit(); plan.pts.splice(i, 1); P.wp = Math.min(i, plan.pts.length - 1); changed();
  }
  function movePoint(i, d) {
    const j = i + d; if (i <= 0 || j <= 0 || j >= plan.pts.length) return;
    edit(); [plan.pts[i], plan.pts[j]] = [plan.pts[j], plan.pts[i]]; P.wp = j; changed();
  }
  function toggleSmooth(i) {
    if (i <= 0 || i >= plan.pts.length - 1) return;
    const q = plan.pts[i];
    if (!q.smooth && smoothBlock(plan.pts, i)) { P.wp = i; renderSide(); return; }
    edit(); q.smooth = !q.smooth; if (!q.smooth) delete q.r; changed();
  }

  // ------------------------------------------------------- pointer input
  const screenPos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const near = (e) => e.pointerType === "touch" ? 2 : 1;   // fingers: bigger targets
  function nearestWp(sp, k = 1) {
    let best = -1, bd = 11 * k;
    plan.pts.forEach((q, i) => { const [sx, sy] = W2S(q.x, q.y), d = Math.hypot(sx - sp[0], sy - sp[1]); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function nearestLeg(sp, k = 1) {   // leg i runs pts[i-1] -> pts[i]
    let best = -1, bd = 7 * k;
    for (let i = 1; i < plan.pts.length; i++) {
      const [ax, ay] = W2S(plan.pts[i - 1].x, plan.pts[i - 1].y), [bx, by] = W2S(plan.pts[i].x, plan.pts[i].y);
      const L = (bx - ax) ** 2 + (by - ay) ** 2; if (L < 1) continue;
      const tt = Math.max(0, Math.min(1, ((sp[0] - ax) * (bx - ax) + (sp[1] - ay) * (by - ay)) / L));
      if (tt < 0.08 || tt > 0.92) continue;
      const d = Math.hypot(sp[0] - ax - tt * (bx - ax), sp[1] - ay - tt * (by - ay));
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  function nearestArc(sp, k = 1) {
    let best = -1, bd = 9 * k;
    P.ck?.geo.forEach((g, i) => { if (!g) return; const [hx, hy] = W2S(...arcMid(g)), d = Math.hypot(hx - sp[0], hy - sp[1]); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  // The arc's middle sits on the corner's bisector at r (1/cos(phi/2) - 1) from the corner.
  function radiusAt(i, w) {
    const q = plan.pts[i], g = P.ck.geo[i], k = 1 / Math.cos(Math.abs(g.phi) / 2) - 1;
    return k < 1e-3 ? g.r : Math.hypot(w[0] - q.x, w[1] - q.y) / k;
  }
  const onMat = w => w[0] >= 0 && w[1] >= 0 && w[0] <= F && w[1] <= F;
  function legText(i) {
    const l = P.ck?.legs[i]; if (!l) return "";
    const q = plan.pts[i];
    return `${i}: ${(q.x * 1000).toFixed(0)}, ${(q.y * 1000).toFixed(0)} mm` + (l.dist ? ` · ${l.turn > 0 ? "+" : ""}${l.turn.toFixed(0)}° ${t(q.rev ? "map.back" : "map.fwd")} ${(l.dist * 1000).toFixed(0)}` : "");
  }
  const showTip = (sp, s) => { tip.textContent = s; tip.style.display = s ? "block" : "none"; tip.style.left = Math.min(sp[0] + 14, size - 160) + "px"; tip.style.top = sp[1] + 14 + "px"; };
  const hideTip = () => { tip.style.display = "none"; };

  // panning and pinching (zoomed view)
  const touches = new Map();
  let spaceDown = false, pan = null, pinch = null;
  canvas.addEventListener("contextmenu", e => { if (VIEW.zoom > 1) e.preventDefault(); });
  canvas.addEventListener("pointerdown", e => {
    if (e.pointerType === "touch") {
      touches.set(e.pointerId, screenPos(e));
      if (touches.size === 2) {             // two fingers: pinch to zoom, move to pan; drop any drag the first finger began
        if (P.drag) { if (P.drag.moved && P.drag.before) { undo(); } P.drag = null; }
        const [a, b] = [...touches.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
        e.stopImmediatePropagation(); return;
      }
    }
    if (VIEW.zoom > 1 && (e.button === 1 || e.button === 2 || (e.button === 0 && spaceDown))) {
      pan = { at: screenPos(e) }; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = "grabbing";
      e.preventDefault(); e.stopImmediatePropagation();
    }
  });
  canvas.addEventListener("pointermove", e => {
    if (e.pointerType === "touch" && touches.has(e.pointerId)) touches.set(e.pointerId, screenPos(e));
    if (pinch && touches.size === 2) {
      const [a, b] = [...touches.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      panBy(mid[0] - pinch.mid[0], mid[1] - pinch.mid[1]);
      if (pinch.d > 10) zoomBy(d / pinch.d, mid);
      pinch = { d, mid }; e.stopImmediatePropagation(); return;
    }
    if (pan) { const sp = screenPos(e); panBy(sp[0] - pan.at[0], sp[1] - pan.at[1]); pan.at = sp; e.stopImmediatePropagation(); }
  });
  const endTouch = e => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    if (pan) { pan = null; canvas.style.cursor = spaceDown ? "grab" : "default"; e.stopImmediatePropagation(); }
  };
  canvas.addEventListener("pointerup", endTouch);
  canvas.addEventListener("pointercancel", endTouch);
  document.addEventListener("keyup", e => { if (e.key === " ") { spaceDown = false; if (!pan) canvas.style.cursor = "default"; } });
  root.querySelector(".map-zoom").addEventListener("click", e => {
    const z = e.target.closest("[data-z]")?.dataset.z; if (!z) return;
    const sel = plan.pts[P.wp], at = z === "in" && sel && VIEW.zoom === 1 ? W2S(sel.x, sel.y) : null;   // first zoom: towards the selected point
    if (z === "in") zoomBy(1.5, at); else if (z === "out") zoomBy(1 / 1.5);
    else { VIEW.zoom = 1; placeView(); drawStatic(); draw(); zoomUi(); }
  });

  canvas.addEventListener("pointerdown", e => {
    if (e.button !== 0 || touches.size > 1) return;
    stopPlay();
    const sp = screenPos(e), w = S2W(...sp), k = near(e);
    const i = nearestWp(sp, k), arc = i < 0 ? nearestArc(sp, k) : -1;
    if (arc >= 0) {
      if (e.detail === 2) { edit(); delete plan.pts[arc].rmax; changed(); return; }   // double-click: back to auto
      P.wp = arc; P.drag = { arc, before: snapshot(), moved: false };
    } else if (i >= 0) {
      if (e.shiftKey) { deletePoint(i); return; }
      P.wp = i; P.drag = { i, before: snapshot(), moved: false };
    } else {
      if (!onMat(w)) return;
      edit();
      const leg = nearestLeg(sp, k), at = leg > 0 ? leg : plan.pts.length;   // on a leg: insert there, else append
      plan.pts.splice(at, 0, newPt(w[0], w[1], leg > 0 ? !!plan.pts[at].rev : plan.pts.length > 1 ? !!plan.pts[plan.pts.length - 1].rev : false));
      P.wp = at; P.drag = { i: at, before: null, moved: true };
      changed();
    }
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
    renderSide(); draw();
  });
  canvas.addEventListener("pointermove", e => {
    const sp = screenPos(e), w = S2W(...sp), k = near(e);
    if (P.drag?.arc != null) {
      const q = plan.pts[P.drag.arc];
      const r = Math.round(Math.max(R_MIN, Math.min(R_CAP, radiusAt(P.drag.arc, w))) * 1000 / 5) * 5;
      if (r === q.rmax) return;
      if (!P.drag.moved) { P.undo.push(P.drag.before); P.redo = []; }
      P.drag.moved = true; q.rmax = r; delete q.r;
      P.ck = check(plan); draw();
      const g = P.ck.geo[P.drag.arc];
      showTip(sp, g ? `r ${Math.round(g.r * 1000)} mm` : t("map.sm.tight"));
      return;
    }
    if (P.drag) {
      const q = plan.pts[P.drag.i];
      const x = snap(Math.max(0, Math.min(F, w[0]))), y = snap(Math.max(0, Math.min(F, w[1])));
      if (x === q.x && y === q.y) return;
      if (!P.drag.moved && P.drag.before) { P.undo.push(P.drag.before); P.redo = []; }
      P.drag.moved = true; q.x = x; q.y = y;
      if (P.drag.i === 0) { plan.start[0] = x; plan.start[1] = y; }
      P.ck = check(plan); draw();
      showTip(sp, legText(P.drag.i));
      return;
    }
    if (e.pointerType === "touch") return;
    const i = nearestWp(sp, k), arc = i < 0 ? nearestArc(sp, k) : -1, leg = i < 0 && arc < 0 ? nearestLeg(sp, k) : -1;
    P.hover = { w, leg, arc, add: i < 0 && arc < 0 && leg < 0 && onMat(w) };
    canvas.style.cursor = i >= 0 || arc >= 0 ? "grab" : leg > 0 || P.hover.add ? "crosshair" : "default";
    if (arc >= 0) showTip(sp, t("map.tip.arc", { r: Math.round(P.ck.geo[arc].r * 1000) }));
    else if (i >= 0) showTip(sp, i === 0 ? t("map.tip.start", { h: plan.start[2].toFixed(0) }) : legText(i));
    else if (leg > 0) showTip(sp, t("map.tip.insert"));
    else if (P.hover.add) {
      const a = plan.pts[plan.pts.length - 1], heading = P.ck ? P.ck.end[2] : plan.start[2] / DEG;
      const d = Math.hypot(w[0] - a.x, w[1] - a.y), turn = turnDeg(heading, Math.atan2(w[1] - a.y, w[0] - a.x) + Math.PI);
      showTip(sp, t("map.tip.add", { n: plan.pts.length, turn: `${turn > 0 ? "+" : ""}${turn.toFixed(0)}`, d: (d * 1000).toFixed(0) }));
    } else hideTip();
    draw();
  });
  const up = () => {
    if (!P.drag) return;
    const moved = P.drag.moved; P.drag = null; hideTip();
    if (moved) changed(); else { renderSide(); draw(); }
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointerleave", () => { if (!P.drag) { P.hover = null; hideTip(); draw(); } });
  canvas.addEventListener("wheel", e => {
    if (nearestWp(screenPos(e)) !== 0) {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.01), screenPos(e)); }   // trackpad pinch, Ctrl + wheel
      else if (VIEW.zoom > 1) { e.preventDefault(); panBy(-e.deltaX, -e.deltaY); }
      return;
    }
    e.preventDefault();
    if (!P.wheelT || performance.now() - P.wheelT > 800) edit();
    P.wheelT = performance.now();
    plan.start[2] = wrap180(Math.round(plan.start[2] + (e.deltaY > 0 ? -1 : 1) * (e.shiftKey ? 1 : 5)));
    changed(); showTip(screenPos(e), t("map.tip.start", { h: plan.start[2] }));
  }, { passive: false });

  const typing = () => ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  function onKey(e) {
    if (!root.isConnected) { document.removeEventListener("keydown", onKey); ro.disconnect(); return; }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z" && !typing()) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (typing() || mod) return;
    if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomBy(1.5); return; }
    if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomBy(1 / 1.5); return; }
    if (e.key === "0") { VIEW.zoom = 1; placeView(); drawStatic(); draw(); zoomUi(); return; }
    if (e.key === " " && VIEW.zoom > 1 && canvas.matches(":hover")) { e.preventDefault(); spaceDown = true; if (!pan) canvas.style.cursor = "grab"; return; }
    if (e.key === " " && document.activeElement === document.body) { e.preventDefault(); P.play?.raf ? stopPlay() : startPlay(); return; }
    if (e.key === "Delete" || e.key === "Backspace") { if (P.wp > 0) { e.preventDefault(); deletePoint(P.wp); } }
    else if (e.key === "s" || e.key === "S") toggleSmooth(P.wp);
    else if ((e.key === "r" || e.key === "R") && P.wp > 0) { edit(); plan.pts[P.wp].rev = !plan.pts[P.wp].rev; changed(); }
    else if (e.key.startsWith("Arrow") && document.activeElement === document.body) {   // nudge 5 mm (Shift: 1 mm)
      e.preventDefault();
      const d = e.shiftKey ? 0.001 : SNAP, q = plan.pts[P.wp];
      if (!P.nudgeT || performance.now() - P.nudgeT > 800) edit();
      P.nudgeT = performance.now();
      if (e.key === "ArrowLeft") q.x -= d; if (e.key === "ArrowRight") q.x += d;
      if (e.key === "ArrowUp") q.y += d; if (e.key === "ArrowDown") q.y -= d;
      q.x = +Math.max(0, Math.min(F, q.x)).toFixed(4); q.y = +Math.max(0, Math.min(F, q.y)).toFixed(4);
      if (P.wp === 0) { plan.start[0] = q.x; plan.start[1] = q.y; }
      changed();
    }
  }
  document.addEventListener("keydown", onKey);

  // ---------------------------------------------------------- side panel
  // Side view of the robot as it is at the selected point (or while playing),
  // against the field's heights: what the claw clears and what it hits.
  const SIDE_BANDS = [["map.h.bar", 0.058, 0.082, "190,196,206"], ["map.h.pillar", 0.05, 0.10, "125,115,98"],
    ["map.h.hang", 0.15, 0.215, "229,72,77"], ["map.h.beam", 0.225, 0.258, "93,107,124"]];
  function drawSideView(smp) {
    const cv = $("side"); if (!cv || !cv.isConnected) return;
    const w = cv.clientWidth; if (!w) return;
    const r = window.devicePixelRatio || 1, H = 170;
    if (cv.width !== Math.round(w * r)) { cv.width = Math.round(w * r); cv.height = H * r; }
    const c = cv.getContext("2d"); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, H);
    const s = Math.min((w - 70) / 0.75, (H - 16) / 0.36), ox = 70 + 0.32 * s, oy = H - 8;
    c.font = "10px ui-monospace, Menlo, monospace"; c.textBaseline = "middle";
    for (const [k, z0, z1, col] of SIDE_BANDS) {
      c.fillStyle = `rgba(${col},0.16)`; c.fillRect(64, oy - z1 * s, w - 64, (z1 - z0) * s);
      c.fillStyle = `rgba(${col},0.9)`;
      if (k === "map.h.pillar") { c.textAlign = "right"; c.fillText(t(k), w - 4, oy - (z0 + z1) / 2 * s); c.textAlign = "left"; }
      else c.fillText(t(k), 2, oy - (z0 + z1) / 2 * s);
    }
    c.strokeStyle = "rgba(160,170,185,0.6)"; c.beginPath(); c.moveTo(64, oy); c.lineTo(w, oy); c.stroke();
    const f = smp ? smp.arm : 1;
    const a = RG.drawSide(c, D, f, s, ox, oy, { claw: smp?.bad ? "#f87171" : "#f5a524" });
    if (smp?.closed) { c.fillStyle = "#e8e2d2"; const [cx, cz] = a.at(1 - CUBE / D.cl); c.fillRect(ox + cx * s - CUBE / 2 * s, oy - (cz + CUBE / 2) * s, CUBE * s, CUBE * s); }
    $("sidecap").textContent = t("map.side", { h: Math.round(a.tipZ * 100), deg: Math.round(a.e * DEG) });
  }
  function sideSample() {
    const ck = P.ck; if (!ck) return null;
    if (P.play) return ck.samples[P.play.i];
    let last = ck.samples[0];
    for (const x of ck.samples) if (x.leg <= (P.wp ?? 0)) last = x;
    return last;
  }

  function renderSide() {
    const p = plan, ck = P.ck, n = p.pts.length, pn = poseName(p);
    qa("[data-pose]").forEach(b => b.classList.toggle("on", b.dataset.pose === pn));
    if (document.activeElement !== $("head")) $("head").value = Math.round(p.start[2]);
    $("undo").disabled = !P.undo.length; $("redo").disabled = !P.redo.length;
    if (!P.play && ck) {
      const tm = $("time"); tm.textContent = `≈ ${ck.time.toFixed(1)} s`;
      tm.title = t("map.time.tip"); tm.style.color = ck.time > 28.5 ? "var(--bad)" : "";
    }

    $("steps").innerHTML = p.pts.map((q, i) => {
      const l = ck?.legs[i], sel = i === P.wp, bad = ck?.badLegs.has(i), g = ck?.geo[i];
      const what = i === 0 ? `${t("map.start")} · ${pn ? POSE_NAME[pn] : t("map.custom")} · ${Math.round(p.start[2])}°`
        : !l || !l.dist ? t("map.stay")
        : `${!l.flow && Math.abs(l.turn) >= 1 ? t("map.turn", { d: `${l.turn > 0 ? "+" : ""}${l.turn.toFixed(0)}` }) + ", " : ""}${t(q.rev ? "map.back" : "map.drive")} ${(l.dist * 1000).toFixed(0)} mm${l.flow ? " " + t("map.rolling") : ""}`;
      const arcRow = g ? `<div class="act arc"><span class="ar">↷</span><span>${t("map.curve")} ${g.phi > 0 ? "+" : ""}${(g.phi * DEG).toFixed(0)}°</span><span class="mut">r ${Math.round(g.r * 1000)} mm</span></div>` : "";
      // a two-choice switch: both choices are shown and the current one is lit,
      // so the button text never has to mean "now" or "after you press"
      const seg = (op, cur, opts, tip) => `<span class="seg" role="radiogroup" title="${esc(tip)}">` +
        opts.map(([v, txt]) => `<button type="button" role="radio" aria-checked="${v === cur}" class="${v === cur ? "on" : ""}" data-op="${op}" data-v="${v}">${txt}</button>`).join("") + `</span>`;
      const acts = q.acts.map((a, k) => {
        let ctl = "";
        let label = `<span title="${actTip(a.a)}">${actLabel(a.a)}</span>`;
        if (a.a === "macro") label = macroPick(a);
        if (isServo(a)) {
          label = servoPick(a);
          ctl = seg("wait", a.wait === false ? "0" : "1", [["1", t("map.waits")], ["0", t(i + 1 < n ? "map.whilemoving" : "map.nowait")]], t("map.wait.tip"));
        }
        else if (isSense(a)) {
          label = a.a === "follow" ? `<span title="${actTip("follow")}">${actLabel("follow")}</span>` : untilPick(a);
          ctl = `<span class="mut">≤</span><input type="number" data-op="mm" value="${a.mm | 0}" min="0" max="5000" step="10" title="${esc(t("map.until.limit.tip"))}"> mm` +
            `<span class="mut">${t("map.power")}</span><input type="number" data-op="aspeed" value="${a.speed | 0}" min="0" max="100" style="width:3.6em" title="${esc(t("map.power.tip"))}">` +
            (a.a === "follow" ? `<input type="number" data-op="gain" value="${a.gain | 0}" min="0" max="500" step="5" style="width:3.8em" title="${esc(t("map.follow.gain.tip"))}">` :
            seg("arev", a.rev ? "1" : "0", [["0", t("map.fwd")], ["1", t("map.back")]], t("map.until.rev.tip")));
        }
        else if (a.a === "wait") ctl = `<input type="number" data-op="ms" value="${+a.ms || 0}" min="0" max="30000" step="100" title="${esc(t("map.wait.ms.tip"))}"> ms`;
        else if (a.a === "face") ctl = `<input type="number" data-op="deg" value="${+a.deg || 0}" step="5" title="${esc(t("map.face.tip"))}"> °`;
        const lost = (isServo(a) && !SV.resolve(a)) || (a.a === "macro" && SV.macroIndex(a) < 0);
        return `<div class="act ${isServo(a) && a.wait === false ? "go" : ""} ${isSense(a) ? "sense" : ""} ${lost || (isSense(a) && !senseOk(a)) ? "lost" : ""}" data-k="${k}"><span class="ar">${ic("sub")}</span>${label}${ctl}<button class="x" data-op="delact" aria-label="✕">${ic("x")}</button></div>`;
      }).join("");
      const blk = i > 0 && i < n - 1 ? smoothBlock(p.pts, i) : null;
      const tools = !sel ? "" : `<div class="tools">
          ${i > 0 && i < n - 1 ? `<label class="chk small" title="${esc(t("map.smooth.tip"))}"><input type="checkbox" data-op="smooth" ${q.smooth ? "checked" : ""} ${blk && !q.smooth ? "disabled" : ""}>${t("map.smooth")}</label>` : ""}
          ${i > 0 ? `<label class="small" title="${esc(t("map.power.tip"))}">${t("map.power")} <input type="number" data-op="speed" value="${q.speed || 0}" min="0" max="100" style="width:4.5em"></label>` : ""}
          ${i > 0 ? `<label class="small" title="${esc(t("map.tpow.tip"))}">${t("map.tpow")} <input type="number" data-op="tp" value="${q.tp || 0}" min="0" max="100" style="width:4.5em"></label>` : ""}
          <span class="grow"></span>
          ${i > 0 ? `<button data-op="up" ${i <= 1 ? "disabled" : ""}>${ic("up")}</button><button data-op="down" ${i === n - 1 ? "disabled" : ""}>${ic("down")}</button><button data-op="del" class="danger">${ic("x")}</button>` : ""}
        </div>
        ${blk && !q.smooth ? `<div class="mut small">${t("map.sm.cant")} ${t(blk)}</div>` : ""}
        <div class="add"><span class="mut small">${t("map.then")}</span>${Object.keys(ACTIONS).filter(a => !ACTIONS[a].old).map(a => { const why = (a === "until" && !Object.keys(UNTIL).some(untilOk)) || (a === "follow" && !hasSensor("line")) ? "map.nosensor" : a === "macro" && !hasMacros() ? "map.macro.none" : a === "macro" && opsFn() && !opsFn().includes("macro") ? "map.macro.old" : ""; return `<button data-add="${a}" title="${why ? esc(t(why)) : actTip(a)}" ${why ? "disabled" : ""}>${actLabel(a)}</button>`; }).join("")}</div>`;
      return `<div class="pt ${sel ? "sel" : ""} ${bad ? "bad" : ""}" data-i="${i}">
        <div class="main"><b class="badge">${i === 0 ? "S" : i}</b>${i > 0 ? `<button class="dir ${q.rev ? "back" : "fwd"}" data-op="dir" title="${esc(t("map.dir.tip"))}">${q.rev ? ic("back") + t("map.back") : t("map.fwd") + ic("fwd")}</button>` : ""}<span class="what">${what}</span></div>
        ${acts}${arcRow}${tools}</div>`;
    }).join("") + (n < 2 ? `<p class="mut small">${t("map.empty")}</p>` : "");

    const warns = [];
    p.pts.forEach((q, i) => q.acts.forEach(a => { if (isServo(a) && !SV.resolve(a)) warns.push({ leg: i, msg: t("map.sv.lost", { s: servoText(a) }) }); }));
    p.pts.forEach((q, i) => q.acts.forEach(a => { if (isSense(a) && !senseOk(a)) warns.push({ leg: i, msg: t("map.sense.lost", { s: senseText(a) }) }); }));
    p.pts.forEach((q, i) => q.acts.forEach(a => { if (a.a === "macro" && SV.macroIndex(a) < 0) warns.push({ leg: i, msg: t("map.macro.lost", { m: SV.macroLabel(a, t) }) }); }));
    const ops = opsFn();                       // the robot's step ops (null = no robot): old firmware can't run "tpow"
    if (ops && !ops.includes("macro")) p.pts.forEach((q, i) => { if (q.acts.some(a => a.a === "macro")) warns.push({ leg: i, msg: t("map.macro.old") }); });
    if (ops && !ops.includes("tpow")) p.pts.forEach((q, i) => { if (q.tp) warns.push({ leg: i, msg: t("map.tpow.old") }); });
    p.pts.forEach((q, i) => { if (q.smooth && ck) { const b = smoothBlock(p.pts, i); if (b || !ck.geo[i]) warns.push({ leg: i, msg: t("map.sm.stops") + " " + t(b || "map.sm.tight") }); } });
    const where = x => `<b>${x.leg ? t("map.point") + " " + x.leg : t("map.start")}</b>`;
    $("check").innerHTML = !ck ? "" : ck.issues.map(x => `<div class="issue bad" data-leg="${x.leg}">${ic("x")} ${where(x)} ${esc(x.msg)}</div>`).join("") +
      warns.map(x => `<div class="issue warn" data-leg="${x.leg}">! ${where(x)} ${esc(x.msg)}</div>`).join("") +
      (!ck.issues.length ? `<div class="issue ok">${ic("check")} ${t("map.ck.ok")} · ${ck.total.toFixed(2)} m</div>` : "");
    drawSideView(sideSample());
  }

  $("steps").addEventListener("click", e => {
    const row = e.target.closest(".pt[data-i]"); if (!row) return;
    const i = +row.dataset.i, q = plan.pts[i];
    const actEl = e.target.closest(".act"), k = actEl ? +actEl.dataset.k : -1;
    const op = e.target.dataset.op, add = e.target.dataset.add;
    if (add) {
      edit();
      const a = { a: add };
      if (ACTIONS[add].servo) Object.assign(a, newServoAct());
      if (add === "macro") Object.assign(a, newMacroAct());
      if (add === "wait") a.ms = 500;
      if (add === "until") Object.assign(a, newUntilAct());
      if (add === "follow") Object.assign(a, newFollowAct());
      if (add === "face") a.deg = Math.round(wrap180((P.ck ? P.ck.legs[i].heading : plan.start[2] / DEG) * DEG));
      q.acts.push(a); changed(); return;
    }
    if (op === "dir") { edit(); q.rev = !q.rev; changed(); return; }
    if (op === "del") return deletePoint(i);
    if (op === "up") return movePoint(i, -1);
    if (op === "down") return movePoint(i, 1);
    if (op === "delact") { edit(); q.acts.splice(k, 1); changed(); return; }
    if (op === "arev" || op === "wait") {
      const a = q.acts[k], v = e.target.closest("[data-v]")?.dataset.v === "1";
      const now = op === "arev" ? !!a.rev : a.wait !== false;
      if (v === now) return;
      edit(); if (op === "arev") a.rev = v; else a.wait = v; changed(); return;
    }
    if (P.wp !== i && !["INPUT", "SELECT", "BUTTON", "LABEL"].includes(e.target.tagName)) { P.wp = i; renderSide(); draw(); }
  });
  $("steps").addEventListener("change", e => {
    const row = e.target.closest(".pt[data-i]"); if (!row) return;
    const q = plan.pts[+row.dataset.i], op = e.target.dataset.op, actEl = e.target.closest(".act");
    edit();
    if (op === "smooth") { q.smooth = e.target.checked; if (!q.smooth) delete q.r; }
    else if (op === "speed") q.speed = Math.max(0, Math.min(100, +e.target.value || 0));
    else if (op === "tp") { q.tp = Math.max(0, Math.min(100, +e.target.value || 0)); if (!q.tp) delete q.tp; }
    else if (actEl && op === "mac") { const a = q.acts[+actEl.dataset.k], m = +e.target.value; if (m >= 0) { a.m = m; a.name = SV.getMacros()[m]?.name || ""; } }
    else if (actEl && op === "ms") q.acts[+actEl.dataset.k].ms = Math.max(0, Math.min(30000, +e.target.value || 0));
    else if (actEl && op === "deg") q.acts[+actEl.dataset.k].deg = wrap180(+e.target.value || 0);
    else if (actEl && op === "sv") {         // another servo: keep the position if it has one by that name
      const a = q.acts[+actEl.dataset.k], s = SV.byName(e.target.value), names = SV.posNames(s);
      a.sv = e.target.value;
      if (a.ang == null && !names.includes(a.pos)) a.pos = names[0] || "";
    } else if (actEl && op === "pos") {
      const a = q.acts[+actEl.dataset.k];
      if (e.target.value === "°") { a.ang = SV.actAngle(a) ?? 90; delete a.pos; }
      else { a.pos = e.target.value; delete a.ang; }
    } else if (actEl && op === "cond") {
      const a = q.acts[+actEl.dataset.k]; a.cond = e.target.value; a.v = a.cond === "dist" ? 80 : a.cond === "color" ? 10 : 0;
    } else if (actEl && op === "v") q.acts[+actEl.dataset.k].v = Math.max(0, Math.min(2000, +e.target.value || 0));
    else if (actEl && op === "mm") q.acts[+actEl.dataset.k].mm = Math.max(0, Math.min(5000, +e.target.value || 0));
    else if (actEl && op === "gain") q.acts[+actEl.dataset.k].gain = Math.max(0, Math.min(500, +e.target.value || 0));
    else if (actEl && op === "aspeed") q.acts[+actEl.dataset.k].speed = Math.max(0, Math.min(100, +e.target.value || 0));
    else if (actEl && op === "ang") q.acts[+actEl.dataset.k].ang = Math.max(0, Math.min(180, +e.target.value || 0));
    changed();
  });
  $("check").addEventListener("click", e => {
    const el = e.target.closest("[data-leg]"); if (el) { P.wp = +el.dataset.leg; renderSide(); draw(); }
  });
  qa("[data-pose]").forEach(b => b.onclick = () => {
    edit();
    const [x, y, th] = POSES[b.dataset.pose];
    plan.start = [x, y, th]; plan.pts[0].x = x; plan.pts[0].y = y;
    changed();
  });
  $("head").onchange = e => { edit(); plan.start[2] = wrap180(+e.target.value || 0); changed(); };
  $("undo").onclick = undo; $("redo").onclick = redo;
  const smoothable = () => plan.pts.map((q, i) => i > 0 && i < plan.pts.length - 1 && !smoothBlock(plan.pts, i));

  P.ck = check(plan);
  renderSide();
  resize();
  return {
    play: () => (P.play?.raf ? stopPlay() : startPlay()),
    undo, redo,
    // "smooth" | "sharp" | null (nothing to round)
    smoothState: () => { const c = smoothable(); return c.some((x, i) => x && !plan.pts[i].smooth) ? "smooth" : plan.pts.some(q => q.smooth) ? "sharp" : null; },
    smoothAll() {
      const can = smoothable(), on = can.some((c, i) => c && !plan.pts[i].smooth);
      edit();
      plan.pts.forEach((q, i) => { if (on ? can[i] : q.smooth) { q.smooth = on; if (!on) delete q.r; } });
      changed();
    },
    clear() {
      if (plan.pts.length < 2 || !confirm(t("map.clear.ask"))) return;
      edit(); plan.pts.splice(1); P.wp = 0; changed();
    },
    view(k, v) {
      if (v === undefined) return !!P[k];
      P[k] = v;
      try { localStorage.setItem("robodock.mapview", JSON.stringify({ foot: P.foot, dist: P.dist })); } catch (e) {}
      draw();
    },
    resize: () => { size = 0; resize(); },
    refresh: () => { renderSide(); draw(); },     // the robot's sensors changed
  };
}
