// Servo editor: one card per servo port with its name, role, limits and named
// positions. Moving a slider moves the real servo, so what you see on the robot
// is what gets saved. Used by Robot › Servos and by step 3 of Guided Setup.
import * as RB from "./robot.js";
import { R } from "./robot.js";
import { h, icon, oops, later, ask, toast } from "./ui.js";
import { SV } from "./robot.js";

const cleanName = v => v.toUpperCase().replace(/[^A-Z0-9_]/g, "").slice(0, 8);

export function servoEditor(box, { compact = false } = {}) {
  let rows = [];
  const reload = async () => { try { await RB.loadServos(); } catch (e) { oops(e); } draw(); };
  async function cfg(s, q) {
    try { await RB.req(`/servocfg?s=${s}&${q}`); RB.changed("servo:" + s); await reload(); }
    catch (e) { oops(e); await reload(); }
  }
  function draw() {
    rows = [];
    const cat = R.servos?.servos || [];
    const roles = R.desc?.servos?.roles || SV.ROLES;
    const rolePos = R.desc?.servos?.role_pos || SV.ROLE_POS;
    box.replaceChildren(...cat.map((c, s) => {
      const card = h("section", { class: "card svcard" });
      const nm = h("input", { class: "name", value: c.name, maxlength: 8, placeholder: "not used", spellcheck: false, "aria-label": `Servo on RC${s + 1}: name` });
      nm.oninput = () => { const v = cleanName(nm.value); if (v !== nm.value) nm.value = v; };
      nm.onchange = () => { const v = cleanName(nm.value); if (v !== c.name) cfg(s, "name=" + v); };
      card.append(h("div", { class: "svhead" }, h("span", { class: "port" }, "RC" + (s + 1)), nm,
        c.name ? h("span", { class: "mut small" }, c.role ? "role: " + roles[c.role] : "") : h("span", { class: "mut small" }, "Give it a name to use it")));
      if (!c.name) return card;
      const sel = (lab, opts, val, q) => h("label", {}, lab, h("select", { onchange: e => cfg(s, q + "=" + e.target.value) },
        opts.map(([v, n]) => h("option", { value: v, selected: v === val }, n))));
      const num = (lab, v, lo, hi, key, unit) => {
        const e = h("input", { type: "number", min: lo, max: hi, value: v });
        e.onchange = () => { const x = Math.max(lo, Math.min(hi, parseInt(e.value) || 0)); e.value = x; cfg(s, key + "=" + x); };
        return h("label", {}, lab + (unit ? ` (${unit})` : ""), e);
      };
      const grid = h("div", { class: "svgrid" },
        sel("Role", roles.map((r, k) => [k, r === "none" ? "No special role" : r[0].toUpperCase() + r.slice(1)]), c.role, "role"),
        sel("At power-on", c.pos.map(([n], k) => n ? [k, n] : null).filter(Boolean), c.boot, "boot"),
        num("Lowest", c.lo, 0, 180, "lo", "°"), num("Highest", c.hi, 0, 180, "hi", "°"));
      if (!compact) grid.append(num("Move time", c.ms, 0, 3000, "ms", "ms"), c.hs != null ? num("Button speed", c.hs, 1, 255, "hs", "°/s") : "");
      card.append(grid);
      const need = (rolePos[roles[c.role]] || []).filter(n => !c.pos.some(q => q[0] === n));
      if (need.length) card.append(h("p", { class: "msg warn" }, `The ${roles[c.role]} role needs these positions: ${need.join(", ")}.`));
      // positions
      const list = h("div", { class: "col", style: { gap: "2px" } });
      c.pos.forEach(([pn, ang], p) => {
        if (!pn) return;
        const go = () => RB.req(`/servo?s=${s}&p=${p}`).catch(oops);
        const num2 = h("input", { type: "number", min: c.lo, max: c.hi, value: ang, "aria-label": pn + " angle" });
        const rng = h("input", { type: "range", min: c.lo, max: c.hi, value: ang, "aria-label": pn + " angle" });
        const set = a => {
          a = Math.max(c.lo, Math.min(c.hi, Math.round(a))); num2.value = a; rng.value = a; c.pos[p][1] = a;
          later(`pos${s}.${p}`, async () => { try { await RB.req(`/pos?s=${s}&p=${p}&a=${a}`); RB.changed("servo:" + s); go(); } catch (e) { oops(e); } });
        };
        rng.oninput = () => set(+rng.value); num2.onchange = () => set(+num2.value);
        const pname = h("input", { class: "pname", value: pn, maxlength: 8, spellcheck: false, "aria-label": "Position name" });
        pname.oninput = () => { const v = cleanName(pname.value); if (v !== pname.value) pname.value = v; };
        pname.onchange = async () => {
          const v = cleanName(pname.value);
          if (!v || v === pn) { pname.value = pn; return; }
          try { await RB.req(`/pos?s=${s}&p=${p}&name=${v}`); RB.changed("servo:" + s); await reload(); } catch (e) { oops(e); pname.value = pn; }
        };
        const row = h("div", { class: "posrow" }, pname, rng, num2, h("button", { title: "Move the servo here now", onclick: go }, "Go"),
          h("button", { class: "quiet icon del", "aria-label": "Delete " + pn, onclick: async () => {
            if (!await ask(`Delete ${pn}?`, "Paths and buttons that use it will stop working until you pick another position.", "Delete", { danger: true })) return;
            try { await RB.req(`/pos?s=${s}&p=${p}&name=`); RB.changed("servo:" + s); await reload(); } catch (e) { oops(e); }
          } }, icon("x")));
        rows.push([s, p, row]);
        list.append(row);
      });
      const free = c.pos.filter(q => !q[0]).length;
      const add = async names => {
        const kit = SV.factory().find(f => f.role === c.role)?.pos || [];
        for (const n of names) {
          const k = c.pos.findIndex(q => !q[0]);
          if (k < 0) break;
          const a = Math.max(c.lo, Math.min(c.hi, kit.find(q => q[0] === n)?.[1] ?? R.status?.servos?.[s]?.[1] ?? 90));
          try { await RB.req(`/pos?s=${s}&p=${k}&name=${n}&a=${a}`); c.pos[k] = [n, a]; RB.changed("servo:" + s); } catch (e) { oops(e); break; }
        }
        await reload();
      };
      card.append(h("div", { class: "row" }, h("b", {}, "Positions"), h("span", { class: "mut small" }, `${6 - free} of 6 used · sliders move the real servo`)), list,
        h("div", { class: "row" },
          need.length && free ? h("button", { onclick: () => add(need) }, "Add " + need.join(", ")) : null,
          free ? h("button", { class: "quiet", onclick: () => { let n = 1; while (c.pos.some(q => q[0] === "POS" + n)) n++; add(["POS" + n]); } }, icon("plus"), "Add a position") : null));
      return card;
    }));
    if (SV.byRole("arm") >= 0 && SV.byRole("gripper") >= 0)
      box.append(h("div", { class: "row" }, h("button", { onclick: () => RB.req("/servo?grab=1").then(() => toast("Grab: dip, close, rise")).catch(oops) }, "Try Grab"),
        h("span", { class: "mut small" }, "Arm dips, gripper closes, arm rises. Paths and buttons use the same move.")));
    mark();
  }
  function mark() { rows.forEach(([s, p, el]) => el.classList.toggle("at", R.status?.servos?.[s]?.[0] === p)); }
  draw();
  return {
    update(w) {
      if (w === "servos" && !box.contains(document.activeElement)) draw();
      else if (w === "servos" && document.activeElement?.type !== "range") later("svredraw", () => { if (!box.contains(document.activeElement)) draw(); }, 600);
      if (w === "status") mark();
    },
  };
}
