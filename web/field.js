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

const D = RG.dims(() => null);              // robot shape (robotgeo.js defaults)
const isRed = p => p.start[0] + p.start[1] > F;
const poseName = p => Object.keys(POSES).find(k => Math.abs(POSES[k][0] - p.start[0]) < 1e-3 && Math.abs(POSES[k][1] - p.start[1]) < 1e-3);
const isServo = a => ACTIONS[a.a]?.servo;
const newPt = (x, y, rev = true) => ({ x: snap(x), y: snap(y), rev, speed: 0, acts: [] });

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
        // speed: the step's own time in 20 ms units (0 = the servo's move time); flag 16: sweep over it
        if (r) out.push({ op: OP.servo, flags: (a.wait === false ? 2 : 0) | (r.angle != null ? 8 : 0) | (a.sweep ? 16 : 0), a: r.s, b: r.angle != null ? r.angle : r.p,
                          speed: a.ms > 0 ? Math.max(1, Math.min(255, Math.round(a.ms / 20))) : 0, src: i });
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
      const act = s.flags & 8 ? { a: "servo", sv, ang: s.b, wait: !(s.flags & 2) } : { a: "servo", sv, pos: c?.pos[s.b]?.[0] || "#" + s.b, wait: !(s.flags & 2) };
      if (s.speed) act.ms = (s.speed & 255) * 20;   // the byte is read signed (int8) from a robot slot
      if (s.flags & 16) act.sweep = true;
      last.acts.push(act);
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
    ({ cx: x + b.c[0] * c - b.c[1] * s, cy: y + b.c[0] * s + b.c[1] * c, hx: b.hx, hy: b.hy, a: th, what: b.what }));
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
  const angNow = SV.getCat().map(c => (c.name ? c.pos[c.boot]?.[1] : null) ?? 90);   // angle each servo is at
  const moved = (s, ang) => {                               // the drawing follows the gripper and the arm
    if (ang == null) return;
    if (s >= 0) angNow[s] = ang;
    if (s === SV.byRole("gripper")) closed = SV.gripClosed(ang);
    if (s === SV.byRole("arm")) arm = SV.armF(ang);
  };
  // Slow servo moves (sweep) still running: they advance with the time of every sample,
  // so a sweep that goes on while the robot drives is drawn (and checked) part way.
  let sweeps = [];
  const setNow = (s, ang) => { sweeps = sweeps.filter(w => w.s !== s); moved(s, ang); };
  const advance = dt => {
    for (const w of sweeps) { w.el = Math.min(w.T, w.el + dt); moved(w.s, w.a0 + (w.a1 - w.a0) * w.el / w.T); }
    sweeps = sweeps.filter(w => w.el < w.T);
  };
  let act = -1;                              // the action being run (-1: the drive)
  const push = (leg, arc, dt = 0) => { if (dt && sweeps.length) advance(dt); samples.push({ x, y, th: h, leg, closed, arm, arc, dt, act }); };
  const turnTo = (target, leg) => {
    const d = turnDeg(h, target), n = Math.ceil(Math.abs(d) / 4);
    for (let k = 1; k <= n; k++) { h += d / DEG / n; push(leg, false, Math.abs(d / n) / W_TURN); }
    h = target; return d;
  };
  push(0);
  p.pts.forEach((q, i) => {
    const g = geo[i], leg = { turn: 0, dist: 0, flow: flowing, from: [x, y], arm, sense: [] };
    act = -1;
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
    leg.arrive = samples.length - 1;         // the robot as it gets to the point, before its actions
    for (const [k, a] of q.acts.entries()) {
      act = k;
      if (isServo(a)) {
        const ang = SV.actAngle(a), s = SV.byName(a.sv), r = SV.resolve(a), T = (a.ms > 0 ? a.ms : SV.moveMs(a.sv)) / 1000;
        if (r) at[r.s] = r.p ?? -1;
        if (a.sweep && s >= 0 && ang != null && T > 0.04) {
          sweeps = sweeps.filter(w => w.s !== s);
          sweeps.push({ s, a0: angNow[s], a1: ang, T, el: 0 });
          if (a.wait === false) push(i, false, 0);
          else for (let n = 0; n < 8; n++) push(i, false, T / 8);
        } else {
          setNow(s, ang);
          push(i, false, a.wait === false ? 0 : T);
        }
      }
      if (a.a === "macro") {                 // its steps, like the robot runs them in a path
        const m = SV.getMacros()[SV.macroIndex(a)], st = m ? SV.macroSteps(m.hex) : [], cat = SV.getCat();
        let left = 0;                          // servo still moving (s)
        for (let k = 0; k < st.length; k++) {
          const { op, lo, hi } = st[k], name = SV.MACRO_OPS[op];
          if (name === "end") break;
          if (name === "servo" && cat[lo]?.pos[hi]?.[0]) {
            at[lo] = hi; setNow(lo, Math.max(cat[lo].lo, Math.min(cat[lo].hi, cat[lo].pos[hi][1])));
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
    act = -1;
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
  for (const [kind, cx, cy, hx, hy, a] of FIELD.statics) {
    const o = { cx, cy, hx, hy, a };
    for (const b of boxes) {
      if (b.what === "cube" && kind === "bar") continue;   // cubes pass under the base bars
      if (overlap(b, o)) { bad = true; note?.(s.leg, t("map.ck.hit", { what: t("map.part." + b.what), kind: t("map.kind." + kind) })); }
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
  const P = { wp: 0, sk: -1, drag: null, hover: null, undo: [], redo: [], ck: null, foot: true, dist: true, labels: true, handles: true, sense: true,
              ctx: "around", focused: false, layers: false, play: null, speed: 1, ins: null };
  try { Object.assign(P, JSON.parse(localStorage.getItem("robodock.mapview") || "{}")); } catch (e) {}
  if (opts.sensors) sensorsFn = opts.sensors;
  if (opts.ops) opsFn = opts.ops;
  const toolsEl = opts.tools || document.createElement("div"), sideEl = opts.side || document.createElement("div");
  root.classList.add("map"); sideEl.classList.add("map");
  root.innerHTML = `<div class="map-stage"><div class="map-box"><canvas></canvas><div class="map-tip"></div>
      <span class="map-ctx seg" role="group" aria-label="${esc(t("map.ctx"))}">${["all", "around", "only"].map(c => `<button data-ctx="${c}" title="${esc(t("map.ctx." + c + ".tip"))}">${t("map.ctx." + c)}</button>`).join("")}</span>
      <div class="map-layers"></div></div></div>`;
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
      <div class="map-insp" data-el="insp"></div>
      <div class="map-check" data-el="check"></div>
      <details class="small mut"><summary>${t("map.help")}</summary><ul>${[1, 2, 3, 4, 5, 6, 7].map(i => `<li>${t("map.help." + i)}</li>`).join("")}</ul></details>`;
  const hosts = [root, toolsEl, sideEl];
  const $ = s => { for (const h of hosts) { const e = h.querySelector(`[data-el="${s}"]`); if (e) return e; } return null; };
  const qa = s => hosts.flatMap(h => [...h.querySelectorAll(s)]);
  const canvas = root.querySelector("canvas"), ctx = canvas.getContext("2d"), stage = root.querySelector(".map-stage");
  const tip = root.querySelector(".map-tip"), layersEl = root.querySelector(".map-layers");
  // Layers: what the map draws (saved in this browser).
  const LAYERS = ["labels", "dist", "foot", "handles", "sense"];
  const saveView = () => { try { localStorage.setItem("robodock.mapview", JSON.stringify({ foot: P.foot, dist: P.dist, labels: P.labels, handles: P.handles, sense: P.sense, ctx: P.ctx })); } catch (e) {} };
  function renderLayers() {
    const hid = plan.pts.filter(q => q.hide).length;
    layersEl.innerHTML = `<button class="lbtn ${P.layers ? "on" : ""}" data-op="layers" aria-expanded="${P.layers}">${ic("list")}<span>${t("map.layers")}</span></button>` + (!P.layers ? "" :
      `<div class="lpanel">${LAYERS.map(k => `<label class="chk"><input type="checkbox" data-layer="${k}" ${P[k] ? "checked" : ""}>${t("map.view." + k)}</label>`).join("")}
        <button data-op="showall" ${hid ? "" : "disabled"}>${t("map.view.showall")}${hid ? ` (${hid})` : ""}</button></div>`);
  }
  layersEl.addEventListener("click", e => {
    const op = e.target.closest("[data-op]")?.dataset.op;
    if (op === "layers") { P.layers = !P.layers; renderLayers(); }
    if (op === "showall" && plan.pts.some(q => q.hide)) { edit(); plan.pts.forEach(q => delete q.hide); changed(); }
  });
  layersEl.addEventListener("change", e => { const k = e.target.dataset.layer; if (k) { P[k] = e.target.checked; saveView(); draw(); } });
  root.querySelectorAll("[data-ctx]").forEach(b => b.onclick = () => {
    if (b.dataset.ctx === "all") P.focused = false;
    else { P.ctx = b.dataset.ctx; P.focused = true; saveView(); }
    draw();
  });

  // ---------------------------------------------------------------- view
  const VIEW = { min: -0.12, max: F + 0.12 };
  let scale = 300, dpr = 1, size = 0, staticLayer = null;
  const W2S = (x, y) => [(x - VIEW.min) * scale, (VIEW.max - y) * scale];
  const S2W = (px, py) => [px / scale + VIEW.min, VIEW.max - py / scale];
  const worldT = c => c.setTransform(dpr * scale, 0, 0, -dpr * scale, -dpr * VIEW.min * scale, dpr * VIEW.max * scale);
  function resize() {
    const w = Math.floor(stage.clientHeight > 40 ? Math.min(stage.clientWidth, stage.clientHeight) : stage.clientWidth);
    if (!w || w === size) return;
    size = w; dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(w * dpr);
    canvas.style.height = w + "px"; canvas.style.width = w + "px";
    scale = w / (VIEW.max - VIEW.min);
    drawStatic(); draw();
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

  // What the map shows of point i (and of the leg that drives into it, its arc and its
  // labels): 1 full, 0 not at all. Focus (a point picked in the side panel) fades the
  // others; a point hidden with its eye button is left out unless it is the picked one.
  const focusOn = () => P.focused && !P.play;
  const fade = i => {
    if (i === P.wp) return 1;
    if (plan.pts[i]?.hide) return 0;
    if (!focusOn()) return 1;
    if (P.ctx === "only") return i === P.wp - 1 ? 0.3 : 0;
    return i === P.wp - 1 || i === P.wp + 1 ? 0.5 : 0.12;
  };
  function draw() {
    if (!staticLayer) return;
    const p = plan, ck = P.ck, px = 1 / scale;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(staticLayer, 0, 0);
    worldT(ctx);
    const pl = P.play && ck ? ck.samples[P.play.i] : null;
    root.querySelectorAll("[data-ctx]").forEach(b => b.classList.toggle("on", focusOn() ? b.dataset.ctx === P.ctx : b.dataset.ctx === "all"));
    ctx.save(); ctx.translate(p.start[0], p.start[1]); ctx.rotate(p.start[2] / DEG); ctx.globalAlpha = pl ? 0.25 : 0.6 * (focusOn() ? 0.4 : 1);
    RG.draw(ctx, D, { px, flag: isRed(p) ? "#e5484d" : "#3b82f6" }); ctx.restore();
    {                                         // start: an arrow out of the robot's front
      const th = p.start[2] / DEG, ux = Math.cos(th), uy = Math.sin(th), x = p.start[0], y = p.start[1];
      const a = [x + ux * (D.fx + 0.015), y + uy * (D.fx + 0.015)], b = [x + ux * (D.fx + 0.10), y + uy * (D.fx + 0.10)];
      stroke([a, b], "rgba(255,255,255,0.85)", 2); arrowHead(b[0], b[1], ux, uy, "rgba(255,255,255,0.85)");
    }
    if (ck) {
      ck.samples.forEach((s, k) => {          // footprint every ~4 cm, always red where something is wrong
        if (!s.bad && (k % 4 || !P.foot)) return;
        const f = fade(s.leg); if (!s.bad && !f) return;
        ctx.globalAlpha = s.bad ? Math.max(f, 0.3) : f;
        for (const b of robotBoxes(s.x, s.y, s.th, s.closed, s.arm)) {
          const c = corners(b);
          ctx.strokeStyle = s.bad ? "rgba(239,68,68,0.55)" : "rgba(250,204,21,0.09)"; ctx.lineWidth = px;
          ctx.beginPath(); c.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
        }
      });
      ctx.globalAlpha = 1;
      if (P.foot) ck.legs.forEach((leg, i) => {     // in-place turn sweeps
        if (Math.abs(leg.turn) < 3 || !fade(i)) return;
        ctx.globalAlpha = fade(i);
        ctx.strokeStyle = "rgba(250,204,21,0.22)"; ctx.lineWidth = px; ctx.setLineDash([3 * px, 3 * px]);
        ctx.beginPath(); ctx.arc(leg.from[0], leg.from[1], RG.sweep(D, leg.arm), 0, 7); ctx.stroke(); ctx.setLineDash([]);
      });
      p.pts.forEach((q, i) => { const g = ck.geo[i]; ctx.globalAlpha = fade(i); if (g && fade(i)) stroke([g.tIn, [q.x, q.y], g.tOut], "rgba(250,204,21,0.25)", 1, [3, 3]); });
      for (let i = 1; i < p.pts.length; i++) {
        const leg = ck.legs[i], b = p.pts[i], hot = P.hover?.leg === i;
        ctx.globalAlpha = fade(i); if (!ctx.globalAlpha) continue;
        const col = ck.badLegs.has(i) ? "rgba(248,113,113,0.95)" : hot ? "#fff" : b.rev ? BACK_COL : FWD_COL;
        stroke([leg.from, leg.to], col, hot ? 3 : 2, b.rev ? [6, 4] : null);
        if (leg.arcPts) stroke(leg.arcPts, col, hot ? 3 : 2, b.rev ? [6, 4] : null);
        if (leg.dist > 0.03) {
          const ux = (leg.to[0] - leg.from[0]) / leg.dist, uy = (leg.to[1] - leg.from[1]) / leg.dist;
          for (const f of [0.3, 0.8]) arrowHead(leg.from[0] + ux * leg.dist * f, leg.from[1] + uy * leg.dist * f, ux, uy, col);
        }
      }
      if (P.sense) ck.legs.forEach((leg, i) => leg.sense.forEach(q => {   // sensor drive: planned limit, dashed magenta
        ctx.globalAlpha = fade(i); if (!ctx.globalAlpha) return;
        stroke([q.from, q.to], "#e879f9", 2.5, [2, 4]);
        const d = 4 / scale; ctx.fillStyle = "#e879f9";
        ctx.beginPath(); ctx.moveTo(q.to[0] + d, q.to[1]); ctx.lineTo(q.to[0], q.to[1] + d); ctx.lineTo(q.to[0] - d, q.to[1]); ctx.lineTo(q.to[0], q.to[1] - d); ctx.fill();
      }));
      p.pts.forEach((q, i) => {               // radius handle at the middle of each arc
        const g = ck.geo[i]; if (!g || !P.handles || !fade(i)) return;
        ctx.globalAlpha = fade(i);
        const [hx, hy] = arcMid(g), d = 5 / scale;
        ctx.fillStyle = P.hover?.arc === i ? "#fff" : "#67e8f9";
        ctx.beginPath(); ctx.moveTo(hx + d, hy); ctx.lineTo(hx, hy + d); ctx.lineTo(hx - d, hy); ctx.lineTo(hx, hy - d); ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    if (pl) {                                 // Play: the trail so far and the robot, arm and gripper as they are
      stroke(ck.samples.slice(0, P.play.i + 1).map(s => [s.x, s.y]), "rgba(244,244,245,0.9)", 2.5);
      ctx.save(); ctx.translate(pl.x, pl.y); ctx.rotate(pl.th);
      RG.draw(ctx, D, { px, jaw: pl.closed ? CUBE : 0.105, arm: pl.arm, heldCol: pl.closed ? 0 : null, flag: isRed(p) ? "#e5484d" : "#3b82f6",
                        fill: pl.bad ? "#fecaca" : undefined });
      ctx.restore();
    }
    if (!pl && ck && focusOn()) {             // ghost: the robot, arm and gripper as they are at the picked step
      let g = P.sk < 0 ? ck.samples[ck.legs[P.wp]?.arrive] : null;
      if (P.sk >= 0) for (const s of ck.samples) if (s.leg === P.wp && s.act === P.sk) g = s;
      if (g) {
        ctx.save(); ctx.translate(g.x, g.y); ctx.rotate(g.th); ctx.globalAlpha = 0.9;
        RG.draw(ctx, D, { px, jaw: g.closed ? CUBE : 0.105, arm: g.arm, flag: isRed(p) ? "#e5484d" : "#3b82f6" });
        ctx.restore();
      }
    }
    const hv = P.hover;                       // add-point preview from the last point
    if (hv?.add && !P.drag) { const a = p.pts[p.pts.length - 1]; stroke([[a.x, a.y], hv.w], "rgba(250,204,21,0.45)", 1.5, [4, 4]); }
    // labels and points, in screen space
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "600 10px ui-monospace, Menlo, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (P.dist && ck) p.pts.forEach((q, i) => {
      const leg = ck.legs[i];
      ctx.globalAlpha = fade(i); if (!ctx.globalAlpha) return;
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
      const [sx, sy] = W2S(q.x, q.y), sel = i === P.wp, sm = ck?.geo[i], f = fade(i);
      ctx.globalAlpha = f || (focusOn() && P.ctx === "only" ? 0.1 : 0.3);   // a hidden point keeps a faint marker, so it can still be picked
      ctx.fillStyle = i === 0 ? "#facc15" : "#1f2937";
      ctx.strokeStyle = sel ? "#fff" : sm ? "#67e8f9" : "#facc15"; ctx.lineWidth = sel ? 2.5 : 1.5;
      if (sm) ctx.setLineDash([3, 2]);
      ctx.beginPath(); ctx.arc(sx, sy, sel ? 9 : 8, 0, 7); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = i === 0 ? "#111" : "#facc15"; ctx.fillText(i === 0 ? "S" : String(i), sx, sy + 0.5);
      let ox = sx + 12; ctx.textAlign = "left";
      if (P.labels && f) for (const a of q.acts) {               // green: the robot waits for it; cyan: happens while it drives on
        const go = isServo(a) && a.wait === false, sn = isSense(a);
        const tx = actText(a) + (go ? " ⇢" : ""), w = ctx.measureText(tx).width + 8;
        ctx.fillStyle = "rgba(15,17,21,0.85)"; ctx.fillRect(ox, sy - 17, w, 13);
        ctx.fillStyle = sn ? "#f0abfc" : go ? "#67e8f9" : "#86efac"; ctx.fillText(tx, ox + 4, sy - 10);
        ox += w + 3;
      }
      ctx.textAlign = "center";
    });
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- play
  // Drives the robot image through the path at the estimated speed (x the
  // speed buttons): which way it faces on each leg, where the arm and
  // gripper move, and where it would hit something.
  function stopPlay() {
    if (!P.play) return;
    cancelAnimationFrame(P.play.raf); P.play = null;
    qa(".grp.now").forEach(e => e.classList.remove("now"));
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
      qa(".grp").forEach(e => e.classList.toggle("now", +e.dataset.i === S[i].leg));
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
    if (P.ins && !plan.pts[P.ins.i]) P.ins = null;
    if (P.wp >= plan.pts.length) P.wp = plan.pts.length - 1;
    if (P.sk >= (plan.pts[P.wp]?.acts.length ?? 0)) P.sk = -1;
    resolveRadii(plan);
    P.ck = check(plan);
    renderSide(); renderLayers(); draw();
    onChange(plan);
  }
  function deletePoint(i) {
    if (i <= 0) return;
    edit(); plan.pts.splice(i, 1); P.wp = Math.min(i, plan.pts.length - 1); P.sk = -1; P.ins = null; changed();
  }
  function movePoint(i, d) {
    const j = i + d; if (i <= 0 || j <= 0 || j >= plan.pts.length) return;
    edit(); [plan.pts[i], plan.pts[j]] = [plan.pts[j], plan.pts[i]]; P.wp = j; P.sk = -1; P.ins = null; changed();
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

  canvas.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    stopPlay();
    P.focused = false;                       // picking on the map: edit in place, everything shown
    const sp = screenPos(e), w = S2W(...sp), k = near(e);
    const i = nearestWp(sp, k), arc = i < 0 ? nearestArc(sp, k) : -1;
    if (arc >= 0) {
      if (e.detail === 2) { edit(); delete plan.pts[arc].rmax; changed(); return; }   // double-click: back to auto
      P.wp = arc; P.sk = -1; P.drag = { arc, before: snapshot(), moved: false };
    } else if (i >= 0) {
      if (e.shiftKey) { deletePoint(i); return; }
      P.wp = i; P.sk = -1; P.drag = { i, before: snapshot(), moved: false };
    } else {
      if (!onMat(w)) return;
      edit();
      const leg = nearestLeg(sp, k), at = leg > 0 ? leg : plan.pts.length;   // on a leg: insert there, else append
      plan.pts.splice(at, 0, newPt(w[0], w[1], leg > 0 ? !!plan.pts[at].rev : true));
      P.wp = at; P.sk = -1; P.drag = { i: at, before: null, moved: true };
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
    if (nearestWp(screenPos(e)) !== 0) return;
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
    if (e.key === "Escape" && (P.focused || P.ins || P.layers)) { P.focused = false; P.ins = null; P.layers = false; renderSide(); renderLayers(); draw(); return; }
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && P.sk >= 0) { e.preventDefault(); nudgeAct(e.key === "ArrowUp" ? -1 : 1); return; }
    if (e.key === " " && document.activeElement === document.body) { e.preventDefault(); P.play?.raf ? stopPlay() : startPlay(); return; }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (P.sk >= 0) { e.preventDefault(); edit(); plan.pts[P.wp].acts.splice(P.sk, 1); P.sk = -1; changed(); }
      else if (P.wp > 0) { e.preventDefault(); deletePoint(P.wp); }
    }
    else if (e.key === "s" || e.key === "S") toggleSmooth(P.wp);
    else if ((e.key === "r" || e.key === "R") && P.wp > 0) { edit(); plan.pts[P.wp].rev = !plan.pts[P.wp].rev; changed(); }
    else if (e.key.startsWith("Arrow") && !e.altKey && document.activeElement === document.body) {   // nudge 5 mm (Shift: 1 mm)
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
  // A list of every step in run order, grouped by point: the point's row is its
  // drive, the rows under it are its actions. An action can be dragged anywhere
  // (above a drive = the end of the point before), or moved with Alt+arrows or
  // the inspector's buttons. Hovering between rows offers "+" to insert there.
  // The inspector under the list edits the picked row.
  const actDot = a => isServo(a) || a.a === "macro" || a.a === "grab" ? "servo" : isSense(a) ? "sense" : "wait";
  const svMs = a => (a.ms > 0 ? a.ms : SV.moveMs(a.sv));
  const servoT = () => !opsFn() || opsFn().includes("servot");   // robot knows custom servo times / sweeps
  function rowText(a) {
    if (isServo(a)) return `${esc(servoText(a))}${a.sweep ? ` <span class="tag">${esc(t("map.sv.sweep.tag"))}</span>` : ""}${a.wait === false ? ` <span class="tag go">⇢ ${esc(t("map.sv.goes"))}</span>` : ""}`;
    if (a.a === "macro") return `${esc(actLabel("macro"))} ${esc(SV.macroLabel(a, t))}`;
    return esc(actText(a));
  }
  const rowTime = a => isServo(a) ? (a.wait === false ? "—" : (svMs(a) / 1000).toFixed(1) + " s") : a.a === "wait" ? ((+a.ms || 0) / 1000).toFixed(1) + " s" : "";
  const addButtons = () => Object.keys(ACTIONS).filter(a => !ACTIONS[a].old).map(a => {
    const why = (a === "until" && !Object.keys(UNTIL).some(untilOk)) || (a === "follow" && !hasSensor("line")) ? "map.nosensor" : a === "macro" && !hasMacros() ? "map.macro.none" : a === "macro" && opsFn() && !opsFn().includes("macro") ? "map.macro.old" : "";
    return `<button data-add="${a}" class="dot-${a === "servo" || a === "macro" ? "servo" : ACTIONS[a].sense ? "sense" : "wait"}" title="${why ? esc(t(why)) : actTip(a)}" ${why ? "disabled" : ""}>${actLabel(a)}</button>`;
  }).join("");
  // an insert gap before action k of point i (k = acts.length: after the last)
  function gap(i, k, last) {
    if (P.ins?.i === i && P.ins.k === k)
      return `<div class="ins open" data-i="${i}" data-k="${k}"><span class="small">${t("map.act.insmode")}</span>${addButtons()}<button data-op="inscancel" class="icob" title="${esc(t("common.cancel"))} (Esc)" aria-label="${esc(t("common.cancel"))}">${ic("x")}</button></div>`;
    if (last && i === P.wp) return `<div class="ins add" data-i="${i}" data-k="${k}"><button data-op="ins">${ic("plus")}${t("map.act.add")}</button></div>`;
    return `<div class="ins" data-i="${i}" data-k="${k}"><button data-op="ins" tabindex="-1" aria-label="${esc(t("map.act.inshere"))}">+</button></div>`;
  }

  function renderSide() {
    const p = plan, ck = P.ck, n = p.pts.length, pn = poseName(p);
    if (P.sk >= (p.pts[P.wp]?.acts.length ?? 0)) P.sk = -1;
    qa("[data-pose]").forEach(b => b.classList.toggle("on", b.dataset.pose === pn));
    if (document.activeElement !== $("head")) $("head").value = Math.round(p.start[2]);
    $("undo").disabled = !P.undo.length; $("redo").disabled = !P.redo.length;
    if (!P.play && ck) {
      const tm = $("time"); tm.textContent = `≈ ${ck.time.toFixed(1)} s`;
      tm.title = t("map.time.tip"); tm.style.color = ck.time > 28.5 ? "var(--bad)" : "";
    }

    $("steps").innerHTML = p.pts.map((q, i) => {
      const l = ck?.legs[i], g = ck?.geo[i], bad = ck?.badLegs.has(i), selPt = i === P.wp && P.sk < 0;
      const what = i === 0 ? `${t("map.start")} · ${pn ? POSE_NAME[pn] : t("map.custom")} · ${Math.round(p.start[2])}°`
        : !l || !l.dist ? t("map.stay")
        : `${!l.flow && Math.abs(l.turn) >= 1 ? t("map.turn", { d: `${l.turn > 0 ? "+" : ""}${l.turn.toFixed(0)}` }) + ", " : ""}${t(q.rev ? "map.back" : "map.drive")} ${(l.dist * 1000).toFixed(0)} mm${l.flow ? " " + t("map.rolling") : ""}`;
      const eye = i > 0 ? `<button class="eye ${q.hide ? "off" : ""}" data-op="hide" title="${esc(t(q.hide ? "map.show.tip" : "map.hide.tip"))}" aria-label="${esc(t(q.hide ? "map.show.tip" : "map.hide.tip"))}" aria-pressed="${!q.hide}">${ic(q.hide ? "eyeoff" : "eye")}</button>` : "";
      const head = `<div class="grp ${selPt ? "sel" : ""} ${bad ? "bad" : ""} ${q.hide ? "hid" : ""} ${i === 0 ? "start" : q.rev ? "back" : "fwd"}" data-i="${i}" data-k="-1" tabindex="0">
          <b class="badge">${i === 0 ? "S" : i}</b><span class="what">${what}</span>${g ? `<span class="tag arc">↷ r ${Math.round(g.r * 1000)}</span>` : ""}<span class="grow"></span>${eye}</div>`;
      const acts = q.acts.map((a, k) => {
        const lost = (isServo(a) && !SV.resolve(a)) || (a.a === "macro" && SV.macroIndex(a) < 0) || (isSense(a) && !senseOk(a));
        const sel = i === P.wp && k === P.sk;
        return gap(i, k) + `<div class="step ${sel ? "sel" : ""} ${lost ? "lost" : ""} ${q.hide ? "hid" : ""}" data-i="${i}" data-k="${k}" draggable="true" tabindex="0">
          <span class="hd" title="${esc(t("map.act.drag"))}">⋮⋮</span><span class="dot ${actDot(a)}"></span><span class="txt">${rowText(a)}</span><span class="tm">${rowTime(a)}</span>
          <button class="x" data-op="delact" title="${esc(t("map.act.delete"))}" aria-label="${esc(t("map.act.delete"))}">${ic("x")}</button></div>`;
      }).join("");
      return `<div class="pgrp" data-i="${i}">${head}${acts}${gap(i, q.acts.length, true)}</div>`;
    }).join("") + (n < 2 ? `<p class="mut small">${t("map.empty")}</p>` : "");

    renderInsp();

    const warns = [];
    p.pts.forEach((q, i) => q.acts.forEach(a => { if (isServo(a) && !SV.resolve(a)) warns.push({ leg: i, msg: t("map.sv.lost", { s: servoText(a) }) }); }));
    p.pts.forEach((q, i) => q.acts.forEach(a => { if (a.a === "macro" && SV.macroIndex(a) < 0) warns.push({ leg: i, msg: t("map.macro.lost", { m: SV.macroLabel(a, t) }) }); }));
    p.pts.forEach((q, i) => q.acts.forEach(a => { if (isSense(a) && !senseOk(a)) warns.push({ leg: i, msg: t("map.until.nosensor") }); }));
    const ops = opsFn();                       // the robot's step ops (null = no robot): old firmware can't run "tpow"
    if (ops && !ops.includes("macro")) p.pts.forEach((q, i) => { if (q.acts.some(a => a.a === "macro")) warns.push({ leg: i, msg: t("map.macro.old") }); });
    if (ops && !ops.includes("tpow")) p.pts.forEach((q, i) => { if (q.tp) warns.push({ leg: i, msg: t("map.tpow.old") }); });
    if (!servoT()) p.pts.forEach((q, i) => { if (q.acts.some(a => isServo(a) && (a.ms > 0 || a.sweep))) warns.push({ leg: i, msg: t("map.sv.old") }); });
    p.pts.forEach((q, i) => { if (q.smooth && ck) { const b = smoothBlock(p.pts, i); if (b || !ck.geo[i]) warns.push({ leg: i, msg: t("map.sm.stops") + " " + t(b || "map.sm.tight") }); } });
    const where = x => `<b>${x.leg ? t("map.point") + " " + x.leg : t("map.start")}</b>`;
    $("check").innerHTML = !ck ? "" : ck.issues.map(x => `<div class="issue bad" data-leg="${x.leg}">${ic("x")} ${where(x)} ${esc(x.msg)}</div>`).join("") +
      warns.map(x => `<div class="issue warn" data-leg="${x.leg}">! ${where(x)} ${esc(x.msg)}</div>`).join("") +
      (!ck.issues.length ? `<div class="issue ok">${ic("check")} ${t("map.ck.ok")} · ${ck.total.toFixed(2)} m</div>` : "");
  }

  // The inspector: the picked point (its drive) or action.
  function renderInsp() {
    const p = plan, n = p.pts.length, i = P.wp, q = p.pts[i], el = $("insp");
    if (!q) { el.innerHTML = ""; return; }
    const row = (label, html, tip) => `<div class="irow"${tip ? ` title="${esc(tip)}"` : ""}><span class="il">${label}</span><div class="iv">${html}</div></div>`;
    const num = (op, v, min, max, step = 1, w = "5em", tip = "") => `<input type="number" data-op="${op}" value="${v}" min="${min}" max="${max}" step="${step}" style="width:${w}"${tip ? ` title="${esc(tip)}"` : ""}>`;
    let body = "", title = "", tools = "";
    if (P.sk < 0) {
      if (i === 0) {
        title = `<b class="badge">S</b>${t("map.start")}`;
        body = `<p class="mut small">${t("map.insp.start")}</p>`;
      } else {
        const blk = i < n - 1 ? smoothBlock(p.pts, i) : null;
        title = `<b class="badge">${i}</b>${t("map.insp.drive", { n: i })}`;
        tools = `<button data-op="up" ${i <= 1 ? "disabled" : ""} title="${esc(t("map.pt.up"))}">${ic("up")}</button><button data-op="down" ${i === n - 1 ? "disabled" : ""} title="${esc(t("map.pt.down"))}">${ic("down")}</button><button data-op="del" class="danger" title="${esc(t("map.pt.delete"))}">${ic("trash")}</button>`;
        body = row(t("map.insp.dir"), `<span class="seg"><button data-op="fwd" class="${q.rev ? "" : "on"}">${t("map.fwd")} ${ic("fwd")}</button><button data-op="rev" class="${q.rev ? "on" : ""}">${ic("back")} ${t("map.back")}</button></span>`, t("map.dir.tip")) +
          row(t("map.insp.at"), `x ${num("px", Math.round(q.x * 1000), 0, Math.round(F * 1000), 5)} y ${num("py", Math.round(q.y * 1000), 0, Math.round(F * 1000), 5)} mm`, t("map.insp.at.tip")) +
          (i < n - 1 ? row(t("map.smooth"), `<label class="chk"><input type="checkbox" data-op="smooth" ${q.smooth ? "checked" : ""} ${blk && !q.smooth ? "disabled" : ""}>${t("map.insp.smooth")}</label>${blk && !q.smooth ? `<div class="mut small">${t("map.sm.cant")} ${t(blk)}</div>` : ""}`, t("map.smooth.tip")) : "") +
          row(t("map.power"), `${num("speed", q.speed || 0, 0, 100)} <span class="mut small">${t("map.insp.dflt")}</span>`, t("map.power.tip")) +
          row(t("map.tpow"), `${num("tp", q.tp || 0, 0, 100)} <span class="mut small">${t("map.insp.dflt")}</span>`, t("map.tpow.tip")) +
          row(t("map.insp.show"), `<label class="chk"><input type="checkbox" data-op="vis" ${q.hide ? "" : "checked"}>${t("map.insp.show.l")}</label>`);
      }
    } else {
      const k = P.sk, a = q.acts[k], first = i === 0 && k === 0, last = i === n - 1 && k === q.acts.length - 1;
      title = `<span class="dot ${actDot(a)}"></span>${actLabel(a.a)}`;
      tools = `<button data-op="actup" ${first ? "disabled" : ""} title="${esc(t("map.act.up"))} (Alt+↑)">${ic("up")}</button><button data-op="actdown" ${last ? "disabled" : ""} title="${esc(t("map.act.down"))} (Alt+↓)">${ic("down")}</button>` +
        `<button data-op="dup" title="${esc(t("map.act.dup"))}">${t("map.act.dup")}</button><button data-op="delact" class="danger" title="${esc(t("map.act.delete"))}">${ic("trash")}</button>`;
      if (isServo(a)) {
        const ms = SV.moveMs(a.sv), custom = a.ms > 0, old = !servoT();
        body = row(t("map.sv.servo"), servoPick(a)) +
          row(t("map.sv.time"), `<select data-op="svtime"><option value="setup" ${custom ? "" : "selected"}>${esc(t("map.sv.time.setup", { ms }))}</option><option value="custom" ${custom ? "selected" : ""}>${esc(t("map.sv.time.custom"))}</option></select>${custom ? ` ${num("svms", a.ms, 20, 5100, 20, "5.5em")} ms` : ""}`, t("map.sv.time.tip")) +
          row("", `<label class="chk"><input type="checkbox" data-op="sweep" ${a.sweep ? "checked" : ""}>${t("map.sv.sweep")}</label>`, t("map.sv.sweep.tip")) +
          row(t("map.sv.after"), `<label class="chk"><input type="radio" name="svw" data-op="svwait" value="1" ${a.wait !== false ? "checked" : ""}>${t("map.sv.wait", { ms: svMs(a) })}</label>` +
            `<label class="chk"><input type="radio" name="svw" data-op="svwait" value="0" ${a.wait === false ? "checked" : ""}>${t("map.sv.go")}</label>`) +
          `<p class="mut small hint" title="${esc(t("map.sv.hint"))}">ⓘ ${t("map.sv.hint.short")}</p>` + (old && (custom || a.sweep) ? `<p class="small warnline">${t("map.sv.old")}</p>` : "");
      } else if (a.a === "macro") body = row(t("map.act.macro"), macroPick(a), t("map.tip.macro"));
      else if (a.a === "wait") body = row(t("map.act.wait"), `${num("ms", +a.ms || 0, 0, 30000, 100, "6em", t("map.wait.ms.tip"))} ms`);
      else if (a.a === "face") body = row(t("map.insp.heading"), `${num("deg", +a.deg || 0, -180, 180, 5, "5em", t("map.face.tip"))} °`);
      else if (a.a === "grab") body = `<p class="mut small">${actTip("grab")}</p>`;
      else if (isSense(a)) {
        body = (a.a === "until" ? row(t("map.insp.cond"), untilPick(a)) : "") +
          row(t("map.insp.limit"), `≤ ${num("mm", a.mm | 0, 0, 5000, 10, "5.5em", t("map.until.limit.tip"))} mm`) +
          row(t("map.power"), `${num("aspeed", a.speed | 0, 0, 100, 1, "4.5em", t("map.power.tip"))} <span class="mut small">${t("map.insp.dflt")}</span>`) +
          (a.a === "follow" ? row(t("map.insp.gain"), num("gain", a.gain | 0, 0, 500, 5, "5em", t("map.follow.gain.tip")))
            : row(t("map.insp.dir"), `<span class="seg"><button data-op="arev0" class="${a.rev ? "" : "on"}">${t("map.fwd")}</button><button data-op="arev1" class="${a.rev ? "on" : ""}">${t("map.back")}</button></span>`, t("map.until.rev.tip"))) +
          `<p class="mut small hint">${actTip(a.a)}</p>`;
      }
      body += n > 1 ? row(t("map.act.moveto"), `<select data-op="actto"><option value="">${esc(i === 0 ? t("map.start") : t("map.point") + " " + i)}</option>${p.pts.map((_, j) => j === i ? "" : `<option value="${j}">${j === 0 ? t("map.start") : t("map.point") + " " + j}</option>`).join("")}</select>`) : "";
    }
    el.innerHTML = `<div class="ihead">${title}<span class="grow"></span>${tools}</div><div class="ibody" data-i="${i}" data-k="${P.sk}">${body}</div>`;
  }

  // Moving actions in run order: past its point's drive, an action goes to the end
  // of the point before (and back).
  function moveAct(i, k, ti, tk) {           // to before action tk of point ti (tk may be acts.length)
    if (!plan.pts[i]?.acts[k] || !plan.pts[ti]) return;
    if (ti === i && (tk === k || tk === k + 1)) return;
    edit();
    const [a] = plan.pts[i].acts.splice(k, 1);
    if (ti === i && tk > k) tk--;
    plan.pts[ti].acts.splice(Math.min(tk, plan.pts[ti].acts.length), 0, a);
    P.wp = ti; P.sk = Math.min(tk, plan.pts[ti].acts.length - 1); P.ins = null;
    changed();
  }
  function nudgeAct(d) {                     // one place up or down in run order, across drives
    const i = P.wp, k = P.sk, q = plan.pts[i]; if (!q || k < 0) return;
    if (d < 0) { if (k > 0) moveAct(i, k, i, k - 1); else { let j = i - 1; if (j >= 0) moveAct(i, k, j, plan.pts[j].acts.length); } }
    else { if (k < q.acts.length - 1) moveAct(i, k, i, k + 2); else { const j = i + 1; if (j < plan.pts.length) moveAct(i, k, j, 0); } }
  }
  const pick = (i, k = -1) => {
    if (P.wp !== i || P.sk !== k) P.ins = null;
    P.wp = i; P.sk = k; P.focused = true; renderSide(); draw();
    sideEl.style.setProperty("--insp-h", ($("insp").offsetHeight + 12) + "px");   // keep the row clear of the inspector
    $("steps").querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  };

  const sideClick = e => {
    const op = e.target.closest("[data-op]")?.dataset.op, add = e.target.closest("[data-add]")?.dataset.add;
    const host = e.target.closest("[data-i]"); if (!host) return;
    const i = +host.dataset.i, k = host.dataset.k != null ? +host.dataset.k : -1, q = plan.pts[i]; if (!q) return;
    if (add) {
      edit();
      const a = { a: add }, at = P.ins?.i === i ? Math.min(P.ins.k, q.acts.length) : q.acts.length;
      if (ACTIONS[add].servo) Object.assign(a, newServoAct());
      if (add === "macro") Object.assign(a, newMacroAct());
      if (add === "wait") a.ms = 500;
      if (add === "until") Object.assign(a, newUntilAct());
      if (add === "follow") Object.assign(a, newFollowAct());
      if (add === "face") a.deg = Math.round(wrap180((P.ck ? P.ck.legs[i].heading : plan.start[2] / DEG) * DEG));
      q.acts.splice(at, 0, a); P.ins = null; P.wp = i; P.sk = at; P.focused = true; changed(); return;
    }
    if (op === "ins") { P.ins = { i, k }; renderSide(); return; }
    if (op === "inscancel") { P.ins = null; renderSide(); return; }
    if (op === "hide") { edit(); if (q.hide) delete q.hide; else q.hide = true; changed(); return; }
    if (op === "delact") {                   // the row's own delete button
      if (k < 0) return;
      edit(); q.acts.splice(k, 1);
      if (P.wp === i && P.sk >= k) P.sk = P.sk === k ? -1 : P.sk - 1;
      P.ins = null; changed(); return;
    }
    if (op || ["INPUT", "SELECT", "OPTION", "LABEL"].includes(e.target.tagName)) return;
    pick(i, k);
  };
  $("steps").addEventListener("click", sideClick);
  $("steps").addEventListener("keydown", e => {
    const host = e.target; if (!host.matches?.(".step, .grp")) return;   // a button in the row handles its own keys
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pick(+host.dataset.i, +host.dataset.k); }
  });

  // drag and drop of action rows (mouse; touch uses the inspector's arrows)
  let dragFrom = null;
  const dropAt = e => {                      // the (i, k) a drop here means, or null
    const st = e.target.closest(".step"), g = e.target.closest(".ins"), hd = e.target.closest(".grp");
    if (st) { const r = st.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2; return { i: +st.dataset.i, k: +st.dataset.k + (after ? 1 : 0), el: st, after }; }
    if (g) return { i: +g.dataset.i, k: +g.dataset.k, el: g };
    if (hd) { const i = +hd.dataset.i, r = hd.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
      return after || i === 0 ? { i, k: 0, el: hd, after: true } : { i: i - 1, k: plan.pts[i - 1].acts.length, el: hd, after: false }; }
    return null;
  };
  const clearDrop = () => qa(".drop-before, .drop-after").forEach(x => x.classList.remove("drop-before", "drop-after"));
  $("steps").addEventListener("dragstart", e => {
    const st = e.target.closest(".step"); if (!st) return;
    dragFrom = { i: +st.dataset.i, k: +st.dataset.k }; st.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", "");
  });
  $("steps").addEventListener("dragover", e => {
    if (!dragFrom) return;
    const d = dropAt(e); if (!d) return;
    e.preventDefault(); clearDrop();
    d.el.classList.add(d.after === false || (d.after == null) ? "drop-before" : "drop-after");
  });
  $("steps").addEventListener("dragleave", e => { if (!e.relatedTarget || !$("steps").contains(e.relatedTarget)) clearDrop(); });
  $("steps").addEventListener("drop", e => {
    const d = dragFrom && dropAt(e); clearDrop(); if (!d) return;
    e.preventDefault(); const f = dragFrom; dragFrom = null; moveAct(f.i, f.k, d.i, d.k);
  });
  $("steps").addEventListener("dragend", () => { dragFrom = null; clearDrop(); qa(".dragging").forEach(x => x.classList.remove("dragging")); });

  // inspector
  $("insp").addEventListener("click", e => {
    const op = e.target.closest("[data-op]")?.dataset.op; if (!op || e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    const i = P.wp, q = plan.pts[i], k = P.sk; if (!q) return;
    if (op === "up") return movePoint(i, -1);
    if (op === "down") return movePoint(i, 1);
    if (op === "del") return deletePoint(i);
    if (op === "fwd" || op === "rev") { if (!!q.rev !== (op === "rev")) { edit(); q.rev = op === "rev"; changed(); } return; }
    if (k < 0) return;
    const a = q.acts[k];
    if (op === "actup") return nudgeAct(-1);
    if (op === "actdown") return nudgeAct(1);
    if (op === "dup") { edit(); q.acts.splice(k + 1, 0, JSON.parse(JSON.stringify(a))); P.sk = k + 1; changed(); return; }
    if (op === "delact") { edit(); q.acts.splice(k, 1); P.sk = -1; changed(); return; }
    if (op === "arev0" || op === "arev1") { edit(); a.rev = op === "arev1"; changed(); return; }
  });
  $("insp").addEventListener("change", e => {
    const op = e.target.dataset.op, i = P.wp, q = plan.pts[i]; if (!op || !q) return;
    const a = P.sk >= 0 ? q.acts[P.sk] : null, v = e.target.value, nv = +v || 0;
    if (op === "actto") {                    // to the end of another point
      if (v === "" || !plan.pts[+v] || !a) return;
      return moveAct(i, P.sk, +v, plan.pts[+v].acts.length);
    }
    edit();
    if (!a) {
      if (op === "smooth") { q.smooth = e.target.checked; if (!q.smooth) delete q.r; }
      else if (op === "speed") q.speed = Math.max(0, Math.min(100, nv));
      else if (op === "tp") { q.tp = Math.max(0, Math.min(100, nv)); if (!q.tp) delete q.tp; }
      else if (op === "vis") { if (e.target.checked) delete q.hide; else q.hide = true; }
      else if (op === "px" || op === "py") { q[op === "px" ? "x" : "y"] = Math.max(0, Math.min(F, nv / 1000)); }
    } else if (op === "svwait") { if (v === "1") delete a.wait; else a.wait = false; }
    else if (op === "svtime") { if (v === "custom") a.ms = Math.round(Math.max(20, SV.moveMs(a.sv)) / 20) * 20; else delete a.ms; }
    else if (op === "svms") a.ms = Math.round(Math.max(20, Math.min(5100, nv)) / 20) * 20;
    else if (op === "sweep") { if (e.target.checked) a.sweep = true; else delete a.sweep; }
    else if (op === "mac") { const m = nv; if (m >= 0) { a.m = m; a.name = SV.getMacros()[m]?.name || ""; } }
    else if (op === "ms") a.ms = Math.max(0, Math.min(30000, nv));
    else if (op === "deg") a.deg = wrap180(nv);
    else if (op === "sv") { const s = SV.byName(v), names = SV.posNames(s); a.sv = v; if (a.ang == null && !names.includes(a.pos)) a.pos = names[0] || ""; }
    else if (op === "pos") { if (v === "°") { a.ang = SV.actAngle(a) ?? 90; delete a.pos; } else { a.pos = v; delete a.ang; } }
    else if (op === "cond") { a.cond = v; a.v = a.cond === "dist" ? 80 : a.cond === "color" ? 10 : 0; }
    else if (op === "v") a.v = Math.max(0, Math.min(2000, nv));
    else if (op === "mm") a.mm = Math.max(0, Math.min(5000, nv));
    else if (op === "gain") a.gain = Math.max(0, Math.min(500, nv));
    else if (op === "aspeed") a.speed = Math.max(0, Math.min(100, nv));
    else if (op === "ang") a.ang = Math.max(0, Math.min(180, nv));
    changed();
  });
  $("check").addEventListener("click", e => {
    const el = e.target.closest("[data-leg]"); if (el) pick(+el.dataset.leg);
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
  renderSide(); renderLayers();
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
      P[k] = v; saveView(); renderLayers(); draw();
    },
    hiddenCount: () => plan.pts.filter(q => q.hide).length,
    showAllPoints() { if (!plan.pts.some(q => q.hide)) return; edit(); plan.pts.forEach(q => delete q.hide); changed(); },
    focusAll() { P.focused = false; draw(); },
    resize: () => { size = 0; resize(); },
    refresh: () => { renderSide(); draw(); },     // the robot's sensors changed
  };
}
