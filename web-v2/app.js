// Robodock v2 alpha test app. Plain on purpose: every firmware feature
// reachable with generic controls, so the foundation can be tested before the
// real UI is designed. Links and pairing come from the v0.2 site (web/link.js).
import { BleLink, UsbLink, DemoLink, login, startPairing, finishPairing } from "../web/link.js";
import { DemoRobot } from "../web/demo.js";

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let link = null, desc = null, params = null, pver = -1, logSince = 0, slotSteps = [];

// ---------------------------------------------------------------- tabs
const TABS = ["status", "settings", "servos", "paths", "tests", "log", "update", "raw"];
$("tabs").innerHTML = TABS.map(t => `<button data-tab="${t}">${t}</button>`).join("");
function show(t) {
  TABS.forEach(x => { $("t-" + x).hidden = x !== t; });
  document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  if (link) ({ settings: loadParams, servos: loadServos, paths: loadSlots }[t]?.());
}
document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => show(b.dataset.tab));
show("status");

// ---------------------------------------------------------------- requests
async function req(path, timeout) {
  if (!link) throw new Error("not connected");
  const r = await link.req(path, timeout);
  if (r.code >= 400) throw new Error(`${path}: ${r.code} ${r.body.trim()}`);
  return r;
}
const json = async p => JSON.parse((await req(p)).body);
function oops(e) { console.error(e); $("who").innerHTML = `<span class="err">${esc(e.message)}</span>`; }
document.addEventListener("click", async e => {
  const p = e.target.dataset?.req;
  if (p) try { await req(p); } catch (x) { oops(x); }
});

// ---------------------------------------------------------------- connect
async function connected(l) {
  link = l;
  if (link.kind === "demo") await link.req("/auth?slot=0&mac=00");   // the demo robot takes any key
  if (await login(link) === "pair") {
    const r = await startPairing(link);
    if (r.code !== 200) throw new Error("pairing refused: " + r.body + " (robot must be in READY)");
    const code = prompt("Type the 6-digit code shown on the robot's OLED");
    if (!/^\d{6}$/.test((code || "").trim())) throw new Error("pairing cancelled");
    const f = await finishPairing(link, (code || "").trim());
    if (f.code !== 200) throw new Error("pairing failed: " + f.body);
    if (await login(link) !== "ok") throw new Error("login failed after pairing");
  }
  link.onBack = () => login(link).catch(oops);
  const h = link.hello;
  $("who").textContent = `${h.name}, ${h.ver || h.fw} over ${link.kind}`;
  desc = await json("/describe");
  pver = -1;
}
const connect = how => async () => { try { await connected(await how()); } catch (e) { oops(e); } };
$("ble").onclick = connect(() => BleLink.pick());
$("usb").onclick = connect(() => UsbLink.pick());
$("demo").onclick = connect(async () => new DemoLink(new DemoRobot()));
if (!BleLink.available()) $("ble").disabled = true;
if (!UsbLink.available()) $("usb").disabled = true;

// ---------------------------------------------------------------- status
const fmt = v => Array.isArray(v) ? v.map(fmt).join(", ") : typeof v === "object" && v ? JSON.stringify(v) : String(v);
const KEYS = ["state", "batt", "sel", "pad", "btns", "yaw", "odom", "enc", "dist", "color", "line", "lerr", "ljn", "servos", "ok", "io", "oled", "psaved", "match", "loop", "heap"];
async function pollStatus() {
  if (!link || document.hidden) return;
  try {
    const s = await json("/status");
    $("raw").textContent = JSON.stringify(s, null, 1);
    $("summary").innerHTML = KEYS.filter(k => k in s).map(k => `<tr><th>${k}</th><td>${esc(fmt(s[k]))}</td></tr>`).join("");
    if (s.pver !== undefined && s.pver !== pver) { pver = s.pver; await loadParams(); }
    if (s.test && s.test[0]) $("testout").textContent = `test #${s.test[0]} ${s.test[1]}: ${s.test[2]}`;
    const sel = $("prog");
    if (params && sel.options.length !== params.autos.length) sel.innerHTML = params.autos.map((a, i) => `<option value="${i}">${esc(a)}</option>`).join("");
    if (s.sel !== undefined && document.activeElement !== sel) sel.value = s.sel;
  } catch (e) { /* robot busy or link down: next poll */ }
}
$("prog").onchange = e => req("/select?i=" + e.target.value).catch(oops);
setInterval(pollStatus, 700);

// ---------------------------------------------------------------- settings (from /describe + /params)
async function loadParams() {
  params = await json("/params");
  const kind = Object.fromEntries((desc?.params || []).map(p => [p.k, p.kind]));
  const groups = {};
  for (const [k, v, min, max, dec, def] of params.params) (groups[kind[k] || "other"] ??= []).push({ k, v, min, max, dec, def });
  $("params").innerHTML = Object.entries(groups).map(([g, ps]) => `<fieldset><legend>${g}</legend><table>${ps.map(p =>
    `<tr><th>${p.k}</th><td><input type="number" data-k="${p.k}" data-dec="${p.dec}" min="${p.min / 10 ** p.dec}" max="${p.max / 10 ** p.dec}" step="${1 / 10 ** p.dec}" value="${p.v / 10 ** p.dec}"></td>
     <td class="muted">${p.min / 10 ** p.dec} .. ${p.max / 10 ** p.dec}, default ${p.def / 10 ** p.dec}</td></tr>`).join("")}</table></fieldset>`).join("");
  $("params").querySelectorAll("input").forEach(i => i.onchange = async () => {
    try { await req(`/set?k=${i.dataset.k}&v=${Math.round(+i.value * 10 ** +i.dataset.dec)}`); } catch (e) { oops(e); }
  });
}
$("save").onclick = () => req("/save").catch(oops);
$("defaults").onclick = () => confirm("All settings back to defaults (not saved until Save)?") && req("/defaults").then(loadParams).catch(oops);
$("reboot").onclick = () => req("/reboot").catch(oops);

// ---------------------------------------------------------------- servos
async function loadServos() {
  const s = await json("/servos");
  $("servos").innerHTML = `<table><tr><th>#</th><th>name</th><th>role</th><th>angle</th><th>lo..hi</th><th>positions</th><th>move to angle</th></tr>${s.servos.map((v, i) =>
    `<tr><td>${i + 1}</td><td>${esc(v.name)}</td><td>${esc(v.role)}</td><td>${v.angle ?? ""}</td><td>${v.lo}..${v.hi}</td>
     <td>${(v.pos || []).map((p, k) => p && p[0] ? `<button data-req="/servo?s=${i}&p=${k}">${esc(p[0])} ${p[1]}</button>` : "").join("")}</td>
     <td><input type="number" min="${v.lo}" max="${v.hi}" value="${v.angle ?? 90}" data-s="${i}"></td></tr>`).join("")}</table>
    <p><button data-req="/servo?grab=1">Grab</button></p>`;
  $("servos").querySelectorAll("input[data-s]").forEach(i => i.onchange = () => req(`/servo?s=${i.dataset.s}&a=${i.value}`).then(loadServos).catch(oops));
}

// ---------------------------------------------------------------- paths (raw steps)
const OPS = () => desc?.slots?.ops || ["move", "servo", "grab", "wait", "face", "arc", "until", "follow", "tpow", "pose", "macro"];
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export const crc32 = b => { let c = 0xFFFFFFFF; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
export function encodeSteps(steps) {
  const b = new Uint8Array(steps.length * 7), dv = new DataView(b.buffer);
  steps.forEach((s, i) => { const o = i * 7; dv.setUint8(o, s.op); dv.setUint8(o + 1, s.flags); dv.setInt16(o + 2, s.a, true); dv.setInt16(o + 4, s.b, true); dv.setInt8(o + 6, s.speed); });
  return b;
}
export function decodeSteps(hex) {
  const b = new Uint8Array(hex.match(/../g)?.map(h => parseInt(h, 16)) || []), dv = new DataView(b.buffer), out = [];
  for (let o = 0; o + 7 <= b.length; o += 7) out.push({ op: dv.getUint8(o), flags: dv.getUint8(o + 1), a: dv.getInt16(o + 2, true), b: dv.getInt16(o + 4, true), speed: dv.getInt8(o + 6) });
  return out;
}
const hexOf = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");

async function loadSlots() {
  const s = await json("/slots");
  $("slotlist").textContent = s.slots.map(x => `${x.i}: ${x.name} (${x.n})`).join(", ") || "none";
  const sel = $("slot");
  if (sel.options.length !== s.max) sel.innerHTML = Array.from({ length: s.max }, (_, i) => `<option>${i}</option>`).join("");
}
function drawSteps() {
  const ops = OPS();
  $("steps").innerHTML = `<tr><th>#</th><th>op</th><th>flags</th><th>a</th><th>b</th><th>speed</th><th></th></tr>` + slotSteps.map((s, i) =>
    `<tr data-i="${i}"><td>${i}</td><td><select data-f="op">${ops.map((o, k) => `<option value="${k}" ${k === s.op ? "selected" : ""}>${o}</option>`).join("")}</select></td>
     ${["flags", "a", "b", "speed"].map(f => `<td><input type="number" data-f="${f}" value="${s[f]}"></td>`).join("")}
     <td><button data-del="${i}">x</button></td></tr>`).join("");
  $("steps").querySelectorAll("[data-f]").forEach(el => el.onchange = () => { slotSteps[+el.closest("tr").dataset.i][el.dataset.f] = +el.value; });
  $("steps").querySelectorAll("[data-del]").forEach(el => el.onclick = () => { slotSteps.splice(+el.dataset.del, 1); drawSteps(); });
}
$("addstep").onclick = () => { slotSteps.push({ op: 0, flags: 0, a: 0, b: 0, speed: 0 }); drawSteps(); };
$("slotread").onclick = async () => {
  try {
    const s = await json("/slot?i=" + $("slot").value);
    $("slotname").value = s.name || ""; slotSteps = decodeSteps(s.d || ""); drawSteps();
  } catch (e) { oops(e); }
};
$("slotclear").onclick = () => req(`/slot?i=${$("slot").value}&clear=1`).then(loadSlots).catch(oops);
$("slotwrite").onclick = async () => {
  try {
    const i = $("slot").value, data = encodeSteps(slotSteps), hex = hexOf(data);
    for (let k = 0; k < slotSteps.length; k += 20) await req(`/slot?i=${i}&at=${k}&d=${hex.slice(k * 14, (k + 20) * 14)}`);
    await req(`/slot?i=${i}&n=${slotSteps.length}&crc=${crc32(data).toString(16).padStart(8, "0")}&name=${encodeURIComponent($("slotname").value || "Path")}`);
    await loadSlots();
  } catch (e) { oops(e); }
};

// ---------------------------------------------------------------- tests, log, raw
$("runtest").onclick = () => req(`/test?id=${$("test").value}&a=${$("ta").value}&b=${$("tb").value}`).catch(oops);
async function pollLog() {
  if (!link || $("t-log").hidden) return;
  try {
    const r = await req(`/log?since=${logSince}`);
    const nl = r.body.indexOf("\n");
    logSince = +r.body.slice(0, nl);
    const text = r.body.slice(nl + 1);
    if (text) { $("log").textContent += text; if ($("logfollow").checked) $("log").scrollTop = 1e9; }
  } catch (e) { /* next time */ }
}
setInterval(pollLog, 1000);
$("logclear").onclick = () => { $("log").textContent = ""; };
$("rqgo").onclick = async () => {
  try { const r = await link.req($("rq").value); $("rqout").textContent = `${r.code} ${r.type}\n${r.body}`; } catch (e) { $("rqout").textContent = e.message; }
};
