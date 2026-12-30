// Guided Setup (Robot › Setup): Parts, Directions, Servos, Measure, Review and
// restart. Every step changes settings live; step 5 saves and restarts. Steps
// are free to visit in any order; each remembers it was done (per robot, in
// this browser) so Home can show "Setup 3 of 5".
import * as RB from "./robot.js";
import { R, prm, pv, has } from "./robot.js";
import { h, icon, oops, store, toast, ask } from "./ui.js";
import { t } from "../../web/i18n.js";
import { boardSvg } from "./art.js";
import { servoEditor } from "./servos.js";
import { go } from "./main.js";

const STEPS = [
  { id: "parts", name: "Parts", sub: "What is plugged in, and where" },
  { id: "dirs", name: "Directions", sub: "Wheels and gyro turn the right way" },
  { id: "servos", name: "Servos", sub: "Names, limits and positions" },
  { id: "measure", name: "Measure", sub: "Wheel size, track width, stopping, minimum power" },
  { id: "review", name: "Review and restart", sub: "Save, then restart the robot" },
];
const key = () => "setup." + (R.hello?.name || "robot");
const prog = () => store.get(key(), {});
const mark = (id, v = true) => { const p = prog(); p[id] = v; store.set(key(), p); };
export function setupProgress() { const p = prog(); return { done: STEPS.filter(s => p[s.id]).length, total: STEPS.length }; }

// run a robot test; resolves with its key=value result once /status shows it
async function runTest(id, q) {
  const before = (await RB.json("/status")).test?.[0] ?? 0;
  await RB.req(`/test?id=${id}&${q}`);
  for (let i = 0; i < 160; i++) {
    await new Promise(r => setTimeout(r, 250));
    const s = await RB.json("/status").catch(() => ({}));
    const tt = s.test;
    if (tt && tt[0] !== before && tt[1] === id && tt[2]) return Object.fromEntries(tt[2].split(" ").map(kv => kv.split("=")).map(([k, v]) => [k, isNaN(+v) ? v : +v]));
  }
  throw new Error("The robot did not report a result. Is it on its READY screen?");
}
const label = k => { const s = t("prm." + k); return s === "prm." + k ? k : s; };
const fmtv = p => {
  if (/^cal_(enc|imu)/.test(p.k)) return p.v < 0 ? "reversed" : "normal";
  if (/^cal_mot/.test(p.k)) return p.v ? "reversed" : "normal";
  if (/^has_/.test(p.k)) return p.v ? "fitted" : "not fitted";
  if (/^port_mot/.test(p.k)) return "M" + p.v;
  if (/^port_/.test(p.k)) return "I2C" + p.v;
  return p.dec ? (p.v / 10 ** p.dec).toFixed(p.dec) : String(p.v);
};
const setp = (k, v) => RB.setParam(k, v, k);

export function setupPage(box, rest, nav) {
  let step = Math.max(0, Math.min(4, (+rest[0] || 1) - 1));
  let sub = null;
  const side = h("div", { class: "steps", role: "list" });
  const main = h("div", { class: "setup-step" });
  box.append(h("div", { class: "setup-grid" }, side, main));

  function drawSide() {
    const p = prog();
    side.replaceChildren(...STEPS.map((s, i) => h("a", { class: "stepbtn" + (i === step ? " on" : ""), href: "#/robot/setup/" + (i + 1), role: "listitem", "aria-current": i === step ? "step" : null },
      h("span", { class: "n" + (p[s.id] ? " done" : "") }, p[s.id] ? "✓" : String(i + 1)), h("span", { class: "t" }, s.name, h("small", {}, s.sub)))));
  }
  function footer(nextLabel) {
    return h("div", { class: "nav-foot" },
      step > 0 ? h("a", { class: "btn quiet", href: "#/robot/setup/" + step }, "Back") : null, h("span", { class: "grow" }),
      step < 4 ? h("button", { class: "primary", onclick: () => { mark(STEPS[step].id); go("robot/setup/" + (step + 2)); } }, nextLabel || "Next: " + STEPS[step + 1].name) : null);
  }
  function draw() {
    sub = null;
    drawSide();
    const head = (title, lead) => [h("div", { class: "mut small" }, `Step ${step + 1} of 5`), h("h2", {}, title), lead ? h("p", { class: "lead" }, lead) : null];
    main.replaceChildren();
    if (step === 0) parts(head);
    if (step === 1) dirs(head);
    if (step === 2) {
      main.append(...head("Name your servos", "Name each servo that is plugged in, set how far it may turn, and save the positions it uses (OPEN, UP...). Paths and controller buttons pick from these names."));
      const b = h("div", { class: "col", style: { gap: "14px" } }); main.append(b, footer());
      sub = servoEditor(b, { compact: true });
    }
    if (step === 3) measure(head);
    if (step === 4) review(head);
  }

  // ---------------------------------------------------------------- 1 parts
  function parts(head) {
    main.append(...head("What is plugged in?", "Pick the port for each part. A sensor that is not fitted can be switched off. Port changes take effect after the restart in step 5."));
    const devs = h("div", { class: "card" }), board = h("div", { class: "board" });
    main.append(h("div", { class: "parts" }, devs, h("div", { class: "card" }, board, h("p", { class: "hint", style: { textAlign: "center", marginTop: "8px" } }, "Lit ports are in use; red means two parts share one port."))), footer());
    const motor = R.desc?.ports?.motor || ["port_mot_l", "port_mot_r"], i2c = R.desc?.ports?.i2c || [];
    const draw2 = () => {
      const used = {}, clash = {};
      const put = (id, name) => { if (used[id]) clash[id] = true; used[id] = used[id] ? used[id] + " + " + name : name; };
      motor.forEach(k => has(k) && put("M" + pv(k), label(k)));
      i2c.forEach(k => { const fit = "has_" + k.replace(/^port_/, ""); if (has(k) && (!has(fit) || pv(fit))) put("I2C" + pv(k), label(k)); });
      (R.servos?.servos || []).forEach((c, i) => c.name && put("RC" + (i + 1), c.name));
      board.innerHTML = boardSvg(used, clash);
      const s = R.status || {}, f = R.frame || {};
      const reading = k => ({
        port_line: s.ok?.line ? `answering${Array.isArray(s.line) ? " · " + s.line.map(v => v >= (pv("line_thr") ?? 50) ? "■" : "□").join("") : ""}` : "not answering",
        port_dist: s.ok?.laser ? `answering · ${f.d ?? s.dist} mm` : "not answering",
        port_color: s.ok?.color ? `answering · ${s.color}` : "not answering",
        port_mj5: s.pad ? "controller seen" : "no controller signal",
      })[k];
      const row = (k, kind) => {
        const fit = "has_" + k.replace(/^port_/, ""), fitted = !has(fit) || !!pv(fit);
        const p = prm(k), id = (kind === "motor" ? "M" : "I2C") + p.v;
        const sel = h("select", { "aria-label": label(k) + " port", onchange: () => setp(k, +sel.value).then(draw2).catch(oops) },
          Array.from({ length: p.max - p.min + 1 }, (_, n) => n + p.min).map(n => h("option", { value: n, selected: n === p.v }, (kind === "motor" ? "M" : "I2C") + n)));
        return h("div", { class: "dev" },
          h("div", {}, h("b", {}, label(k).replace(/ sensor$/, " sensor")), clash[id] && fitted ? h("div", { class: "small clash" }, "Shares " + id + " with another part") : null),
          has(fit) ? h("label", { class: "chk small" }, h("input", { type: "checkbox", checked: fitted, onchange: e => setp(fit, e.target.checked ? 1 : 0).then(draw2).catch(oops) }), "Fitted") : h("span"),
          fitted ? sel : h("span", { class: "mut small" }, "off"),
          fitted && reading(k) ? h("div", { class: "live" + (/not|no /.test(reading(k)) ? " warn-t" : "") }, reading(k)) : null);
      };
      devs.replaceChildren(h("h3", {}, "Motors"), ...motor.filter(has).map(k => row(k, "motor")),
        h("h3", { style: { marginTop: "14px" } }, "Sensors and receiver"), ...i2c.filter(has).map(k => row(k, "i2c")),
        h("p", { class: "hint", style: { marginTop: "10px" } }, "Readings are live from the robot's last start, so a moved sensor shows up after the restart."));
    };
    draw2();
    sub = { update: w => { if ((w === "status" || w === "params" || w === "servos") && !devs.contains(document.activeElement)) draw2(); } };
  }

  // ---------------------------------------------------------------- 2 directions
  function dirs(head) {
    main.append(...head("Which way do the wheels turn?", "Lift the robot so the wheels are off the table. Each wheel turns forward for half a second and the robot checks its encoders."));
    const out = h("div", { class: "result2" }), btn = h("button", { class: "primary big" }, icon("play2"), "Spin each wheel");
    const flips = h("div", { class: "card col" });
    main.append(h("div", { class: "row" }, btn, h("span", { class: "mut small" }, "The robot must be on its READY screen.")), out,
      h("details", { class: "adv" }, h("summary", {}, "Change directions by hand"), flips), footer());
    const flipKeys = ["cal_mot_l", "cal_mot_r", "cal_enc_l", "cal_enc_r", "cal_imu"].filter(has);
    const flip = async k => { const v = pv(k); await setp(k, k.startsWith("cal_mot") ? 1 - v : -v); drawFlips(); };
    const drawFlips = () => flips.replaceChildren(...flipKeys.map(k => {
      const v = pv(k), rev = k.startsWith("cal_mot") ? v === 1 : v === -1;
      return h("div", { class: "row" }, h("span", { class: "grow" }, label(k)), h("span", { class: "pill " + (rev ? "acc" : "") }, rev ? "reversed" : "normal"),
        h("button", { onclick: () => flip(k).catch(oops) }, "Flip"));
    }), h("p", { class: "hint" }, "Gyro: if the robot turns the wrong way in the spin test (step 4), flip the gyro."));
    drawFlips();
    const card = (side, own, other) => {
      if (Math.abs(other) > Math.abs(own)) return h("div", { class: "res fix" }, h("b", {}, side + " wheel"), h("span", { class: "warn-t" }, "The other wheel's encoder moved"),
        h("span", { class: "hint" }, "The motor or encoder cables are swapped between the two sides. Swap the motor ports in step 1, or the encoder cables."));
      if (Math.abs(own) < 20) return h("div", { class: "res fix" }, h("b", {}, side + " wheel"), h("span", { class: "warn-t" }, "Did not turn"),
        h("span", { class: "hint" }, "Check its cable and the port in step 1, and that the battery is charged."));
      if (own > 0) return h("div", { class: "res good" }, h("b", {}, side + " wheel"), h("span", { class: "ok-t" }, `Turned forward, ${own}°`), h("span", { class: "hint" }, "Nothing to change."));
      const k = side === "Left" ? "cal_enc_l" : "cal_enc_r", m = side === "Left" ? "cal_mot_l" : "cal_mot_r";
      return h("div", { class: "res fix" }, h("b", {}, side + " wheel"), h("span", { class: "warn-t" }, `Counted backwards (${own}°)`),
        h("span", { class: "hint" }, "If the wheel really turned forward, flip its encoder. If it turned backwards, flip its motor."),
        h("div", { class: "row" }, h("button", { class: "primary", onclick: () => flip(k).then(() => toast("Flipped. Spin again to check.")).catch(oops) }, "Flip the encoder"),
          h("button", { onclick: () => flip(m).then(() => toast("Flipped. Spin again to check.")).catch(oops) }, "Flip the motor")));
    };
    btn.onclick = async () => {
      btn.disabled = true; out.replaceChildren(h("p", { class: "mut" }, "Spinning…"));
      try {
        const v = await runTest("pulse", "a=25");
        out.replaceChildren(card("Left", v.L_l, v.L_r), card("Right", v.R_r, v.R_l));
        if (v.L_l > 20 && v.R_r > 20 && Math.abs(v.L_r) < Math.abs(v.L_l) && Math.abs(v.R_l) < Math.abs(v.R_r)) mark("dirs");
        drawSide();
      } catch (e) { out.replaceChildren(h("p", { class: "msg bad" }, e.message)); }
      btn.disabled = false;
    };
  }

  // ---------------------------------------------------------------- 4 measure
  function measure(head) {
    main.append(...head("Measure the robot", "Four short drives teach the robot its real size and push. Each shows the value before and after; nothing changes until you press Use it."));
    const box2 = h("div", { class: "col", style: { gap: "14px" } });
    main.append(box2, footer());
    const done = prog().measured || {};
    const tcard = (id, title, what, space, run) => {
      const out = h("div", { class: "col" }), b = h("button", { class: "primary" }, icon("play2"), "Run");
      b.onclick = async () => { b.disabled = true; out.replaceChildren(h("p", { class: "mut" }, "Running… keep clear of the robot.")); try { await run(out); } catch (e) { out.replaceChildren(h("p", { class: "msg bad" }, e.message)); } b.disabled = false; };
      return h("section", { class: "card col" }, h("div", { class: "row" }, h("h3", { class: "grow" }, title), done[id] ? h("span", { class: "pill ok" }, "done") : null),
        h("p", { class: "mut" }, what), h("p", { class: "hint" }, "Space: " + space), h("div", {}, b), out);
    };
    const accept = (id, k, newRaw, out, text) => {
      const p = prm(k), after = newRaw / 10 ** p.dec;
      out.replaceChildren(h("p", {}, text), h("div", { class: "row" }, h("span", { class: "mono" }, `${label(k)}: ${fmtv(p)} → ${after.toFixed(p.dec)}`),
        h("button", { class: "primary", onclick: async () => { try { await setp(k, newRaw); const m = prog().measured || {}; m[id] = 1; mark("measured", m); toast(label(k) + " set"); draw(); } catch (e) { oops(e); } } }, "Use it")));
    };
    box2.append(
      tcard("wheel", "Wheel size", "The robot drives 500 mm slowly. Measure how far it really went.", "60 cm straight ahead", async out => {
        const v = await runTest("straight", "a=500&b=30");
        const real = h("input", { type: "number", value: 500, min: 100, max: 2000, "aria-label": "Real distance in mm" });
        const use = h("button", { onclick: () => { const r = +real.value; if (!(r > 100)) return; accept("wheel", "cal_wheel", pv("cal_wheel") * r / v.enc_mm, out, `The wheels counted ${v.enc_mm} mm and it really went ${r} mm.`); } }, "Work it out");
        out.replaceChildren(h("p", {}, `The wheels counted ${v.enc_mm} mm. How far did it really go?`), h("div", { class: "row" }, real, h("span", { class: "mut" }, "mm"), use));
      }),
      tcard("track", "Track width", "The robot spins three times on the spot. The gyro and the wheels together give the distance between the wheels.", "a 40 cm circle", async out => {
        const v = await runTest("spin", "a=3&b=40");
        if (!(v.track > 0)) throw new Error("No result: check the gyro and encoders in Directions.");
        if (v.turned < 0 && pv("cal_imu") !== undefined) out.append(h("p", { class: "msg warn" }, "The gyro turned the other way from the wheels: flip the gyro in Directions."));
        accept("track", "cal_track", v.track * 10, out, `Turned ${Math.round(Math.abs(v.turned))}°; the wheels are ${v.track} mm apart.`);
      }),
      tcard("stop", "Stopping", "The robot drives 500 mm at power 50 and stops hard. The overrun is how far it rolls past the end.", "70 cm straight ahead", async out => {
        const soft = pv("soft_mm");
        if (soft) await RB.req("/set?k=soft_mm&v=0");
        try {
          const v = await runTest("straight", "a=500&b=50"), over = Math.round(v.enc_mm - 500);
          accept("stop", "stop_mm", Math.max(0, Math.min(100, pv("stop_mm") + over)), out, `It drove ${v.enc_mm} mm (${over >= 0 ? "+" : ""}${over} mm).`);
        } finally { if (soft) await RB.req("/set?k=soft_mm&v=" + soft); }
      }),
      tcard("power", "Minimum power", "The robot slowly raises its power until the wheels break free, first driving straight, then spinning on the spot. Slow finishes and turns never ask for less.", "30 cm straight ahead", async out => {
        const v = await runTest("breakaway", "");
        if (!(v.min_pow > 0 && v.min_pow_turn > 0)) throw new Error("The wheels did not move: check the motors in Directions.");
        const a = prm("min_pow"), b = prm("min_pow_turn");
        out.replaceChildren(h("p", {}, `At ${v.volts} V it rolled at power ${v.fwd} and spun at ${v.spin}.`),
          h("div", { class: "row" }, h("span", { class: "mono" }, `${label("min_pow")}: ${fmtv(a)} → ${v.min_pow}, ${label("min_pow_turn")}: ${fmtv(b)} → ${v.min_pow_turn}`),
            h("button", { class: "primary", onclick: async () => { try { await setp("min_pow", v.min_pow); await setp("min_pow_turn", v.min_pow_turn); const m = prog().measured || {}; m.power = 1; mark("measured", m); toast("Minimum power set"); draw(); } catch (e) { oops(e); } } }, "Use it")));
      }));
  }

  // ---------------------------------------------------------------- 5 review
  function review(head) {
    main.append(...head("Save and restart", "These setup values apply after a restart. Everything else you changed is already live."));
    const setupKeys = (R.desc?.params || []).filter(p => p.kind === "setup").map(p => p.k);
    const rows = setupKeys.map(prm).filter(Boolean);
    const tbl = h("div", { class: "card" }, ...rows.map(p => h("div", { class: "prm" + (p.v !== p.def ? " changed" : "") },
      h("span", { class: "pn" }, label(p.k)), h("span", { class: "mono" }, fmtv(p), p.v !== p.def ? h("span", { class: "mut small" }, "  default " + fmtv({ ...p, v: p.def })) : null))));
    const btn = h("button", { class: "primary big" }, icon("power"), "Save and restart");
    btn.onclick = async () => {
      btn.disabled = true;
      try { await RB.save(); mark("review"); await RB.req("/reboot"); toast("Saved. The robot restarts and the app reconnects."); drawSide(); }
      catch (e) { oops(e); }
      btn.disabled = false;
    };
    const p = prog();
    const missing = STEPS.slice(0, 4).filter(s => !p[s.id]);
    main.append(missing.length ? h("p", { class: "msg warn" }, "Not done yet: " + missing.map(s => s.name).join(", ") + ". You can still save; come back to them any time.") : null,
      tbl, h("div", { class: "row" }, btn, h("span", { class: "mut small" }, "Takes about 5 seconds.")));
  }

  draw();
  return {
    route(r) { step = Math.max(0, Math.min(4, (+r[0] || 1) - 1)); draw(); },
    update(w) { sub?.update?.(w); if (w === "conn" && R.state === "on") draw(); },
    crumb: () => STEPS[step].name,
  };
}
