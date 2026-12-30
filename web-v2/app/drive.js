// Drive: the MJ5 controller (live), what each button does, the sticks,
// macros, and a hold-to-drive pad for checking the motors from the browser.
import * as RB from "./robot.js";
import { R, online, pv, has } from "./robot.js";
import { h, icon, oops, toast, ask } from "./ui.js";
import { t } from "../../web/i18n.js";
import { padSvg, PADB } from "./art.js";
import { SV } from "./robot.js";
import { needRobot, paramRow } from "./robotpage.js";

const ORDER = [10, 8, 11, 9, 4, 6, 7, 5, 12, 13, 14, 15, 0, 3, 1, 2];   // L1 L2 R1 R2, d-pad, shapes, select start, sticks
const STICKS = [["Left drives, right turns", 2, 3], ["Right drives, left turns", 4, 1], ["Left stick only", 2, 1], ["Right stick only", 4, 3]];
const AXN = ["Not used", "Left stick ↔", "Left stick ↕", "Right stick ↔", "Right stick ↕"];
const cleanName = v => v.toUpperCase().replace(/[^A-Z0-9_]/g, "").slice(0, 8);
const tt = (k, d) => { const s = t(k); return s === k ? d : s; };

export default function drive(root) {
  const el = h("div", { class: "content", style: { maxWidth: "1280px" } });
  root.append(el);
  let sel = -1, padBox = null, listBox = null, jogTimer = null;

  function draw() {
    el.replaceChildren();
    if (!online()) { needRobot(el, "The controller layout and macros live on the robot."); return; }
    padBox = h("div", { class: "pad" }); listBox = h("div", { class: "binds" });
    el.append(h("h1", {}, "Drive"), h("p", { class: "lead" }, "Pick a button on the controller to change what it does. Pressed buttons light up green. Changes act at once; Save to robot keeps them."),
      h("div", { class: "drive-grid" },
        h("div", { class: "col", style: { gap: "20px" } }, h("section", { class: "card" }, padBox), sticks(), telePower(), jog()),
        h("div", { class: "col", style: { gap: "20px" } },
          h("section", { class: "card col" }, h("div", { class: "row" }, h("h2", { class: "grow" }, "Buttons"),
            h("button", { class: "quiet", onclick: async () => {
              if (!await ask("Use the default layout?", "Every button goes back to the kit's layout. Macros are reset too.", "Use defaults", { danger: true })) return;
              try { await RB.req("/bind?defaults=1"); await RB.loadBinds(); RB.changed("binds"); draw(); } catch (e) { oops(e); }
            } }, "Default layout")), listBox),
          macros())));
    drawPad(); drawList();
  }

  // ---------------------------------------------------------------- controller + bindings
  const B = () => R.desc.binds;
  const posName = (s, p) => R.servos?.servos[s]?.pos[p]?.[0] || "#" + p;
  const svName = s => R.servos?.servos[s]?.name || "RC" + (s + 1);
  const macroName = j => R.binds.names?.[j] || "Macro " + (j + 1);
  const actName = a => { const n = B().actions[a], m = /^macro(\d)$/.exec(n);
    return m ? macroName(m[1] - 1) : tt("act." + n, n.replace(/_/g, " ")); };
  const dirName = (s, up) => { const ps = (R.servos?.servos[s]?.pos || []).filter(q => q[0]).sort((x, y) => x[1] - y[1]);
    return (up ? "↑ " : "↓ ") + (ps.length ? "towards " + (up ? ps[ps.length - 1] : ps[0])[0] : up ? "+°" : "−°"); };
  function drawPad() {
    if (!padBox) return;
    padBox.innerHTML = padSvg(sel, R.binds.map, pv("stick_fwd"), pv("stick_turn"));
    padBox.querySelectorAll(".b").forEach(g => {
      const i = +g.dataset.b;
      const pick = () => { sel = i; drawPad(); drawList(); listBox.querySelector(`[data-b="${i}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }); listBox.querySelector(`[data-b="${i}"] select`)?.focus(); };
      g.addEventListener("click", pick);
      g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
    });
    held();
  }
  function held() {
    const bits = R.frame?.b ?? R.status?.btns ?? 0;
    padBox?.querySelectorAll(".b").forEach(g => g.classList.toggle("held", !!(bits & (1 << +g.dataset.b))));
    listBox?.querySelectorAll(".bind").forEach(r => r.classList.toggle("held", !!(bits & (1 << +r.dataset.b))));
  }
  async function bind(i, v) {
    try { await RB.req(`/bind?b=${i}&a=${v[0]}&s=${v[1]}&p=${v[2]}&q=${v[3]}`); R.binds.map[i] = v; RB.changed("bind:" + i); drawPad(); drawList(); }
    catch (e) { oops(e); }
  }
  function drawList() {
    if (!listBox) return;
    const fixed = B().fixed || { triangle: "activate", circle: "estop" };
    listBox.replaceChildren(...ORDER.map(i => {
      const name = PADB[i][0], bname = B().buttons[i];
      const lab = h("span", { class: "bn" }, name);
      if (fixed[bname]) return h("div", { class: "bind fixed" + (i === sel ? " sel" : ""), "data-b": i }, lab,
        h("span", { class: "mut" }, (fixed[bname] === "estop" ? "Emergency stop" : "Start the program") + " · fixed by the rules"));
      const cur = R.binds.map[i], n = B().actions[cur[0]];
      const focus = () => { if (sel !== i) { sel = i; drawPad(); listBox.querySelectorAll(".bind").forEach(r => r.classList.toggle("sel", +r.dataset.b === i)); } };
      const s = h("select", { "aria-label": name + " button", onfocus: focus },
        B().actions.map((a, k) => a === "grab" && cur[0] !== k ? null : h("option", { value: k, selected: cur[0] === k }, actName(k))));
      s.onchange = () => {
        const a = +s.value, nn = B().actions[a];
        if (nn === "servo_btn") {
          const sv = SV.used().find(x => x.pos.some(q => q[0])) || SV.used()[0];
          if (!sv) { toast("Name a servo first (Robot › Servos).", true); s.value = cur[0]; return; }
          bind(i, [a, sv.i, 0, 1 | 2 | 1 << 2]);
        } else if (nn.startsWith("servo_")) {
          const sv = SV.used().find(x => x.pos.filter(q => q[0]).length >= (nn === "servo_toggle" ? 2 : 1));
          if (!sv) { toast("Give a servo some positions first (Robot › Servos).", true); s.value = cur[0]; return; }
          const ps = sv.pos.map((q, k) => q[0] ? k : -1).filter(k => k >= 0);
          bind(i, [a, sv.i, ps[0], ps[1] ?? ps[0]]);
        } else bind(i, [a, 0, 0, 0]);
      };
      const extra = [];
      const svSel = (val, on) => h("select", { "aria-label": "Servo", onfocus: focus, onchange: e => on(+e.target.value) }, SV.used().map(x => h("option", { value: x.i, selected: x.i === val }, x.name)));
      const posSel = (s2, val, on) => h("select", { "aria-label": "Position", onfocus: focus, onchange: e => on(+e.target.value) },
        (R.servos?.servos[s2]?.pos || []).map(([pn], j) => pn ? h("option", { value: j, selected: j === val }, pn) : null));
      if (n === "servo_go" || n === "servo_toggle") {
        extra.push(svSel(cur[1], k => { const ps = R.servos.servos[k].pos.map((q, j) => q[0] ? j : -1).filter(j => j >= 0); bind(i, [cur[0], k, ps[0] ?? 0, ps[1] ?? ps[0] ?? 0]); }),
          posSel(cur[1], cur[2], p => bind(i, [cur[0], cur[1], p, cur[3]])));
        if (n === "servo_toggle") extra.push(h("span", { class: "mut" }, "⇄"), posSel(cur[1], cur[3], q => bind(i, [cur[0], cur[1], cur[2], q])));
      }
      if (n === "servo_btn") {   // q: bit 0 up, bit 1 hold moves, bits 2-3 tap (none, step, position p, macro p)
        const [, sv0, p0, q0] = cur;
        const dir = h("select", { "aria-label": "Direction", onfocus: focus, onchange: e => bind(i, [cur[0], sv0, p0, q0 & ~1 | +e.target.value]) },
          [1, 0].map(u => h("option", { value: u, selected: (q0 & 1) === u }, dirName(sv0, u))));
        const taps = [["1:0", "steps to the next position"], ...(R.servos?.servos[sv0]?.pos || []).map(([pn], j) => pn ? ["2:" + j, "goes to " + pn] : null).filter(Boolean),
          ...(R.binds.macros || []).map((hx, j) => hx ? ["3:" + j, "runs " + macroName(j)] : null).filter(Boolean), ["0:0", "does nothing"]];
        const curTap = (q0 >> 2 & 3) + ":" + ((q0 >> 2 & 3) >= 2 ? p0 : 0);
        const tap = h("select", { "aria-label": "Tap", onfocus: focus, onchange: e => { const [k, p] = e.target.value.split(":").map(Number); bind(i, [cur[0], sv0, p, q0 & 3 | k << 2]); } },
          taps.map(([v, l]) => h("option", { value: v, selected: v === curTap }, l)));
        extra.push(svSel(sv0, k => { const kk = q0 >> 2 & 3; bind(i, [cur[0], k, kk === 3 ? p0 : 0, q0 & 3 | (kk === 2 ? 1 : kk) << 2]); }), dir,
          h("span", { class: "mut small" }, "a tap"), tap,
          h("label", { class: "chk small" }, h("input", { type: "checkbox", checked: !!(q0 & 2), onfocus: focus, onchange: e => bind(i, [cur[0], sv0, p0, e.target.checked ? q0 | 2 : q0 & ~2]) }), "hold moves it"));
      }
      return h("div", { class: "bind" + (i === sel ? " sel" : "") + (cur[0] ? "" : " none"), "data-b": i }, lab, h("div", { class: "bctl" }, s, ...extra));
    }));
    held();
  }

  // ---------------------------------------------------------------- sticks
  function sticks() {
    if (!has("stick_fwd") || !has("stick_turn")) return null;
    const box = h("section", { class: "card col" });
    const set = async (k, v) => { try { await RB.setParam(k, v, k); } catch (e) { oops(e); } };
    const ico = (f, tr) => { const ln = (a, cls) => { if (!a) return ""; const n = Math.abs(a), cx = n <= 2 ? 11 : 37;
      return n % 2 ? `<path class="${cls}" d="M${cx - 7} 11H${cx + 7}"/>` : `<path class="${cls}" d="M${cx} 4V18"/>`; };
      return h("span", { class: "stkico", html: `<svg viewBox="0 0 48 22" aria-hidden="true"><circle cx="11" cy="11" r="9"/><circle cx="37" cy="11" r="9"/>${ln(f, "f")}${ln(tr, "t")}</svg>` }); };
    const draw2 = () => {
      const f = pv("stick_fwd"), tr = pv("stick_turn");
      const row = (k, lab) => { const v = pv(k);
        return h("div", { class: "row" }, h("span", { class: "grow" }, lab),
          h("select", { "aria-label": lab, onchange: e => set(k, +e.target.value * (v < 0 ? -1 : 1)).then(() => { draw2(); drawPad(); }) }, AXN.map((n, i) => h("option", { value: i, selected: Math.abs(v) === i }, n))),
          h("label", { class: "chk small" }, h("input", { type: "checkbox", checked: v < 0, disabled: !v, onchange: () => set(k, -v).then(() => { draw2(); drawPad(); }) }), "reversed")); };
      box.replaceChildren(h("h2", {}, "Sticks"), h("p", { class: "hint" }, "Blue arrows on the drawing drive forward and back, amber ones turn."),
        h("div", { class: "stkpre" }, STICKS.map(([n, a, b]) => h("button", { class: Math.abs(f) === a && Math.abs(tr) === b ? "on" : "",
          onclick: async () => { await set("stick_fwd", a); await set("stick_turn", b); draw2(); drawPad(); } }, ico(a, b), n))),
        h("details", { class: "adv" }, h("summary", {}, "Pick the axes by hand"), h("div", { class: "col" }, row("stick_fwd", "Forward and back"), row("stick_turn", "Turning"))),
        f && tr && Math.abs(f) === Math.abs(tr) ? h("p", { class: "msg warn" }, "Both use the same stick direction, so the robot can't drive straight.") : null);
    };
    draw2();
    return box;
  }

  // ---------------------------------------------------------------- teleop motor power
  function telePower() {
    const keys = ["tele_drive", "tele_turn", "tele_ramp"].filter(has);
    if (!keys.length) return null;   // older firmware: full stick is always full power
    return h("section", { class: "card" }, h("h2", {}, "Teleop motor power"),
      h("p", { class: "hint" }, "For driving with the controller, in a match and in free play. Slow mode is 40% of this. Auto has its own power in Robot › Settings."), ...keys.map(paramRow));
  }

  // ---------------------------------------------------------------- macros
  function macros() {
    const box = h("section", { class: "card col" });
    const draw2 = () => {
      const n = B().macros || 4;
      box.replaceChildren(h("h2", {}, "Macros"), h("p", { class: "hint" }, "A short list of servo moves and waits, run from a button or a path. Paths find a macro by its name."));
      for (let mi = 0; mi < n; mi++) if (R.binds.macros[mi]) box.append(macroEditor(mi, draw2));
      const free = [...Array(n).keys()].find(mi => !R.binds.macros[mi]);
      if (free != null) box.append(h("div", {}, h("button", { onclick: async () => {
        const sv = SV.used().find(x => x.pos.some(q => q[0]));
        const first = sv ? (B().ops.indexOf("servo")).toString(16).padStart(2, "0") + sv.i.toString(16).padStart(2, "0") + sv.pos.findIndex(q => q[0]).toString(16).padStart(2, "0") : "032c01";
        try { await RB.req(`/macro?i=${free}&d=${first}`); R.binds.macros[free] = first; SV.setMacros(R.binds); RB.changed("macro:" + free); draw2(); } catch (e) { oops(e); }
      } }, icon("plus"), "New macro")));
    };
    draw2();
    return box;
  }
  function macroEditor(mi, redraw) {
    const ops = B().ops;
    const decode = hx => (hx.match(/.{6}/g) || []).map(s => ({ op: parseInt(s.slice(0, 2), 16), arg: parseInt(s.slice(4, 6) + s.slice(2, 4), 16) }));
    const encode = st => st.filter(s => s.op).map(s => [s.op, s.arg & 255, s.arg >> 8].map(x => x.toString(16).padStart(2, "0")).join("")).join("");
    let steps = decode(R.binds.macros[mi] || "");
    const firstPos = () => { const sv = SV.used().find(x => x.pos.some(q => q[0])); return sv ? sv.i | (sv.pos.findIndex(q => q[0]) << 8) : 0; };
    const skipArg = (sv, ps, n) => sv | ((ps & 15) | (Math.max(1, Math.min(15, n)) << 4)) << 8;
    const box = h("div", { class: "card", style: { background: "var(--s2)", padding: "14px" } });
    const send = async () => {
      const d = encode(steps);
      try { await RB.req(`/macro?i=${mi}&d=${d}`); R.binds.macros[mi] = d; if (!d && R.binds.names) R.binds.names[mi] = ""; SV.setMacros(R.binds); RB.changed("macro:" + mi); if (!d) redraw(); }
      catch (e) { oops(e); }
    };
    const nameIn = h("input", { value: R.binds.names?.[mi] || "", maxlength: 8, placeholder: "NAME", style: { textTransform: "uppercase", fontWeight: 700, width: "9em" }, "aria-label": "Macro name" });
    nameIn.oninput = () => { const v = cleanName(nameIn.value); if (v !== nameIn.value) nameIn.value = v; };
    nameIn.onchange = async () => { const v = cleanName(nameIn.value); try { await RB.req(`/macro?i=${mi}&name=${v}`); R.binds.names[mi] = v; SV.setMacros(R.binds); RB.changed("macro:" + mi); } catch (e) { oops(e); nameIn.value = R.binds.names?.[mi] || ""; } };
    const opName = o => tt("op2." + o, o);
    const draw = () => {
      box.replaceChildren(h("div", { class: "row" }, h("span", { class: "mut small" }, "Macro " + (mi + 1)), nameIn, h("span", { class: "grow" }),
          h("button", { onclick: () => RB.raw(`/macro?i=${mi}&run=1`).then(r => { if (r.code !== 200) toast("Try it while driving (free play or the driver period).", true); }).catch(oops) }, icon("play"), "Try"),
          h("button", { class: "quiet icon", "aria-label": "Delete macro", onclick: async () => { if (!await ask("Delete this macro?", null, "Delete", { danger: true })) return; steps = []; await send(); } }, icon("trash"))),
        ...steps.map((s, k) => {
          const op = h("select", { "aria-label": "Step " + (k + 1), onchange: () => { s.op = +op.value; const o = ops[s.op];
              s.arg = o === "servo" ? firstPos() : o === "wait" ? 300 : o === "beep" ? 100 : o === "skip" ? skipArg(firstPos() & 255, firstPos() >> 8, 1) : 0; draw(); send(); } },
            ops.map((o, i) => i && (o !== "grab" || s.op === i) ? h("option", { value: i, selected: s.op === i }, opName(o)) : null));
          const del = h("button", { class: "quiet icon", "aria-label": "Remove step", onclick: () => { steps.splice(k, 1); draw(); send(); } }, icon("x"));
          const o = ops[s.op];
          const svs = (sv, on) => h("select", { onchange: e => on(+e.target.value) }, SV.used().map(x => h("option", { value: x.i, selected: x.i === sv }, x.name)));
          const pss = (sv, ps, on) => h("select", { onchange: e => on(+e.target.value) }, (R.servos?.servos[sv]?.pos || []).map(([pn], j) => pn ? h("option", { value: j, selected: j === ps }, pn) : null));
          const firstOf = k2 => Math.max(0, R.servos.servos[k2].pos.findIndex(q => q[0]));
          let mid = [];
          if (o === "servo") { const sv = s.arg & 255, ps = s.arg >> 8;
            mid = [svs(sv, k2 => { s.arg = k2 | firstOf(k2) << 8; draw(); send(); }), pss(sv, ps, p => { s.arg = sv | p << 8; send(); })]; }
          else if (o === "skip") { const sv = s.arg & 255, ps = (s.arg >> 8) & 15, n = s.arg >> 12;
            const nIn = h("input", { type: "number", min: 1, max: 15, value: n, onchange: () => { s.arg = skipArg(sv, ps, +nIn.value || 1); send(); } });
            mid = [svs(sv, k2 => { s.arg = skipArg(k2, firstOf(k2), n); draw(); send(); }), h("span", { class: "mut small" }, "is at"), pss(sv, ps, p => { s.arg = skipArg(sv, p, n); send(); }),
              h("span", { class: "mut small" }, "else skip"), nIn]; }
          else if (o === "wait" || o === "beep") { const a = h("input", { type: "number", min: 0, max: 10000, value: s.arg, onchange: () => { s.arg = Math.max(0, Math.min(10000, +a.value || 0)); send(); } });
            mid = [a, h("span", { class: "mut small" }, "ms")]; }
          return h("div", { class: "mrow" }, h("span", { class: "mut small mono" }, String(k + 1)), op, ...mid, del);
        }),
        steps.length < (B().steps || 12) ? h("div", {}, h("button", { class: "quiet", onclick: () => { steps.push({ op: ops.indexOf("wait"), arg: 300 }); draw(); send(); } }, icon("plus"), "Add a step")) : null);
    };
    draw();
    return box;
  }

  // ---------------------------------------------------------------- hold to drive
  function jog() {
    if ((R.hello?.proto || 0) < 3) return null;
    const pow = h("input", { type: "range", min: 10, max: 100, value: 35, "aria-label": "Power" }), pv2 = h("span", { class: "mono" }, "35");
    pow.oninput = () => { pv2.textContent = pow.value; };
    const hold = (l, r) => {
      const go = () => RB.req(`/drive?l=${Math.round(l * pow.value)}&r=${Math.round(r * pow.value)}&ms=400`).catch(() => {});
      const start = e => { e.preventDefault(); e.currentTarget.classList.add("down"); go(); clearInterval(jogTimer); jogTimer = setInterval(go, 200); };
      const stop = e => { e.currentTarget.classList.remove("down"); clearInterval(jogTimer); jogTimer = null; RB.req("/drive?l=0&r=0&ms=0").catch(() => {}); };
      return { onpointerdown: start, onpointerup: stop, onpointerleave: e => { if (jogTimer) stop(e); }, onpointercancel: stop };
    };
    const b = (ico, label, l, r) => h("button", { "aria-label": label, title: label, ...hold(l, r) }, icon(ico));
    const free = RB.robotState() === "FREE PLAY";
    return h("section", { class: "card col" }, h("h2", {}, "Drive from here"),
      h("p", { class: "hint" }, "Hold an arrow to drive; the robot stops 0.4 s after you let go. Works on the READY screen. Put the robot on a stand the first time."),
      h("div", { class: "row", style: { alignItems: "flex-start", gap: "24px" } },
        h("div", { class: "jog" }, h("span"), b("arrowUp", "Forward", 1, 1), h("span"), b("rotL", "Spin left", -1, 1), b("arrowDown", "Back", -1, -1), b("rotR", "Spin right", 1, -1)),
        h("div", { class: "col" }, h("label", { class: "col", style: { gap: "4px" } }, h("span", { class: "mut small" }, "Power"), h("div", { class: "row" }, pow, pv2)),
          h("button", { class: free ? "on" : "", onclick: () => RB.req(free ? "/stop" : "/free").then(() => setTimeout(draw, 300)).catch(oops) }, free ? "Stop free play" : "Free play with the MJ5"))));
  }

  draw();
  return {
    update(w) {
      if (w === "conn") draw();
      if (w === "frame" || w === "status") held();
      if ((w === "servos" || w === "binds") && !el.contains(document.activeElement)) draw();
    },
    unmount() { clearInterval(jogTimer); },
  };
}
