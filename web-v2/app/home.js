// Home: the live robot card (or how to connect one) and the four doors.
import * as RB from "./robot.js";
import { BUILTIN, langSwitch } from "./lang.js";
import { R, online } from "./robot.js";
import { h, ic, icon, oops } from "./ui.js";
import { doConnect, connectMenu, stateName, go } from "./main.js";
import { setupProgress } from "./setup.js";

const FAULTS = ["motor chip timeout", "io watchdog", "a sensor stopped answering", "io cycle overran", "bad frame on the io link", "motor chip never answered"];
export const battPct = v => Math.max(0, Math.min(100, Math.round((v - 6.8) / (8.4 - 6.8) * 100)));

export default function home(root) {
  const el = h("div", { class: "home" });
  root.append(el);
  let picEl = null, factsEl = null, healthEl = null, lastShape = "";

  function draw() {
    const shape = R.state + ":" + (R.hello?.name || "");
    lastShape = shape;
    const grid = h("div", { class: "home-grid" }, heroCard(), doors());
    healthEl = h("div", { class: "health", "aria-label": "Robot health" });
    el.replaceChildren(grid, healthEl);
    live();
  }

  function heroCard() {
    if (R.state === "on") return robotCard();
    const box = h("section", { class: "hero" });
    if (R.state === "pair") {
      box.append(h("div", { class: "kicker" }, "Almost there"), h("h1", {}, "Pair with " + (R.link?.name || "your robot")),
        h("p", { class: "mut" }, "Type the 6-digit code from the robot's screen. You do this once per browser."),
        h("div", {}, h("button", { class: "primary big", onclick: () => document.querySelector("#top .chip")?.click() }, "Type the code")));
      return box;
    }
    if (R.state === "lost") {
      box.append(h("div", { class: "kicker" }, "Link lost"), h("h1", {}, "Reconnecting…"),
        h("p", { class: "mut" }, "The robot restarted or went out of range. The app keeps trying for about a minute."),
        h("div", {}, h("button", { onclick: () => RB.disconnect() }, "Stop trying")));
      return box;
    }
    const known = RB.knownRobots().slice(0, 3);
    box.append(h("div", { class: "kicker" }, "Welcome"), h("h1", {}, "Connect your robot"),
      h("p", { class: "mut", style: { maxWidth: "520px" } }, "Switch the robot on and pick it in the list. It shows as robodock-XXXX, the same name as on its screen. With older firmware it can show as an unknown device."),
      h("div", { class: "connect-big" },
        h("button", { class: RB.can.ble ? "primary" : "", disabled: !RB.can.ble || R.state === "connecting", onclick: () => doConnect("ble") }, icon("ble"), "Bluetooth", h("small", {}, RB.can.ble ? "no cable needed" : "not in this browser")),
        h("button", { disabled: !RB.can.usb || R.state === "connecting", onclick: () => doConnect("usb") }, icon("usb"), "USB cable", h("small", {}, RB.can.usb ? "no pairing code needed" : "not in this browser")),
        h("button", { onclick: () => doConnect("demo") }, icon("bot"), "Try the demo robot", h("small", {}, "nothing to plug in"))),
      known.length ? h("p", { class: "mut small" }, "This browser knows " + known.map(k => k.name).join(", ") + ".") : null,
      h("div", { class: "grow" }),
      h("div", { class: "firsttime" }, h("b", {}, "First time?"),
        h("ol", {}, h("li", {}, h("a", { href: "#/build" }, "Build the demo robot"), " step by step, if it isn't built yet."),
          h("li", {}, h("a", { href: "#/robot/firmware/install" }, "Put Robodock on the board"), " once, with the USB cable (Chrome or Edge on a computer)."),
          h("li", {}, "Connect to the robot here."), h("li", {}, "Go through Robot › Guided setup: five short steps."))),
      h("div", { class: "row" }, h("span", { class: "mut small" }, "Language"), langSwitch()));
    return box;
  }

  function robotCard() {
    const progs = RB.programs(), sel = RB.program();
    const pick = h("select", { "aria-label": "Program at the match", onchange: () => RB.selectProgram(pick.value).catch(oops) },
      progs.map((p, i) => h("option", { value: i, selected: i === sel, translate: BUILTIN.has(p) ? null : "no" }, p)));
    picEl = h("div", { html: robotSvg(0) });
    factsEl = h("dl", { class: "facts" });
    return h("section", { class: "hero", "aria-label": "Your robot" },
      h("div", { class: "hero-top" },
        h("div", {}, h("div", { class: "kicker" }, "Your robot"), h("h1", { translate: "no" }, R.hello?.name || "robot")),
        h("span", { class: "state pill", "data-el": "state" })),
      h("div", { class: "robot-row" }, picEl, factsEl),
      h("div", { class: "grow" }),
      setupProgress().done === 0 ? h("a", { class: "setup-nudge", href: "#/robot/setup/1" }, icon("wrench"),
        h("span", { class: "col" }, h("b", {}, "New robot? Start with Guided setup"), h("span", { class: "mut small" }, "Five short steps: parts, directions, servos, measuring, restart.")), h("span", { class: "go" }, "›")) : null,
      h("div", { class: "matchbar" },
        h("div", { class: "grow" }, h("div", { class: "mut small" }, "At the match, run"), h("div", { style: { marginTop: "6px" } }, pick)),
        h("button", { class: "primary go", onclick: () => go("match") }, icon("play2"), "Practice match")));
  }

  function doors() {
    const slots = R.slots?.slots?.length, nb = R.binds?.map?.filter(m => m[0]).length, nm = R.binds?.macros?.filter(Boolean).length;
    const sp = online() ? setupProgress() : null;
    const door = (href, ico, name, sub, badge) => h("a", { class: "door", href: "#/" + href },
      badge || null, h("span", { html: ic(ico) }), h("b", {}, name), h("span", {}, sub));
    return h("nav", { class: "doors", "aria-label": "Main" },
      door("paths", "path", "Paths", online() ? `${slots ?? 0} on the robot · draw on the field` : "Draw autonomous paths on the field"),
      door("drive", "pad", "Drive", online() ? `${nb} buttons set · ${nm} macro${nm === 1 ? "" : "s"}` : "Controller buttons and macros"),
      door("match", "timer", "Match", "Practice with the real clock and live view"),
      door("robot", "bot", "Robot", "Setup, servos, settings, firmware",
        sp && sp.done < sp.total ? h("span", { class: "badge pill acc" }, `Setup ${sp.done} of ${sp.total}`) : null));
  }

  function live() {
    if (R.state !== "on" || !factsEl) { healthEl?.replaceChildren(); return; }
    const f = R.frame, s = R.status || {};
    const st = RB.robotState();
    const stEl = el.querySelector('[data-el="state"]');
    if (stEl) { stEl.textContent = stateName(st); stEl.className = "state pill " + (st === "READY" ? "ok" : "acc"); }
    if (f && picEl) picEl.innerHTML = robotSvg(f.h ?? 0);
    const v = RB.battery(), low = !!(s.low || f?.low);
    const fw = R.hello?.ver || R.hello?.fw || "";
    const dist = f?.d ?? s.dist;
    factsEl.replaceChildren(
      h("div", {}, h("dt", {}, "Battery"), h("dd", { class: "big mono" + (low ? " bad-t" : "") }, v != null ? (+v).toFixed(2) + " V" : "–"),
        h("div", { class: "meter" + (low ? " low" : "") }, h("i", { style: { width: (v != null ? battPct(v) : 0) + "%" } }))),
      h("div", {}, h("dt", {}, "Firmware"), h("dd", {}, fw), h("div", { class: "mut small" }, R.hello?.io || "")),
      RB.pv("has_dist") ? h("div", {}, h("dt", {}, "Distance ahead"), h("dd", { class: "mono" }, dist != null && dist < 4000 ? dist + " mm" : "nothing near")) :
        h("div", {}, h("dt", {}, "Heading"), h("dd", { class: "mono" }, f ? Math.round(f.h) + "°" : "–")),
      h("div", {}, h("dt", {}, "Controller"), h("dd", {}, s.pad ? "MJ5 connected" : "No MJ5 signal")));
    const chips = [];
    const chip2 = (cls, text) => h("span", { class: "h" }, h("span", { class: "dot " + cls }), text);
    const sensors = [["has_line", "line", "Line sensor"], ["has_dist", "laser", "Distance sensor"], ["has_color", "color", "Colour sensor"]];
    for (const [k, okKey, name] of sensors) {
      if (!RB.has(k)) continue;
      if (!RB.pv(k)) chips.push(chip2("", name + " not fitted"));
      else chips.push(chip2(s.ok?.[okKey] ? "ok" : "bad", name + (s.ok?.[okKey] ? "" : " not answering")));
    }
    chips.push(chip2(s.pad ? "ok" : "warn", s.pad ? "MJ5 receiver" : "MJ5: no signal"));
    if (f) {
      const faults = FAULTS.filter((_, i) => f.f & (1 << i));
      chips.push(chip2(faults.length ? "bad" : "ok", faults.length ? "io: " + faults.join(", ") : `io board ${f.lr ?? ""} Hz`));
    }
    if (low) chips.push(chip2("bad", "Battery low: charge before a match"));
    if (R.link?.kind === "demo") chips.unshift(chip2("warn", "Demo robot: nothing here moves a real robot"));
    if (RB.unsaved()) chips.push(chip2("warn", "Changes not saved on the robot"));
    healthEl.replaceChildren(...chips);
  }

  draw();
  let tick = 0;
  return {
    update(w) {
      if (w === "conn" || w === "slots" || w === "binds" || (w === "params" && !document.activeElement?.closest?.(".matchbar"))) { draw(); return; }
      if (w === "status" && R.state === "on") {
        const sel = el.querySelector(".matchbar select");
        if (sel && document.activeElement !== sel) {
          if (sel.options.length !== RB.programs().length) draw();
          else sel.value = RB.program();
        }
      }
      if (w === "frame" && performance.now() - tick < 150) return;
      tick = performance.now();
      if (w === "frame" || w === "status" || w === "dirty") live();
    },
    unmount() {},
  };
}

// the robot from above, turned to its heading (field frame: left positive)
export function robotSvg(hdg) {
  return `<svg class="robot-pic" viewBox="0 0 120 120" role="img" aria-label="Robot seen from above, heading ${Math.round(hdg)}°">
    <circle class="ring" cx="60" cy="60" r="48"/><circle class="ring2" cx="60" cy="60" r="32"/>
    <g transform="rotate(${-hdg} 60 60)">
      <rect class="wheel" x="33" y="66" width="7" height="18" rx="2"/><rect class="wheel" x="80" y="66" width="7" height="18" rx="2"/>
      <rect class="body" x="40" y="40" width="40" height="44" rx="6"/>
      <path class="arm" d="M44 31 H76 L80 40 H40 Z" opacity=".75"/>
      <path class="nose" d="M60 22 L66 29 L54 29 Z"/>
      <rect class="arm" x="56" y="70" width="8" height="12" rx="2"/>
    </g>
    <text x="60" y="115" text-anchor="middle">${Math.round(hdg)}°</text></svg>`;
}
