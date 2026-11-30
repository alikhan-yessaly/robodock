// A pretend robot for the "Demo" link: answers like the firmware does (replies
// captured from a real robodock robot), so the site can be explored without one.
const DATA = {"describe":{"name":"robodock-DEMO","proto":1,"fw":"demo","params":[{"k":"drive_speed","min":10,"max":100,"dec":0,"def":50,"kind":"live"},{"k":"turn_speed","min":10,"max":100,"dec":0,"def":40,"kind":"live"},{"k":"near_mm","min":20,"max":500,"dec":0,"def":80,"kind":"live"},{"k":"grip_open","min":0,"max":180,"dec":0,"def":90,"kind":"live"},{"k":"grip_close","min":0,"max":180,"dec":0,"def":20,"kind":"live"},{"k":"arm_up","min":0,"max":180,"dec":0,"def":90,"kind":"live"},{"k":"arm_down","min":0,"max":180,"dec":0,"def":45,"kind":"live"},{"k":"cube_max_degs","min":100,"max":5000,"dec":0,"def":1500,"kind":"live"},{"k":"cube_back_degs","min":0,"max":3000,"dec":0,"def":300,"kind":"live"},{"k":"cube_turn_deg","min":-360,"max":360,"dec":0,"def":90,"kind":"live"},{"k":"cube_base_degs","min":0,"max":5000,"dec":0,"def":900,"kind":"live"},{"k":"cal_wheel","min":3000,"max":12000,"dec":2,"def":6500,"kind":"setup"},{"k":"cal_track","min":500,"max":3500,"dec":1,"def":1300,"kind":"setup"},{"k":"cal_imu","min":-1,"max":1,"dec":0,"def":-1,"kind":"setup"},{"k":"cal_enc_l","min":-1,"max":1,"dec":0,"def":-1,"kind":"setup"},{"k":"cal_enc_r","min":-1,"max":1,"dec":0,"def":-1,"kind":"setup"},{"k":"cal_mot_l","min":0,"max":1,"dec":0,"def":0,"kind":"setup"},{"k":"cal_mot_r","min":0,"max":1,"dec":0,"def":1,"kind":"setup"},{"k":"pid_turn_p","min":0,"max":100000,"dec":3,"def":22750,"kind":"live"},{"k":"pid_turn_i","min":0,"max":20000,"dec":3,"def":80,"kind":"live"},{"k":"pid_turn_d","min":0,"max":50000,"dec":3,"def":250,"kind":"live"},{"k":"pid_move_p","min":0,"max":50000,"dec":3,"def":6010,"kind":"live"},{"k":"pid_move_i","min":0,"max":10000,"dec":3,"def":0,"kind":"live"},{"k":"pid_move_d","min":0,"max":20000,"dec":3,"def":2150,"kind":"live"},{"k":"pid_sync_p","min":0,"max":1000,"dec":3,"def":20,"kind":"live"},{"k":"pid_sync_i","min":0,"max":1000,"dec":3,"def":0,"kind":"live"},{"k":"pid_sync_d","min":0,"max":1000,"dec":3,"def":40,"kind":"live"},{"k":"arc_k","min":10,"max":100,"dec":0,"def":40,"kind":"live"},{"k":"flow_ramp","min":5,"max":200,"dec":0,"def":60,"kind":"live"},{"k":"flow_kp","min":0,"max":1000,"dec":2,"def":150,"kind":"live"},{"k":"arc_kp","min":0,"max":1000,"dec":2,"def":200,"kind":"live"},{"k":"arm_dip","min":0,"max":180,"dec":0,"def":35,"kind":"live"},{"k":"arm_ascend","min":0,"max":180,"dec":0,"def":160,"kind":"live"},{"k":"port_mot_l","min":1,"max":4,"dec":0,"def":2,"kind":"setup"},{"k":"port_mot_r","min":1,"max":4,"dec":0,"def":1,"kind":"setup"},{"k":"port_grip","min":1,"max":4,"dec":0,"def":4,"kind":"setup"},{"k":"port_arm","min":1,"max":4,"dec":0,"def":3,"kind":"setup"},{"k":"port_line","min":1,"max":4,"dec":0,"def":1,"kind":"setup"},{"k":"port_mj5","min":1,"max":4,"dec":0,"def":2,"kind":"setup"},{"k":"port_color","min":1,"max":4,"dec":0,"def":3,"kind":"setup"},{"k":"port_dist","min":1,"max":4,"dec":0,"def":4,"kind":"setup"},{"k":"has_line","min":0,"max":1,"dec":0,"def":1,"kind":"setup"},{"k":"has_color","min":0,"max":1,"dec":0,"def":0,"kind":"setup"},{"k":"has_dist","min":0,"max":1,"dec":0,"def":0,"kind":"setup"},{"k":"line_thr","min":0,"max":100,"dec":0,"def":50,"kind":"live"}],"ports":{"motor":["port_mot_l","port_mot_r"],"servo":["port_grip","port_arm"],"i2c":["port_line","port_mj5","port_color","port_dist"]},"actions":["open","grab","arm_up","arm_down","ascend"],"slots":{"n":8,"steps":40,"name":15,"ops":["move","open","close","arm_up","arm_down","wait","face","arc"],"flags":{"rev":1,"nowait":2,"flow":4}},"binds":{"buttons":["select","l3","r3","start","up","right","down","left","l2","r2","l1","r1","triangle","circle","cross","square"],"fixed":{"triangle":"activate","circle":"estop"},"actions":["none","grip_open","grip_close","arm_up","arm_down","ascend","grab","slow","sensor_view","macro1","macro2","macro3","macro4"],"ops":["end","open","close","arm_up","arm_down","ascend","grab","wait","beep"],"macros":4,"steps":8}},"params":{"pver":8,"autos":["Manual drive","Cube->Base","Square test","Grip test","Do nothing","A cube>base","B cube>base","Servo test"],"params":[["drive_speed",50,10,100,0,50],["turn_speed",40,10,100,0,40],["near_mm",80,20,500,0,80],["grip_open",52,0,180,0,90],["grip_close",101,0,180,0,20],["arm_up",59,0,180,0,90],["arm_down",151,0,180,0,45],["cube_max_degs",1500,100,5000,0,1500],["cube_back_degs",300,0,3000,0,300],["cube_turn_deg",90,-360,360,0,90],["cube_base_degs",900,0,5000,0,900],["cal_wheel",6500,3000,12000,2,6500],["cal_track",1300,500,3500,1,1300],["cal_imu",-1,-1,1,0,-1],["cal_enc_l",-1,-1,1,0,-1],["cal_enc_r",-1,-1,1,0,-1],["cal_mot_l",0,0,1,0,0],["cal_mot_r",1,0,1,0,1],["pid_turn_p",22750,0,100000,3,22750],["pid_turn_i",80,0,20000,3,80],["pid_turn_d",250,0,50000,3,250],["pid_move_p",6010,0,50000,3,6010],["pid_move_i",0,0,10000,3,0],["pid_move_d",2150,0,20000,3,2150],["pid_sync_p",20,0,1000,3,20],["pid_sync_i",0,0,1000,3,0],["pid_sync_d",40,0,1000,3,40],["arc_k",40,10,100,0,40],["flow_ramp",60,5,200,0,60],["flow_kp",150,0,1000,2,150],["arc_kp",200,0,1000,2,200],["arm_dip",165,0,180,0,35],["arm_ascend",0,0,180,0,160],["port_mot_l",2,1,4,0,2],["port_mot_r",1,1,4,0,1],["port_grip",4,1,4,0,4],["port_arm",3,1,4,0,3],["port_line",1,1,4,0,1],["port_mj5",2,1,4,0,2],["port_color",3,1,4,0,3],["port_dist",4,1,4,0,4],["has_line",1,0,1,0,1],["has_color",0,0,1,0,0],["has_dist",0,0,1,0,0],["line_thr",50,0,100,0,50]]},"status":{"state":"READY","build":"demo","batt":7.4,"pad":true,"btns":0,"macro":-1,"color":"None","hue":0,"dist":9999,"yaw":0,"odom":[0,0,0.2,0.0],"ms":197254,"wdt":false,"loop":[38,43],"heap":[6212,148,6360],"enc":0,"encL":0,"encR":0,"ok":{"line":true},"inst":[0,0,1,1],"line":[40,33,23,28,30,23,23,46,41,40],"lerr":-11,"ljn":3,"test":[0,"",""],"rec":0,"net":"ble","match":false,"grip":"open","arm":"up","sel":7,"pver":8,"psaved":true,"oled":["READY  7.40V","Auto: Servo test","Pad OK  \u001e=start","robodock-DEMO"]},"binds":{"map":[8,0,0,0,0,0,5,0,4,1,3,2,0,0,0,7],"macros":["","","",""]},"slot0":{"i":0,"name":"Servo test","n":5,"d":"010000000000000500f401000000020000000000000500f40100000001000000000000"}};

export class DemoRobot {
  constructor() {
    this.name = "robodock-DEMO";
    const d = JSON.parse(JSON.stringify(DATA));
    this.describe = d.describe;
    this.params = d.params;
    this.st = d.status;
    this.map = d.binds.map;
    this.macros = d.binds.macros;
    this.slots = [{ name: d.slot0.name, d: d.slot0.d }, null, null, null, null, null, null, null];
    this.stored = this.params.params.map(p => p[1]);
    this.authed = false;
    this.code = "";
    this.match = false;
    this.t0 = Date.now();
  }
  ok(body = "OK", code = 200) { return { code, type: "text/plain", body }; }
  json(o) { return { code: 200, type: "application/json", body: JSON.stringify(o) }; }
  arg(q, k) { return new URLSearchParams(q).get(k); }
  status() {
    const t = (Date.now() - this.t0) / 1000;
    const s = this.st;
    s.ms = Date.now() - this.t0;
    s.line = s.line.map((v, i) => Math.max(0, Math.min(100, Math.round(60 + 35 * Math.sin(t * 1.3 + i * 0.6)))));
    s.lerr = Math.round(300 * Math.sin(t * 1.3));
    s.psaved = this.params.params.every((p, i) => p[1] === this.stored[i]);
    s.match = false;
    s.pver = this.params.pver;
    s.oled = [`${s.state}  7.40V`, "Auto: " + this.params.autos[s.sel], this.code ? "Code: " + this.code : "Pad OK", this.name];
    return s;
  }
  serve(target) {
    const qi = target.indexOf("?");
    const path = qi < 0 ? target : target.slice(0, qi), q = qi < 0 ? "" : target.slice(qi + 1);
    if (!this.authed && !["/hello", "/pair", "/auth"].includes(path)) return this.ok("pair first (/pair) or /auth", 401);
    switch (path) {
      case "/hello": return this.json({ name: this.name, proto: 1, fw: "demo", link: "ble", auth: this.authed, ...(this.authed ? {} : { nonce: "00".repeat(16) }) });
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
      case "/save": this.stored = this.params.params.map(p => p[1]); return this.ok();
      case "/defaults": this.params.params.forEach(p => p[1] = p[5]); return this.ok();
      case "/binds": return this.json({ map: this.map, macros: this.macros });
      case "/bind": {
        if (this.arg(q, "defaults") === "1") { this.map = DATA.binds.map.slice(); return this.ok(); }
        const b = +this.arg(q, "b"), a = +this.arg(q, "a");
        if (b === 12 || b === 13) return this.ok("triangle and circle are fixed (LOM rules)", 403);
        this.map[b] = a; return this.ok();
      }
      case "/macro": {
        const i = +this.arg(q, "i");
        if (this.arg(q, "run") === "1") return this.st.state === "FREE PLAY" ? this.ok() : this.ok("empty macro, or not driving (free play / teleop with the MJ5)", 409);
        this.macros[i] = this.arg(q, "d") || ""; return this.ok();
      }
      case "/slots": return this.json({ max: 8, steps: 40, slots: this.slots.map((s, i) => s && { i, name: s.name, n: s.d.length / 14 }).filter(Boolean) });
      case "/slot": {
        const i = +this.arg(q, "i");
        if (this.arg(q, "clear") === "1") { this.slots[i] = null; return this.ok(); }
        const d = this.arg(q, "d"), n = this.arg(q, "n");
        if (d) { this.pending = this.pending || {}; this.pending[i] = (this.pending[i] || "").slice(0, +this.arg(q, "at") * 14) + d; return this.ok(); }
        if (n) { this.slots[i] = { name: this.arg(q, "name") || "Path", d: (this.pending?.[i] || "").slice(0, n * 14) }; return this.ok(); }
        const s = this.slots[i];
        return this.json({ i, name: s ? s.name : "", n: s ? s.d.length / 14 : 0, d: s ? s.d : "" });
      }
      case "/match": { const on = this.arg(q, "on"); if (on !== null) this.match = on === "1"; return this.json({ now: false, next: this.match }); }
      case "/line": return this.ok("OK");
      case "/select": this.st.sel = +this.arg(q, "i"); return this.ok();
      case "/free": this.st.state = "FREE PLAY"; return this.ok();
      case "/stop": this.st.state = "READY"; return this.ok();
      case "/reboot": this.authed = false; return this.ok("OK rebooting");
      case "/unpair": return this.ok();
      case "/action": case "/btn": return this.ok();
    }
    return this.ok("not found", 404);
  }
}
