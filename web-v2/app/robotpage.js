// Robot: Guided Setup, Servos, Settings (built from /describe), Firmware and
// Diagnostics, with a section list on the left.
import * as RB from "./robot.js";
import { R, prm, pv, has, online } from "./robot.js";
import { h, ic, icon, oops, toast, ask, download, pickFile, later } from "./ui.js";
import { t } from "../../web/i18n.js";
import { PARAM_INFO, GROUPS } from "../../web/params-info.js";
import { setupPage, setupProgress } from "./setup.js";
import { servoEditor } from "./servos.js";
import { shapePage } from "./shape.js";
import { langSwitch } from "./lang.js";
import { firmwarePage } from "./firmware.js";
import { doConnect, connectMenu, go } from "./main.js";

const SECTIONS = [
  { id: "setup", name: "Setup", icon: "wrench" },
  { id: "servos", name: "Servos", icon: "servo" },
  { id: "shape", name: "Shape", icon: "bot" },
  { id: "settings", name: "Settings", icon: "sliders" },
  { id: "firmware", name: "Firmware", icon: "chip" },
  { id: "diag", name: "Diagnostics", icon: "pulse" },
];
const label = k => { const s = t("prm." + k); return s === "prm." + k ? k : s; };
const hint = k => { const s = t("prm." + k + ".h"); return s === "prm." + k + ".h" ? "" : s; };

export function needRobot(box, what) {
  box.append(h("div", { class: "empty" }, h("span", { html: ic("bot", "") , style: { width: "48px" } }), h("h2", {}, "Connect a robot first"),
    h("p", {}, what || "This page talks to the robot."),
    h("div", { class: "row", style: { justifyContent: "center" } },
      RB.can.ble ? h("button", { class: "primary", onclick: () => doConnect("ble") }, icon("ble"), "Bluetooth") : null,
      RB.can.usb ? h("button", { onclick: () => doConnect("usb") }, icon("usb"), "USB cable") : null,
      h("button", { onclick: () => doConnect("demo") }, icon("bot"), "Demo robot"))));
}

export default function robotPage(root, { rest }) {
  let sec = SECTIONS.some(s => s.id === rest[0]) ? rest[0] : "setup", subRest = rest.slice(1), cur = null;
  const nav = h("nav", { class: "snav", "aria-label": "Robot sections" });
  const content = h("div", { class: "content" });
  root.append(h("div", { class: "split" }, nav, content));

  function drawNav() {
    const sp = online() ? setupProgress() : null;
    nav.replaceChildren(...SECTIONS.map(s => h("a", { href: "#/robot/" + s.id, class: s.id === sec ? "on" : "", "aria-current": s.id === sec ? "page" : null },
      h("span", { html: ic(s.icon) }), s.name, s.id === "setup" && sp && sp.done < sp.total ? h("span", { class: "pill acc" }, `${sp.done}/${sp.total}`) : null)),
      h("a", { href: "#/build", class: "snav-extra" }, h("span", { html: ic("steps") }), "Build guide"));
  }
  function draw() {
    drawNav();
    cur?.unmount?.();
    content.replaceChildren();
    cur = null;
    if (!online() && sec !== "firmware" && sec !== "shape") { needRobot(content); return; }
    if (sec === "setup") { content.append(h("h1", {}, "Guided setup")); cur = setupPage(content, subRest); }
    if (sec === "servos") {
      content.append(h("h1", {}, "Servos"), h("p", { class: "lead" }, "Each servo port with its name, limits and the positions paths and buttons use. Sliders move the real servo."));
      const b = h("div", { class: "col", style: { gap: "14px" } }); content.append(b); cur = servoEditor(b);
    }
    if (sec === "settings") cur = settings(content);
    if (sec === "shape") cur = shapePage(content);
    if (sec === "firmware") cur = firmwarePage(content, subRest);
    if (sec === "diag") cur = diag(content);
  }
  draw();
  return {
    route(r) {
      const s = SECTIONS.some(x => x.id === r[0]) ? r[0] : "setup";
      if (s === sec && s === "setup" && cur?.route) { subRest = r.slice(1); cur.route(subRest); drawNav(); return; }
      sec = s; subRest = r.slice(1); draw();
    },
    update(w) {
      // a firmware write drops and remakes the link on purpose: keep its progress on screen
      if (w === "conn" && sec === "firmware" && document.body.classList.contains("fw-busy")) return;
      if (w === "conn") { draw(); return; }
      cur?.update?.(w);
      if (w === "dirty") drawNav();
    },
    crumb: () => SECTIONS.find(s => s.id === sec)?.name + (sec === "setup" && cur?.crumb ? " · " + cur.crumb() : ""),
    unmount() { cur?.unmount?.(); },
  };
}

// ---------------------------------------------------------------- settings
export function paramRow(k) {
  const p = prm(k), info = PARAM_INFO[k] || {}, scale = 10 ** p.dec;
  const row = h("div", { class: "prm" + (p.v !== p.def ? " changed" : "") });
  let reset = null;
  const set = raw => RB.setParam(k, raw, k).then(() => { const ch = prm(k).v !== p.def; row.classList.toggle("changed", ch); if (reset) reset.hidden = !ch; }).catch(oops);
  let ctl;
  if (info.kind === "sign" || info.kind === "rev") {
    const rev = info.kind === "sign" ? p.v < 0 : p.v === 1;
    ctl = h("div", { class: "seg" }, ...[["Normal", false], ["Reversed", true]].map(([n, r]) => h("button", { class: r === rev ? "on" : "",
      onclick: () => set(info.kind === "sign" ? (r ? -1 : 1) : (r ? 1 : 0)).then(() => row.replaceWith(paramRow(k))) }, n)));
  } else if (p.min === 0 && p.max === 1) {
    ctl = h("label", { class: "chk" }, h("input", { type: "checkbox", checked: !!p.v, onchange: e => set(e.target.checked ? 1 : 0) }), p.v ? "On" : "Off");
  } else {
    const num = h("input", { type: "number", min: p.min / scale, max: p.max / scale, step: 1 / scale, value: (p.v / scale).toFixed(p.dec), "aria-label": label(k) });
    const span = p.max - p.min;
    const rng = span <= 2000 ? h("input", { type: "range", min: p.min, max: p.max, value: p.v, "aria-label": label(k) }) : null;
    num.onchange = () => { const raw = Math.max(p.min, Math.min(p.max, Math.round(+num.value * scale))); num.value = (raw / scale).toFixed(p.dec); if (rng) rng.value = raw; set(raw); };
    if (rng) rng.oninput = () => { num.value = (+rng.value / scale).toFixed(p.dec); later("prm" + k, () => set(+rng.value), 150); };
    ctl = h("div", { class: "pc" }, rng, num, h("span", { class: "unit" }, info.unit || ""));
  }
  reset = h("button", { class: "quiet small", title: "Back to the default", hidden: p.v === p.def, onclick: () => set(p.def).then(() => row.replaceWith(paramRow(k))) }, "Default " + (p.def / scale).toFixed(p.dec));
  row.append(h("div", {}, h("span", { class: "pn" }, label(k))), h("div", { class: "pc" }, reset, ctl), hint(k) ? h("div", { class: "ph" }, hint(k)) : null);
  return row;
}
const GROUP_NAME = { drive: "Auto motor power", sense: "Sensors", batt: "Battery", turns: "Turns and slow finishes", motion: "Smooth paths", pid: "Motor control (PID)" };
function settings(box) {
  box.append(h("h1", {}, "Settings"), h("p", { class: "lead" }, "Changes act at once. Save to robot keeps them after a restart."),
    h("div", { class: "msg row" }, h("span", { class: "grow" }, "Ports, motor directions and wheel size are in Guided setup. Sticks, buttons and teleop motor power are on the Drive page."),
      h("a", { class: "btn quiet", href: "#/robot/setup/1" }, "Guided setup"), h("a", { class: "btn quiet", href: "#/drive" }, "Drive")));
  const all = (R.desc?.params || []).map(p => p.k);
  const shown = new Set();
  const groups = [];
  for (const g of GROUPS.tuning) {
    const keys = g.keys.filter(k => all.includes(k));
    keys.forEach(k => shown.add(k));
    if (keys.length) groups.push({ name: GROUP_NAME[g.id] || g.id, keys, advanced: g.advanced });
  }
  // setup values live in Guided Setup, stick axes on the Drive page
  const elsewhere = new Set([...GROUPS.ports, ...GROUPS.sensors, ...GROUPS.dirs, ...GROUPS.size, ...GROUPS.controller]);
  const other = all.filter(k => !shown.has(k) && !elsewhere.has(k) && !(R.desc.params.find(p => p.k === k)?.kind === "setup"));
  if (other.length) groups.push({ name: "Other", keys: other, advanced: true });
  for (const g of groups.filter(g => !g.advanced)) box.append(h("section", { class: "card" }, h("h2", {}, g.name), ...g.keys.map(paramRow),
    g.keys.includes("line_thr") && pv("has_line") ? lineCal() : null));
  const adv = groups.filter(g => g.advanced);
  if (adv.length) box.append(h("details", { class: "adv" }, h("summary", {}, "Advanced tuning"), h("div", { class: "col", style: { gap: "14px" } },
    ...adv.map(g => h("section", { class: "card" }, h("h2", {}, g.name), ...g.keys.map(paramRow))))));
  // match mode, backup, reset
  const mm = h("input", { type: "checkbox" });
  RB.json("/match").then(m => { mm.checked = !!m.next; }).catch(() => {});
  mm.onchange = () => RB.req("/match?on=" + (mm.checked ? 1 : 0)).then(() => toast(mm.checked ? "Bluetooth goes off from the next restart" : "Bluetooth stays on")).catch(oops);
  box.append(h("section", { class: "card col" }, h("h2", {}, "Match day"),
    h("label", { class: "chk" }, mm, h("span", {}, h("b", {}, "Match mode"), h("span", { class: "mut" }, " · Bluetooth off from the next restart, as the rules ask. Holding UP while switching on does the same."))),
    h("div", { class: "row" }, h("button", { onclick: backup }, icon("download"), "Download a backup"), h("button", { onclick: restore }, icon("upload"), "Restore a backup"),
      h("span", { class: "grow" }),
      h("button", { class: "danger", onclick: async () => {
        if (!await ask("Put every setting back to its default?", "Ports, directions and calibration too. Nothing is saved until you press Save to robot.", "Use defaults", { danger: true })) return;
        try { await RB.req("/defaults"); R.params = await RB.json("/params"); RB.changed("defaults"); box.replaceChildren(); settings(box); } catch (e) { oops(e); }
      } }, "Factory defaults"))),
    h("section", { class: "card col" }, h("h2", {}, "Language"), h("p", { class: "mut small" }, "For this app in this browser. The robot's own screen stays in English."), langSwitch()));
  return { update(w) { if (w === "params" && !box.contains(document.activeElement)) { box.replaceChildren(); settings(box); } } };
}
// line sensor calibration: start, sweep, finish
function lineCal() {
  const box = h("div", { class: "prm col", style: { gap: "8px" } });
  const idle = () => box.replaceChildren(h("div", { class: "row" }, h("div", { class: "grow" }, h("span", { class: "pn" }, "Line sensor calibration"),
      h("div", { class: "ph" }, "Teaches the sensor what black and white look like on your mat. Do it on the real field, in its light.")),
    h("button", { onclick: () => RB.req("/line?cal=1").then(sweep).catch(oops) }, "Calibrate")));
  const sweep = () => box.replaceChildren(h("p", { class: "msg warn" }, "Slide the robot by hand so the sensor passes over the black line and the white mat a few times, then press Finish."),
    h("div", { class: "row" }, h("button", { class: "primary", onclick: () => RB.req("/line?cal=0").then(() => { toast("Line sensor calibrated"); idle(); }).catch(oops) }, "Finish"),
      h("button", { class: "quiet", onclick: () => RB.req("/line?cal=0").then(idle).catch(oops) }, "Cancel")));
  idle();
  return box;
}

export async function backup() {
  try {
    const slots = [];
    for (const s of R.slots?.slots || []) slots.push(await RB.json("/slot?i=" + s.i));
    const b = { robodock_backup: 2, name: R.hello?.name, fw: R.hello?.ver || R.hello?.fw, at: new Date().toISOString(),
      params: Object.fromEntries(R.params.params.map(p => [p[0], p[1]])), servos: R.servos.servos, binds: R.binds, slots };
    download(`${R.hello?.name || "robot"}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(b, null, 1));
  } catch (e) { oops(e); }
}
async function restore() {
  const f = await pickFile(".json"); if (!f) return;
  try {
    const b = JSON.parse(await f.text());
    if (!b.params) throw new Error("This file is not a Robodock backup.");
    if (!await ask("Restore this backup?", `From ${b.name || "a robot"}, ${b.at?.slice(0, 10) || ""}. Settings, servos, buttons and paths are replaced; press Save to robot afterwards.`, "Restore")) return;
    for (const [k, v] of Object.entries(b.params)) if (has(k)) await RB.req(`/set?k=${k}&v=${v}`);
    for (const [s, c] of (b.servos || []).entries()) {
      await RB.req(`/servocfg?s=${s}&name=${encodeURIComponent(c.name)}&role=${c.role}&lo=${c.lo}&hi=${c.hi}&ms=${c.ms}${c.hs != null ? "&hs=" + c.hs : ""}${c.sm != null ? "&sm=" + c.sm : ""}`);
      for (const [p, [n, a]] of c.pos.entries()) await RB.req(`/pos?s=${s}&p=${p}&name=${n}${n ? "&a=" + a : ""}`).catch(() => {});
      await RB.req(`/servocfg?s=${s}&boot=${c.boot}`).catch(() => {});
    }
    for (const [i, m] of (b.binds?.map || []).entries()) if (i !== 12 && i !== 13) await RB.req(`/bind?b=${i}&a=${m[0]}&s=${m[1]}&p=${m[2]}&q=${m[3]}`).catch(() => {});
    for (const [i, d] of (b.binds?.macros || []).entries()) { await RB.req(`/macro?i=${i}&d=${d}`); await RB.req(`/macro?i=${i}&name=${b.binds.names?.[i] || ""}`).catch(() => {}); }
    for (const s of b.slots || []) {
      for (let at = 0; at < s.n; at += 20) await RB.req(`/slot?i=${s.i}&at=${at}&d=${s.d.slice(at * 14, (at + 20) * 14)}`);
      const { crc32 } = await import("../steps.js");
      const bytes = new Uint8Array(s.d.match(/../g).map(x => parseInt(x, 16)));
      await RB.req(`/slot?i=${s.i}&n=${s.n}&crc=${crc32(bytes).toString(16).padStart(8, "0")}&name=${encodeURIComponent(s.name)}`);
    }
    R.params = await RB.json("/params"); await RB.loadServos(); await RB.loadBinds(); await RB.loadSlots();
    RB.changed("restore");
    toast("Backup restored. Press Save to robot to keep it.");
  } catch (e) { oops(e); }
}

// ---------------------------------------------------------------- diagnostics
const PLOT = { pl: "Left power", pr: "Right power", h: "Heading (odometry)", yaw: "IMU yaw", gz: "Gyro °/s", v: "Battery V", d: "Laser mm", le: "Line error", sl: "Wheel slip", lr: "io link Hz", lu: "io loop µs" };
function diag(box) {
  box.append(h("h1", {}, "Diagnostics"), h("p", { class: "lead" }, "Live values, the robot's log, tests and raw requests."));
  const hist = [], picks = new Set(["pl", "pr", "h"]);
  const plots = h("div", { class: "col" }), nums = h("dl", { class: "kv" });
  const pickRow = h("div", { class: "row" }, ...Object.entries(PLOT).map(([k, n]) => h("label", { class: "chk small" },
    h("input", { type: "checkbox", checked: picks.has(k), onchange: e => { e.target.checked ? picks.add(k) : picks.delete(k); layout(); } }), n)));
  const layout = () => plots.replaceChildren(...[...picks].map(k => h("div", {}, h("div", { class: "row small" }, h("span", { class: "mut" }, PLOT[k]), h("b", { class: "mono", "data-v": k })),
    h("canvas", { class: "plot", "data-c": k, width: 900, height: 90 }))));
  layout();
  box.append(h("section", { class: "card col" }, h("h2", {}, "Live"), pickRow, plots, h("details", { class: "adv" }, h("summary", {}, "Every stream value"), nums)));
  // tests
  const tsel = h("select", {}, ["straight", "spin", "turn", "breakaway"].map(x => h("option", { value: x }, x)));
  const ta = h("input", { type: "number", value: 500 }), tb = h("input", { type: "number", value: 0 }), tout = h("pre", { class: "log", style: { maxHeight: "120px" } });
  box.append(h("section", { class: "card col" }, h("h2", {}, "Robot tests"), h("p", { class: "hint" }, "The robot moves. straight: a = mm, b = power. spin: a = turns, b = power. turn: a = degrees."),
    h("div", { class: "row" }, tsel, h("span", { class: "mut" }, "a"), ta, h("span", { class: "mut" }, "b"), tb,
      h("button", { class: "primary", onclick: () => RB.req(`/test?id=${tsel.value}&a=${ta.value}&b=${tb.value}`).catch(oops) }, "Run"),
      h("span", { class: "grow" }),
      h("button", { onclick: () => RB.req("/line?cal=1").then(() => toast("Sweep the line sensor over black and white, then Finish")).catch(oops) }, "Calibrate line sensor"),
      h("button", { onclick: () => RB.req("/line?cal=0").then(() => toast("Line sensor calibrated")).catch(oops) }, "Finish")), tout));
  // log
  const log = h("pre", { class: "log" }); let since = 0, follow = true;
  box.append(h("section", { class: "card col" }, h("div", { class: "row" }, h("h2", { class: "grow" }, "Robot log"),
    h("label", { class: "chk small" }, h("input", { type: "checkbox", checked: true, onchange: e => { follow = e.target.checked; } }), "Follow"),
    h("button", { onclick: () => { log.textContent = ""; } }, "Clear"), h("button", { onclick: () => download("robot-log.txt", log.textContent, "text/plain") }, icon("download"), "Download")), log));
  // raw
  const rq = h("input", { value: "/hello", style: { flex: "1" }, onkeydown: e => { if (e.key === "Enter") send(); } }), rout = h("pre", { class: "log", style: { maxHeight: "260px" } });
  const send = async () => { try { const r = await RB.raw(rq.value); rout.textContent = `${r.code} ${r.type}\n${r.body}`; } catch (e) { rout.textContent = e.message; } };
  box.append(h("section", { class: "card col" }, h("h2", {}, "Raw request"), h("div", { class: "row" }, rq, h("button", { onclick: send }, "Send")), rout));

  const logT = setInterval(async () => {
    try {
      const r = await RB.req(`/log?since=${since}`), nl = r.body.indexOf("\n");
      since = +r.body.slice(0, nl); const txt = r.body.slice(nl + 1);
      if (txt) { log.textContent += txt; if (follow) log.scrollTop = 1e9; }
    } catch (e) {}
  }, 1200);
  let lastDraw = 0;
  function onFrame() {
    const f = R.frame; if (!f) return;
    hist.push({ ...f, _t: performance.now() });
    while (hist.length && performance.now() - hist[0]._t > 10000) hist.shift();
    if (performance.now() - lastDraw < 100) return;
    lastDraw = performance.now();
    for (const k of picks) {
      const c = plots.querySelector(`[data-c="${k}"]`); if (!c) continue;
      const g = c.getContext("2d"), pts = hist.filter(x => typeof x[k] === "number");
      plots.querySelector(`[data-v="${k}"]`).textContent = f[k] ?? "–";
      g.clearRect(0, 0, c.width, c.height);
      if (pts.length < 2) continue;
      let lo = Math.min(...pts.map(p => p[k])), hi = Math.max(...pts.map(p => p[k]));
      if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
      const now = performance.now(), X = t2 => c.width - (now - t2) / 10000 * c.width, Y = v => c.height - 6 - (v - lo) / (hi - lo) * (c.height - 12);
      if (lo < 0 && hi > 0) { g.strokeStyle = "#323843"; g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(c.width, Y(0)); g.stroke(); }
      g.strokeStyle = "#f5a524"; g.lineWidth = 2; g.beginPath();
      pts.forEach((p, i) => i ? g.lineTo(X(p._t), Y(p[k])) : g.moveTo(X(p._t), Y(p[k])));
      g.stroke();
    }
    if (nums.closest("details").open) nums.replaceChildren(...Object.entries(f).flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, Array.isArray(v) ? v.join(", ") : String(v))]));
  }
  return {
    update(w) {
      if (w === "frame") onFrame();
      if (w === "status" && R.status?.test?.[0]) tout.textContent = `test #${R.status.test[0]} ${R.status.test[1]}: ${R.status.test[2]}`;
    },
    unmount() { clearInterval(logT); },
  };
}
