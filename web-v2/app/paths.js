// Paths: the full-screen field editor. Left: paths on the robot and in this
// browser. Middle: the map (web/field.js). Right: the start pose and the
// points with their actions. Send to robot writes a slot (CRC-checked).
import * as RB from "./robot.js";
import { BUILTIN } from "./lang.js";
import { R, online } from "./robot.js";
import { h, ic, icon, oops, toast, ask, promptText, popover, download, pickFile, store } from "./ui.js";
import { fieldEditor, planSteps, newPlan, stepsToPlan, POSES, mirrorPlan, planSide, setMotion, poseStep, splitPose } from "../../web/field.js";
import { crc32, encodeSteps, decodeSteps } from "../steps.js";
import { connectMenu } from "./main.js";

const stepsOf = plan => planSteps(plan).map(({ src, ...s }) => s);
const uid = () => Math.random().toString(36).slice(2, 9);
// English printable ASCII, 15 characters: what the robot keeps and its OLED can show
const pathName = s => String(s || "").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim().slice(0, 15).trim();
const tohex = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const EXAMPLES = ["fetch-cube", "drive-square", "smooth-s"];

let lib = null, open = null;
function loadLib() {
  if (lib) return;
  lib = store.get("lib", null);
  if (!Array.isArray(lib) || !lib.length) {
    let old = null; try { old = JSON.parse(localStorage.getItem("robodock.lib") || "null"); } catch (e) {}   // paths from the v0.2 site
    lib = Array.isArray(old) && old.length ? old.map(p => ({ ...p, slot: null })) : [asPath("Path1", null, newPlan())];
  }
  lib.forEach(p => { p.name = pathName(p.name) || nextName(); try { p.steps = stepsOf(p.plan); } catch (e) {} });
  open = lib.find(p => p.id === store.get("open", "")) || lib[0];
  keep();
}
const keep = () => { store.set("lib", lib); store.set("open", open.id); };
function nextName() {
  const used = new Set([...(lib || []).map(p => p.name), ...(R.slots?.slots || []).map(s => s.name)]);
  for (let n = 1; ; n++) if (!used.has("Path" + n)) return "Path" + n;
}
function asPath(name, steps, plan, start) {
  plan = plan || stepsToPlan(steps || [], start || POSES.redA);
  return { id: uid(), name: pathName(name) || nextName(), plan, steps: stepsOf(plan), slot: null };
}

export default function paths(root) {
  loadLib();
  const list = h("aside", { class: "plist", "aria-label": "Paths" });
  const stageBox = h("div"), tools = h("div", { class: "map-tools" }), insp = h("aside", { class: "insp map", "aria-label": "Points and actions" });
  const nameIn = h("input", { class: "pname", maxlength: 15, "aria-label": "Path name", spellcheck: false });
  const count = h("span", { class: "mut small mono" });
  const sendBtn = h("button", { class: "primary" }, icon("send"), "Send to robot");
  const moreBtn = h("button", { class: "icon quiet", "aria-label": "More path actions", title: "More" }, icon("more"));
  root.append(h("div", { class: "paths" }, list,
    h("section", { class: "stage" }, h("div", { class: "bar" }, nameIn, count, h("span", { class: "grow" }), tools, moreBtn, sendBtn), h("div", { class: "mapbox" }, stageBox)),
    insp));
  let map = null;

  const syncMotion = () => setMotion(RB.pv("arc_k"), RB.pv("drive_speed"));
  const sensors = () => online() && R.status ? { laser: !!RB.pv("has_dist"), color: !!RB.pv("has_color"), line: !!RB.pv("has_line") } : null;
  function build() {
    syncMotion();
    stageBox.replaceChildren(); tools.replaceChildren(); insp.replaceChildren();
    map = fieldEditor(stageBox, open.plan, plan => { open.steps = stepsOf(plan); keep(); drawBar(); drawList(); },
      { tools, side: insp, sensors, ops: () => (online() && R.desc?.slots?.ops) || null });
    drawBar();
  }
  function drawBar() {
    if (document.activeElement !== nameIn) nameIn.value = open.name;
    const max = R.desc?.slots?.steps || 40, n = open.steps.length;
    count.textContent = `${n} / ${max} steps`;
    count.className = "small mono " + (n > max ? "bad-t" : "warn-t");
    count.hidden = n < max - 8;          // only worth a look near the robot's limit
  }
  nameIn.onchange = () => {
    const c = pathName(nameIn.value);
    if (!c) { nameIn.value = open.name; return; }
    if (c !== nameIn.value.trim()) toast(`Robots keep English letters and 15 characters: "${c}"`);
    open.name = c; nameIn.value = c; keep(); drawList();
  };

  // ---------------------------------------------------------------- list
  function drawList() {
    const slots = R.slots?.slots || [], max = R.slots?.max || 8, autos = RB.programs(), sel = RB.program();
    const item = (on, side, name, meta, onclick, extra) => h("button", { class: "pitem" + (on ? " on" : ""), onclick },
      h("span", { class: "side " + (side === "red" ? "r" : "b") }, side === "red" ? "R" : "B"), h("span", { translate: "no" }, name), extra || null, h("span", { class: "meta" }, meta));
    const robotPart = online() ? [h("h3", {}, `On the robot · ${slots.length} of ${max}`),
      ...(slots.length ? slots.map(s => {
        const mine = lib.find(p => p.slot === s.i && p.name === s.name);
        const runs = autos[sel] === s.name;
        return item(mine === open, mine ? planSide(mine.plan) : "red", s.name, `slot ${s.i + 1}`, () => openSlot(s.i).catch(oops), runs ? h("span", { class: "run small", title: "Runs at the match" }, "● runs") : null);
      }) : [h("p", { class: "mut small", style: { padding: "0 16px" } }, "No paths on the robot yet. Draw one and press Send to robot.")])]
      : [h("h3", {}, "On the robot"), h("p", { class: "mut small", style: { padding: "0 16px 6px" } }, "Connect to see and send paths."),
        h("div", { style: { padding: "0 16px" } }, h("button", { onclick: e => connectMenu(e.currentTarget) }, "Connect"))];
    const local = lib.filter(p => !(online() && p.slot != null && slots.some(s => s.i === p.slot && s.name === p.name)));
    list.replaceChildren(...robotPart, h("h3", {}, "In this browser"),
      ...local.map(p => item(p === open, planSide(p.plan), p.name, `${p.steps.length} st`, () => openPath(p))),
      h("div", { class: "listfoot" },
        h("button", { onclick: () => openPath(asPath(null, null, newPlan(open.plan.start))) }, icon("plus"), "New path"),
        h("div", { class: "row" }, h("button", { class: "quiet grow", onclick: loadExamples }, "Examples"), h("button", { class: "quiet grow", onclick: openFile }, "Open file")),
        online() && autos.length ? runBox(autos, sel) : null));
  }
  function runBox(autos, sel) {
    const s = h("select", { "aria-label": "Program at the match", style: { width: "100%" }, onchange: () => RB.selectProgram(s.value).then(drawList).catch(oops) },
      autos.map((a, i) => h("option", { value: i, selected: i === sel, translate: BUILTIN.has(a) ? null : "no" }, a)));
    return h("div", { class: "runbox col", style: { gap: "6px" } }, h("span", { class: "mut small" }, "At the match, run"), s);
  }
  function openPath(p) {
    if (!lib.includes(p)) lib.unshift(p);
    open = p; keep(); build(); drawList();
  }
  async function openSlot(i) {
    const s = await RB.json("/slot?i=" + i);
    const [start, steps] = splitPose(decodeSteps(s.d || ""));
    const ex = lib.find(p => p.slot === i && p.name === s.name && JSON.stringify(p.steps) === JSON.stringify(steps));
    if (ex) return openPath(ex);
    const p = asPath(s.name, steps, null, start || open.plan.start); p.slot = i;
    openPath(p);
  }
  async function loadExamples() {
    try {
      const files = await Promise.all(EXAMPLES.map(async n => { const r = await fetch(`../../web/examples/${n}.json`); if (!r.ok) throw new Error(n + ": " + r.status); return r.json(); }));
      const ps = files.map(j => lib.find(p => p.name === pathName(j.name)) || asPath(j.name, j.steps, j.plan));
      lib = [...ps.filter(p => !lib.includes(p)), ...lib];
      openPath(ps[0]);
      toast(`${ps.length} example paths added`);
    } catch (e) { oops(e); }
  }
  async function openFile() {
    const f = await pickFile(".json"); if (!f) return;
    try { const j = JSON.parse(await f.text()); openPath(asPath(j.name || f.name.replace(/\.json$/, ""), j.steps, j.plan, open.plan.start)); } catch (e) { oops(e); }
  }

  // ---------------------------------------------------------------- send
  async function sendTo(i) {
    const max = R.desc?.slots?.steps || 40;
    if (!open.steps.length) return toast("The path is empty: click the map to add points.", true);
    if (open.steps.length > max) return toast(`Too many steps: ${open.steps.length} of ${max}. Remove some points or actions.`, true);
    const used = R.slots?.slots.find(s => s.i === i);
    if (used && used.name !== open.name && !await ask(`Replace ${used.name}?`, `Slot ${i + 1} holds ${used.name}. It is replaced by ${open.name}.`, "Replace", { danger: true })) return;
    try {
      const withPose = R.desc?.slots?.ops?.includes("pose") && open.steps.length < max;
      const data = encodeSteps(withPose ? [poseStep(open.plan.start), ...open.steps] : open.steps), n = data.length / 7;
      for (let at = 0; at < n; at += 20) await RB.req(`/slot?i=${i}&at=${at}&d=${tohex(data.subarray(at * 7, (at + 20) * 7))}`);
      const r = await RB.raw(`/slot?i=${i}&n=${n}&crc=${crc32(data).toString(16).padStart(8, "0")}&name=${encodeURIComponent(open.name || "Path")}`);
      if (r.code === 409) throw new Error("The robot read back different steps (CRC mismatch). Send again.");
      if (r.code !== 200) throw new Error(r.body);
      open.slot = i; keep();
      await RB.loadSlots();
      drawList();
      const pi = RB.programs().indexOf(open.name);
      if (pi > 0 && RB.program() !== pi) toast(`Sent to slot ${i + 1}`, false, { label: "Run it at the match", run: () => RB.selectProgram(pi).then(drawList).catch(oops) });
      else toast(`Sent to slot ${i + 1}`);
    } catch (e) { oops(e); }
  }
  sendBtn.onclick = e => {
    if (!online()) return connectMenu(e.currentTarget);
    const max = R.slots?.max || 8, slots = R.slots?.slots || [];
    const mine = open.slot != null && slots.find(s => s.i === open.slot && s.name === open.name);
    popover(e.currentTarget, [
      { head: "Send " + open.name, sub: "Pick a slot on the robot" },
      mine ? { label: `Update slot ${open.slot + 1}`, icon: "send", run: () => sendTo(open.slot) } : null,
      mine ? "-" : null,
      ...Array.from({ length: max }, (_, i) => { const u = slots.find(s => s.i === i);
        return { label: `Slot ${i + 1} · ${u ? u.name + (u.name === open.name ? "" : " (replace)") : "empty"}`, run: () => sendTo(i) }; }),
    ]);
  };
  moreBtn.onclick = e => popover(e.currentTarget, [
    { label: "Mirror to the other side", icon: "rotR", run: () => openPath(asPath(open.name.slice(0, 12) + (planSide(open.plan) === "red" ? " B" : " R"), null, mirrorPlan(open.plan))) },
    { label: map?.smoothState?.() === "sharp" ? "Make all corners sharp" : "Smooth all corners", icon: "path", run: () => map?.smoothAll() },
    { label: "Duplicate", icon: "plus", run: () => openPath(asPath(open.name.slice(0, 13) + " 2", null, JSON.parse(JSON.stringify(open.plan)))) },
    { label: "Save as a file", icon: "download", run: () => download((open.name || "path") + ".json", JSON.stringify({ robodock_path: 1, name: open.name, plan: open.plan, steps: open.steps }, null, 1)) },
    "-",
    { label: "Clear the points", icon: "x", run: () => map?.clear() },
    online() && open.slot != null && R.slots?.slots.some(s => s.i === open.slot) ? { label: `Delete from the robot (slot ${open.slot + 1})`, icon: "trash", danger: true, run: async () => {
      if (!await ask(`Delete ${open.name} from the robot?`, "The copy in this browser stays.", "Delete", { danger: true })) return;
      try { await RB.req(`/slot?i=${open.slot}&clear=1`); open.slot = null; keep(); await RB.loadSlots(); drawList(); } catch (x) { oops(x); }
    } } : null,
    { label: "Remove from this browser", icon: "trash", danger: true, run: async () => {
      if (!await ask(`Remove ${open.name} from this browser?`, open.slot != null ? "The copy on the robot stays." : "It is not on the robot, so it is gone for good.", "Remove", { danger: true })) return;
      lib = lib.filter(p => p !== open);
      if (!lib.length) lib = [asPath(null, null, newPlan())];
      open = lib[0]; keep(); build(); drawList();
    } },
  ]);

  build(); drawList();
  return {
    update(w) {
      if (w === "conn" || w === "slots") drawList();
      if (w === "params") { syncMotion(); drawList(); }
      if (w === "servos" || w === "binds") map?.refresh?.();
      if (w === "status" && !list.contains(document.activeElement)) { const s = list.querySelector(".runbox select"); if (s && +s.value !== RB.program()) drawList(); }
    },
    crumb: () => open?.name || "",
    unmount() {},
  };
}
