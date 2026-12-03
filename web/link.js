// Links to the robot. All three speak the same protocol (firmware net.h):
//   request  "@@G /path?query\n"
//   reply    "@@R <code> <type>\n<body>\n@@E\n"
// BleLink: Web Bluetooth (Nordic UART service). UsbLink: Web Serial, the cable.
// DemoLink: a pretend robot in this page (demo.js), to look around without one.

export const SVC = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
export const PREFIX = "robodock-";

const END = "\n@@E\n";

// Parses replies out of a byte stream; anything outside @@R..@@E (USB console
// text) is ignored.
class Replies {
  constructor() { this.acc = ""; this.wait = null; }
  push(text) {
    this.acc += text;
    for (;;) {
      const i = this.acc.indexOf("@@R ");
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
  // One request at a time (the robot answers one at a time too).
  req(path, timeout = 10000) {
    const run = async () => {
      this.replies.acc = "";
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
  // An entry that doesn't answer (an old one the computer remembers, see open()) throws
  // an error with .stale, so the page can say what to do.
  static async pick() {
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: PREFIX }], optionalServices: [SVC] });
    const l = new BleLink(dev);
    try { await l.open(); }
    catch (e) { l.close(); throw Object.assign(new Error("stale"), { stale: true, name: dev.name }); }
    return l;
  }
  // A robot this site connected before, without the picker (Chrome's getDevices;
  // null when the browser has none or forgot it). Throws if it doesn't answer in 10 s.
  static async known(name) {
    if (!navigator.bluetooth?.getDevices) return null;
    const ds = await navigator.bluetooth.getDevices();
    const d = ds.find(x => x.name === name);
    if (!d) return null;
    const l = new BleLink(d);
    let timer;
    try {
      await Promise.race([l.open(), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), 10000); })]);
    } catch (e) { l.close(); throw e; }      // robot off or out of range
    finally { clearTimeout(timer); }
    return l;
  }
  constructor(dev) {
    super();
    this.dev = dev;
    this.name = dev.name;
    this.closing = false;
    this.retrying = false;
    dev.addEventListener("gattserverdisconnected", () => this.dropped());
  }
  // gatt.connect() can wait forever: on an entry the computer bonded with before a
  // robot restart, or one that no longer advertises. Give up after 10 s.
  async open() {
    let timer;
    const g = await Promise.race([this.dev.gatt.connect(), new Promise((_, rej) => { timer = setTimeout(() => {
      try { this.dev.gatt.disconnect(); } catch (e) {}
      rej(new Error("timeout"));
    }, 10000); })]).finally(() => clearTimeout(timer));
    const s = await g.getPrimaryService(SVC);
    this.rx = await s.getCharacteristic(RX);
    const tx = await s.getCharacteristic(TX);
    await tx.startNotifications();
    // one listener only: a reconnect must not feed each reply in twice
    if (this.tx && this.onTx) this.tx.removeEventListener("characteristicvaluechanged", this.onTx);
    const dec = new TextDecoder();
    this.onTx = e => this.replies.push(dec.decode(e.target.value));
    this.tx = tx;
    tx.addEventListener("characteristicvaluechanged", this.onTx);
    this.replies.acc = "";
  }
  async send(line) {
    const b = new TextEncoder().encode(line);
    for (let i = 0; i < b.length; i += 180) await this.rx.writeValueWithoutResponse(b.slice(i, i + 180));
  }
  // Lost the robot (it restarted, or went out of range): keep trying without the
  // picker. A retry counts only when the robot answers again (onBack logs in);
  // a link that connects while the robot is still booting is dropped and tried again.
  async dropped() {
    if (this.closing || this.retrying) return;
    this.retrying = true;
    this.onDrop?.();
    try {
      for (let i = 0; i < 60 && !this.closing; i++) {     // ~2 min of retries
        await new Promise(r => setTimeout(r, 2000));
        try { await this.open(); await this.onBack?.(); return; }
        catch (e) { try { this.dev.gatt.disconnect(); } catch (e2) {} }   // still booting: start over
      }
    } finally { this.retrying = false; }
  }
  // The link is up but the robot doesn't answer (it restarted under a link the
  // radio kept): drop it and reconnect.
  reconnect() {
    if (this.closing || this.retrying) return;
    try { this.dev.gatt.disconnect(); } catch (e) {}
    this.dropped();      // in case no disconnect event comes
  }
  close() { this.closing = true; try { this.dev.gatt.disconnect(); } catch (e) {} }
}

export class UsbLink extends Base {
  get kind() { return "usb"; }
  static available() { return !!navigator.serial; }
  static async pick() {
    const port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x2341 }] });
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
  constructor(robot) { super(); this.robot = robot; this.name = robot.name; }
  async send(line) {
    const target = line.slice(4).trim();
    const r = this.robot.serve(target);
    setTimeout(() => this.replies.push(`@@R ${r.code} ${r.type}\n${r.body}${END}`), 30 + Math.random() * 40);
  }
  close() {}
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
  const h = JSON.parse((await link.req("/hello")).body);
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
