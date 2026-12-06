// The pretend robot for v2 pages: the v0.2 demo (../web/demo.js) plus protocol 3
// (/stream telemetry, /drive and /mot raw power, io firmware in /hello) and a
// simple drivetrain, so the live page has something that moves.
import { DemoRobot as V02 } from "../web/demo.js";

const TRACK = 196.6, VMAX = 0.7;          // mm, mm per ms at power 100

export class DemoRobot extends V02 {
  constructor() {
    super();
    this.p = { x: 0, y: 0, h: 0, el: 0, er: 0, pl: 0, pr: 0, m: [0, 0, 0, 0], until: 0, t: Date.now() };
  }
  // move the pretend robot up to now; a pretend match runs its phases on the clock
  tick() {
    const p = this.p, now = Date.now();
    if (this.matchT0) {
      const mt = now - this.matchT0;
      this.st.state = mt < 5000 ? "AUTO" : mt < 30000 ? "BUFFER" : mt < 150000 ? "TELEOP" : "READY";
      if (mt >= 150000) this.matchT0 = 0;
    }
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
    if (path === "/run" && this.st.state === "READY" && this.st.sel !== 0) { this.matchT0 = Date.now(); this.st.state = "AUTO"; return this.ok(); }
    if (path === "/stop") this.matchT0 = 0;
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
