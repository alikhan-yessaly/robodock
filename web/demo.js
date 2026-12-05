// A pretend robot for the "Demo" link: answers like the firmware does (replies
// captured from a real RoboDock robot), so the site can be explored without one.
const DATA = {"describe":{"name":"robodock-DEMO","proto":2,"fw":"demo","params":[{"k":"drive_speed","min":10,"max":100,"dec":0,"def":50,"kind":"live"},{"k":"turn_speed","min":10,"max":100,"dec":0,"def":35,"kind":"live"},{"k":"near_mm","min":20,"max":500,"dec":0,"def":80,"kind":"live"},{"k":"cal_wheel","min":3000,"max":12000,"dec":2,"def":6442,"kind":"setup"},{"k":"cal_track","min":500,"max":3500,"dec":1,"def":1966,"kind":"setup"},{"k":"cal_imu","min":-1,"max":1,"dec":0,"def":-1,"kind":"setup"},{"k":"cal_enc_l","min":-1,"max":1,"dec":0,"def":-1,"kind":"setup"},{"k":"cal_enc_r","min":-1,"max":1,"dec":0,"def":-1,"kind":"setup"},{"k":"cal_mot_l","min":0,"max":1,"dec":0,"def":0,"kind":"setup"},{"k":"cal_mot_r","min":0,"max":1,"dec":0,"def":1,"kind":"setup"},{"k":"pid_turn_p","min":0,"max":100000,"dec":3,"def":22750,"kind":"live"},{"k":"pid_turn_i","min":0,"max":20000,"dec":3,"def":80,"kind":"live"},{"k":"pid_turn_d","min":0,"max":50000,"dec":3,"def":250,"kind":"live"},{"k":"pid_move_p","min":0,"max":50000,"dec":3,"def":6010,"kind":"live"},{"k":"pid_move_i","min":0,"max":10000,"dec":3,"def":0,"kind":"live"},{"k":"pid_move_d","min":0,"max":20000,"dec":3,"def":2150,"kind":"live"},{"k":"pid_sync_p","min":0,"max":1000,"dec":3,"def":20,"kind":"live"},{"k":"pid_sync_i","min":0,"max":1000,"dec":3,"def":0,"kind":"live"},{"k":"pid_sync_d","min":0,"max":1000,"dec":3,"def":40,"kind":"live"},{"k":"arc_k","min":10,"max":100,"dec":0,"def":53,"kind":"live"},{"k":"flow_ramp","min":5,"max":200,"dec":0,"def":60,"kind":"live"},{"k":"flow_kp","min":0,"max":1000,"dec":2,"def":150,"kind":"live"},{"k":"arc_kp","min":0,"max":1000,"dec":2,"def":200,"kind":"live"},{"k":"port_mot_l","min":1,"max":4,"dec":0,"def":2,"kind":"setup"},{"k":"port_mot_r","min":1,"max":4,"dec":0,"def":1,"kind":"setup"},{"k":"port_line","min":1,"max":4,"dec":0,"def":1,"kind":"setup"},{"k":"port_mj5","min":1,"max":4,"dec":0,"def":2,"kind":"setup"},{"k":"port_color","min":1,"max":4,"dec":0,"def":3,"kind":"setup"},{"k":"port_dist","min":1,"max":4,"dec":0,"def":4,"kind":"setup"},{"k":"has_line","min":0,"max":1,"dec":0,"def":1,"kind":"setup"},{"k":"has_color","min":0,"max":1,"dec":0,"def":0,"kind":"setup"},{"k":"has_dist","min":0,"max":1,"dec":0,"def":0,"kind":"setup"},{"k":"line_thr","min":0,"max":100,"dec":0,"def":50,"kind":"live"},{"k":"stick_fwd","min":-4,"max":4,"dec":0,"def":2,"kind":"live"},{"k":"stick_turn","min":-4,"max":4,"dec":0,"def":3,"kind":"live"},{"k":"batt_warn","min":0,"max":1500,"dec":2,"def":700,"kind":"live"},{"k":"stop_mm","min":0,"max":100,"dec":0,"def":11,"kind":"live"},{"k":"soft_mm","min":0,"max":300,"dec":0,"def":100,"kind":"live"}],"ports":{"motor":["port_mot_l","port_mot_r"],"i2c":["port_line","port_mj5","port_color","port_dist"]},"servos":{"n":4,"positions":6,"name":8,"roles":["none","gripper","arm"],"role_pos":{"gripper":["OPEN","CLOSED"],"arm":["UP","DOWN","DIP","ASCEND"]}},"slots":{"n":8,"steps":40,"name":15,"ops":["move","servo","grab","wait","face","arc","until","follow","tpow","pose","macro"],"flags":{"rev":1,"nowait":2,"flow":4,"angle":8},"until":["dist","color","line","junction"]},"binds":{"buttons":["select","l3","r3","start","up","right","down","left","l2","r2","l1","r1","triangle","circle","cross","square"],"fixed":{"triangle":"activate","circle":"estop"},"actions":["none","servo_go","servo_toggle","grab","slow","sensor_view","macro1","macro2","macro3","macro4","servo_btn"],"ops":["end","servo","grab","wait","beep","skip"],"macros":4,"steps":12}},"params":{"pver":8,"autos":["Manual drive","Servo test","Match no auto"],"params":[["drive_speed",50,10,100,0,50],["turn_speed",35,10,100,0,35],["near_mm",80,20,500,0,80],["cal_wheel",6442,3000,12000,2,6442],["cal_track",1966,500,3500,1,1966],["cal_imu",-1,-1,1,0,-1],["cal_enc_l",-1,-1,1,0,-1],["cal_enc_r",-1,-1,1,0,-1],["cal_mot_l",0,0,1,0,0],["cal_mot_r",1,0,1,0,1],["pid_turn_p",22750,0,100000,3,22750],["pid_turn_i",80,0,20000,3,80],["pid_turn_d",250,0,50000,3,250],["pid_move_p",6010,0,50000,3,6010],["pid_move_i",0,0,10000,3,0],["pid_move_d",2150,0,20000,3,2150],["pid_sync_p",20,0,1000,3,20],["pid_sync_i",0,0,1000,3,0],["pid_sync_d",40,0,1000,3,40],["arc_k",53,10,100,0,53],["flow_ramp",60,5,200,0,60],["flow_kp",150,0,1000,2,150],["arc_kp",200,0,1000,2,200],["port_mot_l",2,1,4,0,2],["port_mot_r",1,1,4,0,1],["port_line",1,1,4,0,1],["port_mj5",2,1,4,0,2],["port_color",3,1,4,0,3],["port_dist",4,1,4,0,4],["has_line",1,0,1,0,1],["has_color",0,0,1,0,0],["has_dist",0,0,1,0,0],["line_thr",50,0,100,0,50],["stick_fwd",2,-4,4,0,2],["stick_turn",3,-4,4,0,3],["batt_warn",700,0,1500,2,700],["stop_mm",11,0,100,0,11],["soft_mm",100,0,300,0,100]]},"status":{"state":"READY","build":"demo","batt":7.4,"pad":true,"btns":0,"macro":-1,"color":"None","hue":0,"dist":9999,"yaw":0,"odom":[0,0,0.2,0.0],"ms":197254,"wdt":false,"loop":[38,43],"heap":[6212,148,6360],"enc":0,"encL":0,"encR":0,"ok":{"line":true},"inst":[0,0,1,1],"line":[40,33,23,28,30,23,23,46,41,40],"lerr":-11,"ljn":3,"test":[0,"",""],"rec":0,"net":"ble","match":false,"sel":1,"pver":8,"psaved":true,"oled":["READY  7.40V","Auto: Servo test","Pad OK  \u001e=start","robodock-DEMO"],"servos":[[-1,90],[-1,90],[0,90],[0,90]],"sver":1},"binds":{"map":[[5,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0],[1,2,3,0],[0,0,0,0],[10,2,0,6],[10,3,0,11],[10,2,0,7],[10,3,0,14],[0,0,0,0],[0,0,0,0],[0,0,0,0],[4,0,0,0]],"macros":["050251010202032c01010301035e01010201010301","010300","",""],"names":["GRAB","RELEASE","",""]},"slot0":{"i":0,"name":"Servo test","n":7,"d":"010003000000000300f401000000010003000100000300f401000000010002000100000100020000000001000300000000"}};

import { factory, factoryGrab } from "./servos.js";
const NAME_RE = /^[A-Z0-9_]{1,8}$/;
const shape = c => JSON.stringify(c.map(({ at, angle, ...r }) => r));

export class DemoRobot {
  constructor() {
    this.name = "robodock-DEMO";
    const d = JSON.parse(JSON.stringify(DATA));
    this.describe = d.describe;
    this.params = d.params;
    this.st = d.status;
    this.map = d.binds.map;
    this.macros = d.binds.macros;
    this.names = d.binds.names;
    this.slots = [{ name: d.slot0.name, d: d.slot0.d }, null, null, null, null, null, null, null];
    this.stored = this.params.params.map(p => p[1]);
    this.sv = factory();
    this.sv.forEach(c => { c.hs = 60; c.sm = 63; });   // servo button hold speed, step list
    this.sver = 1;
    this.grab = factoryGrab();
    this.svStored = shape(this.sv) + JSON.stringify(this.grab);
    this.bindsStored = JSON.stringify([this.map, this.macros, this.names]);
    this.boot = this.setupVals();
    this.authed = false;
    this.code = "";
    this.match = false;
    this.t0 = Date.now();
  }
  // program menu, like the firmware: Manual drive, used slots in order, Match no auto (keeps the choice on the same program)
  menu() {
    const was = this.params.autos[this.st.sel];
    this.params.autos = ["Manual drive", ...this.slots.filter(Boolean).map(s => s.name), "Match no auto"];
    const k = this.params.autos.indexOf(was);
    this.st.sel = k < 0 ? 0 : k;
    this.params.pver++;
  }
  setupVals() { return JSON.stringify(this.params.params.filter(p => this.describe.params.find(d => d.k === p[0])?.kind === "setup").map(p => p[1])); }
  ok(body = "OK", code = 200) { return { code, type: "text/plain", body }; }
  json(o) { return { code: 200, type: "application/json", body: JSON.stringify(o) }; }
  arg(q, k) { return new URLSearchParams(q).get(k); }
  status() {
    const t = (Date.now() - this.t0) / 1000;
    const s = this.st;
    s.ms = Date.now() - this.t0;
    s.line = s.line.map((v, i) => Math.max(0, Math.min(100, Math.round(60 + 35 * Math.sin(t * 1.3 + i * 0.6)))));
    s.lerr = Math.round(300 * Math.sin(t * 1.3));
    s.psaved = this.params.params.every((p, i) => p[1] === this.stored[i]) && shape(this.sv) + JSON.stringify(this.grab) === this.svStored
      && JSON.stringify([this.map, this.macros, this.names]) === this.bindsStored;
    s.restart = this.setupVals() !== this.boot;
    s.servos = this.sv.map(c => [c.at, c.angle]);
    s.sver = this.sver;
    s.match = false;
    s.pver = this.params.pver;
    // the pretend battery drains from 7.40 V to 6.60 V in two minutes and starts over, so the low-battery warning shows up
    s.batt = Math.round((7.4 - 0.8 * ((t % 120) / 120)) * 100) / 100;
    const w = this.params.params.find(p => p[0] === "batt_warn")[1];
    s.low = w > 0 && s.batt * 100 < w;
    s.oled = [`${s.state}  ${s.batt.toFixed(2)}V${s.low ? " LOW!" : ""}`, "Auto: " + this.params.autos[s.sel], this.code ? "Code: " + this.code : "Pad OK", this.name];
    return s;
  }
  serve(target) {
    const qi = target.indexOf("?");
    const path = qi < 0 ? target : target.slice(0, qi), q = qi < 0 ? "" : target.slice(qi + 1);
    if (!this.authed && !["/hello", "/pair", "/auth"].includes(path)) return this.ok("pair first (/pair) or /auth", 401);
    switch (path) {
      case "/hello": return this.json({ name: this.name, proto: 2, fw: "demo", link: "ble", auth: this.authed, ...(this.authed ? {} : { nonce: "00".repeat(16) }) });
      case "/pair": {
        const code = this.arg(q, "code");
        if (!code) { this.code = String(100000 + Math.floor(Math.random() * 900000)); return this.ok("OK code on the OLED"); }
        if (!this.code) return this.ok("no code active: /pair first", 409);
        if (code !== this.code) return this.ok("wrong code", 403);
        this.code = ""; this.authed = true;
        return this.json({ slot: 0, key: "0".repeat(32) });
      }
      case "/auth": this.authed = true; return this.ok();   // the demo accepts any saved key
      case "/status": return this.json(this.status());
      case "/params": return this.json(this.params);
      case "/describe": return this.json(this.describe);
      case "/set": {
        const p = this.params.params.find(p => p[0] === this.arg(q, "k"));
        if (!p) return this.ok("unknown parameter", 400);
        p[1] = Math.max(p[2], Math.min(p[3], parseInt(this.arg(q, "v")) || 0));
        return this.ok();
      }
      case "/save": this.stored = this.params.params.map(p => p[1]); this.svStored = shape(this.sv) + JSON.stringify(this.grab); this.bindsStored = JSON.stringify([this.map, this.macros, this.names]); return this.ok();
      case "/servos": return this.json({ ver: this.sver, servos: this.sv, grab: this.grab });
      case "/grabcfg": {
        const g = { ...this.grab };
        for (const k of ["gs", "close", "open", "as", "dip", "down", "only"]) { const v = this.arg(q, k); if (v !== null && v !== "") g[k] = +v < 0 ? -1 : +v; }
        const sv = x => x === -1 || (x >= 0 && x < 4), ps = x => x === -1 || (x >= 0 && x < 6);
        if (!sv(g.gs) || !sv(g.as) || ![g.close, g.open, g.dip, g.down].every(ps) || !(g.only === 0 || g.only === 1)) return this.ok("gs/as = servo 0..3, close/open/dip/down = position 0..5, -1 = none; only 0/1", 400);
        this.grab = g; this.sver++; return this.ok();
      }
      case "/servo": {
        if (this.arg(q, "grab") === "1") return this.ok();
        const c = this.sv[+this.arg(q, "s")], p = this.arg(q, "p"), a = this.arg(q, "a");
        if (!c?.name) return this.ok("s=0..3, a servo with a name", 400);
        if (p !== null && c.pos[+p]?.[0]) { c.at = +p; c.angle = Math.max(c.lo, Math.min(c.hi, c.pos[+p][1])); return this.ok(); }
        if (a !== null) { c.at = -1; c.angle = Math.max(c.lo, Math.min(c.hi, +a)); return this.ok(); }
        return this.ok("p=position (0..5, named) or a=angle", 400);
      }
      case "/servocfg": {
        const si = +this.arg(q, "s"), c = this.sv[si], bad = () => this.ok("s=0..3; name A-Z 0-9 _ (max 8, unique); role 0..2; boot 0..5; lo<=hi 0..180; ms 0..3000", 400);
        if (!c) return bad();
        const n = this.arg(q, "name");
        if (n !== null) {
          const v = n.toUpperCase();
          if (v && (!NAME_RE.test(v) || this.sv.some((o, k) => k !== si && o.name === v))) return bad();
          c.name = v; if (!v) { c.role = 0; c.at = -1; }
        }
        const r = this.arg(q, "role");
        if (r !== null) { if (+r < 0 || +r > 2) return bad(); if (+r) this.sv.forEach(o => { if (o.role === +r) o.role = 0; }); c.role = +r; }
        for (const k of ["boot", "ms", "lo", "hi", "hs", "sm"]) { const v = this.arg(q, k); if (v !== null) c[k] = +v; }
        if (c.lo > c.hi) [c.lo, c.hi] = [c.hi, c.lo];
        this.sver++; return this.ok();
      }
      case "/pos": {
        const c = this.sv[+this.arg(q, "s")], p = +this.arg(q, "p"), n = this.arg(q, "name"), a = this.arg(q, "a");
        const bad = () => this.ok("s=0..3, p=0..5, name A-Z 0-9 _ (max 8, unique per servo), a=0..180", 400);
        if (!c || !(p >= 0 && p < 6)) return bad();
        if (n === "") { c.pos[p] = ["", 0]; if (c.at === p) c.at = -1; this.sver++; return this.ok(); }
        if (n !== null) { const v = n.toUpperCase(); if (!NAME_RE.test(v) || c.pos.some((x, k) => k !== p && x[0] === v)) return bad(); c.pos[p][0] = v; }
        else if (!c.pos[p][0]) return bad();
        if (a !== null) c.pos[p][1] = Math.max(0, Math.min(180, +a));
        if (c.at === p) c.angle = c.pos[p][1];
        this.sver++; return this.ok();
      }
      case "/defaults": this.params.params.forEach(p => p[1] = p[5]); return this.ok();
      case "/binds": return this.json({ map: this.map, macros: this.macros, names: this.names });
      case "/bind": {
        if (this.arg(q, "defaults") === "1") { this.map = DATA.binds.map.map(v => v.slice()); this.macros = DATA.binds.macros.slice(); this.names = DATA.binds.names.slice(); return this.ok(); }
        const b = +this.arg(q, "b"), a = +this.arg(q, "a");
        if (b === 12 || b === 13) return this.ok("triangle and circle are fixed (LOM rules)", 403);
        if (!(b >= 0 && b < 16) || !(a >= 0 && a < 11)) return this.ok("b=0..15, a=action (see /describe binds), s=servo 0..3, p/q=position 0..5", 400);
        this.map[b] = [a, +this.arg(q, "s") || 0, +this.arg(q, "p") || 0, +this.arg(q, "q") || 0]; return this.ok();
      }
      case "/macro": {
        const i = +this.arg(q, "i");
        if (this.arg(q, "run") === "1") return this.st.state === "FREE PLAY" ? this.ok() : this.ok("empty macro, or not driving (free play / teleop with the MJ5)", 409);
        const d = this.arg(q, "d"), n = this.arg(q, "name");
        if (n !== null && n !== "" && !NAME_RE.test(n)) return this.ok("name A-Z 0-9 _ (max 8)", 400);
        if (d !== null) { this.macros[i] = d; if (!d) this.names[i] = ""; }
        if (n !== null) this.names[i] = n;
        return this.ok();
      }
      case "/slots": return this.json({ max: 8, steps: 40, slots: this.slots.map((s, i) => s && { i, name: s.name, n: s.d.length / 14 }).filter(Boolean) });
      case "/slot": {
        const i = +this.arg(q, "i");
        if (this.arg(q, "clear") === "1") { this.slots[i] = null; this.menu(); return this.ok(); }
        const d = this.arg(q, "d"), n = this.arg(q, "n");
        if (d) { this.pending = this.pending || {}; this.pending[i] = (this.pending[i] || "").slice(0, +this.arg(q, "at") * 14) + d; return this.ok(); }
        if (n) { this.slots[i] = { name: this.arg(q, "name") || "Path", d: (this.pending?.[i] || "").slice(0, n * 14) }; this.menu(); return this.ok(); }
        const s = this.slots[i];
        return this.json({ i, name: s ? s.name : "", n: s ? s.d.length / 14 : 0, d: s ? s.d : "" });
      }
      case "/match": { const on = this.arg(q, "on"); if (on !== null) this.match = on === "1"; return this.json({ now: false, next: this.match }); }
      case "/line": return this.ok("OK");
      case "/select": this.st.sel = +this.arg(q, "i"); return this.ok();
      case "/free": this.st.state = "FREE PLAY"; return this.ok();
      case "/stop": this.st.state = "READY"; return this.ok();
      case "/reboot": this.authed = false; this.params.params.forEach((p, i) => { p[1] = this.stored[i]; }); this.boot = this.setupVals(); this.t0 = Date.now(); return this.ok("OK rebooting");
      case "/unpair": return this.ok();
      case "/btn": {   // like the robot: DOWN = next program, UP = free play; DOWN while driving = back
        const b = this.arg(q, "b"), st = this.st;
        if (st.state === "READY" && b === "down") st.sel = (st.sel + 1) % this.params.autos.length;
        else if (st.state === "READY" && b === "up") st.state = "FREE PLAY";
        else if (st.state !== "READY" && b === "down") st.state = "READY";
        return this.ok();
      }
      case "/run":
        if (this.st.state === "READY") {
          if (this.st.sel === 0) this.st.state = "FREE PLAY";
          else { this.st.state = "AUTO"; setTimeout(() => { this.st.state = "READY"; }, 3000); }
        }
        return this.ok();
      case "/test": {   // straight/spin/turn: plausible numbers for the calibration steps
        const CANNED = {
          straight: (mm, sp) => `cmd_mm=${mm} enc_mm=${Math.round(mm * 1.01 + (sp > 40 ? 11 : 2))} side_mm=3 hdg_err=0.4 time=${(mm / (sp * 6)).toFixed(2)}`,
          spin: () => "turned=1072.4 mm_l=-1886 mm_r=1889 track=201.7",
          turn: a => `cmd_deg=${a} err=-1.6 overshoot=1.9 settle=0.42 time=1.10 drift_mm=4`,
        };   // pretend test: the result shows up in /status a moment later
        const id = this.arg(q, "id"), seq = this.st.test[0] + 1;
        this.st.state = "TEST";
        const R = +this.arg(q, "a") || 200, k = v => (v / Math.sqrt(R / 100)).toFixed(0);
        const arcRes = `g30=1.00 r30=${R + 6} g45=0.98 r45=${R + 3} g60=0.95 r60=${R - 2} g75=0.78 r75=${Math.round(R * 1.4)} ok_p=60 arc_k=${k(60)}`;
        setTimeout(() => { this.st.test = [seq, id, id === "pulse" ? "L_l=182 L_r=2 R_l=-1 R_r=-176" : id === "arc" ? arcRes : (CANNED[id]?.(+this.arg(q, "a"), +this.arg(q, "b")) ?? "ok")]; this.st.state = "READY"; }, id === "arc" ? 4000 : 1500);
        return this.ok();
      }
    }
    return this.ok("not found", 404);
  }
}
