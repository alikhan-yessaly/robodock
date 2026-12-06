// Robodock v2 app shell: the top bar (back, title, Save, robot chip), the
// router and the pairing dialog. Pages live in their own modules and get
// mounted into #view; each returns { update(what), unmount() }.
import * as RB from "./robot.js";
import { R, on, online } from "./robot.js";
import { h, ic, icon, toast, oops, dialog, popover, ask } from "./ui.js";
import home from "./home.js";
import paths from "./paths.js";
import drive from "./drive.js";
import match from "./match.js";
import robot from "./robotpage.js";
import build from "./build.js";
import { applyShape } from "./shape.js";
import { startLang, langSwitch } from "./lang.js";

startLang();

const PAGES = {
  "": { title: "", page: home },
  paths: { title: "Paths", page: paths },
  drive: { title: "Drive", page: drive },
  match: { title: "Match", page: match },
  robot: { title: "Robot", page: robot },
  build: { title: "Build", page: build },
};
const top = document.getElementById("top"), view = document.getElementById("view");
let cur = null, curKey = null;

// ---------------------------------------------------------------- routing: #/paths, #/robot/setup/2 ...
export const go = path => { location.hash = "#/" + path; };
function parse() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const key = PAGES[parts[0]] ? parts[0] : "";
  return { key, rest: key ? parts.slice(1) : [] };
}
function route() {
  const { key, rest } = parse();
  if (key !== curKey) {
    applyShape();                              // this robot's sizes for the map
    cur?.unmount?.();
    view.replaceChildren();
    view.scrollTop = 0;
    curKey = key;
    cur = PAGES[key].page(view, { rest, go });
  } else cur?.route?.(rest);
  document.title = (PAGES[key].title ? PAGES[key].title + " · " : "") + "Robodock";
  drawTop();
}
addEventListener("hashchange", route);

// ---------------------------------------------------------------- top bar
const STATE_NAME = { READY: "Ready", AUTO: "Auto", BUFFER: "Buffer", TELEOP: "Driver", "FREE PLAY": "Free play", TEST: "Testing" };
export const stateName = s => STATE_NAME[s] || (s ? s[0] + s.slice(1).toLowerCase() : "");
function drawTop() {
  const { key, rest } = parse();
  const sub = key !== "";
  top.className = "top" + (sub ? " sub" : "");
  const left = sub
    ? [h("button", { class: "back quiet", "aria-label": "Back", title: "Back", onclick: () => go(key === "robot" && rest.length > 1 ? "robot/" + rest[0] : "") }, icon("back")),
       h("span", { class: "title" }, PAGES[key].title), cur?.crumb ? h("span", { class: "crumb" }, cur.crumb()) : null]
    : [h("a", { class: "logo", href: "#/" , html: ic("bot") + "robodock" })];
  top.replaceChildren(...left, h("span", { class: "grow" }), saveBtn(), chip());
}
function saveBtn() {
  if (!RB.unsaved()) return online() && !RB.R.status?.busy && parse().key === "" ? h("span", { class: "mut small savedmsg" }, "Everything is saved on the robot") : null;
  const n = R.changes.size;
  return h("button", { class: "primary savebtn", title: "Settings, servos and buttons are live now; Save keeps them after a restart",
    onclick: async e => {
      try {
        await RB.save();
        if (RB.needsRestart() || restartNeeded) {
          restartNeeded = false;
          if (await ask("Restart the robot?", "Some of the saved changes (ports, directions, wheel size) only take effect after a restart.", "Restart now"))
            await RB.req("/reboot");
        }
        toast("Saved on the robot");
      } catch (x) { oops(x); }
    } }, icon("save"), "Save to robot", n ? h("span", { class: "n" }, n) : null);
}
let restartNeeded = false;
on(w => { if (w === "dirty" && RB.needsRestart()) restartNeeded = true; });

function chip() {
  const s = R.state;
  if (s === "off") return h("button", { class: "chip", onclick: e => connectMenu(e.currentTarget) }, h("span", { class: "dot" }), "Connect");
  if (s === "connecting") return h("button", { class: "chip", disabled: true }, h("span", { class: "dot warn" }), "Connecting…");
  if (s === "pair") return h("button", { class: "chip", onclick: pairDialog }, h("span", { class: "dot warn" }), "Pair " + (R.link?.name || ""));
  if (s === "lost") return h("button", { class: "chip", onclick: e => robotMenu(e.currentTarget) }, h("span", { class: "dot bad" }), "Reconnecting…");
  const v = RB.battery(), low = R.status?.low;
  return h("button", { class: "chip", onclick: e => robotMenu(e.currentTarget), "aria-label": "Robot menu" },
    h("span", { class: "dot " + (low ? "bad" : "ok") }), h("span", { class: "nm", translate: "no" }, R.hello?.name || "robot"),
    h("span", { class: "mut small via" }, { ble: "Bluetooth", usb: "USB", demo: "Demo" }[R.link?.kind] || ""),
    v != null ? h("span", { class: "bat" + (low ? " bad-t" : "") }, (+v).toFixed(1) + " V") : null,
    h("span", { class: "pill " + (RB.robotState() === "READY" ? "ok" : "acc") }, stateName(RB.robotState())));
}
export function connectMenu(anchor) {
  popover(anchor, [
    { head: "Connect a robot", sub: "Chrome or Edge on a computer or Android" },
    RB.can.ble && { label: "Bluetooth", icon: "ble", run: () => doConnect("ble") },
    RB.can.usb && { label: "USB cable", icon: "usb", run: () => doConnect("usb") },
    { label: "Demo robot", icon: "bot", run: () => doConnect("demo") },
    "-",
    { label: "Install Robodock on a new board", icon: "download", run: () => go("robot/firmware/install") },
    "-", { el: langSwitch() },
  ]);
}
function robotMenu(anchor) {
  popover(anchor, [
    { head: R.hello?.name || "Robot", sub: `${R.hello?.ver || R.hello?.fw || ""}${R.hello?.io ? " · " + R.hello.io : ""} · ${({ ble: "Bluetooth", usb: "USB cable", demo: "Demo robot" })[R.link?.kind] || ""}` },
    { label: "Robot settings", icon: "sliders", run: () => go("robot") },
    { label: "Restart the robot", icon: "power", run: async () => { try { await RB.req("/reboot"); toast("Restarting. The app reconnects by itself."); } catch (e) { oops(e); } } },
    "-",
    { label: "Disconnect", icon: "x", run: () => RB.disconnect() },
    "-", { el: langSwitch() },
  ]);
}
export async function doConnect(kind) {
  try { await RB.connect(kind); if (R.state === "on" && (R.hello?.proto || 0) < RB.PROTO) toast(`This robot runs older firmware (protocol ${R.hello.proto}). Update it on Robot › Firmware.`, true); }
  catch (e) { oops(e); }
}

// ---------------------------------------------------------------- pairing
let pairing = null;
function pairDialog() {
  if (pairing || R.state !== "pair") return;
  pairing = dialog(close => {
    const inp = h("input", { class: "codein", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, placeholder: "······", "aria-label": "Pairing code" });
    const err = h("p", { class: "msg bad", hidden: true });
    const msg = h("p", { class: "msg warn", hidden: !R.pairMsg }, R.pairMsg);
    const go2 = async () => {
      const c = inp.value.replace(/\D/g, "");
      if (c.length !== 6) { err.hidden = false; err.textContent = "The code has 6 digits."; return; }
      btn.disabled = true;
      try { await RB.pair(c); close(true); toast("Paired. This browser remembers the robot."); }
      catch (e) { err.hidden = false; err.textContent = e.message; btn.disabled = false; inp.select(); }
    };
    inp.addEventListener("input", () => { inp.value = inp.value.replace(/\D/g, "").slice(0, 6); if (inp.value.length === 6) go2(); });
    const btn = h("button", { class: "primary", onclick: go2 }, "Pair");
    setTimeout(() => inp.focus());
    return [h("h2", {}, "Pair with " + (R.link?.name || "the robot")),
      h("p", { class: "mut" }, "The robot shows a 6-digit code on its screen. Type it here once; this browser remembers the robot after that."),
      msg, inp, err,
      h("div", { class: "acts" }, h("button", { class: "quiet", onclick: () => RB.newCode().then(() => { msg.hidden = !R.pairMsg; msg.textContent = R.pairMsg; }).catch(oops) }, "Show a new code"),
        h("button", { class: "quiet", onclick: () => { close(false); RB.disconnect(); } }, "Cancel"), btn)];
  }, { onClose: () => { pairing = null; } });
}

// ---------------------------------------------------------------- wiring
let lastTop = 0;
on(w => {
  if (w === "conn") {
    applyShape();
    if (R.state === "pair") pairDialog();
    if (R.state === "on" && pairing) { pairing.close(true); }
    drawTop();
  }
  if (w === "status" || w === "dirty" || w === "params") drawTop();
  if (w === "frame" && performance.now() - lastTop > 1000) { lastTop = performance.now(); drawTop(); }
  cur?.update?.(w);
});
route();
