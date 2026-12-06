// Robodock v2 alpha test app. Plain on purpose: every firmware feature
// reachable with generic controls, so the foundation can be tested before the
// real UI is designed. Links and pairing come from the v0.2 site (web/link.js).
import { BleLink, UsbLink, DemoLink, login, startPairing, finishPairing } from "./link.js";
import { DemoRobot } from "./demo.js";
import { crc32, encodeSteps, decodeSteps } from "./steps.js";
import { setupLive } from "./live.js";

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let link = null, desc = null, params = null, pver = -1, logSince = 0, slotSteps = [];

// ---------------------------------------------------------------- tabs
const TABS = ["status", "live", "drive", "match", "setup", "settings", "servos", "paths", "tests", "log", "update", "raw"];
const tabHooks = {};
$("tabs").innerHTML = TABS.map(t => `<button data-tab="${t}">${t}</button>`).join("");
function show(t) {
  TABS.forEach(x => { $("t-" + x).hidden = x !== t; });
  document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  if (link) ({ settings: loadParams, servos: loadServos, paths: loadSlots, setup: () => loadParams().then(drawSetup).then(() => loadServoCfg()) }[t]?.());
  if (link) Promise.resolve(tabHooks[t]?.()).catch(oops);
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
// JSON with the request and the start of the reply in the error, so a bad reply can be traced
export function parseJson(body, path) {
  try { return JSON.parse(body); }
  catch (e) { throw new Error(`${path}: bad JSON (${e.message}): ${JSON.stringify(body.slice(0, 120))}`); }
}
const json = async p => parseJson((await req(p)).body, p);
function oops(e) { console.error(e); $("who").innerHTML = `<span class="err">${esc(e.message)}</span>`; }
document.addEventListener("click", async e => {
  const p = e.target.dataset?.req;
  if (p) try { await req(p); } catch (x) { oops(x); }
});

// ---------------------------------------------------------------- connect
async function connected(l) {
  const old = link;
  link = l;
  $("who").textContent = "connecting...";            // an error from the last link must not stay on screen
  if (old && old !== l) { old.onDrop = old.onBack = null; try { await old.close(); } catch (e) {} }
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
  $("who").textContent = `${h.name}, ${h.ver || h.fw}${h.io ? " + " + h.io : ""} over ${link.kind}`;
  if ((h.proto || 0) < 3) $("who").innerHTML += ` <span class="err">old firmware (protocol ${h.proto}): update it, this page needs protocol 3</span>`;
  desc = await json("/describe");
  pver = -1;
}
setupLive({ req, json, link: () => link, oops, esc, desc: () => desc, params: () => params, onTab: (t, fn) => { tabHooks[t] = fn; } });
const connect = how => async () => { try { await connected(await how()); } catch (e) { oops(e); } };
$("ble").onclick = connect(() => BleLink.pick());
$("usb").onclick = connect(() => UsbLink.pick());
$("demo").onclick = connect(async () => new DemoLink(new DemoRobot()));
if (!BleLink.available()) $("ble").disabled = true;
if (!UsbLink.available()) $("usb").disabled = true;

// ---------------------------------------------------------------- status
const fmt = v => Array.isArray(v) ? v.map(fmt).join(", ") : typeof v === "object" && v ? JSON.stringify(v) : String(v);
const KEYS = ["state", "batt", "sel", "pad", "rcv", "btns", "yaw", "odom", "enc", "dist", "color", "line", "lerr", "ljn", "servos", "ok", "io", "oled", "psaved", "match", "loop", "heap"];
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
    if (document.activeElement !== $("match")) json("/match").then(m => { $("match").checked = m.next; }).catch(() => {});
  } catch (e) { /* robot busy or link down: next poll */ }
}
$("match").onchange = e => req("/match?on=" + (e.target.checked ? 1 : 0)).catch(oops);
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

// ---------------------------------------------------------------- guided setup
const pv = k => { const p = params?.params.find(x => x[0] === k); return p ? p[1] : undefined; };
const has = k => pv(k) !== undefined;
async function setp(k, v) { await req(`/set?k=${k}&v=${Math.round(v)}`); await loadParams(); }
// run a robot test; resolves with its key=value result once /status shows it
async function runTest(id, q) {
  const before = (await json("/status")).test?.[0] ?? 0;
  await req(`/test?id=${id}&${q}`);
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 250));
    const t = (await json("/status").catch(() => ({}))).test;
    if (t && t[0] !== before && t[1] === id && t[2]) return Object.fromEntries(t[2].split(" ").map(kv => kv.split("=")).map(([k, v]) => [k, isNaN(+v) ? v : +v]));
  }
  throw new Error(id + ": no result");
}
const busy = (btn, out, f) => async () => {
  btn.disabled = true; out.textContent = "running...";
  try { out.textContent = await f(); } catch (e) { out.textContent = e.message; }
  btn.disabled = false;
};
function drawSetup() {
  if (!params) return;
  const parts = [["has_line", "port_line", "line sensor"], ["has_color", "port_color", "colour sensor"], ["has_dist", "port_dist", "distance sensor"], [null, "port_mj5", "MJ5 receiver"], [null, "port_mot_l", "left motor"], [null, "port_mot_r", "right motor"]];
  $("su-parts").innerHTML = `<table>${parts.filter(([h, p]) => has(p)).map(([h, p, name]) =>
    `<tr><th>${name}</th><td>${h ? `<label><input type="checkbox" data-k="${h}" ${pv(h) ? "checked" : ""}> fitted</label>` : ""}</td>
     <td>port <select data-k="${p}">${[1, 2, 3, 4].map(n => `<option ${pv(p) === n ? "selected" : ""}>${n}</option>`).join("")}</select></td></tr>`).join("")}</table>`;
  $("su-parts").querySelectorAll("[data-k]").forEach(el => el.onchange = () => setp(el.dataset.k, el.type === "checkbox" ? +el.checked : +el.value).catch(oops));
  $("su-flips").textContent = ["cal_mot_l", "cal_mot_r", "cal_enc_l", "cal_enc_r", "cal_imu"].filter(has).map(k => `${k}=${pv(k)}`).join("  ");
  const setupKeys = (desc?.params || []).filter(p => p.kind === "setup").map(p => p.k);
  $("su-review").innerHTML = params.params.filter(p => setupKeys.includes(p[0])).map(([k, v, , , dec, def]) =>
    `<tr><th>${k}</th><td>${v / 10 ** dec}</td><td class="muted">${v === def ? "default" : "changed"}</td></tr>`).join("");
}
document.querySelectorAll("[data-flip]").forEach(b => b.onclick = async () => {
  const k = b.dataset.flip, v = pv(k);
  try { await setp(k, k.startsWith("cal_mot") ? 1 - v : -v); drawSetup(); } catch (e) { oops(e); }
});
$("su-partscheck").onclick = async () => { try { const s = await json("/status"); $("su-partsout").textContent = "answering: " + JSON.stringify(s.ok || {}); } catch (e) { oops(e); } };
$("su-pulse").onclick = busy($("su-pulse"), $("su-pulseout"), async () => {
  const v = await runTest("pulse", "a=25");
  const side = (own, other, w) => Math.abs(other) > Math.abs(own) ? `${w}: the other wheel's encoder moved: swap the motor ports or encoders`
    : Math.abs(own) < 20 ? `${w}: did not turn (check the cable / port)` : own > 0 ? `${w}: forward (${own}°), good` : `${w}: counted backwards (${own}°): flip its encoder, or its motor if it really turned backwards`;
  return side(v.L_l, v.L_r, "left") + ". " + side(v.R_r, v.R_l, "right") + ".";
});
let lastEnc = 0;
$("su-wheel").onclick = busy($("su-wheel"), $("su-wheelout"), async () => { const v = await runTest("straight", "a=500&b=30"); lastEnc = v.enc_mm; return `the wheels counted ${v.enc_mm} mm; measure the real distance`; });
$("su-wheelset").onclick = async () => {
  const r = +$("su-real").value;
  if (!(lastEnc > 0 && r > 100)) { $("su-wheelout").textContent = "drive first, then type the real distance"; return; }
  try { await setp("cal_wheel", pv("cal_wheel") * r / lastEnc); $("su-wheelout").textContent = `cal_wheel now ${pv("cal_wheel") / 100} mm`; drawSetup(); } catch (e) { oops(e); }
};
$("su-track").onclick = busy($("su-track"), $("su-trackout"), async () => {
  const v = await runTest("spin", "a=3&b=40");
  if (!(v.track > 0)) return "no result (gyro or encoders not working?)";
  await setp("cal_track", v.track * 10); drawSetup();
  return `turned ${Math.round(Math.abs(v.turned))}°, track width ${v.track} mm (set)`;
});
$("su-stop").onclick = busy($("su-stop"), $("su-stopout"), async () => {
  const soft = pv("soft_mm");
  if (soft) await setp("soft_mm", 0);
  try {
    const v = await runTest("straight", "a=500&b=50"), over = v.enc_mm - 500;
    await setp("stop_mm", Math.max(0, pv("stop_mm") + over));
    return `drove ${v.enc_mm} mm (${over > 0 ? "+" : ""}${Math.round(over)}); stop_mm now ${pv("stop_mm")}`;
  } finally { if (soft) await setp("soft_mm", soft); }
});
$("su-finish").onclick = busy($("su-finish"), $("su-finishout"), async () => { await req("/save"); await req("/reboot"); return "saved; the robot restarts and reconnects"; });

// step 3: servo names, roles and limits (/servocfg)
async function loadServoCfg() {
  const s = await json("/servos"), roles = desc?.servos?.roles || ["none", "gripper", "arm"];
  $("su-servos").innerHTML = `<table><tr><th>#</th><th>name</th><th>role</th><th>lo</th><th>hi</th><th>boot</th></tr>${s.servos.map((v, i) =>
    `<tr data-s="${i}"><td>${i + 1}</td><td><input data-f="name" value="${esc(v.name)}" maxlength="8" size="8"></td>
     <td><select data-f="role">${roles.map((r, k) => `<option value="${k}" ${k === v.role || r === v.role ? "selected" : ""}>${r}</option>`).join("")}</select></td>
     <td><input type="number" data-f="lo" value="${v.lo}"></td><td><input type="number" data-f="hi" value="${v.hi}"></td>
     <td><input type="number" data-f="boot" value="${v.boot}"></td></tr>`).join("")}</table>
    <p class="muted">Positions (OPEN, UP...) are on the servos tab.</p>`;
  $("su-servos").querySelectorAll("[data-f]").forEach(el => el.onchange = () =>
    req(`/servocfg?s=${el.closest("tr").dataset.s}&${el.dataset.f}=${encodeURIComponent(el.value)}`).then(loadServoCfg).catch(oops));
}
