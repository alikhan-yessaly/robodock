// Robot > Shape: the robot's sizes for the map's drawing and 3D collision check.
// Starts as the MARC LOM 2027 demo robot (web/robotgeo.js); each value can be
// measured on the real robot. Kept in this browser, per robot name.
import { R } from "./robot.js";
import { h, store, toast } from "./ui.js";
import RG from "../../web/robotgeo.js";
import { setRobotShape } from "../../web/field.js";
import { tr } from "./lang.js";

const key = () => "shape." + (R.hello?.name || "any");
export const loadShape = () => store.get(key(), {}) || {};
export function applyShape() { setRobotShape(loadShape()); }

const FIELDS = [
  ["Body", [
    ["body_front_mm", "Body ahead of the axle", "mm", "From the drive axle to the front of the deck, ramp not included."],
    ["body_rear_mm", "Body behind the axle", "mm", "From the axle to the rear bumper."],
    ["body_w_mm", "Body width", "mm", "Deck and bumper, wheels not included."],
    ["body_h_mm", "Body height", "mm", "Top of the controller lid above the mat."],
    ["track_mm", "Wheel track", "mm", "Centre of one wheel to the centre of the other."],
    ["wheel_d_mm", "Wheel diameter", "mm"],
  ]],
  ["Ramp", [
    ["ramp_mm", "Ramp length", "mm", "How far the ramp sticks out ahead of the body."],
    ["ramp_hi_mm", "High edge", "mm", "Height of the ramp where it meets the body."],
    ["ramp_lip_mm", "Front lip", "mm", "Height of the ramp's front edge above the mat."],
  ]],
  ["Arm and claw", [
    ["pivot_h_mm", "Pivot height", "mm", "The arm servo's shaft above the mat."],
    ["pivot_x_mm", "Pivot ahead of the axle", "mm", "Negative: behind the axle."],
    ["claw_mm", "Claw length", "mm", "From the pivot to the fingertips. Longer fingers reach higher cubes."],
    ["claw_w_mm", "Claw width", "mm"],
  ]],
  ["Claw angle at each arm position", [
    ["dip_deg", "DIP", "°", "0 is level and pointing forward, 90 is straight up."],
    ["down_deg", "DOWN", "°"],
    ["up_deg", "UP", "°"],
    ["ascend_deg", "ASCEND", "°", "Over 90 leans back over the wheels."],
  ]],
];
const BANDS = [["base bar", 58, 82], ["pillars", 50, 100], ["hang cubes", 150, 215], ["Trident beam", 225, 258]];

export function shapePage(box) {
  let mm = loadShape(), pose = 1;
  const cv = h("canvas", { class: "shape-side", height: 260 });
  const fit = h("p", { class: "hint" });
  function preview() {
    const d = RG.dims(k => mm[k]), w = cv.clientWidth || 600, H = 260, r = devicePixelRatio || 1;
    cv.width = Math.round(w * r); cv.height = H * r;
    const c = cv.getContext("2d"); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, H);
    const s = Math.min((w - 110) / 0.8, (H - 20) / 0.4), ox = 100 + 0.36 * s, oy = H - 10;
    c.font = "11px ui-monospace, Menlo, monospace"; c.textBaseline = "middle";
    for (const [n, z0, z1] of BANDS) {
      c.fillStyle = "rgba(148,163,184,0.12)"; c.fillRect(96, oy - z1 / 1000 * s, w - 96, (z1 - z0) / 1000 * s);
      c.fillStyle = "#94a3b8"; c.textAlign = n === "pillars" ? "right" : "left";
      c.fillText(tr(n), n === "pillars" ? w - 6 : 4, oy - (z0 + z1) / 2000 * s); c.textAlign = "left";
    }
    c.strokeStyle = "#64748b"; c.beginPath(); c.moveTo(96, oy); c.lineTo(w, oy); c.stroke();
    // the 32 cm start box
    const e = RG.extent(d, 1);
    c.setLineDash([4, 4]); c.strokeStyle = "rgba(245,165,36,.5)"; c.strokeRect(ox + e[0] * s, 8, 0.32 * s, oy - 8); c.setLineDash([]);
    c.fillStyle = "rgba(245,165,36,.8)"; c.fillText(tr("32 cm at the start"), ox + e[0] * s + 4, 16);
    const a = RG.drawSide(c, d, pose, s, ox, oy);
    c.fillStyle = "#e7eaee"; c.fillText(tr(`tip ${Math.round(a.tipZ * 1000)} mm up`), ox + a.tipX * s + 8, oy - a.tipZ * s);
    const up = RG.extent(d, 1), len = Math.round((up[1] - up[0]) * 1000), wid = Math.round((up[3] - up[2]) * 1000);
    fit.textContent = `At the start (claw UP) the robot is ${len} × ${wid} mm from above${len > 320 || wid > 320 ? ": over the 320 × 320 limit." : ", inside the 320 × 320 limit."}`;
    fit.className = "hint" + (len > 320 || wid > 320 ? " bad-t" : "");
  }
  function save() { store.set(key(), mm); applyShape(); preview(); }
  const poses = h("div", { class: "seg" }, ...[["DIP", -1], ["DOWN", 0], ["UP", 1], ["ASCEND", 2]].map(([n, f]) =>
    h("button", { class: f === pose ? "on" : "", onclick: e => { pose = f; [...poses.children].forEach(b => b.classList.toggle("on", b === e.currentTarget)); preview(); } }, n)));
  box.append(h("h1", {}, "Robot shape"),
    h("p", { class: "lead" }, "The map draws this robot and checks every path against the field in 3D: what the claw clears, what it hits, and the 32 cm start size. It starts as the MARC LOM 2027 demo robot; measure yours and change what differs."),
    h("section", { class: "card col" }, h("div", { class: "row" }, h("h2", { class: "grow" }, "Side view"), poses), cv, fit));
  for (const [title, rows] of FIELDS) {
    box.append(h("section", { class: "card" }, h("h2", {}, title), ...rows.map(([k, name, unit, tip]) => {
      const def = RG.DEF[k];
      const inp = h("input", { type: "number", step: unit === "°" ? 1 : 1, value: mm[k] ?? def, "aria-label": name, style: { width: "7em" } });
      const reset = h("button", { class: "quiet small", hidden: mm[k] == null, onclick: () => { delete mm[k]; inp.value = def; reset.hidden = true; row.classList.remove("changed"); save(); } }, "Default " + def);
      inp.onchange = () => {
        const v = +inp.value;
        if (!isFinite(v) || inp.value === "") { inp.value = mm[k] ?? def; return; }
        if (v === def) delete mm[k]; else mm[k] = v;
        reset.hidden = mm[k] == null; row.classList.toggle("changed", mm[k] != null); save();
      };
      const row = h("div", { class: "prm" + (mm[k] != null ? " changed" : "") }, h("div", {}, h("span", { class: "pn" }, name)),
        h("div", { class: "pc" }, reset, inp, h("span", { class: "unit" }, unit)), tip ? h("div", { class: "ph" }, tip) : null);
      return row;
    })));
  }
  box.append(h("div", { class: "row" }, h("span", { class: "grow" }),
    h("button", { class: "danger", onclick: () => { mm = {}; store.set(key(), mm); applyShape(); box.replaceChildren(); shapePage(box); toast("Back to the LOM demo robot"); } }, "Use the demo robot's sizes")));
  requestAnimationFrame(preview);
  const ro = new ResizeObserver(() => preview()); ro.observe(cv);
  return { unmount() { ro.disconnect(); } };
}
