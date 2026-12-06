// Match: practice with the real clock. Pick the program, start, and watch the
// phases (auto 28.5 s, buffer to 0:30, driver period to 2:30), the robot's
// track on the field and its sensors live.
import * as RB from "./robot.js";
import { BUILTIN } from "./lang.js";
import { R, online } from "./robot.js";
import { h, icon, oops, toast, download } from "./ui.js";
import { needRobot } from "./robotpage.js";
import { stateName } from "./main.js";
import { battPct } from "./home.js";
import FIELD from "../../web/field-data.js";
import RG from "../../web/robotgeo.js";
import { stepsToPlan, splitPose, robotDims } from "../../web/field.js";
import { decodeSteps } from "../steps.js";
import { tr } from "./lang.js";


const AUTO = 28.5, BUF = 30, END = 150;
const fmt = s => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`; };

export default function match(root) {
  const el = h("div", { class: "match" });
  root.append(el);
  let clock, phase, head, trace, kv, startBtn, prog, note, pts = [], lastT = 0;
  // The selected program's path, when it is a path slot: where it starts on the
  // field and its points, so the track is drawn on the real field.
  let plan = null, planFor = null;
  async function loadPlan() {
    const n = RB.programs()[RB.program()], slot = (R.slots?.slots || []).find(x => x.name === n);
    const key = slot ? slot.i + ":" + n + ":" + slot.n : null;
    if (key === planFor) return;
    planFor = key; plan = null;
    if (!slot) { drawTrace(); return; }
    try {
      const r = await RB.json("/slot?i=" + slot.i), [start, steps] = splitPose(decodeSteps(r.d || ""));
      if (start && planFor === key) { plan = stepsToPlan(steps, start); drawTrace(); }
    } catch (e) { /* no plan: the track falls back to "from where it started" */ }
  }

  function draw() {
    el.replaceChildren();
    if (!online()) { const b = h("div", { style: { gridColumn: "1 / -1" } }); el.append(b); needRobot(b, "Practice matches run on the robot."); return; }
    const autos = RB.programs();
    prog = h("select", { "aria-label": "Program", style: { minHeight: "52px", fontSize: "17px", fontWeight: 600, minWidth: "260px" }, onchange: () => RB.selectProgram(prog.value).catch(oops) },
      autos.map((a, i) => h("option", { value: i, selected: i === RB.program(), translate: BUILTIN.has(a) ? null : "no" }, a)));
    planFor = undefined; loadPlan();
    startBtn = h("button", { class: "primary big", style: { minHeight: "64px", fontSize: "20px", padding: "0 32px" } });
    clock = h("div", { class: "clock", "aria-live": "off" }, "0:00.0");
    phase = h("div", { class: "phase" });
    head = h("i", { class: "head", style: { left: "0%" } });
    note = h("p", { class: "hint" });
    trace = h("canvas", { class: "trace", width: 600, height: 600, "aria-label": "Where the robot went" });
    kv = h("dl", { class: "kv" });
    el.append(
      h("section", { class: "hero" },
        h("div", { class: "row" }, h("div", { class: "col grow", style: { gap: "6px" } }, h("span", { class: "mut small" }, "Program"), prog), startBtn),
        h("p", { class: "hint" }, "Start runs the program exactly like a match: autonomous, then the driver period with the MJ5. Put the robot on its start spot first."),
        note,
        h("div", { class: "col", style: { gap: "10px", marginTop: "10px" } }, phase, clock,
          h("div", { class: "tl", "aria-hidden": "true" }, h("i", { class: "auto", style: { width: AUTO / END * 100 + "%" } }), h("i", { class: "buf", style: { width: (BUF - AUTO) / END * 100 + "%" } }), h("i", { class: "tele", style: { flex: "1" } }), head),
          h("div", { class: "row small mut" }, h("span", {}, "Auto 28.5 s"), h("span", { class: "grow" }), h("span", {}, "Driver 2:00"))),
        h("div", { class: "grow" }),
        h("p", { class: "hint" }, "On the controller: triangle starts, circle is the emergency stop during auto. Robot buttons: DOWN picks the program.")),
      h("div", { class: "col", style: { gap: "20px" } },
        h("section", { class: "card col" }, h("div", { class: "row" }, h("h2", { class: "grow" }, "Track"), h("button", { class: "quiet", onclick: () => { pts = []; drawTrace(); } }, "Clear")), trace),
        h("section", { class: "card col" }, h("h2", {}, "Live"), kv,
          h("div", { class: "row" }, h("button", { onclick: getLog }, icon("download"), "Download the robot log")))));
    live();
  }
  async function getLog() {
    try { let since = 0, out = ""; for (let i = 0; i < 40; i++) { const r = await RB.req(`/log?since=${since}`), nl = r.body.indexOf("\n"), t = r.body.slice(nl + 1); since = +r.body.slice(0, nl); if (!t) break; out += t; }
      download(`match-log-${new Date().toISOString().slice(0, 19).replace(/:/g, "")}.txt`, out, "text/plain"); }
    catch (e) { oops(e); }
  }
  function live() {
    if (!clock) return;
    const f = R.frame || {}, st = RB.robotState();
    const running = ["AUTO", "BUFFER", "TELEOP"].includes(st);
    const t = f.mt != null ? f.mt / 1000 : running ? null : 0;
    if (t != null) {
      clock.textContent = st === "AUTO" ? fmt(AUTO - t) : st === "BUFFER" ? fmt(BUF - t) : st === "TELEOP" ? fmt(END - t) : "0:00.0";
      head.style.left = Math.min(100, t / END * 100) + "%";
    }
    phase.textContent = { AUTO: "Autonomous", BUFFER: "Hands off", TELEOP: "Driver period", "FREE PLAY": "Free play", TEST: "Testing" }[st] || "Ready to start";
    phase.className = "phase " + (st === "AUTO" ? "warn-t" : st === "TELEOP" ? "ok-t" : "");
    const busy = running || st === "FREE PLAY" || st === "TEST";
    startBtn.replaceChildren(...(busy ? [icon("stop"), "Stop"] : [icon("play2"), "Start"]));
    startBtn.className = busy ? "danger big" : "primary big";
    startBtn.onclick = async () => {
      try {
        if (busy) { await RB.req("/stop"); return; }
        pts = []; drawTrace();
        await RB.req("/run");
      } catch (e) { oops(e); }
    };
    note.textContent = RB.program() === 0 ? "Manual drive has no autonomous part: Start goes straight to driving with the MJ5." : "";
    if (document.activeElement !== prog && +prog.value !== RB.program()) prog.value = RB.program();
    const v = RB.battery();
    kv.replaceChildren(...[
      ["State", stateName(st)],
      ["Battery", v != null ? `${(+v).toFixed(2)} V · ${battPct(v)}%` : "–"],
      ["Position", f.x != null ? `${f.x}, ${f.y} mm` : "–"], ["Heading", f.h != null ? f.h + "°" : "–"],
      ["Wheel power", f.pl != null ? `${f.pl} / ${f.pr}` : "–"],
      RB.pv("has_dist") ? ["Distance", f.d != null ? f.d + " mm" : "–"] : null,
      RB.pv("has_line") ? ["Line error", f.le ?? "–"] : null,
    ].filter(Boolean).flatMap(([k, x]) => [h("dt", {}, k), h("dd", {}, String(x))]));
  }
  function onFrame() {
    const f = R.frame; if (!f || f.x == null) return;
    const p = pts[pts.length - 1];
    if (!p || Math.hypot(p.x - f.x, p.y - f.y) > 4) { pts.push({ x: f.x, y: f.y, h: f.h }); if (pts.length > 5000) pts.shift(); }
  }
  function drawField() {   // the whole field, the planned path, and the track from the path's start
    const g = trace.getContext("2d"), W = trace.width, F = FIELD.size, S = W / F;
    g.setTransform(S, 0, 0, -S, 0, W);                       // metres, y up
    g.fillStyle = "#2a2d33"; g.fillRect(0, 0, F, F);
    for (const [x0, y0, x1, y1, w, col] of FIELD.tapes) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
    for (const d of FIELD.deco) if (d.type === "base") { g.fillStyle = d.color === "red" ? "rgba(229,72,77,.25)" : "rgba(59,130,246,.25)"; g.fillRect(d.v[0], d.v[1], d.v[2] - d.v[0], d.v[3] - d.v[1]); }
    for (const [, x, y, hx, hy, a] of FIELD.statics) { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = "#8b93a0"; g.fillRect(-hx, -hy, 2 * hx, 2 * hy); g.restore(); }
    const [sx, sy, sh] = plan.start, th = sh * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
    const toF = p => [sx + (p.x * c - p.y * s) / 1000, sy + (p.x * s + p.y * c) / 1000];
    g.setLineDash([0.025, 0.018]); g.strokeStyle = "rgba(125,211,252,.9)"; g.lineWidth = 0.01;
    g.beginPath(); plan.pts.forEach((q, i) => i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)); g.stroke(); g.setLineDash([]);
    if (pts.length > 1) { g.strokeStyle = "#f5a524"; g.lineWidth = 0.012; g.lineJoin = "round"; g.beginPath(); pts.forEach((p, i) => { const [x, y] = toF(p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }
    const f = R.frame, at = f && f.x != null ? toF(f) : [sx, sy], hh = th + (f?.h || 0) * Math.PI / 180;
    g.save(); g.translate(at[0], at[1]); g.rotate(hh); RG.draw(g, robotDims(), { px: 1 / S, flag: sx + sy > F ? "#e5484d" : "#3b82f6" }); g.restore();
    g.setTransform(1, 0, 0, 1, 0, 0);
    const cap = tr("on the field, from the path's start · dashed blue: the plan");
    g.font = "13px ui-monospace, monospace"; g.fillStyle = "rgba(15,18,22,.85)"; g.fillRect(6, W - 30, g.measureText(cap).width + 14, 22);
    g.fillStyle = "#c4cad4"; g.fillText(cap, 13, W - 14);
  }
  function drawTrace() {
    if (!trace) return;
    if (plan) { drawField(); return; }
    const g = trace.getContext("2d"), W = trace.width;
    g.clearRect(0, 0, W, W);
    const span = Math.max(600, ...pts.map(p => Math.max(Math.abs(p.x), Math.abs(p.y)) * 2.3));
    const S = W / span, X = y => W / 2 - y * S, Y = x => W / 2 - x * S;   // x forward = up, y left = left
    g.strokeStyle = "#1b1f25"; g.lineWidth = 1;
    for (let k = -5; k <= 5; k++) { const o = W / 2 + k * 100 * S * Math.ceil(span / 1000); g.beginPath(); g.moveTo(o, 0); g.lineTo(o, W); g.moveTo(0, o); g.lineTo(W, o); g.stroke(); }
    if (pts.length > 1) { g.strokeStyle = "#f5a524"; g.lineWidth = 3; g.lineJoin = "round"; g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(X(p.y), Y(p.x)) : g.moveTo(X(p.y), Y(p.x))); g.stroke(); }
    const f = R.frame;
    if (f && f.x != null) {
      g.save(); g.translate(X(f.y), Y(f.x)); g.rotate(-(f.h || 0) * Math.PI / 180);
      g.fillStyle = "#1d2229"; g.strokeStyle = "#eef0f3"; g.lineWidth = 2; g.beginPath(); g.rect(-14, -16, 28, 32); g.fill(); g.stroke();
      g.fillStyle = "#f5a524"; g.beginPath(); g.moveTo(0, -24); g.lineTo(6, -16); g.lineTo(-6, -16); g.fill(); g.restore();
    }
    g.fillStyle = "#9aa2ae"; g.font = "12px ui-monospace, monospace"; g.fillText(tr(`grid ${100 * Math.ceil(span / 1000)} mm · from where it started`), 12, W - 12);
  }
  draw();
  return {
    update(w) {
      if (w === "conn" || w === "params") { draw(); return; }
      if (w === "frame") { onFrame(); if (performance.now() - lastT > 100) { lastT = performance.now(); live(); drawTrace(); } }
      if (w === "status") { live(); loadPlan(); }
      if (w === "slots") { planFor = undefined; loadPlan(); }
    },
    unmount() {},
  };
}
