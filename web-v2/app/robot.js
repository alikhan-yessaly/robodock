// The robot as the app sees it: one link, what the robot said about itself
// (/hello, /describe, /params, /servos, /binds, /slots), its latest /status
// and /stream frame. Pages read R and listen with on(); nothing here draws.
import { BleLink, UsbLink, DemoLink, Keys, login, startPairing, finishPairing } from "../link.js";
import { DemoRobot } from "../demo.js";
import * as SV from "../../web/servos.js";

export const PROTO = 3;
export const R = {
  link: null,
  state: "off",          // off | connecting | pair | on | lost
  pairMsg: "",
  hello: null, desc: null, params: null, status: null, servos: null, binds: null, slots: null,
  frame: null,           // last /stream frame
  changes: new Set(),    // things changed since the last save (labels), for the Save button
};
export const can = { ble: BleLink.available(), usb: UsbLink.available() };
export const online = () => R.state === "on" && !!R.desc;

// ---------------------------------------------------------------- events
const subs = new Set();
export function on(fn) { subs.add(fn); return () => subs.delete(fn); }
function emit(what) { for (const f of [...subs]) { try { f(what); } catch (e) { console.error(e); } } }

// ---------------------------------------------------------------- requests
let relogin = null;
export async function raw(path, timeout) {
  if (!R.link) throw new Error("No robot connected");
  const r = await R.link.req(path, timeout);
  if (r.code === 401) {                       // the robot restarted under a live link: log in again
    if (!relogin && R.state === "on") relogin = afterLink().catch(() => {}).finally(() => { relogin = null; });
    throw new Error("The robot asked to log in again");
  }
  return r;
}
export async function req(path, timeout) {
  const r = await raw(path, timeout);
  if (r.code >= 400) throw new Error(r.body.trim() || `${path}: error ${r.code}`);
  return r;
}
export async function json(path, timeout) {
  const b = (await req(path, timeout)).body;
  try { return JSON.parse(b); }
  catch (e) { throw new Error(`${path}: bad JSON (${e.message}): ${JSON.stringify(b.slice(0, 120))}`); }
}

// ---------------------------------------------------------------- connect
export async function connect(kind, port) {
  const old = R.link;
  let l;
  R.state = "connecting"; emit("conn");
  try {
    if (kind === "demo") l = new DemoLink(new DemoRobot());
    else if (kind === "usb" && port) { l = new UsbLink(port); await l.open(); }   // the same cable again (after a firmware write)
    else if (kind === "usb") l = await UsbLink.pick();
    else l = await BleLink.pick();
  } catch (e) {
    R.state = old ? (R.desc ? "on" : "off") : "off"; emit("conn");
    if (/cancell?ed|No port selected/i.test(String(e))) return;   // the picker was closed; anything else is worth showing
    throw e;
  }
  if (old && old !== l) { old.onDrop = old.onBack = null; try { await old.close(); } catch (e) {} }
  R.link = l;
  reset();
  l.onDrop = () => { R.state = "lost"; emit("conn"); };
  l.onBack = () => afterLink().catch(e => { console.error(e); });
  l.onStream = f => { R.frame = f; emit("frame"); };
  try {
    if (l.kind === "demo") await l.req("/auth?slot=0&mac=00");   // the demo robot is already paired
    await afterLink();
  } catch (e) {
    if (R.link === l && R.state !== "lost") await disconnect();   // no answer: free the robot and the Connect button ("lost" retries by itself)
    throw e;
  }
}
function reset() {
  Object.assign(R, { hello: null, desc: null, params: null, status: null, servos: null, binds: null, slots: null, frame: null, pairMsg: "" });
  R.changes.clear();
  streamHz = -1;
}
async function afterLink() {
  if ((await login(R.link)) === "pair") {
    R.state = "pair";
    const p = await startPairing(R.link);
    R.pairMsg = p.code === 200 ? "" : "Pairing works only on the robot's READY screen. Stop the robot, then show a new code.";
    emit("conn");
    return;
  }
  R.hello = R.link.hello;
  await loadAll();
  R.state = "on";
  emit("conn");
}
export async function newCode() {
  const p = await startPairing(R.link);
  R.pairMsg = p.code === 200 ? "" : "Pairing works only on the robot's READY screen.";
  emit("conn");
}
export async function pair(code) {
  const f = await finishPairing(R.link, code.trim());
  if (f.code !== 200) throw new Error(f.code === 403 ? "Wrong code. Check the robot's screen and try again." : f.body.trim());
  if ((await login(R.link)) !== "ok") throw new Error("Paired, but the robot did not accept the login. Try again.");
  R.hello = R.link.hello;
  await loadAll();
  R.state = "on";
  emit("conn");
}
export async function disconnect() {
  const l = R.link;
  R.link = null; R.state = "off"; reset();
  if (l) { l.onDrop = l.onBack = null; try { await l.close(); } catch (e) {} }
  emit("conn");
}
export const knownRobots = () => Object.entries(Keys.all()).map(([name, v]) => ({ name, seen: v.seen || 0 })).sort((a, b) => b.seen - a.seen);
export const forgetRobot = name => Keys.forget(name);

async function loadAll() {
  R.desc = await json("/describe");
  R.params = await json("/params");
  R.status = await json("/status");
  await loadServos();
  await loadBinds();
  R.slots = await json("/slots");
}
export async function loadServos() { R.servos = await json("/servos"); SV.setCat(R.servos.servos); emit("servos"); }
export async function loadBinds() { R.binds = await json("/binds"); SV.setMacros(R.binds); emit("binds"); }
export async function loadSlots() { R.slots = await json("/slots"); R.params = await json("/params"); emit("slots"); emit("params"); }

// ---------------------------------------------------------------- status poll + stream
let polling = false;
async function poll() {
  if (polling || !online() || document.hidden) return;
  polling = true;
  try {
    const s = await json("/status");
    if (s.busy) { R.status = { ...(R.status || {}), state: s.state, busy: true }; }
    else {
      const old = R.status;
      R.status = s;
      if (old && s.pver !== undefined && s.pver !== old.pver) { R.params = await json("/params"); emit("params"); }
      if (old && s.sver !== undefined && s.sver !== old.sver) await loadServos();
      if (s.psaved) R.changes.clear();
    }
    emit("status");
  } catch (e) { /* busy or link down: next poll */ }
  polling = false;
}
setInterval(poll, 900);

let streamHz = -1, streamAt = 0;
export let wantHz = 10;
export function setStreamHz(hz) { wantHz = hz; streamAt = 0; }
async function renewStream() {           // the robot stops streaming 10 s after the last /stream
  if (!online() || (R.hello?.proto || 0) < 3) return;
  const want = document.hidden ? 0 : wantHz;
  if (want === streamHz && Date.now() < streamAt) return;
  try { await req("/stream?hz=" + want); streamHz = want; streamAt = Date.now() + 4000; }
  catch (e) { streamAt = Date.now() + 4000; }
}
setInterval(renewStream, 600);
document.addEventListener("visibilitychange", () => { streamAt = 0; });

// ---------------------------------------------------------------- params
export const prm = k => {
  const p = R.params?.params.find(x => x[0] === k);
  if (!p) return null;
  const [key, v, min, max, dec, def] = p;
  const kind = R.desc?.params?.find(x => x.k === k)?.kind || "live";
  return { k: key, v, min, max, dec, def, kind, val: v / 10 ** dec };
};
export const pv = k => prm(k)?.v;
export const has = k => !!prm(k);
export function changed(label) { R.changes.add(label); if (R.status) R.status.psaved = false; emit("dirty"); }
export async function setParam(k, raw, label) {
  await req(`/set?k=${k}&v=${Math.round(raw)}`);
  const p = R.params.params.find(x => x[0] === k);
  if (p) p[1] = Math.max(p[2], Math.min(p[3], Math.round(raw)));
  changed(label || k);
  emit("params");
}
export const unsaved = () => online() && R.status?.psaved === false;
export async function save() {
  await req("/save");
  R.changes.clear();
  if (R.status) R.status.psaved = true;
  emit("dirty");
}
export const needsRestart = () => (R.desc?.params || []).some(p => p.kind === "setup" && R.changes.has(p.k));

// ---------------------------------------------------------------- handy
export const battery = () => R.frame?.v ?? R.status?.batt ?? null;
export const robotState = () => R.frame?.st ?? R.status?.state ?? "";
export const programs = () => R.params?.autos || [];
export const program = () => R.status?.sel ?? 0;
export async function selectProgram(i) {
  await req("/select?i=" + i);
  if (R.status) R.status.sel = +i;
  emit("status");
}
export { SV };
