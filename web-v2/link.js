// Links to the robot (v2 copy of web/link.js). All three speak the same protocol (firmware net.h):
//   request  "@@G /path?query\n"
//   reply    "@@R <code> <type>\n<body>\n@@E\n"
//   stream   "@@S <json>\n" (protocol 3: /stream?hz=N pushes these; link.onStream(obj) gets them)
// BleLink: Web Bluetooth (Nordic UART service). UsbLink: Web Serial, the cable.
// DemoLink: a pretend robot in this page (demo.js), to look around without one.

export const SVC = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
export const PREFIX = "robodock-";

const END = "\n@@E\n";

// Parses replies and stream lines out of a byte stream; anything else (USB
// console text) is ignored.
class Replies {
  constructor() { this.acc = ""; this.wait = null; this.onStream = null; }
  push(text) {
    this.acc += text;
    for (;;) {
      const i = this.acc.indexOf("@@R "), j = this.acc.indexOf("@@S ");
      if (j >= 0 && (i < 0 || j < i)) {          // a stream line comes first
        const nl = this.acc.indexOf("\n", j);
        if (nl < 0) { this.acc = this.acc.slice(j); return; }
        const line = this.acc.slice(j + 4, nl);
        this.acc = this.acc.slice(nl + 1);
        try { this.onStream?.(JSON.parse(line)); } catch (e) { /* a cut line */ }
        continue;
      }
      if (i < 0) { this.acc = this.acc.slice(-3); return; }
      const e = this.acc.indexOf(END, i);
      if (e < 0) { this.acc = this.acc.slice(i); return; }
      const r = this.acc.slice(i, e);
      this.acc = this.acc.slice(e + END.length);
      const nl = r.indexOf("\n");
      const head = (nl < 0 ? r : r.slice(0, nl)).split(" ");
      const reply = { code: +head[1], type: head[2] || "", body: nl < 0 ? "" : r.slice(nl + 1) };
      const w = this.wait; this.wait = null;
      if (w) w.res(reply);
    }
  }
  next(timeout, path) {
    return new Promise((res, rej) => {
      const w = { res };
      this.wait = w;
      setTimeout(() => { if (this.wait === w) { this.wait = null; rej(new Error("no reply to " + path)); } }, timeout);
    });
  }
}

class Base {
  constructor() { this.q = Promise.resolve(); this.replies = new Replies(); this.onDrop = null; this.onBack = null; }
  set onStream(f) { this.replies.onStream = f; }
  get onStream() { return this.replies.onStream; }
  // One request at a time (the robot answers one at a time too).
  req(path, timeout = 10000) {
    const run = async () => {
      const a = this.replies.acc, k = a.lastIndexOf("@@S ");
      this.replies.acc = k >= 0 && a.indexOf("\n", k) < 0 ? a.slice(k) : "";   // keep a stream line that is still arriving
      const p = this.replies.next(timeout, path);
      await this.send("@@G " + path + "\n");
      return p;
    };
    const r = this.q.then(run, run);
    this.q = r.catch(() => {});
    return r;
  }
}

export class BleLink extends Base {
  get kind() { return "ble"; }
  static available() { return !!navigator.bluetooth; }

  // Picker filtered to every RoboDock robot (a team may have two), so one PC
  // can set up both. The device is kept while the page is open: reconnects
  // (robot restart, out of range) need no picker.
  // By name or by service: brain 2.0.0-beta.1 broadcasts its service but not its name.
  static async pick() {
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: PREFIX }, { services: [SVC] }], optionalServices: [SVC] });
    const l = new BleLink(dev);
    try { await l.open(); }
    catch (e) { l.close(); throw e; }      // let the robot go, or it stays taken and hidden from the list
    return l;
  }
  // Chrome with getDevices (behind a flag in some versions): no picker at all.
  static async known(name) {
    if (!navigator.bluetooth?.getDevices) return null;
    const ds = await navigator.bluetooth.getDevices();
    const d = ds.find(x => x.name === name);
    if (!d) return null;
    const l = new BleLink(d);
    await l.open();
    return l;
  }
  constructor(dev) {
    super();
    this.dev = dev;
    this.name = dev.name;
    this.closing = false;
    dev.addEventListener("gattserverdisconnected", () => this.dropped());
  }
  async open() {
    const g = await this.dev.gatt.connect();
    const s = await g.getPrimaryService(SVC);
    this.rx = await s.getCharacteristic(RX);
    const tx = await s.getCharacteristic(TX);
    await tx.startNotifications();
    const dec = new TextDecoder();
    tx.addEventListener("characteristicvaluechanged", e => this.replies.push(dec.decode(e.target.value)));
  }
  async send(line) {
    const b = new TextEncoder().encode(line);
    for (let i = 0; i < b.length; i += 180) await this.rx.writeValueWithoutResponse(b.slice(i, i + 180));
  }
  async dropped() {
    if (this.closing) return;
    this.onDrop?.();
    for (let i = 0; i < 40 && !this.closing; i++) {       // ~80 s of retries, no picker
      await new Promise(r => setTimeout(r, 2000));
      try { await this.open(); this.onBack?.(); return; } catch (e) { /* robot still off */ }
    }
  }
  close() { this.closing = true; try { this.dev.gatt.disconnect(); } catch (e) {} }
}

export class UsbLink extends Base {
  get kind() { return "usb"; }
  static available() { return !!navigator.serial; }
  static async pick() {
    const port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }, { usbVendorId: 0x2341 }] });   // v2 brain (ESP32 USB) or a stock board
    const l = new UsbLink(port);
    await l.open();
    return l;
  }
  constructor(port) { super(); this.port = port; this.name = "USB"; }
  async open() {
    await this.port.open({ baudRate: 115200, bufferSize: 65536 });
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    const dec = new TextDecoder();
    (async () => {
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          this.replies.push(dec.decode(value, { stream: true }));
        }
      } catch (e) { /* unplugged */ }
      if (!this.closing) this.onDrop?.();
    })();
    await new Promise(r => setTimeout(r, 300));
  }
  async send(line) {
    const b = new TextEncoder().encode(line);
    for (let i = 0; i < b.length; i += 64) await this.writer.write(b.slice(i, i + 64));
  }
  async close() {
    this.closing = true;
    try { await this.reader.cancel(); this.reader.releaseLock(); } catch (e) {}
    try { this.writer.releaseLock(); } catch (e) {}
    try { await this.port.close(); } catch (e) {}
  }
}

export class DemoLink extends Base {
  get kind() { return "demo"; }
  constructor(robot) { super(); this.robot = robot; this.name = robot.name; this.timer = null; }
  async send(line) {
    const target = line.slice(4).trim();
    const r = this.robot.serve(target);
    setTimeout(() => this.replies.push(`@@R ${r.code} ${r.type}\n${r.body}${END}`), 30 + Math.random() * 40);
    if (target.startsWith("/stream") && r.code === 200) {   // the pretend robot streams too
      clearInterval(this.timer); this.timer = null;
      const hz = JSON.parse(r.body).hz;
      if (hz && this.robot.stream) this.timer = setInterval(() => this.replies.push("@@S " + JSON.stringify(this.robot.stream()) + "\n"), 1000 / hz);
    }
  }
  close() { clearInterval(this.timer); }
}

// ---------------------------------------------------------------- pairing keys
// Saved per robot name: {slot, key}. The robot keeps the same key (4 slots).
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const unhex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));

export const Keys = {
  all() { try { return JSON.parse(localStorage.getItem("robodock.robots") || "{}"); } catch (e) { return {}; } },
  get(name) { return this.all()[name] || null; },
  put(name, v) { const a = this.all(); a[name] = { ...(a[name] || {}), ...v, seen: Date.now() }; this.save(a); },
  forget(name) { const a = this.all(); delete a[name]; this.save(a); },
  save(a) { try { localStorage.setItem("robodock.robots", JSON.stringify(a)); } catch (e) {} },
};

// After connecting: prove the saved key. Returns "ok", or "pair" when the
// robot needs the OLED code (first time, or the key was cleared on the robot).
export async function login(link) {
  const hb = (await link.req("/hello")).body;
  let h;
  try { h = JSON.parse(hb); } catch (e) { throw new Error(`/hello: bad JSON (${e.message}): ${JSON.stringify(hb.slice(0, 120))}`); }
  link.hello = h;
  link.name = h.name;
  if (h.auth) return "ok";
  const k = Keys.get(h.name);
  if (k?.key) {
    const key = await crypto.subtle.importKey("raw", unhex(k.key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(h.nonce)));
    const r = await link.req(`/auth?slot=${k.slot}&mac=${mac}`);
    if (r.code === 200) { Keys.put(h.name, {}); return "ok"; }
  }
  return "pair";
}

// Asks the robot to show a code (only while it is in READY).
export async function startPairing(link) {
  const r = await link.req("/pair");
  return r;
}
export async function finishPairing(link, code) {
  const r = await link.req("/pair?code=" + encodeURIComponent(code));
  if (r.code !== 200) return r;
  const j = JSON.parse(r.body);
  Keys.put(link.name, { slot: j.slot, key: j.key });
  return r;
}
