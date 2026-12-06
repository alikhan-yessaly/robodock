// The pretend robot for v2 pages: the v0.2 demo (../web/demo.js) plus protocol 3
// (/stream telemetry, /drive and /mot raw power, io firmware in /hello) and a
// simple drivetrain, so the live page has something that moves.
import { DemoRobot as V02 } from "../web/demo.js";
import { decodeSteps } from "./steps.js";

const TRACK = 196.6, VMAX = 0.7;          // mm, mm per ms at power 100
const V_PATH = 0.3, W_PATH = 0.15;        // a path's pretend speeds: mm per ms, degrees per ms
const wrap = d => ((d + 540) % 360) - 180;

export class DemoRobot extends V02 {
  constructor() {
    super();
    this.p = { x: 0, y: 0, h: 0, el: 0, er: 0, pl: 0, pr: 0, m: [0, 0, 0, 0], until: 0, t: Date.now() };
  }
  // move the pretend robot up to now; a pretend match runs its phases on the clock
  tick() {
    const p = this.p, now = Date.now();
    if (this.matchT0) {
      const mt = now - this.matchT0, inAuto = this.auto ? !this.auto.done && mt < 28500 : mt < 5000;
      this.st.state = inAuto ? "AUTO" : mt < 30000 ? "BUFFER" : mt < 150000 ? "TELEOP" : "READY";
      if (mt >= 150000) this.matchT0 = 0;
    }
    if (this.st.state === "AUTO" && this.auto) { this.runPath(Math.min(now - p.t, 200)); p.t = now; return; }
    if (p.until && now >= p.until) { p.pl = p.pr = 0; p.m = [0, 0, 0, 0]; p.until = 0; }
    if (this.st.state !== "READY") { p.pl = p.pr = 0; }
    const dt = Math.min(now - p.t, 200); p.t = now;
    const dl = p.pl * VMAX / 100 * dt, dr = p.pr * VMAX / 100 * dt;
    const dh = (dr - dl) / TRACK, mid = p.h * Math.PI / 180 + dh / 2;
    p.x += (dl + dr) / 2 * Math.cos(mid); p.y += (dl + dr) / 2 * Math.sin(mid);
    p.h = ((p.h + dh * 180 / Math.PI + 540) % 360) - 180;
    const dpm = 360 / (Math.PI * 64.42);
    p.el += dl * dpm; p.er += dr * dpm;
  }
  // Drive the selected path slot during AUTO: turn toward each point, drive to it,
  // turn for face / arc steps, wait for servos and waits. Odometry in the start frame.
  runPath(dt) {
    const A = this.auto, p = this.p;
    while (dt > 0 && !A.done) {
      if (!A.cur) {
        const s = A.q[A.k++];
        if (!s) { A.done = true; p.pl = p.pr = 0; break; }
        if (s.op === 0) {
          const dx = s.a - p.x, dy = s.b - p.y, dist = Math.hypot(dx, dy), rev = !!(s.flags & 1);
          const bearing = Math.atan2(dy, dx) * 180 / Math.PI;
          A.cur = { turn: dist > 1 ? wrap(bearing + (rev ? 180 : 0)) : null, dist, rev, dir: bearing };
        } else if (s.op === 4) A.cur = { turn: wrap(s.a), dist: 0 };
        else if (s.op === 5) A.cur = { turn: wrap(s.a / 10), dist: 0 };
        else if (s.op === 1) {
          const sv = this.sv?.[s.a];
          if (sv) { if (s.flags & 8) Object.assign(sv, { at: -1, angle: s.b }); else if (sv.pos?.[s.b]) Object.assign(sv, { at: s.b, angle: sv.pos[s.b][1] }); }
          A.cur = { wait: s.flags & 2 ? 0 : 400 };
        }
        else if (s.op === 3) A.cur = { wait: s.a };
        else A.cur = { wait: 300 };
        continue;
      }
      const c = A.cur;
      if (c.wait != null) { const u = Math.min(dt, c.wait); c.wait -= u; dt -= u; p.pl = p.pr = 0; if (c.wait <= 0) A.cur = null; continue; }
      if (c.turn != null) {
        const d = wrap(c.turn - p.h), step = W_PATH * dt;
        if (Math.abs(d) <= step) { dt -= Math.abs(d) / W_PATH; p.h = c.turn; c.turn = null; }
        else { p.h = wrap(p.h + Math.sign(d) * step); dt = 0; p.pl = -Math.sign(d) * 35; p.pr = Math.sign(d) * 35; }
        continue;
      }
      if (c.dist > 0) {
        const u = Math.min(c.dist, V_PATH * dt), r = c.dir * Math.PI / 180;
        p.x += u * Math.cos(r); p.y += u * Math.sin(r); c.dist -= u; dt -= u / V_PATH;
        p.pl = p.pr = c.rev ? -50 : 50;
        const dpm = 360 / (Math.PI * 64.42) * (c.rev ? -1 : 1); p.el += u * dpm; p.er += u * dpm;
        continue;
      }
      A.cur = null;
    }
  }
  stream() {
    this.tick();
    const s = this.status(), p = this.p, t = (Date.now() - this.t0) / 1000;
    return { t: s.ms, st: s.state, x: Math.round(p.x), y: Math.round(p.y), h: +p.h.toFixed(1), sl: 0,
      el: Math.round(p.el), er: Math.round(p.er), yaw: +(-p.h).toFixed(1), gz: 0, pl: p.pl, pr: p.pr, m: p.m,
      v: s.batt, pad: [0, Math.round(40 * Math.sin(t)), 0, 0], b: 0, pa: 1, d: Math.round(300 + 200 * Math.sin(t / 2)), c: -1,
      le: s.lerr, lj: 0, sv: s.servos.map(v => v[1]), f: 0, lr: 98, lu: 5700,
      ...(this.matchT0 ? { mt: Date.now() - this.matchT0 } : {}), ...(s.low ? { low: 1 } : {}) };
  }
  serve(target) {
    const qi = target.indexOf("?");
    const path = qi < 0 ? target : target.slice(0, qi), q = qi < 0 ? "" : target.slice(qi + 1);
    const a = k => new URLSearchParams(q).get(k);
    if (path === "/hello") {
      const r = super.serve(target), o = JSON.parse(r.body);
      return this.json({ ...o, proto: 3, ver: "2.0.0-demo", io: "io demo" });
    }
    if (!this.authed) return super.serve(target);
    if (path === "/run" && this.st.state === "READY" && this.st.sel !== 0) {
      const slot = this.slots.filter(Boolean)[this.st.sel - 1];
      let q = slot ? decodeSteps(slot.d) : null;
      if (q && q[0]?.op === 9) q = q.slice(1);                   // pose: where it starts, for the site only
      this.auto = q ? { q, k: 0, cur: null, done: false } : null;
      Object.assign(this.p, { x: 0, y: 0, h: 0, pl: 0, pr: 0, t: Date.now() });
      this.matchT0 = Date.now(); this.st.state = "AUTO"; return this.ok();
    }
    if (path === "/stop") { this.matchT0 = 0; this.auto = null; }
    if (path === "/stream") { const hz = Math.max(0, Math.min(25, +a("hz") || 0)); return this.json({ hz, ttl: 10000 }); }
    if (path === "/drive" || path === "/mot") {
      this.tick();
      if (this.st.state !== "READY") return this.ok();          // the robot ignores it outside READY
      const ms = Math.max(0, Math.min(1000, +a("ms") || 0)), p = this.p;
      if (path === "/drive") { p.pl = +a("l") || 0; p.pr = +a("r") || 0; }
      else {
        const port = +a("port");
        if (!(port >= 1 && port <= 4)) return this.ok("port=1..4", 400);
        p.m[port - 1] = +a("p") || 0;
        if (port === 2) p.pl = p.m[1];                           // the demo's drive pair: M2 left, M1 right
        if (port === 1) p.pr = p.m[0];
      }
      p.until = ms ? Date.now() + ms : Date.now();
      return this.ok();
    }
    return super.serve(target);
  }
}
