// RoboDock site: one window. The field map is always in the middle; menus, a
// toolbar, side panels (Paths, Tuning, Setup, Controller, Robot) and dialogs
// (install, match mode, help) sit around it. No reloads, so a Bluetooth robot
// picked once stays connected and reconnects without the picker.
import { t, LANGS, getLang, setLang } from "./i18n.js";
import { fieldEditor, planSteps, newPlan, stepsToPlan, POSES, mirrorPlan, planSide, setMotion, poseStep, splitPose, startBase } from "./field.js";
import { BleLink, UsbLink, DemoLink, Keys, login, startPairing, finishPairing } from "./link.js";
import { DemoRobot } from "./demo.js";
import { initGuide } from "./guide.js";
import { flash, canFlash, sha256 } from "./flash.js";
import { PARAM_INFO, GROUPS } from "./params-info.js";
import { ic, icEl } from "./icons.js";
import * as SV from "./servos.js";

const PROTO = 2;                       // protocol this site speaks (firmware config.h PROTO_VERSION)
const PANELS = ["paths", "tuning", "setup", "controller", "robot"];

// ------------------------------------------------------------------ helpers
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (k === "html") e.innerHTML = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false && c !== "") e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const $ = id => document.getElementById(id);
let toastT = 0;
// action: {label, run} adds a button (and the toast stays longer)
function toast(msg, bad, action) {
  const el = $("toast");
  el.replaceChildren(h("span", {}, msg), action ? h("button", { class: "small", onclick: () => { el.hidden = true; action.run(); } }, action.label) : "");
  el.hidden = false; el.classList.toggle("bad", !!bad);
  clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, action ? 9000 : 4000);
}
const fmt = (v, dec) => dec ? (v / 10 ** dec).toFixed(dec) : String(v);   // always a dot, never a locale comma
const download = (name, text) => {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
  document.body.append(a); a.click(); a.remove();
};
const pickFile = accept => new Promise(res => {
  const i = h("input", { type: "file", accept, onchange: () => res(i.files[0] || null) });
  i.click();
});
const store = {
  get(k, d) { try { const v = localStorage.getItem("robodock." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("robodock." + k, JSON.stringify(v)); } catch (e) {} },
};
let guide = null;
const narrow = () => matchMedia("(max-width: 760px)").matches;
// This site's GitHub repository (a fork's own Pages site points at the fork).
const REPO = (() => {
  const m = location.hostname.match(/^([\w-]+)\.github\.io$/), p = location.pathname.split("/")[1];
  return m && p ? `https://github.com/${m[1]}/${p}` : "https://github.com/alikhan-yessaly/robodock";
})();

// ------------------------------------------------------------------ state
const S = {
  link: null, state: "off",            // off | connecting | pair | on | lost
  desc: null, params: null, status: null, binds: null, slots: null, servos: null,
  pairMsg: "", pollT: 0,
};
const UI = { panel: store.get("panel", "paths"), insp: false, setupStep: store.get("setupStep", "parts"), svOpen: null };
if (!PANELS.includes(UI.panel) && UI.panel !== null) UI.panel = "paths";
const on = () => S.state === "on" && !!S.desc;
// 401: the robot forgot this connection's login (it restarted while the link
// stayed up). Log in again with the saved key; only a robot that refuses the
// key shows the pairing screen (afterLink).
let relogin = null;
const rx = async (path, timeout) => {
  const r = await S.link.req(path, timeout);
  if (r.code === 401) {
    if (!relogin && S.state === "on") relogin = afterLink().catch(() => {}).finally(() => { relogin = null; });
    throw new Error("not paired");
  }
  return r;
};
const rj = async (path, timeout) => {
  const r = await rx(path, timeout);
  if (r.code !== 200) throw new Error(r.body.trim());
  return JSON.parse(r.body);
};
const pv = k => S.params?.params.find(p => p[0] === k);
// The map's time estimate follows the robot's arc power (field.js); defaults when no robot.
const syncMotion = () => setMotion(pv("arc_k")?.[1], pv("drive_speed")?.[1]);
const pget = k => pv(k)?.[1];

// ------------------------------------------------------------------ connection
async function connect(kind) {
  try {
    S.state = "connecting"; renderChrome();
    let l;
    if (kind === "demo") l = new DemoLink(new DemoRobot());
    else if (kind === "usb") l = await UsbLink.pick();
    else l = await BleLink.pick();
    attach(l);
    await afterLink();
  } catch (e) {
    S.state = S.link ? S.state : "off";
    if (!/cancel|chose|No port/i.test(String(e))) toast(String(e.message || e), true);
    renderChrome();
  }
}
function attach(l) {
  if (S.link && S.link !== l) S.link.close();
  S.link = l;
  l.onDrop = () => { S.state = "lost"; renderChrome(); toast(t("robot.dropped")); };
  l.onBack = async () => { toast(t("robot.back")); await afterLink(); };
  $("demoBanner").hidden = l.kind !== "demo";
  $("demoBanner").textContent = t("demo.banner");
}
async function afterLink() {
  const r = await login(S.link);
  if (r === "pair") {
    S.state = "pair";
    const p = await startPairing(S.link);
    S.pairMsg = p.code === 200 ? "" : t("robot.pair.ready");
    if (UI.panel !== "robot") S.backTo = UI.panel;    // back there once connected (a restart can ask to pair for a moment)
    showPanel("robot");
    renderAll();
    return;
  }
  S.state = "on";
  if (S.backTo && UI.panel === "robot") showPanel(S.backTo);
  S.backTo = null;
  if (S.link.kind !== "demo") guide?.paired();
  guide?.done("connect");
  await loadAll();
  renderAll();
  poll();
}
async function loadAll() {
  S.desc = await rj("/describe");
  S.params = await rj("/params"); syncMotion();
  S.binds = await rj("/binds"); SV.setMacros(S.binds);
  S.slots = await rj("/slots");
  if (S.desc.servos) await loadServos();
}
const svShape = v => JSON.stringify([(v?.servos || []).map(({ at, angle, ...r }) => r), v?.grab]);
async function loadServos() {
  const old = svShape(S.servos);
  S.servos = await rj("/servos");
  SV.setCat(S.servos.servos);
  SV.setGrab(S.servos.grab || SV.grabFromRoles(S.servos.servos));   // older firmware: Grab follows the roles
  return old !== svShape(S.servos);
}
function disconnect() {
  clearTimeout(S.pollT);
  if (S.link) S.link.close();
  Object.assign(S, { link: null, state: "off", desc: null, params: null, status: null, binds: null, slots: null, servos: null });
  $("demoBanner").hidden = true;
  renderAll();
}
async function poll() {
  clearTimeout(S.pollT);
  if (S.state !== "on" || !S.link) return;
  if (!document.hidden) {
    try {
      const s = await rj("/status", 4000);
      const selChanged = S.status?.sel !== s.sel, sig = sensorSig();
      S.status = s;
      if (sig !== sensorSig()) map?.refresh?.();
      if (selChanged && UI.panel === "paths") renderPanel();
      if (!s.busy && S.params && s.pver !== S.params.pver) { S.params = await rj("/params"); syncMotion(); renderToolbar(); }
      if (!s.busy && S.servos && s.sver != null && s.sver !== S.servos.ver) { if (await loadServos() && ["setup", "tuning", "controller"].includes(UI.panel) && !panelBusy()) renderPanel(); }
      renderStatus(); updateToolbar();
      panelUpdate?.();
    } catch (e) { /* missed one: try again */ }
  }
  clearTimeout(S.pollT);
  S.pollT = setTimeout(poll, 1000);
}
async function saveToRobot() {
  await flushEdits();
  const r = await rx("/save");
  if (r.code === 200) { if (S.status) S.status.psaved = true; updateToolbar(); renderStatus(); toast(t("settings.saved")); }
  else toast(r.body, true);
}
const unsaved = () => on() && S.status && S.status.psaved === false;
window.addEventListener("beforeunload", e => { if (unsaved()) { e.preventDefault(); e.returnValue = ""; } });

// ------------------------------------------------------------------ paths (data)
const OPS = ["move", "servo", "grab", "wait", "face", "arc", "until", "follow", "tpow", "pose"];
// Which sensors the connected robot has working (status.ok lists only fitted ones); null: no robot, anything goes.
const sensorsNow = () => (on() && S.status ? { laser: !!S.status.ok?.laser, color: !!S.status.ok?.color, line: !!S.status.ok?.line } : null);
const sensorSig = () => { const x = sensorsNow(); return x ? `${+x.laser}${+x.color}${+x.line}` : ""; };
const UNTIL_CONDS = ["dist", "color", "line", "junction"];
// typing in a panel: don't redraw it under the cursor
const panelBusy = () => { const a = document.activeElement; return !!a && $("panel").contains(a) && ["INPUT", "SELECT"].includes(a.tagName); };
const crcTable = (() => { const tb = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; tb[n] = c >>> 0; } return tb; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const unhex = hx => new Uint8Array((hx.match(/../g) || []).map(x => parseInt(x, 16)));
const tohex = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
function encodeSteps(steps) {
  const b = new Uint8Array(steps.length * 7);
  const dv = new DataView(b.buffer);
  steps.forEach((s, k) => {
    b[k * 7] = s.op; b[k * 7 + 1] = s.flags;
    dv.setInt16(k * 7 + 2, s.a, true); dv.setInt16(k * 7 + 4, s.b, true); dv.setInt8(k * 7 + 6, s.speed);
  });
  return b;
}
function decodeSteps(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), out = [];
  for (let k = 0; k + 7 <= b.length; k += 7) out.push({ op: b[k], flags: b[k + 1], a: dv.getInt16(k + 2, true), b: dv.getInt16(k + 4, true), speed: dv.getInt8(k + 6) });
  return out;
}
// Upload: 20 steps per request, then commit with CRC-32 (firmware slots.h).
async function sendSlot(i, data, name) {
  const n = data.length / 7;
  for (let at = 0; at < n; at += 20) {
    const r = await rx(`/slot?i=${i}&at=${at}&d=${tohex(data.subarray(at * 7, (at + 20) * 7))}`);
    if (r.code !== 200) throw new Error(r.body);
  }
  const r = await rx(`/slot?i=${i}&n=${n}&crc=${crc32(data).toString(16).padStart(8, "0")}&name=${encodeURIComponent(pathName(name) || "Path")}`);
  if (r.code === 409) throw new Error(t("paths.crc"));
  if (r.code !== 200) throw new Error(r.body);
}

// Paths kept in this browser: a small library; one is open on the map. Each
// is a plan on the field; `steps` (what the robot gets) follow from it. Steps
// from elsewhere (a robot slot, an old file) become a plan with stepsToPlan.
const stepsOf = plan => planSteps(plan).map(({ src, ...s }) => s);
const uid = () => Math.random().toString(36).slice(2, 9);
// Path names are English only (printable ASCII), at most 15 characters: the
// robot keeps 15 bytes and its OLED font has no other letters. New paths are
// Path1, Path2, ...: the first number no path here or on the robot uses.
const pathName = s => String(s || "").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim().slice(0, 15).trim();
function nextName() {
  const used = new Set([...(typeof lib !== "undefined" && lib ? lib : []).map(p => p.name), ...(S.slots?.slots || []).map(s => s.name)]);
  for (let n = 1; ; n++) if (!used.has("Path" + n)) return "Path" + n;
}
const asPath = (name, steps, plan, start) => {
  plan = plan || stepsToPlan(steps || [], start || POSES.redA);
  return { id: uid(), name: pathName(name) || nextName(), plan, steps: stepsOf(plan), slot: null };
};
let lib = store.get("lib", null);
if (!Array.isArray(lib) || !lib.length) {          // first run, or the single draft of older versions
  const d = store.get("draft", null);
  const old = d && !d.plan && JSON.stringify(d.steps) === '[{"op":0,"flags":0,"a":500,"b":0,"speed":0},{"op":2,"flags":0,"a":0,"b":0,"speed":0}]';
  lib = [d && !old ? asPath(d.name, d.steps, d.plan) : asPath("Path1", null, newPlan())];
}
lib.forEach(p => { p.name = pathName(p.name) || nextName(); try { p.steps = stepsOf(p.plan); } catch (e) {} });   // English names only   // steps follow this site's ops
let draft = lib.find(p => p.id === store.get("open", "")) || lib[0];
const keepLib = () => { store.set("lib", lib); store.set("open", draft.id); };
keepLib();
function openPath(p) {
  if (!lib.includes(p)) lib.unshift(p);
  draft = p; keepLib(); buildMap(); renderPanel(); renderToolbar();
  if (narrow()) closeSheet();
}
function newPath() {
  const p = asPath(null, null, newPlan(draft.plan.start));
  openPath(p);
}
function mirrorPath() {
  openPath(asPath(null, null, mirrorPlan(draft.plan)));   // next PathN; the list's badge shows the side
}
function deletePath(p) {
  if (!confirm(t("paths.forget.ask", { n: p.name }))) return;
  lib = lib.filter(x => x !== p);
  if (!lib.length) lib = [asPath(null, null, newPlan())];
  if (draft === p) draft = lib[0];
  keepLib(); buildMap(); renderPanel(); renderToolbar();
}
async function openFile() {
  const f = await pickFile(".json"); if (!f) return;
  try { const j = JSON.parse(await f.text()); openPath(asPath(j.name || f.name.replace(/\.json$/, ""), j.steps, j.plan, draft.plan.start)); }
  catch (e) { toast(e.message, true); }
}
function renamePath() {
  const n = prompt(t("tb.rename.ask"), draft.name);
  if (n == null || !n.trim()) return;
  const c = pathName(n);
  if (!c) return toast(t("tb.rename.bad"), true);
  if (c !== n.trim()) toast(t("tb.rename.cut", { n: c }));
  draft.name = c;
  keepLib(); renderToolbar(); renderPanel();
}
const saveFile = () => download((draft.name || "path") + ".json", JSON.stringify({ robodock_path: 1, name: draft.name, plan: draft.plan, steps: draft.steps }, null, 1));
async function openSlot(i) {
  const s = await rj("/slot?i=" + i);
  const [start, steps] = splitPose(decodeSteps(unhex(s.d)));   // start: where it was drawn (newer sites)
  const ex = lib.find(p => p.slot === i && p.name === s.name && JSON.stringify(p.steps) === JSON.stringify(steps));
  if (ex) return openPath(ex);
  const p = asPath(s.name, steps, null, start || draft.plan.start); p.slot = i;
  openPath(p);
}
// The robot's program menu: Manual drive, the used slots in slot order, Match no auto.
const progOfSlot = i => {
  const k = (S.slots?.slots || []).findIndex(s => s.i === i);
  if (k < 0) return -1;
  const autos = S.params?.autos || [], name = S.slots.slots[k].name;
  return autos[k + 1] === name ? k + 1 : autos.indexOf(name);   // by position, checked against the name
};
const progName = () => S.params?.autos?.[S.status?.sel ?? -1] ?? "";
async function selectProg(i) {
  const r = await rx("/select?i=" + i);
  if (r.code !== 200) return toast(r.body, true);
  if (S.status) S.status.sel = i;
  updateToolbar(); if (UI.panel === "paths") renderPanel();
  toast(t("run.set", { n: S.params.autos[i] }));
}
async function sendTo(i) {
  if (!on()) return toast(t("settings.connect"));
  if (draft.steps.length > 40) return toast(t("map.toomany", { n: draft.steps.length }), true);
  if (!draft.steps.length) return;
  const u = S.slots?.slots.find(s => s.i === i);
  if (u && u.name !== draft.name && !confirm(t("paths.replace.ask", { n: u.name, s: i + 1 }))) return;
  try {
    // the start pose goes first when the robot knows the op and there is room for it
    const withPose = S.desc?.slots?.ops?.includes("pose") && draft.steps.length < (S.desc.slots.steps || 40);
    await sendSlot(i, encodeSteps(withPose ? [poseStep(draft.plan.start), ...draft.steps] : draft.steps), draft.name || "Path");
    draft.slot = i; keepLib();
    S.slots = await rj("/slots"); S.params = await rj("/params");
    renderToolbar(); renderPanel();
    const pi = progOfSlot(i);
    if (pi > 0 && S.status?.sel !== pi) toast(t("paths.sent.n", { s: i + 1 }), false, { label: t("run.this"), run: () => selectProg(pi) });
    else toast(t("paths.sent.n", { s: i + 1 }));
  } catch (e) { toast(e.message, true); }
}
async function clearSlot(i) {
  const u = S.slots?.slots.find(s => s.i === i);
  if (!u || !confirm(t("paths.delete.ask").replace("{n}", u.name))) return;
  await rx(`/slot?i=${i}&clear=1`);
  lib.forEach(p => { if (p.slot === i) p.slot = null; }); keepLib();
  S.slots = await rj("/slots"); S.params = await rj("/params");
  renderToolbar(); renderPanel();
}

// ------------------------------------------------------------------ map
let map = null;
function buildMap() {
  const stage = $("stage"), tools = $("mapTools"), side = $("inspBody");
  stage.replaceChildren(); tools.replaceChildren(); side.replaceChildren();
  map = fieldEditor(stage, draft.plan, plan => {
    draft.steps = stepsOf(plan); keepLib(); renderInspHead(); if (UI.panel === "paths") renderStepsList();
  }, { tools, side, sensors: sensorsNow, ops: () => (on() && S.desc?.slots?.ops) || null });
  renderInspHead();
}
function renderInspHead() {
  const n = draft.steps.length;
  $("inspHead").replaceChildren(h("b", { class: "grow" }, t("insp.points")),
    h("span", { class: "small " + (n > 40 ? "bad" : "mut"), title: t("paths.steplist") }, `${n} / 40 ${t("paths.steps")}`),
    narrow() ? h("button", { class: "ico-btn", "aria-label": t("common.close"), onclick: () => toggleInsp(false) }, icEl("x")) : "");
}
function toggleInsp(v) {
  UI.insp = v ?? !UI.insp;
  document.body.classList.toggle("insp-open", UI.insp);
  if (UI.insp) document.body.classList.remove("panel-open");
}

// ------------------------------------------------------------------ menus
let openMenu = null;
function closeMenu() { $("menuPop").hidden = true; openMenu?.classList.remove("on"); openMenu = null; }
// items: {label, run, off, check, danger, kbd, head} | "-"
function showMenu(anchor, items) {
  if (openMenu === anchor) return closeMenu();
  closeMenu();
  const pop = $("menuPop");
  pop.replaceChildren(...items.filter(Boolean).map(it => {
    if (it === "-") return h("div", { class: "sep", role: "separator" });
    if (it.head) return h("div", { class: "mhead" }, it.head);
    const b = h("button", { role: "menuitem", class: (it.danger ? "danger" : "") + (it.check != null ? " chk" : ""), disabled: !!it.off,
      onclick: () => { closeMenu(); it.run?.(); } },
      it.check != null ? h("span", { class: "tick" }, it.check ? icEl("check") : "") : "", h("span", {}, it.label), it.kbd ? h("kbd", {}, it.kbd) : "");
    return b;
  }));
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + "px";
  pop.style.top = r.bottom + 4 + "px";
  anchor.classList.add("on"); openMenu = anchor;
  pop.querySelector("button:not(:disabled)")?.focus();
}
document.addEventListener("pointerdown", e => { if (openMenu && !$("menuPop").contains(e.target) && !openMenu.contains(e.target)) closeMenu(); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && openMenu) { closeMenu(); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); if (on()) saveToRobot(); else saveFile(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "o") { e.preventDefault(); openFile(); }
});
window.addEventListener("resize", closeMenu);

const MENUS = {
  file: () => [
    { label: t("m.newpath"), run: newPath },
    { label: t("m.mirror", { side: t("side." + (planSide(draft.plan) === "red" ? "blue" : "red")) }), run: mirrorPath },
    { label: t("m.openfile"), run: openFile, kbd: "⌘O" },
    { label: t("m.savefile"), run: saveFile },
    { label: t("ex.load"), run: loadExample },
    "-",
    { label: t("robot.backup") + "…", run: backup, off: !on() },
    { label: t("robot.restore") + "…", run: restore, off: !on() },
  ],
  robot: () => [
    ...(S.link ? [{ label: t("robot.disconnect"), run: disconnect }] : [
      BleLink.available() && { label: t("robot.connect.ble"), run: () => connect("ble") },
      UsbLink.available() && { label: t("robot.connect.usb"), run: () => connect("usb") },
      { label: t("robot.connect.demo"), run: () => connect("demo") }]),
    "-",
    { label: t("settings.save"), run: saveToRobot, off: !on(), kbd: "⌘S" },
    { label: t("robot.reboot"), run: () => rx("/reboot"), off: !on() },
    { label: t("m.match") + "…", run: matchDialog },
    { label: t("m.install") + "…", run: installDialog },
    "-",
    { label: t("settings.defaults") + "…", run: factoryDefaults, off: !on(), danger: true },
    { label: t("robot.unpair") + "…", run: unpairAll, off: !on(), danger: true },
  ],
  path: () => {
    const sm = map?.smoothState();
    return [
      { label: t("map.play") + " / " + t("map.stop"), run: () => { map?.play(); guide?.done("play"); }, kbd: "Space" },
      { label: sm === "sharp" ? t("map.sharpall") : t("map.smoothall"), run: () => map?.smoothAll(), off: !sm },
      { label: t("map.clear") + "…", run: () => map?.clear(), danger: true },
      "-",
      { head: t("paths.send") },
      ...[...Array(S.slots?.max || 8)].map((_, i) => {
        const u = S.slots?.slots.find(s => s.i === i);
        return { label: `${i + 1} · ${u ? u.name : t("paths.empty")}`, run: () => sendTo(i), off: !on() };
      }),
    ];
  },
  view: () => [
    ...PANELS.map(p => ({ label: t("panel." + p), check: UI.panel === p, run: () => showPanel(p) })),
    { label: t("m.hidepanel"), check: UI.panel === null, run: () => showPanel(null) },
    "-",
    { label: t("map.view.foot"), check: map?.view("foot"), run: () => map.view("foot", !map.view("foot")) },
    { label: t("map.view.dist"), check: map?.view("dist"), run: () => map.view("dist", !map.view("dist")) },
    "-",
    ...["auto", "light", "dark"].map(th => ({ label: t("m.theme." + th), check: (store.get("theme", "auto")) === th, run: () => setTheme(th) })),
  ],
  help: () => [
    { label: t("m.welcome"), run: welcomeDialog },
    { label: t("guide.title"), run: () => guide?.open() },
    { label: t("map.help"), run: keysDialog },
    { label: t("help.title"), run: helpDialog },
    "-",
    { label: t("m.guides") + " ↗", run: () => window.open(REPO + "/blob/main/docs/getting-started.md", "_blank", "noopener") },
    { label: "GitHub ↗", run: () => window.open(REPO, "_blank", "noopener") },
  ],
};
function setTheme(th) {
  store.set("theme", th);
  if (th === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = th;
}
setTheme(store.get("theme", "auto"));

function renderMenubar() {
  const names = ["file", "robot", "path", "view", "help"];
  const lang = h("select", { class: "lang", "aria-label": t("lang"), title: t("lang"), onchange: () => { setLang(lang.value); renderAll(); buildMap(); } },
    Object.entries(LANGS).map(([k, name]) => h("option", { value: k, selected: k === getLang() }, name)));
  const burger = h("button", { class: "mbtn burger", "aria-label": t("m.menu") });
  burger.append(icEl("menu"));
  burger.onclick = () => showMenu(burger, names.flatMap((n, i) => [i && "-", { head: t("m." + n) }, ...MENUS[n]()]));
  $("menubar").replaceChildren(
    h("span", { class: "brand" }, "RoboDock"), h("span", { class: "tag beta", title: t("beta.tip") }, "beta"),
    burger,
    ...names.map(n => { const b = h("button", { class: "mbtn wide-only", "aria-haspopup": "menu" }, t("m." + n)); b.onclick = () => showMenu(b, MENUS[n]()); b.onmouseenter = () => { if (openMenu && openMenu !== b && openMenu.classList.contains("wide-only")) showMenu(b, MENUS[n]()); }; return b; }),
    h("span", { class: "grow" }), lang);
}

// ------------------------------------------------------------------ toolbar
function robotChip() {
  const st = S.state;
  const chip = h("button", { class: "chip " + (st === "on" ? "ok" : st === "off" ? "" : "wait"), "aria-haspopup": "menu" });
  if (st === "on") chip.append(h("span", { class: "dot" }), h("span", { class: "nm" }, S.link.name || ""), h("span", { class: "batt", id: "chipBatt" }),
    h("span", { class: "runs", title: t("tb.runs.head") }, h("span", { class: "mut" }, t("tb.runs")), h("b", { id: "chipProg" })), icEl("caret", "car"));
  else if (st === "off") chip.append(h("span", { class: "dot" }), t("tb.connect"));
  else chip.append(h("span", { class: "dot" }), st === "pair" ? t("robot.pair.title") : st === "lost" ? t("tb.lost") : t("tb.connecting"));
  chip.onclick = () => {
    if (st === "off") return showMenu(chip, MENUS.robot().slice(0, 3));
    if (st !== "on") return showPanel("robot", true);
    showMenu(chip, [
      { head: t("tb.runs.head") },
      ...S.params.autos.map((a, i) => ({ label: a, check: S.status?.sel === i, run: () => selectProg(i) })),
      "-",
      { label: t("tb.robotpanel"), run: () => showPanel("robot", true) },
      { label: t("robot.reboot"), run: () => rx("/reboot") },
      { label: t("robot.disconnect"), run: disconnect },
    ]);
  };
  return chip;
}
function pathMenu() {
  const used = on() && S.slots ? S.slots.slots : [];
  return [
    { head: t("paths.local") },
    ...lib.map(p => ({ label: p.name + (p.slot != null ? `  ·  ${t("paths.inslot", { s: p.slot + 1 })}` : ""), check: p === draft, run: () => openPath(p) })),
    ...(used.length ? [{ head: t("paths.slots") }, ...used.map(u => ({ label: `${u.i + 1} · ${u.name}`, run: () => openSlot(u.i) }))] : []),
    "-",
    { label: t("tb.rename"), run: renamePath },
    { label: t("m.newpath"), run: newPath },
    { label: t("m.openfile"), run: openFile },
  ];
}
function renderToolbar() {
  const tb = $("toolbar");
  const slotTxt = draft.slot != null ? t("tb.sendto", { s: draft.slot + 1 }) : t("tb.send");
  const send = h("div", { class: "split tb-send" },
    h("button", { class: "primary", onclick: e => draft.slot != null ? sendTo(draft.slot) : showMenu(e.currentTarget.parentNode, MENUS.path().slice(5)) }, icEl("send"), h("span", {}, slotTxt)),
    h("button", { class: "primary caret", "aria-label": t("paths.send"), onclick: e => showMenu(e.currentTarget.parentNode, MENUS.path().slice(5)) }, icEl("caret")));
  const save = on() ? h("button", { id: "saveBtn", class: "tb-save", onclick: saveToRobot, title: t("settings.unsaved") }, icEl("save"), h("span", { class: "lbl" }, narrow() ? t("tb.save.s") : t("tb.save")), h("span", { class: "udot" })) : null;
  const pathBtn = h("button", { class: "pathbtn", "aria-haspopup": "menu", title: t("tb.path.tip") }, icEl("edit", "pi"), h("span", { class: "pn" }, draft.name), icEl("caret", "car"));
  pathBtn.onclick = () => showMenu(pathBtn, pathMenu());
  const group = h("div", { class: "tb-path" }, pathBtn, $("mapTools"));
  tb.replaceChildren(h("div", { class: "tb-left" }, robotChip()), h("span", { class: "sep wide-sep" }), group, h("span", { class: "grow" }),
    narrow() ? h("button", { class: "insp-btn", title: t("tb.points"), "aria-label": t("tb.points"), onclick: () => toggleInsp() }, icEl("list"), h("span", { class: "lbl" }, t("tb.points"))) : "",
    on() ? send : "", save || "");
  updateToolbar();
}
function updateToolbar() {
  const s = S.status;
  const b = $("chipBatt"); if (b && s?.batt != null) { b.textContent = s.batt + " V" + (s.low ? " · " + t("tb.lowbatt") : ""); b.classList.toggle("low", s.low || s.batt < 6); b.title = s.low ? t("robot.battwarn") : ""; }
  const cp = $("chipProg"); if (cp) cp.textContent = progName();
  $("saveBtn")?.classList.toggle("dirty", !!unsaved());
}

// ------------------------------------------------------------------ status bar
function renderStatus() {
  const s = S.status, sb = $("statusbar");
  if (!sb) return;
  const [gn, gt] = guide?.progress?.() || [0, 0];   // ?.(): a stale cached guide.js must not break the bar
  const gBtn = guide?.toggle ? h("button", { class: "sb-btn" + (guide.shown() ? " on" : ""), "aria-pressed": guide.shown(), title: t("guide.title"),
    onclick: () => guide.toggle() }, `☑ ${t("guide.short")} ${gn}/${gt}`) : "";
  if (S.state !== "on") {
    sb.replaceChildren(gBtn, h("span", {}, S.state === "off" ? t("sb.off") : S.state === "pair" ? t("robot.pair.title") : t("tb.connecting")),
      h("span", { class: "grow" }), h("span", {}, t("sb.local")));
    return;
  }
  const calNeeded = S.link.kind !== "demo" && pv("stop_mm") && !calibrated();
  sb.replaceChildren(gBtn,
    calNeeded ? h("button", { class: "sb-btn warn", title: t("cal.needed.h"), onclick: openCalibration }, t("cal.needed")) : "",
    h("span", { class: "oled-line" }, (s?.oled || []).filter(Boolean).slice(0, 3).join("  ·  ")),
    ...robotKeys(s),
    h("span", { class: "grow" }),
    s?.low ? h("span", { class: "bad" }, t("robot.battwarn")) : s?.batt < 6 ? h("span", { class: "bad" }, t("robot.lowbatt")) : "",
    h("span", { class: unsaved() ? "warn" : "" }, unsaved() ? t("sb.unsaved") : t("sb.saved")),
    h("span", {}, S.link.kind === "ble" ? "Bluetooth" : S.link.kind === "usb" ? "USB" : t("sb.demo")));
}

// The robot's own UP / DOWN buttons and the controller's START, from the site
// (training without a controller). The robot ORs a site press into its real
// button for one check (UI::upPressed), so the real buttons keep working.
function robotKeys(s) {
  const st = s?.state;
  if (!st || s.busy) return [];
  const press = async (url, ok) => {
    const r = await rx(url);
    if (r.code !== 200) { toast(r.body, true); return; }
    if (ok) toast(ok);
    setTimeout(poll, 300);   // show the new state soon
  };
  const key = (label, tip, url, cls = "", ok) => h("button", { class: "sb-btn " + cls, title: tip, onclick: () => press(url, ok) }, label);
  if (st === "READY") return [
    key("▲ UP", t("keys.up.ready"), "/btn?b=up"),
    key("▼ DOWN", t("keys.down.ready"), "/btn?b=down"),
    key("▶ " + t("keys.start"), t("keys.start.tip"), "/run", "go")];
  if (st === "FREE PLAY" || st === "TELEOP") return [key("▼ DOWN", t("keys.down.drive"), "/btn?b=down")];
  return [];
}

// ------------------------------------------------------------------ rail and panels
let panelUpdate = null;
function renderRail() {
  $("rail").replaceChildren(...PANELS.map(p => h("button", {
    class: "rb" + (UI.panel === p ? " on" : ""), title: t("panel." + p), "aria-label": t("panel." + p), "aria-pressed": UI.panel === p,
    onclick: () => showPanel(UI.panel === p && !narrow() ? null : p, true),
    html: ic(p) + `<span class="rl">${t("panel." + p)}</span>`,
  })));
}
function showPanel(p, user) {
  if (narrow() && user && UI.panel === p && document.body.classList.contains("panel-open")) { closeSheet(); return; }
  UI.panel = p; store.set("panel", p);
  document.body.classList.toggle("panel-open", !!p && (!narrow() || !!user));
  if (narrow() && user) toggleInsp(false);
  if (p && location.hash !== "#" + p) history.replaceState(null, "", "#" + p);
  renderRail(); renderPanel();
  map?.resize();
}
function closeSheet() { document.body.classList.remove("panel-open"); }
let lastPanel = null;
function renderPanel() {
  panelUpdate = null;
  const el = $("panel");
  // Redrawing the same panel (after + position, a role change, a robot update...)
  // keeps where the user had scrolled to; opening another panel starts at the top.
  const old = el.querySelector(".pbody");
  const keep = old && lastPanel === UI.panel ? old.scrollTop : 0;
  lastPanel = UI.panel;
  if (!UI.panel) { el.replaceChildren(); return; }
  const body = h("div", { class: "pbody" });
  el.replaceChildren(h("div", { class: "phead" }, h("h2", {}, t("panel." + UI.panel)),
    h("button", { class: "ico-btn", "aria-label": t("common.close"), title: t("common.close"), onclick: () => narrow() ? closeSheet() : showPanel(null) }, icEl("x"))), body);
  ({ paths: pPaths, tuning: pTuning, setup: pSetup, controller: pController, robot: pRobot })[UI.panel](body);
  if (keep) body.scrollTop = keep;
  panelUpdate?.();
}
function needRobot(m) {
  if (on()) return false;
  m.append(h("div", { class: "empty" }, h("p", {}, t("panel.needrobot")),
    h("button", { class: "primary", onclick: () => showPanel("robot", true) }, t("tb.connect"))));
  return true;
}
const section = (title, ...kids) => h("section", { class: "sec" }, title ? h("h3", {}, title) : "", ...kids);

// ---- Paths
// Start badge: a circle with A or B, red or blue by where the path starts.
// Robot slots: the start comes from the slot's pose step (fetched once per slot
// version); slots saved by an older site have none and show "?".
function baseDot(start) {
  if (!start) return h("span", { class: "base-dot none", title: t("paths.base.none") }, "?");
  const b = startBase(start);
  return h("span", { class: "base-dot " + b.side, title: t("side." + b.side) + (b.letter ? " " + b.letter : "") }, b.letter);
}
const slotPose = new Map();   // "i|name|n" -> start or null
let slotPoseBusy = false;
async function loadSlotPoses() {
  if (slotPoseBusy || !on() || !S.slots) return;
  slotPoseBusy = true;
  let got = false;
  try {
    for (const u of S.slots.slots) {
      const k = `${u.i}|${u.name}|${u.n}`;
      if (slotPose.has(k)) continue;
      const s = await rj("/slot?i=" + u.i);
      slotPose.set(k, splitPose(decodeSteps(unhex(s.d)))[0]);
      got = true;
    }
  } catch (e) {} finally { slotPoseBusy = false; }
  if (got && UI.panel === "paths") renderPanel();
}
let stepsBox = null;
function pPaths(m) {
  const row = (p, extra) => h("div", { class: "li" + (p === draft ? " on" : ""), onclick: e => { if (!e.target.closest("button")) openPath(p); } },
    baseDot(p.plan?.start), h("span", { class: "nm" }, p.name), extra || "",
    h("button", { class: "ico-btn", title: t("paths.forget"), "aria-label": t("paths.forget"), onclick: () => deletePath(p) }, icEl("x")));
  // on the robot
  const robot = section(t("paths.slots"));
  if (on() && S.slots) {
    const used = S.slots.slots;
    robot.append(...used.map(u => h("div", { class: "li" + (draft.slot === u.i ? " on" : ""), onclick: e => { if (!e.target.closest("button")) openSlot(u.i); } },
      h("b", { class: "num" }, u.i + 1), slotPose.has(`${u.i}|${u.name}|${u.n}`) ? baseDot(slotPose.get(`${u.i}|${u.name}|${u.n}`)) : h("span", { class: "base-dot wait" }), h("span", { class: "nm" }, u.name),
      S.status?.sel === progOfSlot(u.i) ? h("span", { class: "tag run", title: t("tb.runs.head") }, icEl("play"), t("paths.runs")) : "",
      h("span", { class: "mut small" }, `${u.n} ${t("paths.steps")}`),
      h("button", { class: "ico-btn danger", title: t("paths.delete"), "aria-label": t("paths.delete"), onclick: () => clearSlot(u.i) }, icEl("trash")))),
      h("p", { class: "mut small" }, used.length ? t("paths.free", { n: S.slots.max - used.length, m: S.slots.max }) : t("paths.none")),
      h("p", { class: "mut small" }, t("paths.menu")));
    loadSlotPoses();
  } else robot.append(h("p", { class: "mut small" }, t("paths.connect")));
  const local = section(t("paths.local"), ...lib.map(p => row(p, [p === draft ? h("span", { class: "tag map" }, t("paths.onmap")) : "",
    p.slot != null ? h("span", { class: "tag" }, t("paths.inslot", { s: p.slot + 1 })) : ""])),
    h("div", { class: "row" }, h("button", { class: "ib", onclick: newPath }, icEl("plus"), t("m.newpath")), h("button", { class: "ib", onclick: openFile }, icEl("file"), t("m.openfile")),
      h("button", { class: "ib", onclick: loadExample, title: t("ex.tip") }, icEl("plus"), t("ex.load"))));
  stepsBox = h("div");
  m.append(robot, local, section(t("paths.steplist"), h("p", { class: "mut small" }, t("map.fromplan")), stepsBox));
  renderStepsList();
}
// until: the condition for the B column (dist: < mm, colour: its name, line / junction)
function untilB(s) {
  const c = UNTIL_CONDS[(s.flags >> 4) & 7] || "dist";
  return c === "dist" ? `< ${s.b} mm` : c === "color" ? t("map.col." + s.b) : t("map.cond." + c);
}
function renderStepsList() {
  if (!stepsBox?.isConnected) return;
  const flagTxt = s => [s.flags & 1 && t("flag.rev"), s.flags & 2 && t("flag.nowait"), s.flags & 4 && t("flag.flow")].filter(Boolean).join(", ");
  stepsBox.replaceChildren(h("div", { class: "steps-wrap" }, h("table", { class: "steps-t" },
    h("tr", {}, h("th", {}, "#"), h("th", {}, t("paths.col.op")), h("th", {}, "A"), h("th", {}, "B"), h("th", {}, t("paths.col.speed"))),
    draft.steps.map((s, k) => {
      const o = OPS[s.op], uses = { a: o !== "grab", b: ["move", "servo", "arc", "until", "follow"].includes(o), sp: ["move", "arc", "until", "follow"].includes(o) };
      const sc = o === "servo" ? SV.getCat()[s.a] : null;
      const A = sc ? sc.name || "RC" + (s.a + 1) : s.a;
      const B = sc ? (s.flags & 8 ? s.b + "°" : sc.pos[s.b]?.[0] || "#" + s.b) : o === "until" ? untilB(s) : o === "follow" ? (s.b ? `gain ${s.b / 10}` : "") : s.b;
      return h("tr", { title: flagTxt(s) }, h("td", {}, k + 1), h("td", {}, t("op2." + o), flagTxt(s) ? h("small", { class: "mut" }, " · " + flagTxt(s)) : ""),
        h("td", {}, uses.a ? A : ""), h("td", {}, uses.b ? B : ""), h("td", {}, uses.sp ? s.speed || "" : ""));
    }))));
}

// ---- settings rows (Tuning and Setup)
// Edits are sent a moment after the last change; Save sends any still waiting
// first, so the value typed just before pressing Save is never lost.
const pend = new Map();   // key -> { f, t }
function later(key, f, ms = 150) {
  clearTimeout(pend.get(key)?.t);
  const e = { f };
  e.t = setTimeout(() => { pend.delete(key); f(); }, ms);
  pend.set(key, e);
}
async function flushEdits() {
  const a = document.activeElement;
  if (a && $("panel").contains(a) && a.blur) a.blur();   // fires a typed number's change now
  const all = [...pend.values()];
  pend.clear();
  for (const e of all) { clearTimeout(e.t); await e.f(); }
}
function setParam(k, raw) {
  const p = pv(k); if (!p) return;
  p[1] = raw;
  if (k === "arc_k" || k === "drive_speed") syncMotion();
  if (S.status) S.status.psaved = false;
  updateToolbar();
  later("p:" + k, () => rx(`/set?k=${k}&v=${raw}`), 120);
}
const portPre = k => /mot/.test(k) ? "M" : "I2C";
const pname = k => t("prm." + k) !== "prm." + k ? t("prm." + k) : k;
function paramRow(k, opts = {}) {
  const p = pv(k); if (!p) return null;
  const [, v, lo, hi, dec, def] = p, info = PARAM_INFO[k] || {};
  const el = h("div", { class: "param" + (v !== def ? " changed" : "") });
  const hint = t("prm." + k + ".h") !== "prm." + k + ".h" ? t("prm." + k + ".h") : "";
  const apply = raw => {
    raw = Math.max(lo, Math.min(hi, Math.round(raw)));
    p[1] = raw;
    el.classList.toggle("changed", raw !== def);
    if (num) { num.value = fmt(raw, dec); rng.value = raw; }
    reset.hidden = raw === def;
    setParam(k, raw);
    opts.onChange?.(raw);
  };
  const reset = h("button", { class: "link small", hidden: v === def, title: t("prm.reset"), onclick: () => apply(def) }, t("prm.default", { v: info.kind === "sign" || info.kind === "rev" ? t("prm.normal") : k.startsWith("port_") ? portPre(k) + def : fmt(def, dec) + (info.unit ? " " + info.unit : "") }));
  let num = null, rng = null, ctl;
  if (info.kind === "sign" || info.kind === "rev") {
    // "Normal" is how the kit comes; "Reversed" flips it.
    const normal = def, rev = info.kind === "sign" ? -def : 1 - def;
    const c = h("select", { onchange: () => apply(+c.value) }, h("option", { value: normal, selected: v === normal }, t("prm.normal")), h("option", { value: rev, selected: v === rev }, t("prm.reversed")));
    ctl = h("div", { class: "pctl" }, c);
  } else if (lo === 0 && hi === 1 && !dec) {
    const c = h("input", { type: "checkbox", checked: !!v, onchange: () => apply(c.checked ? 1 : 0) });
    return h("label", { class: "param chkrow" }, c, h("span", {}, pname(k), hint ? h("small", { class: "hint" }, hint) : ""));
  } else if (k.startsWith("port_")) {
    const s = h("select", { onchange: () => apply(+s.value) }, [1, 2, 3, 4].map(i => h("option", { value: i, selected: v === i }, portPre(k) + i)));
    ctl = h("div", { class: "pctl" }, s);
  } else {
    num = h("input", { type: "text", inputmode: dec ? "decimal" : "numeric", class: "num", value: fmt(v, dec), "aria-label": pname(k) });
    rng = h("input", { type: "range", min: lo, max: hi, value: v, "aria-label": pname(k) });
    num.onchange = () => { const x = parseFloat(num.value.replace(",", ".")); if (isFinite(x)) apply(x * 10 ** dec); else num.value = fmt(p[1], dec); };
    rng.oninput = () => apply(+rng.value);
    ctl = h("div", { class: "pctl" }, num, info.unit ? h("span", { class: "unit" }, info.unit) : "");
  }
  el.append(h("div", { class: "ptop" }, h("label", { class: "pl" }, pname(k)), ctl),
    rng ? h("div", { class: "prow" }, rng) : "",
    hint || reset ? h("div", { class: "pfoot" }, hint ? h("small", { class: "hint" }, hint) : h("span"), reset) : "");
  return el;
}

// ---- Arc test (firmware test "arc"): the robot drives arcs at rising power and
// compares the gyro's turn with the wheels' to find where the tyres start to skid.
// Result in /status test: "g30=1.00 r30=212 g45=... ok_p=60 arc_k=60" (g = grip,
// r = radius really driven, ok_p = highest power that held, arc_k = ok_p scaled to R 100 mm).
function arcTest(title = t("arc.title")) {   // title null: no heading (inside Calibration)
  const out = h("div", { class: "small" });
  const sel = h("select", { "aria-label": t("arc.radius") }, [100, 150, 200, 300].map(r => h("option", { value: r, selected: r === 200 }, r + " mm")));
  let seq = null, running = false;
  const start = h("button", { class: "primary", onclick: async () => {
    seq = S.status?.test?.[0] ?? 0; running = true; start.disabled = true; stop.hidden = false;
    out.textContent = t("arc.running");
    const r = await rx(`/test?id=arc&a=${sel.value}&b=75`);
    if (r.code !== 200) { running = false; start.disabled = false; stop.hidden = true; out.textContent = r.body; }
  } }, t("arc.start"));
  const stop = h("button", { hidden: true, onclick: () => rx("/stop") }, t("arc.stop"));
  const prevU = panelUpdate;
  panelUpdate = () => {
    prevU?.();
    const tt = S.status?.test;
    if (!running || !tt || tt[1] !== "arc" || tt[0] === seq) return;
    running = false; start.disabled = false; stop.hidden = true; seq = tt[0];
    const raw = tt[2] || "";
    const v = Object.fromEntries(raw.split(/\s+/).map(x => x.split("=")).filter(x => x.length === 2).map(([a, b]) => [a, +b]));
    const pw = Object.keys(v).filter(k => /^g\d+$/.test(k)).map(k => +k.slice(1));
    const rows = pw.map(p => h("tr", {}, h("td", {}, p + " %"), h("td", {}, v["g" + p].toFixed(2)), h("td", {}, Math.round(v["r" + p]) + " mm"), h("td", {}, v["g" + p] > 0.9 ? "✓" : t("arc.skid"))));
    const table = rows.length ? h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, t("arc.power")), h("th", {}, t("arc.grip")), h("th", {}, t("arc.radius")), h("th", {}))), h("tbody", {}, rows)) : "";
    if (/^stopped/.test(raw)) out.replaceChildren(h("p", {}, t("arc.stopped")), table);
    else if (!(v.arc_k > 0)) out.replaceChildren(h("p", {}, t("arc.none")), table);
    else {
      const [, , lo, hi] = pv("arc_k"), k = Math.max(lo, Math.min(hi, Math.round(v.arc_k)));
      out.replaceChildren(table, h("p", {}, t("arc.result", { p: v.ok_p, k })), h("div", { class: "row" },
        h("button", { class: "primary", onclick: () => { setParam("arc_k", k); renderPanel(); toast(t("arc.used", { k })); } }, t("arc.use", { k })),
        h("small", { class: "mut" }, t("arc.save"))));
    }
  };
  return section(title, h("p", { class: "mut small" }, t("arc.lead")),
    h("div", { class: "row" }, h("label", { class: "small" }, t("arc.radius"), " ", sel), start, stop), out);
}

// ---- Calibration (Setup): the robot measures itself, one test at a time, in the
// order the values build on each other: wheel size (needs a tape) -> track width
// (spin: gyro vs wheels) -> arc grip -> stopping overrun -> turn check. Each step
// shows what it measured and offers the value with a Use button.
const kvs = raw => Object.fromEntries((raw || "").split(/\s+/).map(x => x.split("=")).filter(x => x.length === 2).map(([a, b]) => [a, +b]));
function calTest(id, o) {     // o: { title, lead, query(), before?(), after?(), extra?, result(v) -> elements }
  const out = h("div", { class: "small" });
  let seq = null, running = false;
  const done = () => { running = false; start.disabled = false; stop.hidden = true; o.after?.(); };
  const start = h("button", { class: "primary", onclick: async () => {
    seq = S.status?.test?.[0] ?? 0; running = true; start.disabled = true; stop.hidden = false;
    out.textContent = t("cal.running");
    await o.before?.();
    const r = await rx(`/test?id=${id}&${o.query()}`);
    if (r.code !== 200) { done(); out.textContent = r.body; }
  } }, t("cal.run"));
  const stop = h("button", { hidden: true, onclick: () => rx("/stop") }, t("arc.stop"));
  const prevU = panelUpdate;
  panelUpdate = () => {
    prevU?.();
    const tt = S.status?.test;
    if (!running || !tt || tt[1] !== id || tt[0] === seq) return;
    seq = tt[0]; done();
    const raw = tt[2] || "";
    if (/^stopped/.test(raw)) { out.replaceChildren(h("p", {}, t("arc.stopped"))); return; }
    out.replaceChildren(...o.result(kvs(raw)));
    if (o.mark) calDone(o.mark);
  };
  return h("div", { class: "cal" }, h("h4", {}, o.title), h("p", { class: "mut small" }, o.lead), ...(o.extra || []), h("div", { class: "row" }, start, stop), out);
}
// "Use 64.40 mm": a setup value is saved and the robot restarts (it is read at boot);
// a live one applies at once and is kept with Save.
function useValue(k, raw) {
  const p = pv(k); if (!p || !isFinite(raw)) return "";
  const [, v, lo, hi, dec] = p, unit = PARAM_INFO[k]?.unit ? " " + PARAM_INFO[k].unit : "";
  raw = Math.max(lo, Math.min(hi, Math.round(raw)));
  const setup = S.desc.params.find(d => d.k === k)?.kind === "setup";
  const txt = fmt(raw, dec) + unit;
  if (raw === v) return h("p", { class: "mut" }, t("cal.same", { v: txt }));
  return h("div", { class: "calnew" }, h("p", { class: "ba" }, pname(k) + ": ", h("s", {}, fmt(v, dec) + unit), " → ", h("b", {}, txt)),
    h("button", { class: "primary", onclick: async () => {
      if (setup) { p[1] = raw; await rx(`/set?k=${k}&v=${raw}`); await rx("/save"); await rx("/reboot"); toast(t("setup.restarting")); }
      else { setParam(k, raw); toast(t("cal.used", { k: pname(k), v: txt })); }
    } }, t(setup ? "cal.accept.r" : "cal.accept")),
    h("small", { class: "mut" }, t(setup ? "cal.restart" : "arc.save")));
}
// Which robots this browser has calibrated (by name), and which steps: the
// status bar nudges until wheel, track and stopping are done for the robot.
const CAL_NEED = ["wheel", "track", "stop"];
const robotName = () => S.link?.hello?.name || S.link?.name || "";
const calibrated = () => { const c = store.get("calibrated", {})?.[robotName()] || {}; return CAL_NEED.every(k => c[k]); };
function calDone(step) {
  const all = store.get("calibrated", {}) || {}, n = robotName();
  all[n] = { ...(all[n] || {}), [step]: Date.now() };
  store.set("calibrated", all);
  if (calibrated()) guide?.done("calibrate");
  renderStatus();
}
function openCalibration() {
  UI.setupStep = "measure"; store.set("setupStep", "measure");
  showPanel("setup", true);
  requestAnimationFrame(() => document.getElementById("cal")?.scrollIntoView({ behavior: "smooth", block: "start" }));
}
function calibration() {
  const mm = x => Math.round(x) + " mm";
  // 1. wheel size: drive 500 mm slowly, the user measures the real distance
  const real = h("input", { type: "text", inputmode: "numeric", class: "num", placeholder: "500", "aria-label": t("cal.wheel.real") });
  let lastEnc = 0;
  const wheelOut = h("div", { class: "small" });
  const wheelCalc = () => {
    const r = parseFloat(real.value.replace(",", "."));
    if (!(lastEnc > 0) || !(r > 100)) { wheelOut.replaceChildren(); return; }
    wheelOut.replaceChildren(useValue("cal_wheel", pget("cal_wheel") * r / lastEnc));
  };
  real.oninput = wheelCalc;
  const wheel = calTest("straight", { mark: "wheel", title: "1 · " + t("cal.wheel.t"), lead: t("cal.wheel.h"), query: () => "a=500&b=30",
    result: v => { lastEnc = v.enc_mm; real.value = ""; wheelOut.replaceChildren(); return [h("p", {}, t("cal.wheel.res", { e: mm(v.enc_mm) })),
      h("div", { class: "row" }, h("label", { class: "small" }, t("cal.wheel.real"), " ", real, " mm")), wheelOut]; } });
  // 2. track width: spin 3 turns, gyro angle vs wheel travel
  const track = calTest("spin", { mark: "track", title: "2 · " + t("cal.track.t"), lead: t("cal.track.h"), query: () => "a=3&b=40",
    result: v => v.track > 0 ? [h("p", {}, t("cal.track.res", { tr: mm(v.track), deg: Math.round(Math.abs(v.turned)) })), useValue("cal_track", v.track * 10)]
      : [h("p", {}, t("cal.none"))] });
  // 4. stopping overrun: 500 mm at power 50 with a hard stop (soft stop off for this run)
  let soft = null;
  const stopT = calTest("straight", { mark: "stop", title: "4 · " + t("cal.stop.t"), lead: t("cal.stop.h"), query: () => "a=500&b=50",
    before: async () => { soft = pget("soft_mm"); if (soft) await rx("/set?k=soft_mm&v=0"); },
    after: () => { if (soft) rx(`/set?k=soft_mm&v=${soft}`); soft = null; },
    result: v => { const over = v.enc_mm - 500; return [h("p", {}, t("cal.stop.res", { e: mm(v.enc_mm), o: (over > 0 ? "+" : "") + Math.round(over) })),
      useValue("stop_mm", Math.max(0, pget("stop_mm") + over))]; } });
  // 5. turn check: how far past 90 deg a turn ends at turn_speed
  const turn = calTest("turn", { title: "5 · " + t("cal.turn.t"), lead: t("cal.turn.h"), query: () => "a=90",
    result: v => { const past = -v.err, ts = pget("turn_speed");
      return [h("p", {}, t("cal.turn.res", { d: past.toFixed(1), s: v.time?.toFixed(2) ?? "?" })),
        Math.abs(past) > 2 && ts > 20 ? h("div", {}, h("p", { class: "mut" }, t("cal.turn.slow")), useValue("turn_speed", ts - 5)) : h("p", { class: "mut" }, t("cal.turn.ok"))]; } });
  const sec = section(t("cal.title"), h("p", { class: "mut small" }, t("cal.lead")), wheel, track,
    h("div", { class: "cal" }, h("h4", {}, "3 · " + t("arc.title")), arcTest(null)), stopT, turn);
  sec.id = "cal";
  return sec;
}

// ---- Tuning: live settings
function pTuning(m) {
  if (needRobot(m)) return;
  const have = new Set(S.desc.params.map(d => d.k));
  const used = new Set();
  for (const g of GROUPS.tuning) {
    const keys = g.keys.filter(k => have.has(k)); keys.forEach(k => used.add(k));
    if (!keys.length) continue;
    const rows = keys.map(k => paramRow(k));
    if (g.id === "sense" && S.servos) m.append(section(t("sv.title"), h("p", { class: "mut small" }, t("sv.insetup")),   // positions live in Setup > Servos
      h("button", { onclick: () => { UI.setupStep = "servos"; store.set("setupStep", "servos"); showPanel("setup", true); } }, t("sv.opensetup"))));
    if (g.id === "motion" && have.has("arc_k")) m.append(arcTest());
    if (g.advanced) m.append(h("details", { class: "sec adv" }, h("summary", {}, t("grp." + g.id)), h("p", { class: "mut small" }, t("grp." + g.id + ".h")), rows));
    else m.append(section(t("grp." + g.id), rows));
  }
  // anything a fork added that this site doesn't know yet
  const extra = S.desc.params.filter(d => d.kind === "live" && !used.has(d.k) && !d.k.startsWith("port_") && !GROUPS.controller.includes(d.k));
  if (extra.length) m.append(h("details", { class: "sec adv" }, h("summary", {}, t("grp.other")), extra.map(d => paramRow(d.k))));
}

// ---- Setup: five guided steps (Parts, Directions, Servos, Measure, Review).
// Each step has a badge (done / needs a look), the user can jump between them,
// and one save bar at the bottom says what isn't saved and what needs a restart.
// The parts list is data (SETUP_PARTS), so a firmware device list can feed it later.
const SETUP_STEPS = ["parts", "dirs", "servos", "measure", "review"];
const SETUP_PARTS = [
  { id: "lmotor", port: "port_mot_l", bus: "M", name: "part.lmotor" },
  { id: "rmotor", port: "port_mot_r", bus: "M", name: "part.rmotor" },
  { id: "pad", port: "port_mj5", bus: "I2C", name: "part.pad" },
  { id: "line", port: "port_line", has: "has_line", bus: "I2C", name: "part.line", ok: "line" },
  { id: "color", port: "port_color", has: "has_color", bus: "I2C", name: "part.color", ok: "color" },
  { id: "dist", port: "port_dist", has: "has_dist", bus: "I2C", name: "part.dist", ok: "laser" },
];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const partPort = d => d.has && !pget(d.has) ? 0 : pget(d.port);   // 0: not fitted
const partsHere = () => SETUP_PARTS.filter(d => pv(d.port));
// parts sharing one port: [[bus+port, [parts]]]
function clashes() {
  const by = {};
  for (const d of partsHere()) { const p = partPort(d); if (p) (by[d.bus + p] ||= []).push(d); }
  return Object.entries(by).filter(([, ds]) => ds.length > 1);
}
// What a part reads right now: [text, "ok" | "bad" | "wait" | ""]
function partReading(d) {
  const s = S.status;
  if (!s || s.busy) return ["", ""];
  if (!partPort(d)) return [t("part.notfitted"), ""];
  if (d.id === "lmotor") return [t("part.enc", { d: s.encL ?? 0 }), "ok"];
  if (d.id === "rmotor") return [t("part.enc", { d: s.encR ?? 0 }), "ok"];
  if (d.id === "pad") return s.pad ? [t("part.pad.ok"), "ok"] : [t("part.pad.none"), "bad"];
  if (!s.ok || !(d.ok in s.ok)) return [t("part.afterrestart"), "wait"];
  if (!s.ok[d.ok]) return [t("part.notfound"), "bad"];
  if (d.id === "line") return [t("part.line.ok"), "ok"];
  if (d.id === "color") return [s.color || "—", "ok"];
  if (d.id === "dist") return [s.dist >= 9000 ? t("part.dist.far") : s.dist + " mm", "ok"];
  return ["OK", "ok"];
}
const robotFlags = k => store.get(k, {})?.[robotName()];
function setRobotFlag(k, v) { const all = store.get(k, {}) || {}; all[robotName()] = v; store.set(k, all); }
function stepState(id) {
  if (id === "parts") return clashes().length || partsHere().some(d => partReading(d)[1] === "bad") ? "warn" : "done";
  if (id === "dirs") return robotFlags("dirsOk") ? "done" : "";
  if (id === "servos") return S.servos && brokenRefs().length ? "warn" : SV.used().length ? "done" : "";
  if (id === "measure") return calibrated() ? "done" : "";
  return unsaved() || S.status?.restart ? "warn" : "done";
}
function goStep(id) { UI.setupStep = id; store.set("setupStep", id); lastPanel = null; renderPanel(); }

function pSetup(m) {
  if (needRobot(m)) return;
  if (!SETUP_STEPS.includes(UI.setupStep)) UI.setupStep = "parts";
  const nav = h("nav", { class: "steps", "aria-label": t("setup.steps") });
  const body = h("div", { class: "stepbody" });
  const bar = h("div", { class: "savebar" });
  m.append(nav, body, bar);
  let navSig = "";
  const drawNav = () => {
    const sig = SETUP_STEPS.map(stepState).join() + UI.setupStep;
    if (sig === navSig) return;
    navSig = sig;
    nav.replaceChildren(...SETUP_STEPS.map((id, k) => {
      const st = stepState(id), on = UI.setupStep === id;
      return h("button", { class: "st" + (on ? " on" : "") + (st ? " " + st : ""), "aria-current": on ? "step" : null, title: st ? t("setup.state." + st) : null, onclick: () => goStep(id) },
        h("b", {}, st === "done" ? "✓" : st === "warn" ? "!" : String(k + 1)), h("span", {}, t("setup.step." + id)));
    }));
  };
  ({ parts: stepParts, dirs: stepDirs, servos: stepServos, measure: stepMeasure, review: stepReview })[UI.setupStep](body);
  const k = SETUP_STEPS.indexOf(UI.setupStep);
  if (k < SETUP_STEPS.length - 1) body.append(h("div", { class: "row stepnext" },
    h("button", { class: "primary", onclick: () => goStep(SETUP_STEPS[k + 1]) }, t("setup.next", { s: t("setup.step." + SETUP_STEPS[k + 1]) }), icEl("fwd"))));
  const review = UI.setupStep === "review";   // Review has its own save buttons
  bar.hidden = review;
  drawNav(); if (!review) saveBar(bar);
  const prevU = panelUpdate;
  panelUpdate = () => { prevU?.(); drawNav(); if (!review) saveBar(bar); };
}

// The one save bar: what isn't saved, what needs a restart.
let barSig = "";
function saveBar(bar) {
  const un = !!unsaved(), rs = !!S.status?.restart, sig = `${un}${rs}`;
  if (sig === barSig && bar.isConnected && bar.dataset.drawn) return;
  bar.dataset.drawn = 1;
  barSig = sig;
  bar.hidden = !un && !rs;
  if (bar.hidden) { bar.replaceChildren(); return; }
  bar.replaceChildren(h("div", { class: "sbtxt" }, h("b", {}, t(un ? "save.unsaved" : "save.saved.restart")), rs ? h("small", {}, t("save.restart.h")) : ""),
    h("div", { class: "row" },
      un ? h("button", { class: rs ? "" : "primary", onclick: saveToRobot }, t("save.save")) : "",
      rs ? h("button", { class: "primary", onclick: saveAndRestart }, t(un ? "save.restart" : "save.restartonly")) : ""));
}
async function saveAndRestart() {
  await flushEdits();
  const r = await rx("/save");
  if (r.code !== 200) { toast(r.body, true); return; }
  if (S.status) S.status.psaved = true;
  await rx("/reboot");
  toast(t("setup.restarting"));
}

// 1. Parts: the board, then each part with its port and what it reads now.
function stepParts(m) {
  m.append(h("p", { class: "lead small" }, t("parts.lead")));
  const board = h("div");
  const rows = h("div", { class: "parts" });
  const warn = h("div");
  const live = [];
  const draw = () => {
    board.replaceChildren(boardSvg(portsFromParams(pget)));
    board.querySelectorAll(".bport").forEach(g => g.addEventListener("click", () => {   // a port on the board: its part's row
      const row = rows.querySelector(`[data-port="${g.dataset.port}"]`);
      if (row) { row.scrollIntoView({ block: "nearest", behavior: "smooth" }); row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 900); row.querySelector("select")?.focus(); }
    }));
    const cl = clashes(), bad = new Set(cl.flatMap(([, ds]) => ds.map(d => d.id)));
    warn.replaceChildren(...cl.map(([port, ds]) => {
      const busy = new Set(partsHere().filter(d => d.bus === ds[0].bus).map(partPort));
      const free = [1, 2, 3, 4].filter(n => !busy.has(n)).map(n => ds[0].bus + n);
      return h("p", { class: "msg bad small" }, cap(t("parts.clash", { a: ds.map(d => t(d.name)).join(" + "), p: port })) + (free.length ? " " + t("parts.free", { p: free.join(", ") }) : ""));
    }));
    live.length = 0;
    rows.replaceChildren(...partsHere().map(d => {
      const p = partPort(d);
      const sel = h("select", { "aria-label": t(d.name), onchange: () => {
        const v = +sel.value;
        if (d.has) setParam(d.has, v ? 1 : 0);
        if (v) setParam(d.port, v);
        draw();
      } }, d.has ? h("option", { value: 0, selected: !p }, t("part.notfitted")) : "",
        [1, 2, 3, 4].map(n => h("option", { value: n, selected: p === n }, d.bus + n)));
      const rd = h("span", { class: "rd" });
      live.push([d, rd]);
      return h("label", { class: "part" + (bad.has(d.id) ? " clash" : ""), "data-port": p ? d.bus + p : null },
        h("span", { class: "pn" }, cap(t(d.name))), rd, sel);
    }));
    paint();
  };
  const paint = () => live.forEach(([d, el]) => { const [txt, cls] = partReading(d); el.textContent = txt; el.className = "rd " + cls; });
  m.append(section(t("parts.board"), board, h("p", { class: "mut small" }, t("parts.board.h"))), section(t("parts.list"), warn, rows,
    h("p", { class: "mut small" }, t("parts.restart"))));
  const known = new Set([...GROUPS.ports, ...GROUPS.sensors, ...GROUPS.dirs, ...GROUPS.size]);
  const extra = S.desc.params.filter(d => d.kind === "setup" && !known.has(d.k));
  if (extra.length) m.append(h("details", { class: "sec adv" }, h("summary", {}, t("grp.other")), extra.map(d => paramRow(d.k))));
  draw();
  const prevU = panelUpdate;
  panelUpdate = () => { prevU?.(); paint(); };
}

// 2. Directions: one wheel test with a one-click fix for each wheel, then the gyro.
function stepDirs(m) {
  const have = new Set(S.desc.params.map(d => d.k));
  const res = h("div", { class: "small dirres" });
  let seq = S.status?.test?.[0];
  const flip = k => { const p = pv(k); if (!p) return; const [, v, , , , def] = p; setParam(k, PARAM_INFO[k]?.kind === "sign" ? -v : 1 - v); renderPanel(); toast(t("dirs.flipped", { k: pname(k) })); };
  const pulse = h("button", { class: "primary", onclick: async () => {
    guide?.done("spin"); seq = S.status?.test?.[0]; res.replaceChildren(h("p", {}, t("setup.pulse.run")));
    const r = await rx("/test?id=pulse&a=25"); if (r.code !== 200) res.textContent = r.body;
  } }, t("setup.pulse"));
  const wheel = (own, other, side) => {
    const w = t(side === "l" ? "setup.left" : "setup.right"), L = side.toUpperCase();
    if (Math.abs(other) > Math.abs(own)) return h("div", { class: "dirw bad" }, h("p", {}, t("setup.pulse.swap", { w })),
      h("button", { onclick: () => { const a = pget("port_mot_l"), b = pget("port_mot_r"); setParam("port_mot_l", b); setParam("port_mot_r", a); renderPanel(); toast(t("dirs.swapped")); } }, t("dirs.swap")));
    if (Math.abs(own) < 20) return h("div", { class: "dirw bad" }, h("p", {}, t("setup.pulse.none", { w })),
      h("button", { onclick: () => goStep("parts") }, t("dirs.toparts")));
    if (own > 0) return h("div", { class: "dirw ok" }, h("p", {}, "✓ " + t("setup.pulse.ok", { w, d: own })));
    return h("div", { class: "dirw bad" }, h("p", {}, t("dirs.neg", { w })),
      h("div", { class: "row" }, h("button", { onclick: () => flip("cal_enc_" + side) }, t("dirs.wasfwd")), h("button", { onclick: () => flip("cal_mot_" + side) }, t("dirs.wasback"))));
  };
  m.append(section(t("dirs.wheels"),
    h("ol", { class: "small howto" }, h("li", {}, t("dirs.h1")), h("li", {}, t("dirs.h2")), h("li", {}, t("dirs.h3"))),
    h("div", { class: "row" }, pulse), res));
  // gyro: turn it by hand, the heading should go up turning left
  const yaw = h("b", { class: "yaw" }, "—");
  m.append(section(t("dirs.gyro"), h("p", { class: "small" }, t("dirs.gyro.h")),
    h("div", { class: "row" }, h("span", { class: "small" }, t("dirs.heading")), yaw, have.has("cal_imu") ? h("button", { onclick: () => flip("cal_imu") }, t("dirs.gyro.flip")) : "")));
  m.append(h("details", { class: "sec adv" }, h("summary", {}, t("dirs.all")), GROUPS.dirs.filter(k => have.has(k)).map(k => paramRow(k))));
  const prevU = panelUpdate;
  panelUpdate = () => {
    prevU?.();
    if (S.status && !S.status.busy) yaw.textContent = Math.round(S.status.yaw ?? 0) + "°";
    const tt = S.status?.test;
    if (!tt || tt[1] !== "pulse" || tt[0] === seq || !tt[2]) return;
    seq = tt[0];
    const v = kvs(tt[2]);
    const good = v.L_l > 20 && v.R_r > 20 && Math.abs(v.L_r) < Math.abs(v.L_l) && Math.abs(v.R_l) < Math.abs(v.R_r);
    if (good) setRobotFlag("dirsOk", Date.now());
    res.replaceChildren(wheel(v.L_l, v.L_r, "l"), wheel(v.R_r, v.R_l, "r"), h("p", { class: "mut" }, t(good ? "dirs.good" : "dirs.after")));
  };
}

// 4. Measure: the calibration stepper, and the sizes by hand.
function stepMeasure(m) {
  const have = new Set(S.desc.params.map(d => d.k));
  if (["cal_wheel", "cal_track", "stop_mm"].every(k => have.has(k))) m.append(calibration());
  m.append(h("details", { class: "sec adv" }, h("summary", {}, t("measure.byhand")), GROUPS.size.filter(k => have.has(k)).map(k => paramRow(k))));
}

// 5. Review: every step's state, and save.
function stepReview(m) {
  const line = (id, txt) => { const st = stepState(id);
    return h("div", { class: "rv " + (st || "todo") }, h("b", {}, st === "done" ? "✓" : st === "warn" ? "!" : "○"),
      h("span", {}, h("span", {}, t("setup.step." + id)), h("small", { class: "mut" }, txt)), h("button", { class: "link small", onclick: () => goStep(id) }, t("review.open"))); };
  const cl = clashes();
  const partsTxt = cl.length ? t("review.parts.clash") : partsHere().some(d => partReading(d)[1] === "bad") ? t("review.parts.missing") : t("review.parts.ok");
  const br = S.servos ? brokenRefs() : [];
  m.append(section(t("review.title"),
    line("parts", partsTxt),
    line("dirs", robotFlags("dirsOk") ? t("review.dirs.ok") : t("review.dirs.todo")),
    line("servos", br.length ? t("review.servos.broken", { n: br.length }) : t("review.servos.ok", { n: SV.used().length })),
    line("measure", calibrated() ? t("review.measure.ok") : t("review.measure.todo"))));
  m.append(section(t("review.save"),
    h("p", { class: "small" }, unsaved() ? t("save.unsaved") : t("review.allsaved")),
    S.status?.restart ? h("p", { class: "small" }, t("save.restart.h")) : "",
    h("p", { class: "mut small" }, t("review.live")),
    h("div", { class: "row" }, h("button", { onclick: saveToRobot, disabled: !unsaved() }, t("save.save")),
      h("button", { class: "primary", onclick: saveAndRestart }, t("save.restart")))));
}

// ---- servos (firmware servos.h): Setup > Servos is the one place to edit them.
// Edits go to the robot at once (/servocfg, /pos, /grabcfg) and into S.servos,
// so the next /status sver bump finds nothing new and the panel isn't redrawn.
const svName = s => S.servos.servos[s].name || "RC" + (s + 1);
const svDirty = () => { SV.setCat(S.servos.servos); if (S.servos.grab) SV.setGrab(S.servos.grab); if (S.status) S.status.psaved = false; updateToolbar(); };
async function svReq(url, after) {
  const r = await rx(url);
  if (r.code === 200) { svDirty(); after?.(); return true; }
  toast(r.body, true);
  await loadServos(); renderPanel();
  return false;
}
const cleanName = v => v.toUpperCase().replace(/[^A-Z0-9_]/g, "").slice(0, 8);
// angle slider + number
function angleCtl(v, lo, hi, onSet) {
  const num = h("input", { type: "text", inputmode: "numeric", class: "num", value: v, "aria-label": "°" });
  const rng = h("input", { type: "range", min: lo, max: hi, value: v, "aria-label": "°" });
  const set = x => { x = Math.max(lo, Math.min(hi, Math.round(x))); num.value = x; rng.value = x; onSet(x); };
  rng.oninput = () => set(+rng.value);
  num.onchange = () => { const x = parseFloat(num.value); if (isFinite(x)) set(x); else num.value = rng.value; };
  return { num, rng, set };
}

// Robot path slots, decoded, for "used by" (fetched when Servos opens).
const slotSteps = new Map();   // "i|name|n" -> steps
let slotStepsBusy = false;
async function loadSlotSteps() {
  if (slotStepsBusy || !on() || !S.slots) return;
  slotStepsBusy = true;
  let got = false;
  try {
    for (const u of S.slots.slots) {
      const k = `${u.i}|${u.name}|${u.n}`;
      if (slotSteps.has(k)) continue;
      slotSteps.set(k, decodeSteps(unhex((await rj("/slot?i=" + u.i)).d)));
      got = true;
    }
  } catch (e) {} finally { slotStepsBusy = false; }
  if (got && UI.panel === "setup" && UI.setupStep === "servos" && !panelBusy()) renderPanel();
}
const SERVO_OP = 1, MACRO_SERVO = 1;
const btnName = b => (S.desc.binds?.buttons?.[b] || "#" + b).toUpperCase();
// Everything that uses position p of servo s: [{ label, apply(np) }], np = the
// position to use instead (-1: clear / leave it).
function posUses(s, p) {
  const out = [], g = S.servos?.grab;
  if (g) {
    const gf = (f, lab) => out.push({ label: lab, kind: "grab", apply: np => rx(`/grabcfg?${f}=${np}`) });
    if (g.gs === s && g.close === p) gf("close", t("use.grab.close"));
    if (g.gs === s && g.open === p) gf("open", t("use.grab.open"));
    if (g.as === s && g.dip === p) { gf("dip", t("use.grab.dip")); out[out.length - 1].clear = true; }   // dip is optional: no dip by default
    if (g.as === s && g.down === p) gf("down", t("use.grab.down"));
  }
  const c = S.servos.servos[s];
  if (c.boot === p) out.push({ label: t("use.boot"), kind: "boot", apply: np => rx(`/servocfg?s=${s}&boot=${np >= 0 ? np : Math.max(0, c.pos.findIndex((q, k) => q[0] && k !== p))}`) });
  const acts = S.desc.binds?.actions || [];
  (S.binds?.map || []).forEach(([a, bs, bp, bq], b) => {
    const n = acts[a], bind = (pp, qq, aa = a) => rx(`/bind?b=${b}&a=${aa}&s=${bs}&p=${pp}&q=${qq}`);
    if (bs !== s) return;
    if (n === "servo_go" && bp === p) out.push({ label: t("use.btn", { b: btnName(b) }), kind: "bind", apply: np => np >= 0 ? bind(np, bq) : bind(0, 0, 0) });
    if (n === "servo_toggle" && (bp === p || bq === p)) out.push({ label: t("use.btn", { b: btnName(b) }), kind: "bind",
      apply: np => np >= 0 ? bind(bp === p ? np : bp, bq === p ? np : bq) : bind(0, 0, 0) });
    if (n === "servo_btn" && (bq >> 2 & 3) === 2 && bp === p) out.push({ label: t("use.btn", { b: btnName(b) }), kind: "bind",
      apply: np => np >= 0 ? bind(np, bq) : bind(0, bq & ~12) });
  });
  (S.binds?.macros || []).forEach((hex, i) => {
    const st = SV.macroSteps(hex || "");
    if (!st.some(x => x.op === MACRO_SERVO && x.lo === s && x.hi === p)) return;
    out.push({ label: t("use.macro", { m: S.binds.names?.[i] || t("act.macro" + (i + 1)) }), kind: "macro", apply: np => {
      const d = st.filter(x => np >= 0 || !(x.op === MACRO_SERVO && x.lo === s && x.hi === p))
        .map(x => x.op === MACRO_SERVO && x.lo === s && x.hi === p ? { ...x, hi: np } : x)
        .map(x => [x.op, x.lo, x.hi].map(v => v.toString(16).padStart(2, "0")).join("")).join("");
      return rx(`/macro?i=${i}&d=${d}`);
    } });
  });
  for (const u of S.slots?.slots || []) {
    const steps = slotSteps.get(`${u.i}|${u.name}|${u.n}`);
    if (!steps?.some(x => x.op === SERVO_OP && !(x.flags & 8) && x.a === s && x.b === p)) continue;
    out.push({ label: t("use.slot", { n: u.i + 1, p: u.name }), kind: "slot", apply: np => np < 0 ? null
      : sendSlot(u.i, encodeSteps(steps.map(x => x.op === SERVO_OP && !(x.flags & 8) && x.a === s && x.b === p ? { ...x, b: np } : x)), u.name) });
  }
  return out;
}
// Things pointing at a position or servo that isn't there any more.
function brokenRefs() {
  const out = [], cat = S.servos?.servos || [], g = S.servos?.grab;
  const okP = (s, p) => s >= 0 && cat[s]?.name && cat[s].pos[p]?.[0];
  if (g) {
    if (g.gs >= 0 && !cat[g.gs]?.name) out.push(t("use.grab.close"));
    for (const [f, sv, lab] of [["close", g.gs, "use.grab.close"], ["open", g.gs, "use.grab.open"], ["dip", g.as, "use.grab.dip"], ["down", g.as, "use.grab.down"]])
      if (g[f] >= 0 && !okP(sv, g[f])) out.push(t(lab));
  }
  const acts = S.desc.binds?.actions || [];
  (S.binds?.map || []).forEach(([a, s, p, q], b) => {
    const n = acts[a];
    if ((n === "servo_go" && !okP(s, p)) || (n === "servo_toggle" && (!okP(s, p) || !okP(s, q))) || (n === "servo_btn" && (!cat[s]?.name || ((q >> 2 & 3) === 2 && !okP(s, p)))))
      out.push(t("use.btn", { b: btnName(b) }));
  });
  return out;
}
// Paths in this browser keep servo and position names: follow a rename.
function renameInLib(sv, from, to, isServo) {
  let hit = false;
  const visit = o => {
    if (Array.isArray(o)) o.forEach(visit);
    else if (o && typeof o === "object") {
      if (typeof o.sv === "string") {
        if (isServo && o.sv === from) { o.sv = to; hit = true; }
        else if (!isServo && o.sv === sv && o.pos === from) { o.pos = to; hit = true; }
      }
      Object.values(o).forEach(visit);
    }
  };
  lib.forEach(p => visit(p.plan));
  if (!hit) return;
  lib.forEach(p => { try { p.steps = stepsOf(p.plan); } catch (e) {} });
  keepLib(); buildMap();
}

// The dial: the servo's range, its positions, where it is now.
function servoDial(c, s) {
  const R = 64, cx = 80, cy = 76, P = a => { const r = (180 - a) * Math.PI / 180; return [cx + R * Math.cos(r), cy - R * Math.sin(r)]; };
  const arc = (a0, a1) => { const [x0, y0] = P(a0), [x1, y1] = P(a1); return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${R} ${R} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
  const o = [`<svg viewBox="0 0 160 92" class="dial" role="img" aria-label="${t("sv.dial")}">`, `<path class="dtrack" d="${arc(0, 180)}"/>`];
  if (c.hi > c.lo) o.push(`<path class="drange" d="${arc(c.lo, c.hi)}"/>`);
  c.pos.forEach(([n, a]) => { if (!n) return; const [x, y] = P(a), [lx, ly] = [cx + (R + 12) * Math.cos((180 - a) * Math.PI / 180), cy - (R + 12) * Math.sin((180 - a) * Math.PI / 180)];
    o.push(`<circle class="dpos" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3"/><text class="dlab" x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="${a < 70 ? "start" : a > 110 ? "end" : "middle"}">${n}</text>`); });
  o.push(`<line class="dneedle" x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - R + 8}"/><circle class="dhub" cx="${cx}" cy="${cy}" r="5"/></svg>`);
  const el = h("div", { class: "dialbox", html: o.join("") });
  const needle = el.querySelector(".dneedle");
  el.update = a => needle.setAttribute("transform", `rotate(${a - 90} ${cx} ${cy})`);
  el.update(S.status?.servos?.[s]?.[1] ?? 90);
  return el;
}

// 3. Servos: one card per port; the open one shows its settings and positions.
function stepServos(m) {
  if (!S.servos) { m.append(h("p", { class: "msg" }, t("sv.old"))); return; }
  loadSlotSteps();
  m.append(h("p", { class: "lead small" }, t("sv.lead2")));
  const cat = S.servos.servos;
  const dials = [], rows = [];
  if (UI.svOpen != null && !cat[UI.svOpen]?.name) UI.svOpen = null;
  cat.forEach((c, s) => {
    const open = UI.svOpen === s;
    if (!c.name) {
      m.append(h("div", { class: "svcard none" }, h("b", { class: "rc" }, "RC" + (s + 1)), h("span", { class: "grow mut small" }, t("sv.unused")),
        h("button", { onclick: () => { let n = s + 1, nm; do nm = "SERVO" + n++; while (cat.some(x => x.name === nm));
          svReq(`/servocfg?s=${s}&name=${nm}`, async () => { await loadServos(); UI.svOpen = s; renderPanel(); }); } }, "+ " + t("sv.add"))));
      return;
    }
    const at = S.status?.servos?.[s], atName = at && at[0] >= 0 ? c.pos[at[0]]?.[0] : null;
    const n = c.pos.filter(q => q[0]).length;
    const head = h("div", { class: "svhead2" }, h("b", { class: "rc" }, "RC" + (s + 1)),
      h("span", { class: "grow" }, h("span", { class: "svn" }, c.name), h("small", { class: "mut" }, t("sv.summary", { n, at: atName ? `${atName} ${at[1]}°` : (at?.[1] ?? "?") + "°" }))),
      h("button", { "aria-expanded": open, onclick: () => { UI.svOpen = open ? null : s; renderPanel(); } }, t(open ? "sv.close" : "sv.edit")));
    const card = h("div", { class: "svcard" + (open ? " open" : "") }, head);
    if (open) card.append(...servoEditor(c, s, dials, rows));
    m.append(card);
  });
  m.append(grabEditor());
  const prevU = panelUpdate;
  panelUpdate = () => {
    prevU?.();
    dials.forEach(([s, d]) => { const a = S.status?.servos?.[s]?.[1]; if (a != null) d.update(a); });
    rows.forEach(([s, p, el]) => el.classList.toggle("at", S.status?.servos?.[s]?.[0] === p));
  };
}
function servoEditor(c, s, dials, rows) {
  const cfg = (q, after) => svReq(`/servocfg?s=${s}&${q}`, after);
  const out = [];
  // name (rename follows into this browser's paths)
  const nm = h("input", { type: "text", class: "svname", value: c.name, maxlength: 8, spellcheck: false, autocapitalize: "characters", "aria-label": t("sv.name") });
  nm.oninput = () => { const v = cleanName(nm.value); if (v !== nm.value) nm.value = v; };
  nm.onchange = () => { const v = cleanName(nm.value), old = c.name; if (!v || v === old) { nm.value = old; return; }
    cfg("name=" + v, () => { c.name = v; renameInLib(null, old, v, true); renderPanel(); }); };
  const num = (v, lo, hi, key, after) => {
    const e = h("input", { type: "text", inputmode: "numeric", class: "num", value: v, "aria-label": t("sv." + key) });
    e.onchange = () => { const x = Math.max(lo, Math.min(hi, parseInt(e.value) || 0)); e.value = x; cfg(key + "=" + x, () => { c[key] = x; after?.(); }); };
    return e;
  };
  const boot = h("select", { "aria-label": t("sv.boot"), onchange: () => cfg("boot=" + boot.value, () => { c.boot = +boot.value; }) },
    c.pos.map(([n], k) => n ? h("option", { value: k, selected: c.boot === k }, n) : null));
  const field = (lab, ...el) => h("label", { class: "svf" }, h("span", { class: "mut small" }, lab), h("span", { class: "row" }, ...el));
  // limits change the sliders' range: redraw (the limits bug)
  const relimit = () => renderPanel();
  out.push(h("div", { class: "svgrid" },
    field(t("sv.name"), nm),
    field(t("sv.boot"), boot),
    field(t("sv.range"), num(c.lo, 0, 180, "lo", relimit), "–", num(c.hi, 0, 180, "hi", relimit), "°"),
    field(t("sv.ms2"), num(c.ms, 0, 3000, "ms"), "ms"),
    c.hs != null ? field(t("sv.hs"), num(c.hs, 1, 255, "hs"), "°/s") : ""));
  // dial + try an angle
  const dial = servoDial(c, s);
  dials.push([s, dial]);
  const tryA = angleCtl(S.status?.servos?.[s]?.[1] ?? 90, c.lo, c.hi, a => later("try" + s, () => rx(`/servo?s=${s}&a=${a}`)));
  const free = c.pos.findIndex(q => !q[0]);
  out.push(h("div", { class: "svtry" }, dial, h("div", { class: "grow" },
    h("p", { class: "mut small" }, t("sv.dial.h", { lo: c.lo, hi: c.hi })),
    h("div", { class: "row" }, h("span", { class: "small" }, t("sv.try")), tryA.num, "°"), h("div", { class: "prow" }, tryA.rng),
    free >= 0 ? h("button", { class: "small", onclick: () => addPos(c, s, [nextPosName(c)], +tryA.rng.value) }, t("sv.saveas")) : "")));
  // positions, by angle
  const list = h("div", { class: "svpos" });
  c.pos.map((q, p) => [q, p]).filter(([q]) => q[0]).sort((x, y) => x[0][1] - y[0][1]).forEach(([[name, ang], p]) => {
    const go = async () => { const r = await rx(`/servo?s=${s}&p=${p}`); if (r.code !== 200) toast(r.body, true); };
    const A = angleCtl(ang, c.lo, c.hi, a => { c.pos[p][1] = a; svDirty(); later(`pos${s}.${p}`, async () => { await rx(`/pos?s=${s}&p=${p}&a=${a}`); go(); }); });
    const pn = h("input", { type: "text", class: "svname", value: name, maxlength: 8, spellcheck: false, autocapitalize: "characters", "aria-label": t("sv.posname") });
    pn.oninput = () => { const v = cleanName(pn.value); if (v !== pn.value) pn.value = v; };
    pn.onchange = () => { const v = cleanName(pn.value), old = c.pos[p][0];
      if (!v || v === old) { pn.value = old; return; }
      svReq(`/pos?s=${s}&p=${p}&name=${v}`, () => { c.pos[p][0] = v; renameInLib(c.name, old, v, false); renderPanel(); }); };
    const uses = posUses(s, p);
    const step = c.sm != null ? h("label", { class: "chk small", title: t("sv.sm.tip") }, h("input", { type: "checkbox", checked: !!(c.sm & (1 << p)), onchange: e => {
      const v = e.target.checked ? c.sm | (1 << p) : c.sm & ~(1 << p); cfg("sm=" + v, () => { c.sm = v; }); } }), t("sv.instep")) : "";
    const row = h("div", { class: "param svp" },
      h("div", { class: "ptop" }, pn, h("div", { class: "pctl" }, A.num, h("span", { class: "unit" }, "°"),
        h("button", { class: "small", title: t("sv.go.tip"), onclick: go }, t("sv.go")),
        h("button", { class: "ico-btn", title: t("sv.pos.delete"), "aria-label": t("sv.pos.delete") + " " + name, onclick: () => deletePos(c, s, p) }, icEl("x")))),
      h("div", { class: "prow" }, A.rng),
      h("div", { class: "uses" }, h("span", { class: "mut small" }, t("sv.usedby")), uses.length ? uses.map(u => h("span", { class: "chip" }, u.label)) : h("span", { class: "mut small" }, t("sv.unusedpos")), step));
    rows.push([s, p, row]);
    list.append(row);
  });
  out.push(h("div", { class: "svposh row" }, h("b", { class: "small" }, t("sv.positions2", { n: c.pos.filter(q => q[0]).length, m: c.pos.length })),
    SV.factory()[s]?.name ? h("button", { class: "link small", onclick: () => resetKit(c, s) }, t("sv.kit")) : ""), list);
  if (free >= 0) out.push(h("button", { class: "wide dashed", onclick: () => addPos(c, s, [nextPosName(c)]) }, "+ " + t("sv.pos.add2")));
  out.push(h("div", { class: "row" }, h("button", { class: "link small danger", onclick: () => stopServo(c, s) }, t("sv.stop"))));
  return out;
}
const nextPosName = c => { let n = 1; while (c.pos.some(q => q[0] === "POS" + n)) n++; return "POS" + n; };
async function addPos(c, s, names, angle) {
  for (const n of names) {
    const free = c.pos.findIndex(q => !q[0]);
    if (free < 0) break;
    const a = Math.max(c.lo, Math.min(c.hi, angle ?? S.status?.servos?.[s]?.[1] ?? 90));
    if (!await svReq(`/pos?s=${s}&p=${free}&name=${n}&a=${a}`, () => { c.pos[free] = [n, a]; })) return;
  }
  renderPanel();
}
// The kit's positions for this port, back in their slots (others cleared).
async function resetKit(c, s) {
  const kit = SV.factory()[s];
  if (!confirm(t("sv.kit.ask", { n: c.name, p: kit.pos.filter(q => q[0]).map(q => q[0]).join(", ") }))) return;
  for (let p = 0; p < kit.pos.length; p++) {
    const [n, a] = kit.pos[p];
    if (n) { if (c.pos.some((q, k) => k !== p && q[0] === n)) await rx(`/pos?s=${s}&p=${c.pos.findIndex(q => q[0] === n)}&name=`); await rx(`/pos?s=${s}&p=${p}&name=${n}&a=${a}`); }
    else if (c.pos[p][0]) await rx(`/pos?s=${s}&p=${p}&name=`);
  }
  await loadServos(); svDirty(); renderPanel();
}
// Delete a position: first say what uses it and let each use move elsewhere.
function deletePos(c, s, p) {
  const name = c.pos[p][0], uses = posUses(s, p);
  const others = c.pos.map((q, k) => [q[0], k]).filter(([n, k]) => n && k !== p);
  const finish = async picks => {
    for (const [u, np] of picks) await u.apply(np);
    if (!await svReq(`/pos?s=${s}&p=${p}&name=`)) return;
    c.pos[p] = ["", 0];
    if (picks.length) { S.binds = await rj("/binds"); SV.setMacros(S.binds); S.slots = await rj("/slots"); slotSteps.clear(); await loadServos(); }
    $("dlg").close?.(); renderPanel();
  };
  if (!uses.length) { if (confirm(t("sv.pos.del0", { n: name }))) finish([]); return; }
  const sels = uses.map(u => h("select", {}, others.map(([n, k]) => h("option", { value: k }, t("sv.del.use", { p: n }))),
    h("option", { value: -1, selected: !others.length || u.clear }, t(u.kind === "slot" ? "sv.del.leave" : u.kind === "boot" ? "sv.del.first" : "sv.del.clear"))));
  dialog(t("sv.del.title", { n: name, s: c.name }), h("p", {}, t("sv.del.lead")),
    h("div", { class: "deluses" }, uses.map((u, k) => h("label", { class: "row" }, h("span", { class: "grow" }, u.label), sels[k]))),
    h("div", { class: "row" }, h("button", { onclick: () => $("dlg").close() }, t("common.cancel")),
      h("button", { class: "primary danger", onclick: () => finish(uses.map((u, k) => [u, +sels[k].value])) }, t("sv.del.go", { n: uses.length }))));
}
// Stop using a servo (clear its name): Grab and buttons that use it are listed first.
function stopServo(c, s) {
  const uses = c.pos.flatMap((q, p) => q[0] ? posUses(s, p).map(u => u.label) : []);
  if (!confirm(t("sv.stop.ask", { n: c.name }) + (uses.length ? "\n\n" + t("sv.stop.uses", { u: [...new Set(uses)].join(", ") }) : ""))) return;
  svReq(`/servocfg?s=${s}&name=`, async () => { UI.svOpen = null; await loadServos(); renderPanel(); });
}
// Grab: which servo and positions it uses. Any names; dip is optional.
function grabEditor() {
  const g = S.servos.grab;
  if (!g) return section(t("grab.title"), h("p", { class: "msg small" }, t("grab.old")));
  const cat = S.servos.servos;
  const set = async (q, after) => { const r = await rx("/grabcfg?" + q); if (r.code === 200) { after(); svDirty(); renderPanel(); } else toast(r.body, true); };
  const svSel = (f, none) => h("select", { "aria-label": t("grab." + f), onchange: e => { const v = +e.target.value;
    const pf = f === "gs" ? ["close", "open"] : ["dip", "down"];
    set(`${f}=${v}&${pf[0]}=-1&${pf[1]}=-1`, () => { g[f] = v; g[pf[0]] = -1; g[pf[1]] = -1; }); } },
    none ? h("option", { value: -1, selected: g[f] < 0 }, t("grab.none")) : "",
    cat.map((c, s) => c.name ? h("option", { value: s, selected: g[f] === s }, c.name) : null));
  const posSel = (f, sv, optional) => h("select", { "aria-label": t("grab." + f), disabled: sv < 0 || !cat[sv]?.name, onchange: e => { const v = +e.target.value; set(`${f}=${v}`, () => { g[f] = v; }); } },
    h("option", { value: -1, selected: g[f] < 0 }, t(optional ? "grab.skip" : "grab.pick")),
    sv >= 0 && cat[sv]?.name ? cat[sv].pos.map(([n], p) => n ? h("option", { value: p, selected: g[f] === p }, n) : null) : []);
  const fld = (f, el) => h("label", { class: "gf" }, h("span", { class: "mut small" }, t("grab." + f)), el);
  const pn = (sv, p) => sv >= 0 && p >= 0 ? `${cat[sv]?.name} → ${cat[sv]?.pos[p]?.[0] || "?"}` : null;
  const seq = [g.dip >= 0 && pn(g.as, g.dip), pn(g.gs, g.close), g.dip >= 0 && pn(g.as, g.down)].filter(Boolean);
  return section(t("grab.title"), h("p", { class: "mut small" }, t("grab.lead")),
    h("div", { class: "gbox" }, h("h4", {}, t("grab.gripper")), fld("gs", svSel("gs", true)), fld("close", posSel("close", g.gs)), fld("open", posSel("open", g.gs))),
    h("div", { class: "gbox" }, h("h4", {}, t("grab.arm")), fld("as", svSel("as", true)), fld("dip", posSel("dip", g.as, true)), fld("down", posSel("down", g.as)),
      h("label", { class: "chk small" }, h("input", { type: "checkbox", checked: !!g.only, onchange: e => set(`only=${e.target.checked ? 1 : 0}`, () => { g.only = e.target.checked ? 1 : 0; }) }), t("grab.only", { p: cat[g.as]?.pos[g.down]?.[0] || t("grab.down") }))),
    h("p", { class: "gseq" }, seq.length ? t("grab.seq") + " " + seq.join(" · ") : t("grab.unset")),
    h("div", { class: "row" }, h("button", { onclick: () => rx("/servo?grab=1") }, t("grab.try")),
      g.gs >= 0 && g.open >= 0 ? h("button", { onclick: () => rx(`/servo?s=${g.gs}&p=${g.open}`) }, t("grab.tryopen")) : ""));
}

// ---- Controller
function pController(m) {
  if (needRobot(m)) return;
  const B = S.desc.binds;
  let sel = -1;
  const pad = h("div", { class: "pad" }), list = h("div", { class: "binds" });
  const actName = a => { const n = B.actions[a], m = /^macro(\d)$/.exec(n), nm = m && S.binds.names?.[m[1] - 1];
    return t("act." + n) + (nm ? " · " + nm : ""); };
  // servo_btn: q bit 0 up (towards higher angles), bit 1 hold, bits 2-3 tap (none, step, position p, macro p)
  const posName = (s, p) => S.servos?.servos[s]?.pos[p]?.[0] || "#" + p;
  const dirName = (s, up) => {   // the position furthest that way, so "towards OPEN" reads right whatever the mounting
    const ps = (S.servos?.servos[s]?.pos || []).filter(q => q[0]).sort((x, y) => x[1] - y[1]);
    return (up ? "↑ " : "↓ ") + (ps.length ? t("btn.towards", { p: (up ? ps[ps.length - 1] : ps[0])[0] }) : up ? "+°" : "−°");
  };
  const tapText = (s, p, q) => { const k = q >> 2 & 3;
    return k === 1 ? t("btn.tap.step") : k === 2 ? posName(s, p) : k === 3 ? (S.binds.names?.[p] || t("act.macro" + (p + 1))) : t("btn.tap.none"); };
  const bindText = b => { const [a, s, p, q] = S.binds.map[b]; const n = B.actions[a];
    if (n === "servo_btn") return `${svName(s)} ${dirName(s, q & 1)} · ${t("btn.tap")}: ${tapText(s, p, q)}${q & 2 ? " · " + t("btn.hold") : ""}`;
    return n === "servo_go" ? `${svName(s)} → ${S.servos?.servos[s]?.pos[p]?.[0] || "#" + p}`
      : n === "servo_toggle" ? `${svName(s)} ${S.servos?.servos[s]?.pos[p]?.[0] || "#" + p} ⇄ ${S.servos?.servos[s]?.pos[q]?.[0] || "#" + q}` : actName(a); };
  const fixed = i => i === 12 || i === 13;
  const draw = () => {
    pad.innerHTML = padSvg(sel);
    pad.querySelectorAll(".b").forEach(g => {
      const i = +g.dataset.b;
      const pick = () => { sel = i; draw(); list.querySelector(`[data-b="${i}"] select`)?.focus(); list.querySelector(`[data-b="${i}"]`)?.scrollIntoView({ block: "nearest" }); };
      g.addEventListener("click", pick);
      g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") pick(); });
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
      title.textContent = i === 12 ? t("act.activate") : i === 13 ? t("act.estop") : bindText(i);
      g.append(title);
    });
    list.replaceChildren(...PADB.map((b, i) => [b, i]).sort((a, c) => ORDER.indexOf(a[1]) - ORDER.indexOf(c[1])).map(([b, i]) => {
      const lab = h("span", { class: "bn" }, b[0]);
      if (fixed(i)) return h("div", { class: "bind fixed" + (i === sel ? " sel" : ""), "data-b": i }, lab, h("span", { class: "mut small" }, t(i === 12 ? "act.activate" : "act.estop") + " · " + t("ctl.fixed")));
      const cur = S.binds.map[i];
      const focus = () => { if (sel !== i) { sel = i; pad.innerHTML = ""; drawPadOnly(); } };
      const send = async v => {
        const r = await rx(`/bind?b=${i}&a=${v[0]}&s=${v[1]}&p=${v[2]}&q=${v[3]}`);
        if (r.code === 200) { S.binds.map[i] = v; if (S.status) S.status.psaved = false; updateToolbar(); draw(); } else toast(r.body, true);
      };
      const s = h("select", { "aria-label": b[0], onfocus: focus },
        B.actions.map((a, k) => a === "grab" && cur[0] !== k ? null : h("option", { value: k, selected: cur[0] === k }, actName(k))));   // built-in grab: the GRAB macro does it now
      s.onchange = () => {
        const a = +s.value, n = B.actions[a];
        if (n === "servo_btn") {        // first servo with positions: tap steps up, hold moves
          const sv = SV.used().find(x => x.pos.some(q => q[0])) || SV.used()[0];
          if (!sv) { toast(t("sv.none"), true); s.value = cur[0]; return; }
          send([a, sv.i, 0, 1 | 2 | 1 << 2]);
        } else if (n.startsWith("servo_")) {   // start on the first servo with positions
          const sv = SV.used().find(x => x.pos.filter(q => q[0]).length >= (n === "servo_toggle" ? 2 : 1));
          if (!sv) { toast(t("sv.none"), true); s.value = cur[0]; return; }
          const ps = sv.pos.map((q, k) => q[0] ? k : -1).filter(k => k >= 0);
          send([a, sv.i, ps[0], ps[1] ?? ps[0]]);
        } else send([a, 0, 0, 0]);
      };
      const extra = [];
      const n = B.actions[cur[0]];
      if (n === "servo_btn") {
        const [, sv0, p0, q0] = cur;
        const sv = h("select", { class: "svsel", "aria-label": t("map.act.servo"), onfocus: focus, onchange: () => { const k = q0 >> 2 & 3; send([cur[0], +sv.value, k === 3 ? p0 : 0, q0 & 3 | (k === 2 ? 1 : k) << 2]); } },   // new servo: keep direction, hold and a macro tap; a position tap becomes step
          SV.used().map(x => h("option", { value: x.i, selected: x.i === sv0 }, x.name)));
        const dir = h("select", { class: "svsel", title: t("btn.dir.tip"), onfocus: focus, onchange: () => send([cur[0], sv0, p0, q0 & ~1 | +dir.value]) },
          [1, 0].map(u => h("option", { value: u, selected: (q0 & 1) === u }, dirName(sv0, u))));
        const taps = [["1:0", t("btn.tap.step")],
          ...(S.servos?.servos[sv0]?.pos || []).map(([pn], j) => pn ? ["2:" + j, t("btn.tap.pos", { p: pn })] : null).filter(Boolean),
          ...(S.binds.macros || []).map((hx, j) => hx ? ["3:" + j, t("btn.tap.macro", { m: S.binds.names?.[j] || t("act.macro" + (j + 1)) })] : null).filter(Boolean),
          ["0:0", t("btn.tap.none")]];
        const curTap = (q0 >> 2 & 3) + ":" + ((q0 >> 2 & 3) >= 2 ? p0 : 0);
        const tap = h("select", { class: "svsel", title: t("btn.tap.tip"), onfocus: focus, onchange: () => { const [k, p] = tap.value.split(":").map(Number); send([cur[0], sv0, p, q0 & 3 | k << 2]); } },
          taps.map(([v, l]) => h("option", { value: v, selected: v === curTap }, l)));
        const hold = h("label", { class: "chk small", title: t("btn.hold.tip") }, h("input", { type: "checkbox", checked: !!(q0 & 2), onfocus: focus, onchange: e => send([cur[0], sv0, p0, e.target.checked ? q0 | 2 : q0 & ~2]) }), t("btn.hold"));
        extra.push(sv, dir, h("span", { class: "mut small" }, t("btn.tap") + ":"), tap, hold);
      }
      if (n === "servo_go" || n === "servo_toggle") {
        const sv = h("select", { class: "svsel", "aria-label": t("map.act.servo"), onfocus: focus, onchange: () => {
          const k = +sv.value, ps = S.servos.servos[k].pos.map((q, j) => q[0] ? j : -1).filter(j => j >= 0);
          send([cur[0], k, ps[0] ?? 0, ps[1] ?? ps[0] ?? 0]);
        } }, SV.used().map(x => h("option", { value: x.i, selected: x.i === cur[1] }, x.name)));
        const posSel = k => { const e = h("select", { class: "svsel", "aria-label": t("map.sv.pos"), onfocus: focus, onchange: () => { const v = [...cur]; v[k] = +e.value; send(v); } },
          (S.servos?.servos[cur[1]]?.pos || []).map(([pn], j) => pn ? h("option", { value: j, selected: j === cur[k] }, pn) : null));
          return e; };
        extra.push(sv, posSel(2));
        if (n === "servo_toggle") extra.push(h("span", { class: "mut" }, "⇄"), posSel(3));
      }
      return h("div", { class: "bind" + (i === sel ? " sel" : "") + (cur[0] ? "" : " none"), "data-b": i }, lab, h("div", { class: "bctl" }, s, ...extra));
    }));
  };
  const drawPadOnly = () => { pad.innerHTML = padSvg(sel); list.querySelectorAll(".bind").forEach(r => r.classList.toggle("sel", +r.dataset.b === sel)); };
  panelUpdate = () => {
    const held = S.status?.btns || 0;
    pad.querySelectorAll(".b").forEach(g => g.classList.toggle("held", !!(held & (1 << +g.dataset.b))));
    list.querySelectorAll(".bind").forEach(r => r.classList.toggle("held", !!(held & (1 << +r.dataset.b))));
  };
  draw();
  m.append(h("p", { class: "mut small" }, t("ctl.lead")), pad, h("p", { class: "mut small" }, t("ctl.sticks")), sticksSection(drawPadOnly), section(t("ctl.buttons"), list,
    h("div", { class: "row" }, h("button", { onclick: async () => { if (!confirm(t("ctl.defaults.ask"))) return; await rx("/bind?defaults=1"); S.binds = await rj("/binds"); SV.setMacros(S.binds); draw(); drawMacros(); } }, t("ctl.defaults")))));
  // macros: the ones in use, plus "new"
  const mc = section(t("ctl.macros"), h("p", { class: "mut small" }, t("ctl.macros.lead")));
  const drawMacros = () => {
    mc.querySelectorAll(".macro, .newm").forEach(e => e.remove());
    let shown = 0;
    for (let mi = 0; mi < B.macros; mi++) if (S.binds.macros[mi] || UI.newMacro === mi) { mc.append(macroEditor(mi, B, drawMacros)); shown++; }
    const free = [...Array(B.macros).keys()].find(mi => !S.binds.macros[mi] && UI.newMacro !== mi);
    if (free != null) mc.append(h("button", { class: "newm", onclick: () => { UI.newMacro = free; drawMacros(); } }, "+ " + t("ctl.macro.new")));
  };
  drawMacros();
  m.append(mc);
}
// Which stick axis drives and which turns (params stick_fwd / stick_turn):
// 1 left X, 2 left Y, 3 right X, 4 right Y; negative = reversed, 0 = none.
const STICK_PRESETS = [["stk.p.split", 2, 3], ["stk.p.swap", 4, 1], ["stk.p.left", 2, 1], ["stk.p.right", 4, 3]];
function stickIcon(f, tr) {   // two small sticks with the axes they use
  const ln = (a, cls) => { if (!a) return ""; const n = Math.abs(a), cx = n <= 2 ? 11 : 37;
    return n % 2 ? `<path class="${cls}" d="M${cx - 7} 11H${cx + 7}"/>` : `<path class="${cls}" d="M${cx} 4V18"/>`; };
  return h("span", { class: "stkico", html: `<svg viewBox="0 0 48 22" aria-hidden="true"><circle cx="11" cy="11" r="9"/><circle cx="37" cy="11" r="9"/>${ln(f, "f")}${ln(tr, "t")}</svg>` });
}
function sticksSection(redrawPad) {
  if (!pv("stick_fwd") || !pv("stick_turn")) return null;   // older firmware: sticks are fixed
  const AXN = ["stk.none", "stk.lx", "stk.ly", "stk.rx", "stk.ry"];
  const box = h("div");
  const set = (k, v) => { setParam(k, v); draw(); redrawPad(); };
  const draw = () => {
    const f = pv("stick_fwd")[1], tr = pv("stick_turn")[1];
    const row = (k, lab, cls) => { const v = pv(k)[1];
      const s = h("select", { "aria-label": t(lab), onchange: () => set(k, +s.value * (v < 0 ? -1 : 1)) },
        AXN.map((n, i) => h("option", { value: i, selected: Math.abs(v) === i }, t(n))));
      const rev = h("input", { type: "checkbox", checked: v < 0, disabled: !v, onchange: () => set(k, -v) });
      return h("div", { class: "param" }, h("div", { class: "ptop" }, h("label", { class: "pl" }, h("i", { class: "stkdot " + cls }), t(lab)),
        h("div", { class: "pctl" }, s, h("label", { class: "chk small" }, rev, t("prm.reversed"))))); };
    box.replaceChildren(...[
      h("div", { class: "stkpre" }, STICK_PRESETS.map(([key, a, b]) => h("button", { class: Math.abs(f) === a && Math.abs(tr) === b ? "on" : "", onclick: () => { setParam("stick_fwd", a); set("stick_turn", b); } },
        stickIcon(a, b), h("span", {}, t(key))))),
      row("stick_fwd", "stk.fwd", "f"), row("stick_turn", "stk.turn", "t"),
      f && tr && Math.abs(f) === Math.abs(tr) ? h("p", { class: "msg warn small" }, t("stk.same")) : null,
      !f ? h("p", { class: "msg warn small" }, t("stk.nofwd")) : null].filter(Boolean));
  };
  draw();
  return section(t("stk.title"), h("p", { class: "mut small" }, t("stk.lead")), box);
}

const ORDER = [10, 8, 11, 9, 4, 6, 7, 5, 12, 13, 14, 15, 0, 3, 1, 2];   // L1 L2 R1 R2, d-pad, shapes, select start, sticks
function macroEditor(mi, B, redraw) {
  const decode = hx => (hx.match(/.{6}/g) || []).map(s => ({ op: parseInt(s.slice(0, 2), 16), arg: parseInt(s.slice(4, 6) + s.slice(2, 4), 16) }));
  const encode = steps => steps.filter(s => s.op).map(s => [s.op, s.arg & 255, s.arg >> 8].map(x => x.toString(16).padStart(2, "0")).join("")).join("");
  let steps = decode(S.binds.macros[mi] || "");
  const firstPos = () => { const sv = SV.used().find(x => x.pos.some(q => q[0])); return sv ? sv.i | (sv.pos.findIndex(q => q[0]) << 8) : 0; };
  if (!steps.length) steps = [SV.used().length ? { op: B.ops.indexOf("servo"), arg: firstPos() } : { op: B.ops.indexOf("wait"), arg: 300 }];
  const box = h("div", { class: "macro" });
  const send = async () => {
    const d = encode(steps);
    const r = await rx(`/macro?i=${mi}&d=${d}`);
    if (r.code === 200) { S.binds.macros[mi] = d; if (!d && S.binds.names) S.binds.names[mi] = ""; SV.setMacros(S.binds); if (UI.newMacro === mi) UI.newMacro = null; if (S.status) S.status.psaved = false; updateToolbar(); } else toast(r.body, true);
  };
  const named = B.ops.includes("skip");      // firmware with names and the skip step
  const nameIn = named && h("input", { type: "text", class: "svname", value: S.binds.names?.[mi] || "", maxlength: 8, spellcheck: false, autocapitalize: "characters",
    placeholder: t("ctl.macro.name"), title: t("ctl.macro.name.tip"), "aria-label": t("ctl.macro.name") });
  if (nameIn) {
    nameIn.oninput = () => { const v = cleanName(nameIn.value); if (v !== nameIn.value) nameIn.value = v; };
    nameIn.onchange = async () => {
      const v = cleanName(nameIn.value);
      const r = await rx(`/macro?i=${mi}&name=${v}`);
      if (r.code !== 200) { toast(r.body, true); nameIn.value = S.binds.names?.[mi] || ""; return; }
      S.binds.names[mi] = v; SV.setMacros(S.binds); if (S.status) S.status.psaved = false; updateToolbar();
    };
  }
  // skip step: arg = servo | (position | n << 4) << 8
  const skipArg = (sv, ps, n) => sv | ((ps & 15) | (Math.max(1, Math.min(15, n)) << 4)) << 8;
  const draw = () => {
    box.replaceChildren(h("div", { class: "mhead2" }, h("b", {}, t("act.macro" + (mi + 1))), nameIn || "",
        h("button", { class: "small", onclick: async () => { const r = await rx(`/macro?i=${mi}&run=1`); if (r.code !== 200) toast(t("ctl.macro.tryerr")); } }, t("ctl.macro.try")),
        h("button", { class: "ico-btn danger", title: t("paths.delete"), "aria-label": t("paths.delete"), onclick: async () => { steps = []; await send(); UI.newMacro = null; redraw(); } }, icEl("trash"))),
      ...steps.map((s, k) => {
        const op = h("select", { onchange: () => { s.op = +op.value; const o = B.ops[s.op];
            s.arg = o === "servo" ? firstPos() : o === "wait" ? 300 : o === "beep" ? 100 : o === "skip" ? skipArg(firstPos() & 255, firstPos() >> 8, 1) : 0; draw(); send(); } },
          B.ops.map((o, i) => i && (o !== "grab" || s.op === i) ? h("option", { value: i, selected: s.op === i }, t("op2." + o)) : null));   // built-in grab: older macros only
        const del = () => h("button", { class: "ico-btn", "aria-label": t("paths.delete"), onclick: () => { steps.splice(k, 1); draw(); send(); } }, icEl("x"));
        if (B.ops[s.op] === "skip") {
          const sv = s.arg & 255, ps = (s.arg >> 8) & 15, n = s.arg >> 12;
          const svs = h("select", { class: "svsel", onchange: () => { const k2 = +svs.value; s.arg = skipArg(k2, Math.max(0, S.servos.servos[k2].pos.findIndex(q => q[0])), n); draw(); send(); } },
            SV.used().map(x => h("option", { value: x.i, selected: x.i === sv }, x.name)));
          const pss = h("select", { class: "svsel", onchange: () => { s.arg = skipArg(sv, +pss.value, n); send(); } },
            (S.servos?.servos[sv]?.pos || []).map(([pn], j) => pn ? h("option", { value: j, selected: j === ps }, pn) : null));
          const nIn = h("input", { type: "text", inputmode: "numeric", class: "num", value: n, title: t("ctl.skip.n.tip"), onchange: () => { const v = Math.max(1, Math.min(15, parseInt(nIn.value) || 1)); nIn.value = v; s.arg = skipArg(sv, ps, v); send(); } });
          return h("div", { class: "mrow skip", title: t("ctl.skip.tip") }, h("span", { class: "mut small" }, k + 1), op, svs, h("span", { class: "mut small" }, t("ctl.skip.if")), pss,
            h("span", { class: "mut small" }, t("ctl.skip.then")), nIn, del());
        }
        const needsArg = B.ops[s.op] === "wait" || B.ops[s.op] === "beep";
        if (B.ops[s.op] === "servo") {
          const sv = s.arg & 255, ps = s.arg >> 8;
          const svs = h("select", { class: "svsel", onchange: () => { const k = +svs.value; s.arg = k | (Math.max(0, S.servos.servos[k].pos.findIndex(q => q[0])) << 8); draw(); send(); } },
            SV.used().map(x => h("option", { value: x.i, selected: x.i === sv }, x.name)));
          const pss = h("select", { class: "svsel", onchange: () => { s.arg = sv | (+pss.value << 8); send(); } },
            (S.servos?.servos[sv]?.pos || []).map(([pn], j) => pn ? h("option", { value: j, selected: j === ps }, pn) : null));
          return h("div", { class: "mrow" }, h("span", { class: "mut small" }, k + 1), op, svs, pss,
            h("button", { class: "ico-btn", "aria-label": t("paths.delete"), onclick: () => { steps.splice(k, 1); draw(); send(); } }, icEl("x")));
        }
        const arg = h("input", { type: "text", inputmode: "numeric", class: "num", value: s.arg, hidden: !needsArg, onchange: () => { s.arg = Math.max(0, Math.min(10000, parseInt(arg.value) || 0)); arg.value = s.arg; send(); } });
        return h("div", { class: "mrow" }, h("span", { class: "mut small" }, k + 1), op, arg, needsArg ? h("span", { class: "mut small" }, "ms") : "",
          h("button", { class: "ico-btn", "aria-label": t("paths.delete"), onclick: () => { steps.splice(k, 1); draw(); send(); } }, icEl("x")));
      }),
      steps.length < B.steps ? h("button", { class: "link small", onclick: () => { steps.push({ op: B.ops.indexOf("wait"), arg: 300 }); draw(); send(); } }, "+ " + t("ctl.macro.add")) : "");
  };
  draw();
  if (!S.binds.macros[mi]) send();
  return box;
}

// ---- Robot
function pRobot(m) {
  if (!S.link) {
    m.append(section("", h("div", { class: "col" },
      BleLink.available() && h("button", { class: "primary", onclick: () => connect("ble") }, t("robot.connect.ble")),
      UsbLink.available() && h("button", { onclick: () => connect("usb") }, t("robot.connect.usb")),
      h("button", { onclick: () => connect("demo") }, t("robot.connect.demo"))),
      BleLink.available() ? h("p", { class: "mut small" }, t("robot.picker")) : h("p", { class: "msg warn small" }, t("start.works.ios"))));
    const known = Keys.all();
    const names = Object.keys(known).filter(n => !/DEMO$/.test(n)).sort();
    m.append(section(t("robot.remembered"), names.length ? names.map(n => h("div", { class: "li" },
      h("span", { class: "nm" }, n), h("span", { class: "mut small" }, new Date(known[n].seen || 0).toLocaleDateString()),
      h("button", { class: "small", onclick: () => { Keys.forget(n); renderPanel(); } }, t("robot.forget")))) : h("p", { class: "mut small" }, t("robot.none"))));
    m.append(h("p", { class: "small" }, h("button", { class: "link", onclick: installDialog }, t("robot.noinstall"))));
    return;
  }
  if (S.state === "pair") {
    const code = h("input", { class: "code-in", inputmode: "numeric", maxlength: 6, autocomplete: "one-time-code" });
    const msg = h("p", { class: S.pairMsg ? "msg warn" : "" }, S.pairMsg);
    const demoCode = S.link.kind === "demo" && h("p", { class: "oled" }, "Code: " + S.link.robot.code);
    const go = async () => {
      const r = await finishPairing(S.link, code.value.trim());
      if (r.code === 200) { toast(t("robot.paired")); await afterLink(); }
      else { msg.className = "msg bad"; msg.textContent = r.code === 409 ? t("robot.pair.ready") : t("robot.pair.wrong"); }
    };
    code.onkeydown = e => { if (e.key === "Enter") go(); };
    m.append(section(t("robot.pair.title"), h("p", {}, t("robot.pair.text")), demoCode,
      h("div", { class: "row" }, code, h("button", { class: "primary", onclick: go }, t("robot.pair.go"))),
      h("button", { class: "link small", onclick: async () => { const r = await startPairing(S.link); msg.className = r.code === 200 ? "" : "msg warn"; msg.textContent = r.code === 200 ? "" : t("robot.pair.ready"); } }, t("robot.pair.again")), msg,
      h("button", { onclick: disconnect }, t("robot.disconnect"))));
    setTimeout(() => code.focus(), 50);
    return;
  }
  if (!on()) { m.append(h("p", { class: "mut" }, t("tb.connecting")), h("button", { onclick: disconnect }, t("robot.disconnect"))); return; }
  const hello = S.link.hello || {};
  if (hello.proto !== PROTO) m.append(h("p", { class: "msg warn" }, t("robot.proto", { r: hello.proto, s: PROTO })));
  const dl = h("dl", { class: "kv" }), oled = h("div", { class: "oled" });
  m.append(section("", h("div", { class: "robot-top" }, oled, dl), h("div", { class: "row" },
    h("button", { onclick: disconnect }, t("robot.disconnect")), h("button", { onclick: () => rx("/reboot") }, t("robot.reboot")))));
  // match mode
  const mm = h("div", { class: "row" });
  const drawMatch = async () => { try { const r = await rj("/match"); mm.replaceChildren(h("span", { class: "badge2 " + (r.now ? "on" : "") }, t("match.now") + ": " + (r.now ? t("m.on") : t("m.off"))), h("span", { class: "badge2 " + (r.next ? "on" : "") }, t("match.next") + ": " + (r.next ? t("m.on") : t("m.off"))), h("button", { class: "small", onclick: matchDialog }, t("m.match") + "…")); } catch (e) {} };
  drawMatch();
  m.append(section(t("match.title"), mm));
  // line sensor
  const bars = h("div", { class: "bars" }), lmsg = h("p", { class: "mut small" });
  let cal = false;
  const calBtn = h("button", {}, t("settings.line.cal"));
  calBtn.onclick = async () => {
    cal = !cal;
    const r = await rx("/line?cal=" + (cal ? 1 : 0));
    if (r.code !== 200) { cal = false; toast(t("settings.line.none"), true); }
    calBtn.textContent = t(cal ? "settings.line.calstop" : "settings.line.cal");
    calBtn.classList.toggle("primary", cal);
    lmsg.textContent = cal ? t("settings.line.calhelp") : "";
  };
  m.append(section(t("settings.line"), bars, h("div", { class: "bar-labels" }, [...Array(10)].map((_, i) => h("span", {}, i + 1))), h("div", { class: "row" }, calBtn), lmsg));
  m.append(section(t("robot.files"), h("div", { class: "row" }, h("button", { onclick: backup }, t("robot.backup")), h("button", { onclick: restore }, t("robot.restore")),
    h("button", { onclick: loadExample, title: t("ex.tip") }, t("ex.load")))));
  panelUpdate = () => {
    const s = S.status;
    if (!s) return;
    if (s.busy) { dl.replaceChildren(h("dt", {}, t("robot.state")), h("dd", {}, s.state)); return; }
    dl.replaceChildren(
      h("dt", {}, t("robot.name")), h("dd", {}, hello.name || S.link.name),
      h("dt", {}, t("robot.state")), h("dd", {}, s.state),
      h("dt", {}, t("robot.batt")), h("dd", { class: s.low || s.batt < 6 ? "bad" : "" }, s.batt + " V" + (s.low ? " · " + t("robot.battwarn") : "")),
      h("dt", {}, t("robot.mj5")), h("dd", {}, s.pad ? "OK" : "—"),
      h("dt", {}, t("robot.fw")), h("dd", {}, `${s.build} · proto ${hello.proto}`));
    oled.textContent = (s.oled || []).join("\n");
    if (s.line) bars.replaceChildren(...s.line.map(v => h("div", { style: `height:${Math.max(2, v)}%` })));
    else if (!cal) lmsg.textContent = t("settings.line.none");
  };
}
async function factoryDefaults() {
  if (!confirm(t("settings.defaults.ask"))) return;
  await rx("/defaults"); S.params = await rj("/params"); if (S.status) S.status.psaved = false; renderPanel(); updateToolbar();
}
async function unpairAll() {
  if (!confirm(t("robot.unpair.ask"))) return;
  await rx("/unpair"); Keys.forget(S.link.name);
}

// Backup: same JSON as `tools/robodock backup`.
async function backup() {
  const hello = S.link.hello || {};
  const slots = [];
  for (const s of (await rj("/slots")).slots) slots.push(await rj("/slot?i=" + s.i));
  const out = {
    robodock_backup: 2, name: hello.name, fw: hello.fw, proto: hello.proto, saved: new Date().toISOString(),
    params: Object.fromEntries((await rj("/params")).params.map(p => [p[0], p[1]])),
    ...(sv => ({ servos: sv.servos, grab: sv.grab }))(await rj("/servos")), binds: await rj("/binds"), slots, match: (await rj("/match")).next,
  };
  download(`${hello.name}-backup.json`, JSON.stringify(out, null, 1));
}
async function restore() {
  const f = await pickFile(".json");
  if (!f) return;
  try {
    const b = JSON.parse(await f.text());
    if (b.robodock_backup !== 2) throw new Error(b.robodock_backup ? t("robot.restore.old") : "not a RoboDock backup");
    if (!confirm(t("robot.restore.ask", { n: b.name || f.name }))) return;
    await applyBackup(b);
    toast(t("robot.restored"));
  } catch (e) { toast(t("common.error") + ": " + e.message, true); }
}
// Put a backup on the robot and save. partial (the example): leave the slots
// the backup doesn't have and match mode as they are; a full restore clears
// those slots and sets match mode too.
async function applyBackup(b, partial = false) {
  const known = new Set(S.params.params.map(p => p[0]));
  for (const [k, v] of Object.entries(b.params)) if (known.has(k)) await rx(`/set?k=${k}&v=${v | 0}`);
  // servos: clear the names first (they must stay unique), then set everything
  for (let s = 0; s < 4; s++) await rx(`/servocfg?s=${s}&name=`);
  for (const [s, c] of (b.servos || []).entries()) {
    if (s > 3) break;
    for (const [p, [n, a]] of c.pos.entries()) await rx(n ? `/pos?s=${s}&p=${p}&name=${n}&a=${a}` : `/pos?s=${s}&p=${p}&name=`);
    if (c.name) await rx(`/servocfg?s=${s}&name=${c.name}&role=${c.role}&boot=${c.boot}&lo=${c.lo}&hi=${c.hi}&ms=${c.ms}`);
  }
  // Grab: the backup's own setting, else (older backups) from its roles and names
  if (S.servos?.grab && b.servos) { const g = b.grab || SV.grabFromRoles(b.servos);
    await rx(`/grabcfg?gs=${g.gs}&close=${g.close}&open=${g.open}&as=${g.as}&dip=${g.dip}&down=${g.down}&only=${g.only ?? 1}`); }
  for (let i = 0; i < 16; i++) if (i !== 12 && i !== 13) { const v = b.binds.map[i] || [0, 0, 0, 0]; await rx(`/bind?b=${i}&a=${v[0]}&s=${v[1]}&p=${v[2]}&q=${v[3]}`); }
  for (let i = 0; i < b.binds.macros.length; i++) await rx(`/macro?i=${i}&d=${b.binds.macros[i]}` + (b.binds.names && S.desc.binds.ops.includes("skip") ? `&name=${b.binds.names[i] || ""}` : ""));
  const have = new Set(S.slots.slots.map(s => s.i));
  // a backup from newer firmware may start a path with the start-pose step (op 9);
  // firmware without "pose" would refuse the whole path, so drop the step there
  const pose = S.desc?.slots?.ops?.includes("pose");
  for (const s of b.slots) {
    let d = unhex(s.d);
    if (!pose && d[0] === 9) d = d.subarray(7);
    await sendSlot(s.i, d, s.name); have.delete(s.i);
  }
  if (!partial) for (const i of have) await rx(`/slot?i=${i}&clear=1`);
  if (!partial) await rx(`/match?on=${b.match ? 1 : 0}`);
  await rx("/save");
  await loadAll();
  renderAll();
}

// The example in web/examples (see docs/example.md): three paths for this
// browser and, with a robot connected (the demo too), the example setup:
// servo positions, buttons, a macro and the paths in slots 1-3. Data only, so
// it needs no firmware release.
const EXAMPLE = { setup: "examples/mission-go-example.json", paths: ["drive-square", "smooth-s", "fetch-cube"] };
async function loadExample() {
  const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
  try {
    const files = await Promise.all(EXAMPLE.paths.map(n => get(`examples/${n}.json`)));
    const ps = files.map(j => lib.find(p => p.name === j.name) || asPath(j.name, j.steps, j.plan));
    lib = [...ps.filter(p => !lib.includes(p)), ...lib];
    openPath(ps[0]);
    guide?.done("example");
    if (!on()) return toast(t("ex.added"), false, { label: t("tb.connect"), run: () => showPanel("robot") });
    if (!confirm(t("ex.robot.ask", { n: S.link.name || "robot" }))) return toast(t("ex.added.only"));
    await applyBackup(await get(EXAMPLE.setup), true);
    toast(t("ex.done"));
  } catch (e) { toast(t("common.error") + ": " + e.message, true); }
}

// ------------------------------------------------------------------ drawings
// MATRIX Mini R4 controller, drawn after the real board (top view): I2C 1-4 on
// top, motor blocks 4 / 3 above and 1 / 2 below (MOTOR, ENCODER, SERVO each),
// DIGITAL 1-4 left, UART + ANALOG 1-3 right, OLED and buttons at the bottom.
// `used` maps "M1" -> "left motor"; used ports are highlighted and listed under it.
function boardSvg(used) {
  const W = 860;   // drawn in the photo's coordinates; right half mirrors the left
  const o = [`<svg viewBox="52 18 756 760" role="img" aria-label="MATRIX Mini R4 ports">`];
  // side rails with mounting holes
  for (const x of [58, 724]) {
    o.push(`<rect class="rail" x="${x}" y="26" width="78" height="742" rx="16"/>`);
    for (let i = 0; i < 12; i++) o.push(`<circle class="hole" cx="${x + 39}" cy="${58 + i * 60}" r="${i % 2 ? 9 : 11}"/>`);
  }
  o.push(`<path class="shell" d="M140 22H720L736 40V752L720 770H140L124 752V40Z"/>`);
  const port = (id, inner, title) => { const u = used[id];
    return `<g class="bport${u ? " used" : ""}" data-port="${id}"><title>${id}${u ? ": " + u : ""}</title>${inner}</g>`; };
  // white JST socket (horizontal or vertical), black pin header
  const jst = (x, y, w, hgt) => { const v = hgt > w; let p = `<rect class="jst" x="${x}" y="${y}" width="${w}" height="${hgt}" rx="3"/>`;
    for (let k = 0; k < 4; k++) p += v ? `<rect class="pin" x="${x + w / 2 - 6}" y="${y + 14 + k * (hgt - 28) / 3 - 4}" width="12" height="8" rx="1"/>`
      : `<rect class="pin" x="${x + 14 + k * (w - 28) / 3 - 4}" y="${y + hgt / 2 - 6}" width="8" height="12" rx="1"/>`;
    return p; };
  const hdr = (x, y, n) => { let p = `<rect class="hdr" x="${x}" y="${y}" width="${n * 20 + 6}" height="24" rx="2"/>`;
    for (let k = 0; k < n; k++) p += `<rect class="hpin" x="${x + 6 + k * 20}" y="${y + 6}" width="14" height="12" rx="1"/>`;
    return p; };
  const mx = (x, w = 0) => W - x - w;   // mirror a left-side x to the right half
  // I2C 1-4
  for (let n = 1; n <= 4; n++) { const x = 318 + (n - 1) * 60;
    o.push(port("I2C" + n, jst(x, 48, 38, 92)), `<text class="onum" x="${x + 19}" y="162" text-anchor="middle">${n}</text>`); }
  o.push(`<rect class="bar" x="314" y="170" width="210" height="22" rx="3"/><text class="bart" x="419" y="187" text-anchor="middle">I²C</text>`);
  // motor blocks: 4 top-left, 3 top-right, 1 bottom-left, 2 bottom-right
  const block = (n, right, top) => {
    const X = (x, w) => right ? mx(x, w) : x;
    const y0 = top ? 84 : 464;
    o.push(`<rect class="blk" x="${X(142, 144)}" y="${y0}" width="144" height="${top ? 156 : 158}" rx="10"/>`);
    // number tab: top corner on the upper blocks, bottom corner on the lower ones
    const ty = top ? y0 : y0 + 158 - 18;
    o.push(`<path class="tab" d="M${X(right ? 142 : 142, 0) + (right ? -60 : 0)} ${ty}h60v18h-60z"/>`,
      `<text class="tabt" x="${right ? X(142, 0) - 12 : 154}" y="${ty + 14}" text-anchor="middle">${n}</text>`);
    if (!top) o.push(`<path class="tri" d="M${X(240, 0)} ${y0 + 150}L${X(280, 0)} ${y0 + 112}V${y0 + 150}Z"/>`);
    const mY = top ? y0 + 26 : y0 + 108, eY = top ? y0 + 70 : y0 + 50, sY = top ? y0 + 124 : y0 + 14;
    o.push(port("M" + n, hdr(X(156, 46), mY, 2) + jst(X(150, 96), eY, 96, 40)));
    o.push(port("RC" + n, hdr(X(150, 66), sY, 3)));
    o.push(`<text class="silk" x="${X(212, 0)}" y="${mY + 17}" text-anchor="${right ? "end" : "start"}">• MOTOR</text>`,
      `<text class="silk" x="${X(224, 0)}" y="${sY + 17}" text-anchor="${right ? "end" : "start"}">• SERVO</text>`,
      `<text class="silk" transform="translate(${X(262, 0)} ${eY + 20}) rotate(90)" text-anchor="middle">ENCODER</text>`);
    if (top) o.push(`<circle class="led" cx="${X(266, 0)}" cy="${y0 + 26}" r="11"/>`);
  };
  block(4, false, true); block(3, true, true); block(1, false, false); block(2, true, false);
  // DIGITAL 1-4 (left), UART + ANALOG 1-3 (right)
  for (let n = 1; n <= 4; n++) { const y = 248 + (n - 1) * 52;
    o.push(jst(150, y, 96, 40), `<text class="onum" x="256" y="${y + 26}" text-anchor="middle">${n}</text>`); }
  o.push(`<rect class="bar" x="266" y="246" width="20" height="200" rx="3"/><text class="bart v" transform="translate(271 346) rotate(90)" text-anchor="middle">DIGITAL</text>`);
  ["UART", "1", "2", "3"].forEach((lab, k) => { const y = 248 + k * 52;
    o.push(jst(mx(150, 96), y, 96, 40), lab === "UART" ? `<text class="silk b" x="${mx(256)}" y="${y + 24}" text-anchor="end">UART</text>`
      : `<text class="onum" x="${mx(256)}" y="${y + 26}" text-anchor="middle">${lab}</text>`); });
  o.push(`<rect class="bar" x="${mx(266, 20)}" y="298" width="20" height="148" rx="3"/><text class="bart v" transform="translate(${mx(266, 20) + 15} 372) rotate(-90)" text-anchor="middle">ANALOG</text>`);
  // logos
  o.push(`<path class="arm" d="M316 372l10-30 18-6 14 12-8 6-10-6-8 4-6 22zM350 334l14-8 6 6-12 9z"/>`,
    `<text class="mtx" x="466" y="368" text-anchor="middle">MATRIX</text><text class="mtx2" x="466" y="384" text-anchor="middle">ROBOTICS SYSTEM</text>`,
    `<text class="partner" x="430" y="458" text-anchor="middle">in partnership with</text>`,
    `<circle class="ard" cx="400" cy="502" r="28"/><circle class="ard" cx="460" cy="502" r="28"/>`,
    `<path class="ardm" d="M388 502h24M448 502h24M460 490v24"/>`,
    `<text class="ardt" x="430" y="562" text-anchor="middle">ARDUINO</text>`,
    `<rect class="edu" x="358" y="578" width="144" height="26" rx="2"/><text class="edut" x="430" y="597" text-anchor="middle">EDUCATION</text>`);
  // bottom: power + button, OLED, two buttons
  o.push(`<path class="pwr" d="M162 670a12 12 0 1 0 16 0M170 662v12"/>`,
    `<rect class="key" x="204" y="654" width="72" height="50" rx="6"/>`,
    `<rect class="oled" x="318" y="642" width="200" height="76" rx="6"/><rect class="scr" x="338" y="660" width="160" height="40" rx="2"/>`,
    `<rect class="key" x="562" y="626" width="70" height="48" rx="6"/><rect class="key" x="562" y="686" width="70" height="48" rx="6"/>`);
  o.push("</svg>");
  const ids = [1, 2, 3, 4].map(n => "M" + n).concat([1, 2, 3, 4].map(n => "RC" + n), [1, 2, 3, 4].map(n => "I2C" + n)).filter(id => used[id]);
  const legend = h("div", { class: "blegend" }, ids.map(id => h("span", { class: "bl", "data-port": id }, h("b", {}, id), " " + used[id])));
  const el = h("div", { class: "board", html: o.join("") });
  el.append(legend);
  // hovering a legend item lights its port
  legend.addEventListener("mouseover", e => { const id = e.target.closest(".bl")?.dataset.port;
    el.querySelectorAll(".bport").forEach(g => g.classList.toggle("hi", g.dataset.port === id)); });
  legend.addEventListener("mouseleave", () => el.querySelectorAll(".bport.hi").forEach(g => g.classList.remove("hi")));
  return el;
}
function portsFromParams(get) {
  const u = {};
  const put = (k, v) => { u[k] = u[k] ? u[k] + " + " + v : v; };
  put("M" + get("port_mot_l"), t("part.lmotor"));
  put("M" + get("port_mot_r"), t("part.rmotor"));
  SV.used().forEach(s => put("RC" + (s.i + 1), s.name));
  if (get("has_line")) put("I2C" + get("port_line"), t("part.line"));
  put("I2C" + get("port_mj5"), "MJ5");
  if (get("has_color")) put("I2C" + get("port_color"), t("part.color"));
  if (get("has_dist")) put("I2C" + get("port_dist"), t("part.dist"));
  return u;
}
// MJ5 controller, drawn after the real one; button index = PSB bit
// (MJ5 datasheet: SELECT 0x0001, L3 0x0002 ... SQUARE 0x8000; firmware binds.h).
// L3 / R3 are the sticks pressed down. MODE (the logo button) only switches
// the MJ5 between analog and digital and isn't readable, so it can't be bound.
// [list label, x, y, kind]
const PADB = [
  ["Select", 270, 177, "pill"], ["L3", 186, 180, "stick"], ["R3", 354, 180, "stick"], ["Start", 270, 197, "pill"],
  ["▲", 111, 80, "dpad"], ["▶", 139, 108, "dpad"], ["▼", 111, 136, "dpad"], ["◀", 83, 108, "dpad"],
  ["L2", 120, -14, "shoulder"], ["R2", 420, -14, "shoulder"], ["L1", 120, 6, "shoulder"], ["R1", 420, 6, "shoulder"],
  ["△", 420, 66, "act"], ["○", 457, 103, "act"], ["✕", 420, 140, "act"], ["□", 383, 103, "act"],
];
const DPAD_ROT = { 4: 0, 5: 90, 6: 180, 7: 270 };
const GLYPH = {   // action-button marks, as printed on the MJ5
  12: `<path class="g" d="M0 1V-9M0 1L8.5 6M0 1L-8.5 6"/>`,
  13: `<circle class="g" r="8"/>`,
  14: `<path class="g" d="M-7-7L7 7M7-7L-7 7"/>`,
  15: `<rect class="g" x="-7.5" y="-7.5" width="15" height="15" rx="1.5"/><path class="g thin" d="M-3.5-3.5V3.5H3.5"/>`,
};
function padSvg(sel) {
  const parts = [`<svg viewBox="0 -16 540 328" role="img" aria-label="MJ5 controller">`];
  const btn = (i, inner) => {
    const cls = "b" + (i === sel ? " sel" : "") + (i === 12 || i === 13 ? " fixed" : "") + (S.binds && !S.binds.map[i]?.[0] && i !== 12 && i !== 13 ? " unused" : "");
    return `<g class="${cls}" data-b="${i}" tabindex="0" role="button" aria-label="${PADB[i][0]}">${inner}</g>`;
  };
  // shoulders sit behind the body: L2 further back, L1 in front
  [8, 9, 10, 11].forEach(i => { const [lab, x, y] = PADB[i];
    parts.push(btn(i, `<rect class="k sh${i > 9 ? " front" : ""}" x="${x - 40}" y="${y}" width="80" height="20" rx="9"/><text x="${x}" y="${y + 14}" text-anchor="middle">${lab}</text>`)); });
  parts.push(`<path class="body" d="M96 30Q270 14 444 30Q500 36 507 82L520 222Q528 304 470 304Q432 304 402 258Q384 230 352 226H188Q156 230 138 258Q108 304 70 304Q12 304 20 222L33 82Q40 36 96 30Z"/>`,
    `<path class="x-deco" d="M160 46Q232 62 270 104Q308 62 380 46M232 140Q252 120 270 104Q288 120 308 140"/>`,
    `<text class="brand-mj" x="270" y="60" text-anchor="middle">MATRIX</text>`);
  // d-pad: four keys pointing at the centre
  [4, 5, 6, 7].forEach(i => { const [, x, y] = PADB[i];
    parts.push(btn(i, `<g transform="translate(${x} ${y}) rotate(${DPAD_ROT[i]})"><path class="k" d="M-13-11Q-13-15-9-15H9Q13-15 13-11V5L0 15L-13 5Z"/><path class="g fill" d="M0-10L5-3H-5Z"/></g>`)); });
  [12, 13, 14, 15].forEach(i => { const [, x, y] = PADB[i];
    parts.push(btn(i, `<g transform="translate(${x} ${y})"><circle class="k" r="17"/>${GLYPH[i]}</g>`)); });
  // MODE (logo): not bindable
  parts.push(`<g class="mode"><title>MODE: analog / digital (keep analog, LED solid). Not a robot button.</title><circle cx="270" cy="148" r="14"/><text x="270" y="152" text-anchor="middle">M</text></g>`);
  [0, 3].forEach(i => { const [lab, x, y] = PADB[i];
    parts.push(btn(i, `<rect class="k" x="${x - 25}" y="${y - 7}" width="50" height="14" rx="7"/><text class="pl" x="${x}" y="${y + 3}" text-anchor="middle">${lab.toUpperCase()}</text>`)); });
  // sticks: drive; pressing one down is L3 / R3
  [1, 2].forEach(i => { const [lab, x, y] = PADB[i];
    parts.push(`<circle class="ring" cx="${x}" cy="${y}" r="46"/>`,
      btn(i, `<circle class="k cap" cx="${x}" cy="${y}" r="33"/><circle class="cap2" cx="${x}" cy="${y}" r="24"/><text class="on-cap" x="${x}" y="${y + 4}" text-anchor="middle">${lab}</text>`)); });
  // what each stick does (stick_fwd / stick_turn): arrows on the ring
  const mark = (p, cls) => { const v = pv(p)?.[1]; if (!v) return;
    const n = Math.abs(v), [cx, cy] = n <= 2 ? [PADB[1][1], PADB[1][2]] : [PADB[2][1], PADB[2][2]];
    (n % 2 ? [90, 270] : [0, 180]).forEach(r => parts.push(`<path class="ax ${cls}" transform="rotate(${r} ${cx} ${cy})" d="M${cx} ${cy - 45}l6 7h-12z"/>`)); };
  mark("stick_fwd", "f"); mark("stick_turn", "t");
  parts.push(`</svg>`);
  return parts.join("");
}

// ------------------------------------------------------------------ dialogs
function dialog(title, ...body) {
  const d = $("dlg");
  d.replaceChildren(h("div", { class: "dhead" }, h("h2", {}, title),
    h("button", { class: "ico-btn", "aria-label": t("common.close"), onclick: () => d.close() }, icEl("x"))), h("div", { class: "dbody" }, ...body));
  if (!d.open) d.showModal();
  return d;
}
$("dlg").addEventListener("click", e => { if (e.target === $("dlg")) $("dlg").close(); });   // click outside
$("dlg").addEventListener("close", () => { if (["#install", "#match", "#help", "#welcome"].includes(location.hash)) history.replaceState(null, "", "#" + (UI.panel || "")); });

function welcomeDialog() {
  const def = { port_mot_l: 2, port_mot_r: 1, port_line: 1, port_mj5: 2, port_color: 3, port_dist: 4, has_line: 1, has_color: 1, has_dist: 1 };
  const close = () => { store.set("welcomed", 1); $("dlg").close(); };
  const d = dialog(t("w.title"),
    h("p", { class: "lead" }, t("start.lead")),
    h("div", { class: "cta" },
      h("button", { class: "primary", onclick: () => { close(); installDialog(); } }, h("b", {}, "1 · " + t("w.install")), h("small", {}, t("w.install.h"))),
      h("button", { onclick: () => { close(); showPanel("robot", true); } }, h("b", {}, "2 · " + t("w.connect")), h("small", {}, t("w.connect.h"))),
      h("button", { onclick: () => { close(); connect("demo"); } }, h("b", {}, t("w.demo")), h("small", {}, t("w.demo.h")))),
    h("details", {}, h("summary", {}, t("start.wiring")), boardSvg(portsFromParams(k => def[k])),
      h("p", { class: "msg" }, t("start.mj5")), h("p", { class: "mut small" }, t("start.wiring.note"))),
    h("details", {}, h("summary", {}, t("start.works")),
      h("ul", {}, h("li", {}, t("start.works.desktop")), h("li", {}, t("start.works.android")), h("li", {}, t("start.works.ios")))),
    h("details", {}, h("summary", {}, t("start.need")),
      h("ul", {}, h("li", {}, t("start.need.1")), h("li", {}, t("start.need.2")), h("li", {}, t("start.need.3")))),
    h("div", { class: "row end" }, h("button", { onclick: close }, t("w.close"))));
  d.addEventListener("close", () => store.set("welcomed", 1), { once: true });
}

function installDialog() {
  if (!canFlash()) { dialog(t("install.title"), h("p", { class: "msg warn" }, t("install.noserial"))); return; }
  const info = h("p", { class: "mut small" }), logEl = h("pre", { class: "log" }), bar = h("progress", { max: 1, value: 0, hidden: true });
  const fork = h("input", { placeholder: t("install.fork.ph"), size: 22, hidden: true });
  const latest = h("option", { value: "latest" }, t("install.src.latest"));
  const src = h("select", {}, latest, h("option", { value: "file" }, t("install.src.file")), h("option", { value: "fork" }, t("install.src.fork")));
  const touch = h("input", { type: "checkbox", checked: true });
  const go = h("button", { class: "primary" }, t("install.go"));
  let file = null;
  const betaNote = h("p", { class: "msg warn small", hidden: true }, t("install.beta"));
  fetch("firmware/manifest.json", { cache: "no-store" }).then(r => r.json()).then(m => {
    const beta = /-(beta|rc|alpha)/i.test(m.version);
    latest.textContent = `${t("install.src.latest")} · ${m.version}${beta ? " · beta" : ""}`;
    betaNote.hidden = !beta || src.value !== "latest";
  }).catch(() => {});
  src.onchange = async () => {
    fork.hidden = src.value !== "fork"; info.textContent = "";
    betaNote.hidden = src.value !== "latest" || !/beta/.test(latest.textContent);
    if (src.value === "file") { file = await pickFile(".bin"); info.textContent = file ? file.name : ""; }
  };
  const log = s => { logEl.textContent += s + "\n"; };
  async function getBin() {
    if (src.value === "file") {
      if (!file) throw new Error(t("install.pickbin"));
      return { bin: new Uint8Array(await file.arrayBuffer()), version: file.name };
    }
    let base = "firmware/";
    if (src.value === "fork") {
      const m2 = fork.value.trim().match(/^([\w.-]+)\/([\w.-]+)$/);
      if (!m2) throw new Error(t("install.forkfmt"));
      base = `https://${m2[1]}.github.io/${m2[2]}/firmware/`;
    }
    const man = await (await fetch(base + "manifest.json", { cache: "no-store" })).json();
    if (man.proto !== PROTO) log(t("robot.proto", { r: man.proto, s: PROTO }));
    const bin = new Uint8Array(await (await fetch(base + man.file, { cache: "no-store" })).arrayBuffer());
    const sum = await sha256(bin);
    if (man.sha256 && sum !== man.sha256) throw new Error("download damaged (SHA-256 mismatch): try again");
    return { bin, version: `${man.version} (${man.repo}, sha256 ${sum.slice(0, 12)}…)` };
  }
  go.onclick = async () => {
    go.disabled = true; logEl.textContent = ""; bar.value = 0; bar.hidden = false;
    try {
      if (S.link?.kind === "usb") disconnect();   // the port can't be open twice
      const { bin, version } = await getBin();
      log(`${version}: ${bin.length} bytes`);
      await flash(bin, { log, progress: v => bar.value = v, touch: touch.checked });
      log(t("install.done")); guide?.done("install");
    } catch (e) { log(t("common.error") + ": " + (e.message || e)); }
    go.disabled = false;
  };
  history.replaceState(null, "", "#install");
  dialog(t("install.title"), h("p", { class: "mut" }, t("install.lead")),
    h("ol", { class: "steps" }, h("li", {}, t("install.steps.1")), h("li", {}, t("install.steps.2")), h("li", {}, t("install.steps.3"))),
    h("div", { class: "row" }, h("label", {}, t("install.src")), src, fork), info, betaNote,
    h("label", { class: "chk small" }, touch, t("install.reset")),
    h("div", { class: "row" }, go), bar, logEl,
    h("p", { class: "mut small" }, t("install.cli")));
}

function matchDialog() {
  const today = new Date().toDateString();
  const ck = store.get("matchday", {});
  const ticks = ck.day === today ? ck.ticks || [] : [];
  const state = h("div", { class: "row" });
  const draw = async () => {
    if (!on()) { state.replaceChildren(h("p", { class: "mut small" }, t("match.connect"))); return; }
    const r = await rj("/match");
    state.replaceChildren(
      h("span", { class: "badge2 " + (r.now ? "on" : "") }, t("match.now") + ": " + (r.now ? t("m.on") : t("m.off"))),
      h("span", { class: "badge2 " + (r.next ? "on" : "") }, t("match.next") + ": " + (r.next ? t("m.on") : t("m.off"))),
      h("span", { class: "grow" }),
      r.next ? h("button", { onclick: async () => { await rx("/match?on=0"); draw(); } }, t("match.set.off"))
        : h("button", { class: "primary", onclick: async () => { await rx("/match?on=1"); draw(); } }, t("match.set.on")));
  };
  draw();
  history.replaceState(null, "", "#match");
  dialog(t("match.title"), h("p", { class: "mut" }, t("match.lead")),
    h("ul", {}, h("li", {}, t("match.on")), h("li", {}, t("match.off")), h("li", {}, t("match.both"))),
    section(t("match.site"), state),
    section(t("match.check"), h("div", { class: "col" }, [1, 2, 3, 4].map(i => h("label", { class: "chk" },
      h("input", { type: "checkbox", checked: ticks.includes(i), onchange: e => { const s = new Set(ticks); e.target.checked ? s.add(i) : s.delete(i); ticks.splice(0, ticks.length, ...s); store.set("matchday", { day: today, ticks }); } }),
      t("match.check." + i))))));
}

function keysDialog() {
  dialog(t("map.help"), h("p", { class: "mut" }, t("map.lead")), h("ul", {}, [1, 2, 3, 4, 5, 6].map(i => h("li", {}, t("map.help." + i)))));
}
function helpDialog() {
  history.replaceState(null, "", "#help");
  dialog(t("help.title"),
    ...[1, 2, 3].map(i => h("details", {}, h("summary", {}, t("help.q" + i)), h("p", {}, t("help.a" + i)))),
    section(t("help.dev"), h("p", { html: t("help.dev.text").replace(/(tools\/robodock|firmware\/robodock|v\*)/g, "<code>$1</code>") }),
      h("p", {}, h("a", { href: REPO, target: "_blank", rel: "noopener" }, "GitHub ↗"), " · ",
        h("a", { href: REPO + "/blob/main/docs/getting-started.md", target: "_blank", rel: "noopener" }, t("m.guides") + " ↗"))));
}

// ------------------------------------------------------------------ shell
function renderChrome() { renderMenubar(); renderToolbar(); renderStatus(); }
function renderAll() { renderChrome(); renderRail(); renderPanel(); }
function route() {
  const hsh = location.hash.slice(1);
  const alias = { settings: "tuning", paths: "paths", controller: "controller", robot: "robot", tuning: "tuning", setup: "setup" };
  if (alias[hsh]) showPanel(alias[hsh], true);
  else if (hsh === "install") installDialog();
  else if (hsh === "match") matchDialog();
  else if (hsh === "help") helpDialog();
  else if (hsh === "start" || hsh === "welcome") welcomeDialog();
}
window.addEventListener("hashchange", route);
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
let wasNarrow = narrow();
window.addEventListener("resize", () => {
  if (narrow() !== wasNarrow) { wasNarrow = narrow(); document.body.classList.remove("panel-open"); toggleInsp(false); if (!wasNarrow && UI.panel) document.body.classList.add("panel-open"); renderToolbar(); renderInspHead(); }
});

document.body.classList.toggle("panel-open", !!UI.panel && !narrow());
renderAll();
guide = initGuide({ h, t, store, onChange: () => renderStatus(), actions: {
  install: installDialog,
  connect: () => showPanel("robot", true),
  spin: () => { UI.setupStep = "dirs"; store.set("setupStep", "dirs"); showPanel("setup", true); },
  calibrate: openCalibration,
  example: loadExample,
  play: () => { if (!map) return; map.play(); guide.done("play"); },
} });
// the map's own Play button (field.js) is not wrapped: tick on click
document.addEventListener("click", e => { if (e.target.closest('[data-el="play"]')) guide?.done("play"); });
renderStatus();   // the checklist button
buildMap();
if (location.hash) route();
else if (!store.get("welcomed", 0)) welcomeDialog();
export { crc32, encodeSteps, decodeSteps };   // for tests
