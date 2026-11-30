// robodock site: one page (no reloads), so a Bluetooth robot picked once stays
// connected while you move between tabs, and reconnects without the picker.
import { t, LANGS, getLang, setLang } from "./i18n.js";
import { fieldEditor, planSteps, newPlan } from "./field.js";
import { BleLink, UsbLink, DemoLink, Keys, login, startPairing, finishPairing } from "./link.js";
import { DemoRobot } from "./demo.js";
import { flash, canFlash, sha256 } from "./flash.js";
import { preview } from "./preview.js";

const PROTO = 1;                       // protocol this site speaks (firmware config.h PROTO_VERSION)
const PAGES = ["start", "install", "robot", "settings", "controller", "paths", "match", "help"];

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
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const $ = id => document.getElementById(id);
let toastT = 0;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 4000);
}
const fmt = (v, dec) => dec ? (v / 10 ** dec).toFixed(dec) : String(v);
const download = (name, text) => {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
  document.body.append(a); a.click(); a.remove();
};
const pickFile = accept => new Promise(res => {
  const i = h("input", { type: "file", accept, onchange: () => res(i.files[0] || null) });
  i.click();
});

// ------------------------------------------------------------------ state
const S = {
  link: null, state: "off",            // off | connecting | pair | on | lost
  desc: null, params: null, status: null, binds: null, slots: null,
  pairMsg: "", pollT: 0,
};
const rx = async path => {
  const r = await S.link.req(path);
  if (r.code === 401) { S.state = "pair"; render(); throw new Error("not paired"); }
  return r;
};
const rj = async path => {
  const r = await rx(path);
  if (r.code !== 200) throw new Error(r.body.trim());
  return JSON.parse(r.body);
};

// ------------------------------------------------------------------ connection
async function connect(kind) {
  try {
    S.state = "connecting"; renderConn();
    let l;
    if (kind === "demo") l = new DemoLink(new DemoRobot());
    else if (kind === "usb") l = await UsbLink.pick();
    else l = await BleLink.pick();
    attach(l);
    await afterLink();
  } catch (e) {
    S.state = S.link ? S.state : "off";
    if (!/cancel|chose|No port/i.test(String(e))) toast(String(e.message || e));
    renderConn();
  }
}
function attach(l) {
  if (S.link && S.link !== l) S.link.close();
  S.link = l;
  l.onDrop = () => { S.state = "lost"; renderConn(); toast(t("robot.dropped")); };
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
    if (location.hash !== "#robot") location.hash = "#robot";
    render();
    return;
  }
  S.state = "on";
  await loadAll();
  render();
  poll();
}
async function loadAll() {
  S.desc = await rj("/describe");
  S.params = await rj("/params");
  S.binds = await rj("/binds");
  S.slots = await rj("/slots");
}
function disconnect() {
  clearTimeout(S.pollT);
  if (S.link) S.link.close();
  Object.assign(S, { link: null, state: "off", desc: null, params: null, status: null, binds: null, slots: null });
  $("demoBanner").hidden = true;
  render();
}
async function poll() {
  clearTimeout(S.pollT);
  if (S.state !== "on" || !S.link) return;
  if (!document.hidden) {
    try {
      const s = await rj("/status");
      S.status = s;
      if (!s.busy && S.params && s.pver !== S.params.pver) S.params = await rj("/params");
      renderConn();
      pageUpdate?.();
    } catch (e) { /* missed one: try again */ }
  }
  S.pollT = setTimeout(poll, 1000);
}

// ------------------------------------------------------------------ shell
let page = "start", pageUpdate = null;
function renderNav() {
  $("nav").replaceChildren(...PAGES.map(p => h("a", { href: "#" + p, class: p === page ? "on" : "" }, t("nav." + p))));
  const sel = h("select", { "aria-label": t("lang"), title: t("lang"), onchange: () => { setLang(sel.value); render(); } },
    Object.entries(LANGS).map(([k, name]) => h("option", { value: k, selected: k === getLang() }, name)));
  $("lang").replaceChildren(sel);
}
function renderConn() {
  const st = S.state, l = S.link;
  const dot = h("span", { class: "dot " + (st === "on" ? "on" : st === "off" ? "" : "wait") });
  let text;
  if (st === "on") text = (l.name || "") + (S.status?.batt != null ? ` · ${S.status.batt} V` : "");
  else if (st === "off") text = "";
  else text = st === "pair" ? t("robot.pair.title") : st === "lost" ? t("robot.dropped") : "...";
  $("conn").replaceChildren(dot, text ? h("span", {}, text) : h("a", { href: "#robot" }, t("nav.robot")));
}
function render() {
  page = PAGES.includes(location.hash.slice(1)) ? location.hash.slice(1) : "start";
  renderNav(); renderConn();
  pageUpdate = null;
  const m = $("main");
  m.replaceChildren();
  m.classList.toggle("wide", page === "paths");
  ({ start: pStart, install: pInstall, robot: pRobot, settings: pSettings, controller: pController,
     paths: pPaths, match: pMatch, help: pHelp })[page](m);
}
window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });
function needRobot(m) {
  if (S.state === "on" && S.desc) return false;
  m.append(h("div", { class: "card" }, h("p", {}, t("settings.connect")),
    h("a", { class: "btn", href: "#robot" }, t("nav.robot"))));
  return true;
}

// ------------------------------------------------------------------ drawings
// Mini R4 board, ports labelled; `used` maps "M1" -> "left motor".
function boardSvg(used) {
  const svg = [`<svg viewBox="0 0 600 330" role="img" aria-label="Mini R4 ports">`,
    `<rect class="pcb" x="20" y="50" width="380" height="190" rx="12"/>`,
    `<text x="210" y="135" text-anchor="middle" fill="#cfe" font-size="16">MATRIX Mini R4</text>`,
    `<text x="210" y="157" text-anchor="middle" fill="#9cb" font-size="11">UNO R4 WiFi underneath</text>`];
  // [id, x, y, label x, label y, label anchor]: motors on top, servos right, I2C below
  const ports = [];
  for (let i = 1; i <= 4; i++) ports.push(["M" + i, 40 + (i - 1) * 90, 20, 70 + (i - 1) * 90, 12, "middle"]);
  for (let i = 1; i <= 4; i++) ports.push(["RC" + i, 410, 70 + (i - 1) * 40, 480, 88 + (i - 1) * 40, "start"]);
  for (let i = 1; i <= 4; i++) ports.push(["I2C" + i, 40 + (i - 1) * 90, 250, 70 + (i - 1) * 90, 296, "middle"]);
  for (const [id, x, y, lx, ly, anc] of ports) {
    const u = used[id];
    svg.push(`<g class="port${u ? " used" : ""}"><rect x="${x}" y="${y}" width="60" height="28" rx="4"/>` +
      `<text x="${x + 30}" y="${y + 18}" text-anchor="middle">${id}</text>` +
      (u ? `<text class="lab" x="${lx}" y="${ly}" text-anchor="${anc}">${u}</text>` : "") + `</g>`);
  }
  svg.push("</svg>");
  return h("div", { class: "board", html: svg.join("") });
}
function portsFromParams(get) {
  const u = {};
  const put = (k, v) => { u[k] = u[k] ? u[k] + " + " + v : v; };
  put("M" + get("port_mot_l"), "left motor");
  put("M" + get("port_mot_r"), "right motor");
  put("RC" + get("port_grip"), "gripper");
  put("RC" + get("port_arm"), "arm");
  if (get("has_line")) put("I2C" + get("port_line"), "line sensor");
  put("I2C" + get("port_mj5"), "MJ5");
  if (get("has_color")) put("I2C" + get("port_color"), "colour");
  if (get("has_dist")) put("I2C" + get("port_dist"), "distance");
  return u;
}

// MJ5 controller; button index = PSB bit (firmware binds.h).
const PADB = [
  ["select", 225, 112, "r"], ["L3", 205, 200, "c"], ["R3", 335, 200, "c"], ["start", 295, 112, "r"],
  ["▲", 120, 92, "c"], ["▶", 152, 122, "c"], ["▼", 120, 152, "c"], ["◀", 88, 122, "c"],
  ["L2", 85, 18, "s"], ["R2", 395, 18, "s"], ["L1", 85, 48, "s"], ["R1", 395, 48, "s"],
  ["△", 420, 92, "c"], ["○", 452, 122, "c"], ["✕", 420, 152, "c"], ["□", 388, 122, "c"],
];
function padSvg(sel) {
  const parts = [`<svg viewBox="0 0 540 250" role="img" aria-label="MJ5 controller">`,
    `<path class="body" d="M70 70 Q40 70 30 120 L20 200 Q20 240 60 240 Q95 240 120 200 L160 170 L380 170 L420 200 Q445 240 480 240 Q520 240 520 200 L510 120 Q500 70 470 70 Z"/>`];
  PADB.forEach(([lab, x, y, shape], i) => {
    const cls = "b" + (i === sel ? " sel" : "") + (i === 12 || i === 13 ? " fixed" : "");
    let g;
    if (shape === "s") g = `<rect x="${x}" y="${y}" width="60" height="24" rx="8"/><text x="${x + 30}" y="${y + 16}" text-anchor="middle">${lab}</text>`;
    else if (shape === "r") g = `<rect x="${x}" y="${y}" width="40" height="16" rx="8"/><text x="${x + 20}" y="${y + 12}" text-anchor="middle" font-size="9">${lab}</text>`;
    else g = `<circle cx="${x}" cy="${y}" r="${lab.length > 1 ? 22 : 15}"/><text x="${x}" y="${y + 4}" text-anchor="middle">${lab}</text>`;
    parts.push(`<g class="${cls}" data-b="${i}" tabindex="0">${g}</g>`);
  });
  parts.push(`<circle cx="205" cy="200" r="30" fill="none" stroke="var(--line)"/><circle cx="335" cy="200" r="30" fill="none" stroke="var(--line)"/></svg>`);
  return parts.join("");
}

// ------------------------------------------------------------------ pages
function pStart(m) {
  const def = { port_mot_l: 2, port_mot_r: 1, port_grip: 4, port_arm: 3, port_line: 1, port_mj5: 2, port_color: 3, port_dist: 4, has_line: 1, has_color: 1, has_dist: 1 };
  m.append(
    h("h1", {}, t("start.title")), h("p", { class: "lead" }, t("start.lead")),
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h2", {}, t("start.works")),
        h("ul", {}, h("li", {}, t("start.works.desktop")), h("li", {}, t("start.works.android")), h("li", {}, t("start.works.ios")))),
      h("div", { class: "card" }, h("h2", {}, t("start.need")),
        h("ul", {}, h("li", {}, t("start.need.1")), h("li", {}, t("start.need.2")), h("li", {}, t("start.need.3"))))),
    h("div", { class: "card" }, h("h2", {}, t("start.wiring")), boardSvg(portsFromParams(k => def[k])),
      h("p", { class: "msg" }, t("start.mj5")), h("p", { class: "mut small" }, t("start.wiring.note"))),
    h("p", {}, h("a", { class: "btn primary", href: "#install" }, t("start.next"))));
}

function pInstall(m) {
  m.append(h("h1", {}, t("install.title")), h("p", { class: "lead" }, t("install.lead")));
  if (!canFlash()) { m.append(h("p", { class: "msg warn" }, t("install.noserial"))); return; }
  const info = h("p", { class: "mut small" }), logEl = h("pre", { class: "log" }), bar = h("progress", { max: 1, value: 0 });
  const fork = h("input", { placeholder: t("install.fork.ph"), size: 24 });
  const src = h("select", {}, h("option", { value: "latest" }, t("install.src.latest")),
    h("option", { value: "file" }, t("install.src.file")), h("option", { value: "fork" }, t("install.src.fork")));
  const touch = h("input", { type: "checkbox", checked: true });
  const go = h("button", { class: "primary" }, t("install.go"));
  let file = null;
  const showSrc = () => { fork.hidden = src.value !== "fork"; };
  src.onchange = async () => { showSrc(); if (src.value === "file") { file = await pickFile(".bin"); info.textContent = file ? file.name : ""; } };
  showSrc();
  const log = s => { logEl.textContent += s + "\n"; };

  async function getBin() {
    if (src.value === "file") {
      if (!file) throw new Error("pick a .bin file");
      return { bin: new Uint8Array(await file.arrayBuffer()), version: file.name };
    }
    let base = "firmware/";
    if (src.value === "fork") {
      const m2 = fork.value.trim().match(/^([\w.-]+)\/([\w.-]+)$/);
      if (!m2) throw new Error("write it as owner/repo");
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
    go.disabled = true; logEl.textContent = ""; bar.value = 0;
    try {
      if (S.link?.kind === "usb") disconnect();   // the port can't be open twice
      const { bin, version } = await getBin();
      log(`${version}: ${bin.length} bytes`);
      await flash(bin, { log, progress: v => bar.value = v, touch: touch.checked });
      log(t("install.done"));
    } catch (e) { log(t("common.error") + ": " + (e.message || e)); }
    go.disabled = false;
  };
  m.append(h("div", { class: "card" },
    h("ol", { class: "steps" }, h("li", {}, t("install.steps.1")), h("li", {}, t("install.steps.2")), h("li", {}, t("install.steps.3"))),
    h("div", { class: "row" }, h("label", {}, t("install.src") + " "), src, fork), info,
    h("label", { class: "chk small" }, touch, t("install.reset")),
    h("p", {}, go), bar, logEl),
    h("p", { class: "mut small" }, t("install.cli")));
}

function pRobot(m) {
  m.append(h("h1", {}, t("robot.title")));
  const btns = h("div", { class: "row" },
    !S.link && BleLink.available() && h("button", { class: "primary", onclick: () => connect("ble") }, t("robot.connect.ble")),
    !S.link && UsbLink.available() && h("button", { onclick: () => connect("usb") }, t("robot.connect.usb")),
    !S.link && h("button", { onclick: () => connect("demo") }, t("robot.connect.demo")),
    S.link && h("button", { onclick: disconnect }, t("robot.disconnect")));
  m.append(h("div", { class: "card" }, btns, !S.link && BleLink.available() && h("p", { class: "mut small" }, t("robot.picker"))));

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
    m.append(h("div", { class: "card" }, h("h2", {}, t("robot.pair.title")), h("p", {}, t("robot.pair.text")), demoCode,
      h("div", { class: "row" }, code, h("button", { class: "primary", onclick: go }, t("robot.pair.go")),
        h("button", { onclick: async () => { const r = await startPairing(S.link); msg.className = r.code === 200 ? "" : "msg warn"; msg.textContent = r.code === 200 ? "" : t("robot.pair.ready"); } }, t("robot.pair.again"))), msg));
    setTimeout(() => code.focus(), 50);
  }

  if (S.state === "on" && S.desc) {
    const hello = S.link.hello || {};
    if (hello.proto !== PROTO) m.append(h("p", { class: "msg warn" }, t("robot.proto", { r: hello.proto, s: PROTO })));
    const dl = h("dl", { class: "kv" }), oled = h("div", { class: "oled" }), sel = h("select");
    const warn = h("p", { class: "msg warn", hidden: true }, t("robot.lowbatt"));
    sel.onchange = () => rx("/select?i=" + sel.value);
    const upd = () => {
      const s = S.status;
      if (!s) return;
      if (s.busy) { dl.replaceChildren(h("dt", {}, t("robot.state")), h("dd", {}, s.state)); return; }
      dl.replaceChildren(
        h("dt", {}, t("robot.name")), h("dd", {}, hello.name || S.link.name),
        h("dt", {}, t("robot.state")), h("dd", {}, s.state),
        h("dt", {}, t("robot.batt")), h("dd", {}, s.batt + " V"),
        h("dt", {}, t("robot.fw")), h("dd", {}, `${s.build} · proto ${hello.proto}`),
        h("dt", {}, t("robot.link")), h("dd", {}, S.link.kind),
        h("dt", {}, t("robot.mj5")), h("dd", {}, s.pad ? "OK" : "-"));
      oled.textContent = (s.oled || []).join("\n");
      warn.hidden = !(s.batt < 6);
      if (document.activeElement !== sel) {
        sel.replaceChildren(...S.params.autos.map((a, i) => h("option", { value: i, selected: i === s.sel }, `${i}: ${a}`)));
      }
    };
    pageUpdate = upd;
    m.append(h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h2", {}, t("robot.status")), dl, warn),
      h("div", { class: "card" }, h("h2", {}, t("robot.screen")), oled,
        h("h2", {}, t("robot.auto")), sel)));
    m.append(h("div", { class: "card row" },
      h("button", { onclick: backup }, t("robot.backup")),
      h("button", { onclick: restore }, t("robot.restore")),
      h("button", { onclick: () => rx("/reboot") }, t("robot.reboot")),
      h("button", { class: "danger", onclick: async () => { if (confirm(t("robot.unpair.ask"))) { await rx("/unpair"); Keys.forget(S.link.name); } } }, t("robot.unpair"))));
    upd();
  }

  const known = Keys.all();
  const names = Object.keys(known).sort();
  m.append(h("div", { class: "card" }, h("h2", {}, t("robot.remembered")),
    names.length ? h("ul", {}, names.map(n => h("li", { class: "row" }, h("span", {}, n),
      h("span", { class: "mut small" }, new Date(known[n].seen || 0).toLocaleDateString()),
      h("button", { onclick: () => { Keys.forget(n); render(); } }, t("robot.forget"))))) : h("p", { class: "mut" }, t("robot.none"))));
}

// Backup: same JSON as `tools/robodock backup`.
async function backup() {
  const hello = S.link.hello || {};
  const slots = [];
  for (const s of (await rj("/slots")).slots) slots.push(await rj("/slot?i=" + s.i));
  const out = {
    robodock_backup: 1, name: hello.name, fw: hello.fw, proto: hello.proto, saved: new Date().toISOString(),
    params: Object.fromEntries((await rj("/params")).params.map(p => [p[0], p[1]])),
    binds: await rj("/binds"), slots, match: (await rj("/match")).next,
  };
  download(`${hello.name}-backup.json`, JSON.stringify(out, null, 1));
}
async function restore() {
  const f = await pickFile(".json");
  if (!f) return;
  try {
    const b = JSON.parse(await f.text());
    if (b.robodock_backup !== 1) throw new Error("not a robodock backup");
    const known = new Set(S.params.params.map(p => p[0]));
    for (const [k, v] of Object.entries(b.params)) if (known.has(k)) await rx(`/set?k=${k}&v=${v | 0}`);
    for (let i = 0; i < 16; i++) if (i !== 12 && i !== 13) await rx(`/bind?b=${i}&a=${b.binds.map[i] | 0}`);
    for (let i = 0; i < b.binds.macros.length; i++) await rx(`/macro?i=${i}&d=${b.binds.macros[i]}`);
    const have = new Set(S.slots.slots.map(s => s.i));
    for (const s of b.slots) { await sendSlot(s.i, unhex(s.d), s.name); have.delete(s.i); }
    for (const i of have) await rx(`/slot?i=${i}&clear=1`);
    await rx(`/match?on=${b.match ? 1 : 0}`);
    await rx("/save");
    await loadAll();
    toast(t("robot.restored"));
  } catch (e) { toast(t("common.error") + ": " + e.message); }
}

function pSettings(m) {
  m.append(h("h1", {}, t("settings.title")));
  if (needRobot(m)) return;
  const pv = Object.fromEntries(S.params.params.map(p => [p[0], p]));
  const get = k => pv[k]?.[1];
  const timers = {};
  const set = (k, raw) => {
    pv[k][1] = raw;
    clearTimeout(timers[k]);
    timers[k] = setTimeout(() => rx(`/set?k=${k}&v=${raw}`), 120);
  };
  const saveMsg = h("p", { class: "msg", hidden: true }, t("settings.unsaved"));
  const board = h("div");
  const drawBoard = () => board.replaceChildren(boardSvg(portsFromParams(get)));

  function row(d) {
    const p = pv[d.k];
    if (!p) return null;
    const [k, v, lo, hi, dec, def] = p;
    const el = h("div", { class: "param" + (v !== def ? " changed" : "") });
    const num = h("input", { type: "number", min: lo / 10 ** dec, max: hi / 10 ** dec, step: dec ? 1 / 10 ** dec : 1, value: fmt(v, dec) });
    const rng = h("input", { type: "range", min: lo, max: hi, value: v });
    const apply = raw => {
      raw = Math.max(lo, Math.min(hi, Math.round(raw)));
      num.value = fmt(raw, dec); rng.value = raw;
      el.classList.toggle("changed", raw !== def);
      set(k, raw);
      if (k.startsWith("port_") || k.startsWith("has_")) drawBoard();
    };
    num.onchange = () => apply(parseFloat(num.value) * 10 ** dec);
    rng.oninput = () => apply(+rng.value);
    let ctl = [rng, num];
    if (lo === -1 && hi === 1) {        // a direction sign
      const s = h("select", { onchange: () => apply(+s.value) }, h("option", { value: 1, selected: v === 1 }, "normal (+1)"), h("option", { value: -1, selected: v === -1 }, "reversed (-1)"));
      ctl = [h("span"), s];
    } else if (lo === 0 && hi === 1 && !dec) {   // on / off (has_*, cal_mot_* = reversed)
      const c = h("input", { type: "checkbox", checked: !!v, onchange: () => apply(c.checked ? 1 : 0) });
      ctl = [h("span"), c];
    } else if (k.startsWith("port_")) {
      const pre = /mot/.test(k) ? "M" : /grip|arm/.test(k) ? "RC" : "I2C";
      const s = h("select", { onchange: () => apply(+s.value) }, [1, 2, 3, 4].map(i => h("option", { value: i, selected: v === i }, pre + i)));
      ctl = [h("span"), s];
    }
    el.append(h("div", { class: "k" }, k, v !== def ? h("small", {}, "default " + fmt(def, dec)) : null), ...ctl);
    return el;
  }
  const live = S.desc.params.filter(d => d.kind === "live" && !d.k.startsWith("port_"));
  const ports = S.desc.params.filter(d => d.k.startsWith("port_"));
  const has = S.desc.params.filter(d => d.k.startsWith("has_"));
  const setup = S.desc.params.filter(d => d.kind === "setup" && !d.k.startsWith("port_") && !d.k.startsWith("has_"));

  const actions = h("div", { class: "row" },
    h("button", { class: "primary", onclick: async () => { const r = await rx("/save"); toast(r.code === 200 ? t("settings.saved") : r.body); } }, t("settings.save")),
    h("button", { onclick: async () => { await rx("/save"); await rx("/reboot"); toast(t("settings.saved")); } }, t("settings.restart")),
    h("button", { class: "danger", onclick: async () => { if (confirm(t("settings.defaults.ask"))) { await rx("/defaults"); S.params = await rj("/params"); render(); } } }, t("settings.defaults")));
  m.append(h("div", { class: "card" }, actions, saveMsg));

  // line sensor
  const bars = h("div", { class: "bars" }), lmsg = h("p", { class: "mut small" });
  let cal = false;
  const calBtn = h("button", {}, t("settings.line.cal"));
  calBtn.onclick = async () => {
    cal = !cal;
    const r = await rx("/line?cal=" + (cal ? 1 : 0));
    if (r.code !== 200) { cal = false; toast(t("settings.line.none")); }
    calBtn.textContent = t(cal ? "settings.line.calstop" : "settings.line.cal");
    lmsg.textContent = cal ? t("settings.line.calhelp") : "";
  };
  const lineCard = h("div", { class: "card" }, h("h2", {}, t("settings.line")), bars,
    h("div", { class: "bar-labels" }, [...Array(10)].map((_, i) => h("span", {}, i + 1))), h("div", { class: "row" }, calBtn), lmsg);

  m.append(
    h("div", { class: "card" }, h("h2", {}, t("settings.live")), live.map(row)),
    lineCard,
    h("div", { class: "card" }, h("h2", {}, t("settings.ports")), board, ports.map(row),
      h("h2", {}, t("settings.sensors")), has.map(row)),
    h("div", { class: "card" }, h("h2", {}, t("settings.setup")), setup.map(row)));
  drawBoard();
  pageUpdate = () => {
    const s = S.status;
    if (!s || s.busy) return;
    saveMsg.hidden = s.psaved !== false;
    if (s.line) bars.replaceChildren(...s.line.map(v => h("div", { style: `height:${Math.max(2, v)}%` })));
    else if (!cal) lmsg.textContent = t("settings.line.none");
  };
  pageUpdate();
}

function pController(m) {
  m.append(h("h1", {}, t("ctl.title")), h("p", { class: "lead" }, t("ctl.lead")));
  if (needRobot(m)) return;
  const B = S.desc.binds;
  let sel = -1;
  const pad = h("div", { class: "pad" });
  const side = h("div");
  const actName = a => t("act." + B.actions[a]);
  const draw = () => {
    pad.innerHTML = padSvg(sel);
    pad.querySelectorAll(".b").forEach(g => {
      const i = +g.dataset.b;
      const pick = () => { sel = i; draw(); };
      g.addEventListener("click", pick);
      g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") pick(); });
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
      title.textContent = i === 12 ? t("act.activate") : i === 13 ? t("act.estop") : actName(S.binds.map[i]);
      g.append(title);
    });
    if (sel < 0) { side.replaceChildren(); return; }
    if (sel === 12 || sel === 13) {
      side.replaceChildren(h("p", {}, h("b", {}, B.buttons[sel]), " — ", t(sel === 12 ? "act.activate" : "act.estop"), " ", h("span", { class: "mut" }, "(" + t("ctl.fixed") + ")")));
      return;
    }
    const s = h("select", {}, B.actions.map((a, i) => h("option", { value: i, selected: S.binds.map[sel] === i }, actName(i))));
    s.onchange = async () => { const r = await rx(`/bind?b=${sel}&a=${s.value}`); if (r.code === 200) { S.binds.map[sel] = +s.value; draw(); table(); } else toast(r.body); };
    side.replaceChildren(h("div", { class: "row" }, h("b", {}, t("ctl.button") + ": " + B.buttons[sel]), h("span", {}, t("ctl.action")), s));
  };
  const tbl = h("table");
  const table = () => tbl.replaceChildren(h("tr", {}, h("th", {}, t("ctl.button")), h("th", {}, t("ctl.action"))),
    ...B.buttons.map((b, i) => h("tr", {}, h("td", {}, b), h("td", { class: i === 12 || i === 13 ? "mut" : "" },
      i === 12 ? t("act.activate") : i === 13 ? t("act.estop") : actName(S.binds.map[i])))));
  pageUpdate = () => {
    const held = S.status?.btns || 0;
    pad.querySelectorAll(".b").forEach(g => g.classList.toggle("held", !!(held & (1 << +g.dataset.b))));
  };
  draw(); table();
  m.append(h("div", { class: "card" }, pad, side,
    h("div", { class: "row" }, h("button", { onclick: async () => { await rx("/bind?defaults=1"); S.binds = await rj("/binds"); draw(); table(); } }, t("ctl.defaults")),
      h("button", { class: "primary", onclick: async () => { const r = await rx("/save"); toast(r.code === 200 ? t("settings.saved") : r.body); } }, t("settings.save")))),
    h("details", { class: "card" }, h("summary", {}, t("ctl.button") + " / " + t("ctl.action")), tbl));

  // macros
  const mc = h("div", { class: "card" }, h("h2", {}, t("ctl.macros")), h("p", { class: "mut small" }, t("ctl.macros.lead")));
  for (let mi = 0; mi < B.macros; mi++) mc.append(macroEditor(mi, B));
  m.append(mc);
}
function macroEditor(mi, B) {
  const decode = hx => (hx.match(/.{6}/g) || []).map(s => ({ op: parseInt(s.slice(0, 2), 16), arg: parseInt(s.slice(4, 6) + s.slice(2, 4), 16) }));
  const encode = steps => steps.filter(s => s.op).map(s => [s.op, s.arg & 255, s.arg >> 8].map(x => x.toString(16).padStart(2, "0")).join("")).join("");
  let steps = decode(S.binds.macros[mi] || "");
  const box = h("div");
  const send = async () => {
    const d = encode(steps);
    const r = await rx(`/macro?i=${mi}&d=${d}`);
    if (r.code === 200) S.binds.macros[mi] = d; else toast(r.body);
  };
  const draw = () => {
    box.replaceChildren(h("h2", {}, t("act.macro" + (mi + 1))),
      ...steps.map((s, k) => {
        const op = h("select", { onchange: () => { s.op = +op.value; draw(); send(); } },
          B.ops.map((o, i) => i ? h("option", { value: i, selected: s.op === i }, t("op." + o)) : null));
        const needsArg = B.ops[s.op] === "wait" || B.ops[s.op] === "beep";
        const arg = h("input", { type: "number", min: 0, max: 10000, step: 50, value: s.arg, hidden: !needsArg, onchange: () => { s.arg = Math.max(0, Math.min(10000, +arg.value | 0)); send(); } });
        return h("div", { class: "row" }, h("span", { class: "mut" }, k + 1 + "."), op, arg,
          h("button", { onclick: () => { steps.splice(k, 1); draw(); send(); } }, "×"));
      }),
      h("div", { class: "row" },
        steps.length < B.steps && h("button", { onclick: () => { steps.push({ op: B.ops.indexOf("wait"), arg: 300 }); draw(); send(); } }, t("ctl.macro.add")),
        steps.length > 0 && h("button", { onclick: async () => { const r = await rx(`/macro?i=${mi}&run=1`); if (r.code !== 200) toast(t("ctl.macro.tryerr")); } }, t("ctl.macro.try"))));
  };
  draw();
  return box;
}

// ------------------------------------------------------------------ paths
const OPS = ["move", "open", "close", "arm_up", "arm_down", "wait", "face", "arc"];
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
  const r = await rx(`/slot?i=${i}&n=${n}&crc=${crc32(data).toString(16).padStart(8, "0")}&name=${encodeURIComponent(name.slice(0, 15))}`);
  if (r.code === 409) throw new Error(t("paths.crc"));
  if (r.code !== 200) throw new Error(r.body);
}

// The path being edited. With `plan` it is drawn on the field map and `steps`
// follow from it; without, the steps are edited by hand.
const mapDraft = () => { const plan = newPlan(); return { name: "My path", plan, steps: stepsOf(plan) }; };
const stepsOf = plan => planSteps(plan).map(({ src, ...s }) => s);
let draft = (() => {
  try {
    const d = JSON.parse(localStorage.getItem("robodock.draft"));
    const oldDefault = d && !d.plan && JSON.stringify(d.steps) === '[{"op":0,"flags":0,"a":500,"b":0,"speed":0},{"op":2,"flags":0,"a":0,"b":0,"speed":0}]';
    return oldDefault ? null : d;
  } catch (e) { return null; }
})() || mapDraft();
const keepDraft = () => { try { localStorage.setItem("robodock.draft", JSON.stringify(draft)); } catch (e) {} };

function pPaths(m) {
  m.append(h("h1", {}, t("paths.title")), h("p", { class: "lead" }, t("paths.lead")));
  const mapCard = h("div", { class: "card wide" });
  const ed = h("div", { class: "card" });
  const pvBox = h("div", { class: "pv-box" });
  let pv = null, curRows = [];
  const redraw = () => {
    pv?.stop();
    if (draft.plan) return;
    pv = preview(pvBox, draft.steps, { length: 200, width: 180,
      onStep: k => curRows.forEach((r, i) => r.classList.toggle("now", i === k)) });
  };
  const pvCard = h("div", { class: "card" }, h("h2", {}, t("paths.preview")), pvBox,
    h("div", { class: "row" }, h("button", { onclick: () => pv?.play() }, t("paths.play")),
      h("span", { class: "mut small" }, t("paths.preview.note"))));
  const drawMap = () => {
    pvCard.hidden = !!draft.plan;
    if (!draft.plan) {
      mapCard.replaceChildren(h("h2", {}, t("map.title")), h("p", { class: "mut" }, t("map.handmode")),
        h("button", { onclick: () => { if (draft.steps.length && !confirm(t("map.redraw.ask"))) return; const d = mapDraft(); draft = { ...d, name: draft.name }; keepDraft(); drawMap(); drawEditor(); } }, t("map.draw")));
      return;
    }
    const box = h("div");
    mapCard.replaceChildren(h("h2", {}, t("map.title")), h("p", { class: "mut small" }, t("map.lead")), box);
    fieldEditor(box, draft.plan, plan => { draft.steps = stepsOf(plan); keepDraft(); drawEditor(); });
  };
  const loadDraft = d => { draft = d; keepDraft(); drawMap(); drawEditor(); };
  const drawEditor = () => {
    const fromMap = !!draft.plan;
    const name = h("input", { value: draft.name, maxlength: 15, oninput: () => { draft.name = name.value; keepDraft(); } });
    const rows = draft.steps.map((s, k) => {
      const num = (key, lo, hi) => h("input", { type: "number", min: lo, max: hi, value: s[key], disabled: fromMap, onchange: e => { s[key] = Math.max(lo, Math.min(hi, +e.target.value | 0)); keepDraft(); redraw(); } });
      const op = h("select", { disabled: fromMap, onchange: () => { s.op = +op.value; keepDraft(); drawEditor(); } }, OPS.map((o, i) => h("option", { value: i, selected: s.op === i }, t("pop." + o))));
      const flag = (bit, key) => h("label", { class: "chk small" }, h("input", { type: "checkbox", disabled: fromMap, checked: !!(s.flags & bit), onchange: e => { s.flags = e.target.checked ? s.flags | bit : s.flags & ~bit; keepDraft(); redraw(); } }), t("flag." + key));
      const uses = { a: [0, 5, 6, 7].includes(s.op), b: [0, 7].includes(s.op), sp: [0, 7].includes(s.op) };
      return h("tr", {}, h("td", {}, k + 1), h("td", {}, op),
        h("td", {}, uses.a ? num("a", -32000, 32000) : ""), h("td", {}, uses.b ? num("b", -32000, 32000) : ""),
        h("td", {}, uses.sp ? num("speed", 0, 100) : ""),
        h("td", {}, s.op === 0 ? [flag(1, "rev"), flag(4, "flow")] : s.op === 7 ? flag(1, "rev") : s.op >= 1 && s.op <= 4 ? flag(2, "nowait") : ""),
        h("td", {}, fromMap ? "" : h("button", { onclick: () => { draft.steps.splice(k, 1); keepDraft(); drawEditor(); } }, "×")));
    });
    const slot = h("select", {}, [...Array(8)].map((_, i) => {
      const u = S.slots?.slots.find(s => s.i === i);
      return h("option", { value: i }, `${i + 1}: ${u ? u.name : t("paths.empty")}`);
    }));
    const tooMany = draft.steps.length > 40;
    const send = h("button", { class: "primary", disabled: S.state !== "on" || tooMany || !draft.steps.length }, t("paths.send"));
    send.onclick = async () => {
      try {
        await sendSlot(+slot.value, encodeSteps(draft.steps), draft.name || "Path");
        S.slots = await rj("/slots"); S.params = await rj("/params"); toast(t("paths.sent")); render();
      } catch (e) { toast(e.message); }
    };
    ed.replaceChildren(h("h2", {}, t("paths.editor")),
      h("div", { class: "row" }, h("label", {}, t("paths.name")), name,
        h("button", { onclick: async () => { const f = await pickFile(".json"); if (!f) return; try { const j = JSON.parse(await f.text()); loadDraft({ name: j.name || "Path", steps: j.plan ? stepsOf(j.plan) : j.steps, plan: j.plan }); } catch (e) { toast(e.message); } } }, t("paths.open")),
        h("button", { onclick: () => download((draft.name || "path") + ".json", JSON.stringify({ robodock_path: 1, ...draft }, null, 1)) }, t("paths.save"))),
      S.state === "on" ? h("div", { class: "row" }, slot, send) : h("p", { class: "mut small" }, t("settings.connect")),
      tooMany ? h("p", { class: "small", style: "color:var(--bad)" }, t("map.toomany", { n: draft.steps.length })) : "",
      h("details", { open: !fromMap }, h("summary", {}, `${t("paths.steplist")} · ${draft.steps.length} / 40 ${t("paths.steps")}`),
        fromMap && h("p", { class: "mut small" }, t("map.fromplan"), " ",
          h("button", { onclick: () => { if (!confirm(t("map.detach.ask"))) return; delete draft.plan; keepDraft(); drawMap(); drawEditor(); } }, t("map.detach"))),
        h("div", { class: "steps-wrap" }, h("table", {},
          h("tr", {}, h("th", {}, "#"), h("th", {}, t("paths.col.op")), h("th", {}, t("paths.col.a")), h("th", {}, t("paths.col.b")), h("th", {}, t("paths.col.speed")), h("th", {}, t("paths.col.flags")), h("th")),
          rows)),
        !fromMap && h("div", { class: "row" },
          draft.steps.length < 40 && h("button", { onclick: () => { draft.steps.push({ op: 0, flags: 0, a: 0, b: 0, speed: 0 }); keepDraft(); drawEditor(); } }, t("paths.add")))));
    curRows = rows;
    redraw();
  };
  drawMap();
  drawEditor();

  m.append(mapCard, ed, pvCard);
  if (S.state === "on" && S.slots) {
    const list = h("div", { class: "card" }, h("h2", {}, t("paths.slots")));
    for (let i = 0; i < S.slots.max; i++) {
      const u = S.slots.slots.find(s => s.i === i);
      list.append(h("div", { class: "row", style: "padding:4px 0;border-bottom:1px solid var(--line)" },
        h("b", {}, i + 1 + "."), h("span", { class: u ? "" : "mut" }, u ? `${u.name} · ${u.n} ${t("paths.steps")}` : t("paths.empty")),
        u && h("button", { onclick: async () => { const s = await rj("/slot?i=" + i); loadDraft({ name: s.name, steps: decodeSteps(unhex(s.d)) }); window.scrollTo(0, 0); } }, t("paths.edit")),
        u && h("button", { class: "danger", onclick: async () => { if (!confirm(t("paths.delete.ask").replace("{n}", u.name))) return; await rx(`/slot?i=${i}&clear=1`); S.slots = await rj("/slots"); S.params = await rj("/params"); render(); } }, t("paths.delete"))));
    }
    m.append(list);
  }
}

function pMatch(m) {
  m.append(h("h1", {}, t("match.title")), h("p", { class: "lead" }, t("match.lead")),
    h("div", { class: "card" }, h("ul", {}, h("li", {}, t("match.on")), h("li", {}, t("match.off")), h("li", {}, t("match.both")))));
  if (S.state === "on") {
    const box = h("div", { class: "card" });
    const draw = async () => {
      const r = await rj("/match");
      box.replaceChildren(h("p", {}, t("match.site")),
        h("dl", { class: "kv" }, h("dt", {}, t("match.now")), h("dd", {}, r.now ? "ON" : "off"), h("dt", {}, t("match.next")), h("dd", {}, r.next ? "ON" : "off")),
        h("div", { class: "row" }, h("button", { class: "primary", onclick: async () => { await rx("/match?on=1"); draw(); } }, t("match.set.on")),
          h("button", { onclick: async () => { await rx("/match?on=0"); draw(); } }, t("match.set.off"))));
    };
    draw();
    m.append(box);
  }
  m.append(h("div", { class: "card" }, h("h2", {}, t("match.check")),
    h("ul", { style: "list-style:none;padding:0" }, [1, 2, 3, 4].map(i => h("li", {}, h("label", { class: "chk" }, h("input", { type: "checkbox" }), t("match.check." + i)))))));
}

function pHelp(m) {
  m.append(h("h1", {}, t("help.title")),
    ...[1, 2, 3].map(i => h("details", { class: "card" }, h("summary", {}, t("help.q" + i)), h("p", {}, t("help.a" + i)))),
    h("div", { class: "card" }, h("h2", {}, t("help.dev")), h("p", {}, t("help.dev.text"))));
}

document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
render();
export { crc32, encodeSteps, decodeSteps };   // for tests
