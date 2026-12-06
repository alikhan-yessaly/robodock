// Build: the MARC LOM 2027 demo robot as a step-by-step tutorial.
// #/build is the overview (chapters, parts list), #/build/N is step N.
// Works without a robot. Progress stays in this browser.
import { h, ic, icon, dialog, store } from "./ui.js";
import { KITS, PARTS, CHAPTERS, STEPS, LAST, chapterOf, pic, partPic, tally, bom } from "./buildguide/guide.js";

// icons only this page uses (24-unit stroke paths, like ui.js)
const MY = {
  zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M8 10.5h5M10.5 8v5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.5" r="1.2" class="f"/>',
};
const myIc = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${MY[n]}</svg>`;
const KIT_CLS = { MA321: "k1", MX120: "k2", both: "kb" };
const kitChip = (kit, extra = "") => h("span", { class: "kit " + KIT_CLS[kit], translate: kit === "both" ? null : "no" },
  kit === "both" ? "Either box" : KITS[kit].short, extra ? h("span", { class: "kx" }, extra) : null);
const haveText = p => p.kit === "both" ? `MA321 has ${p.have.MA321}, MX120 has ${p.have.MX120}` : "";

// progress: { done: [step numbers], at: last step opened, ticks: { "11": ["c5"] } }
const load = () => { const s = store.get("build", null) || {}; return { done: new Set(s.done || []), at: s.at || 1, ticks: s.ticks || {} }; };
const save = st => store.set("build", { done: [...st.done], at: st.at, ticks: st.ticks });

export default function buildPage(root, { rest, go }) {
  const st = load();
  const el = h("div", { class: "build" });
  root.append(el);
  let step = 0, keyH = null;

  function show(r) {
    const n = parseInt(r[0], 10);
    step = n >= 1 && n <= LAST ? n : 0;
    if (r[0] === "parts") step = -1;
    el.replaceChildren(step > 0 ? stepView(step) : step < 0 ? partsView() : overview());
    root.scrollTop = 0;
    if (step > 0) { st.at = step; save(st); preload(step + 1); }
  }
  const preload = n => { if (n <= LAST) new Image().src = pic(n); };

  // ------------------------------------------------------------ overview
  function overview() {
    const doneN = st.done.size, t = tally();
    const next = doneN === 0 ? 1 : Math.min(LAST, [...Array(LAST).keys()].map(i => i + 1).find(n => !st.done.has(n)) || st.at);
    const chapters = CHAPTERS.map((c, i) => {
      const n = c.to - c.from + 1, d = range(c.from, c.to).filter(x => st.done.has(x)).length, tt = tally(c.from, c.to);
      const state = d === n ? "done" : chapterOf(next) === i && doneN ? "cur" : "";
      return h("a", { class: "chap " + state, href: "#/build/" + (d === n ? c.from : range(c.from, c.to).find(x => !st.done.has(x))) },
        h("span", { class: "n" }, d === n ? h("span", { html: ic("check") }) : String(i + 1)),
        h("span", { class: "col t" }, h("b", {}, c.title), h("span", { class: "mut small" }, `Steps ${c.from}–${c.to} · ${c.about}`)),
        d && d < n ? h("span", { class: "bar", title: `${d} of ${n} steps done` }, h("i", { style: { width: (d / n * 100) + "%" } })) : null,
        h("span", { class: "kits" }, tt.MA321 ? kitChip("MA321", String(tt.MA321)) : null, tt.MX120 ? kitChip("MX120", String(tt.MX120)) : null,
          tt.both ? kitChip("both", String(tt.both)) : null));
    });
    return h("div", { class: "b-ov" },
      h("section", { class: "b-hero" },
        h("div", { class: "pic" }, h("img", { src: pic(LAST), alt: "The finished demo robot" })),
        h("div", { class: "b-herotxt" },
          h("div", { class: "kicker", translate: "no" }, "MARC LOM 2027"),
          h("h1", {}, "Build the demo robot"),
          h("p", { class: "mut" }, `${LAST} steps from the official build guide, with the name of every part and the box it comes from. Takes about two hours.`),
          h("div", { class: "row" },
            h("button", { class: "primary big", onclick: () => go("build/" + next) }, icon("play2"), doneN ? `Continue at step ${next}` : "Start building"),
            h("button", { class: "big", onclick: () => go("build/parts") }, icon("steps"), "Parts list")),
          doneN ? h("div", { class: "row mut small" }, h("span", { class: "bar wide" }, h("i", { style: { width: (doneN / LAST * 100) + "%" } })), `${doneN} of ${LAST} steps done`,
            h("button", { class: "quiet small", onclick: () => { st.done.clear(); st.ticks = {}; st.at = 1; save(st); show([]); } }, "Start over")) : null)),
      h("section", { class: "col" },
        h("div", { class: "b-legend" },
          h("span", { class: "mut small" }, "Parts come from two boxes:"),
          h("span", { class: "lg" }, kitChip("MA321"), h("span", { class: "mut small", translate: "no" }, KITS.MA321.name)),
          h("span", { class: "lg" }, kitChip("MX120"), h("span", { class: "mut small", translate: "no" }, KITS.MX120.name)),
          h("span", { class: "lg" }, kitChip("both"), h("span", { class: "mut small" }, "in both boxes"))),
        h("nav", { class: "chaps", "aria-label": "Chapters" }, chapters),
        h("p", { class: "mut small" }, `The numbers count big parts: ${t.MA321} from MA321, ${t.MX120} from MX120, ${t.both} from either box, plus ${t.small} connectors.`)));
  }

  // ------------------------------------------------------------ parts list
  function partsView() {
    const all = bom();
    const group = kit => all.filter(p => p.kit === kit);
    const card = p => h("div", { class: "bpart" },
      h("span", { class: "ico" }, h("img", { src: partPic(p.key), alt: "", loading: "lazy", class: p.small ? "sm" : null })),
      h("span", { class: "q" }, p.q + "×"),
      h("span", { class: "col nm" }, h("b", {}, p.name), h("span", { class: "mut small mono", translate: "no" }, p.code),
        p.kit === "both" ? h("span", { class: "mut small" }, haveText(p)) : null));
    const sect = (kit, title, sub) => h("section", { class: "col" },
      h("div", { class: "row" }, kitChip(kit), h("h2", { translate: kit === "both" ? null : "no" }, title), h("span", { class: "mut small" }, sub)),
      h("div", { class: "bparts" }, group(kit).map(card)));
    return h("div", { class: "col b-parts" },
      h("div", { class: "row" }, h("button", { class: "quiet", onclick: () => go("build") }, icon("back"), "Overview")),
      h("h1", {}, "Parts list"),
      h("p", { class: "mut", style: { maxWidth: "680px" } }, "Sort the parts into trays before you start. Parts marked \"Either box\" are in both kits, so take them from whichever box has more left."),
      sect("MA321", KITS.MA321.name, "only in this box"),
      sect("MX120", KITS.MX120.name, "only in this box"),
      sect("both", "Either box", "both kits have these"));
  }

  // ------------------------------------------------------------ one step
  function stepView(n) {
    const [title, tip, parts] = STEPS[n];
    const ci = chapterOf(n), ch = CHAPTERS[ci];
    const ticks = new Set(st.ticks[n] || []);
    const img = h("img", { src: pic(n), alt: `Step ${n}: ${title}` });
    let comparing = false;
    const cmpBtn = n > 1 ? h("button", { class: "small", title: "Show the step before, to spot what changed",
      onpointerdown: () => { comparing = true; img.src = pic(n - 1); cmpBtn.classList.add("on"); },
      onpointerup: stopCmp, onpointerleave: stopCmp, onclick: e => e.preventDefault() }, icon("rotL"), `Hold: step ${n - 1}`) : null;
    function stopCmp() { if (!comparing) return; comparing = false; img.src = pic(n); cmpBtn.classList.remove("on"); }

    const kits = new Set(parts.filter(([k]) => !PARTS[k].small).map(([k]) => PARTS[k].kit));
    const nextKitStep = kit => range(n + 1, LAST).find(x => STEPS[x][2].some(([k]) => PARTS[k].kit === kit));
    let check = null;
    if (parts.length) {
      const only = [...kits], real = only.filter(k => k !== "both");
      if (!only.length) check = [h("p", { class: "kitcheck" }, "Only connectors this time. Both boxes have plenty.")];
      else if (real.length === 1) {
        const other = real[0] === "MA321" ? "MX120" : "MA321", nx = nextKitStep(other);
        check = [h("p", { class: "kitcheck row" }, only.length > 1 ? "Parts from:" : "Everything here comes from:", kitChip(real[0]), only.length > 1 ? kitChip("both") : null),
          nx ? h("p", { class: "mut small" }, `You need the ${other} box again in step ${nx}.`) : null];
      } else if (!real.length) check = [h("p", { class: "kitcheck" }, "These parts are in both boxes. Take them from whichever has more left.")];
      else check = [h("p", { class: "kitcheck row" }, "This step needs both boxes:", ...real.map(k => kitChip(k)))];
    }

    const list = parts.map(([k, q]) => {
      const p = PARTS[k], on = ticks.has(k);
      const row = h("button", { class: "bpart tick" + (on ? " on" : ""), "aria-pressed": on ? "true" : "false",
        title: on ? "Got it" : "Tap when you have this part in your hand",
        onclick: () => { ticks.has(k) ? ticks.delete(k) : ticks.add(k); st.ticks[n] = [...ticks]; save(st); row.classList.toggle("on"); row.setAttribute("aria-pressed", ticks.has(k)); } },
        h("span", { class: "ico" }, h("img", { src: partPic(k), alt: "", class: p.small ? "sm" : null })),
        h("span", { class: "q" }, q + "×"),
        h("span", { class: "col nm" }, h("b", {}, p.name), h("span", { class: "mut small mono", translate: "no" }, p.code), kitChip(p.kit)),
        h("span", { class: "box", html: ic("check") }));
      return row;
    });

    const dots = h("div", { class: "dots", "aria-label": `Chapter ${ci + 1}: step ${n - ch.from + 1} of ${ch.to - ch.from + 1}` },
      range(ch.from, ch.to).map(x => h("a", { href: "#/build/" + x, title: "Step " + x, class: (x === n ? "c" : st.done.has(x) ? "d" : "") })));

    const nextBtn = h("button", { class: "primary big", onclick: () => { st.done.add(n); save(st); go(n < LAST ? "build/" + (n + 1) : "build"); } },
      n < LAST ? "Done, next step" : "All done", n < LAST ? icon("fwd") : null);
    return h("div", { class: "b-step" },
      h("div", { class: "b-bar" },
        h("div", { class: "col", style: { gap: "2px" } }, h("b", {}, `${ci + 1} · ${ch.title}`), h("span", { class: "mut small" }, `Step ${n} of ${LAST}`)),
        h("span", { class: "grow" }), dots),
      h("div", { class: "b-main" },
        h("section", { class: "stage" },
          h("div", { class: "stnum" }, h("span", { class: "num" }, String(n)), h("b", {}, title)),
          h("div", { class: "tools" }, cmpBtn, h("button", { class: "small", onclick: () => zoom(n) }, h("span", { html: myIc("zoom") }), "Zoom")),
          h("div", { class: "picbox", onclick: () => zoom(n) }, img),
          h("div", { class: "tip" }, h("span", { html: myIc("info") }), h("span", {}, tip))),
        h("aside", { class: "side" },
          parts.length ? h("h3", {}, "You need") : h("h3", {}, "No new parts"),
          h("div", { class: "col", style: { gap: "8px" } }, list),
          check,
          h("p", { class: "mut small" }, "New parts are outlined in red in the picture."),
          h("div", { class: "grow" }),
          h("div", { class: "foot" },
            h("button", { class: "big", onclick: () => go(n > 1 ? "build/" + (n - 1) : "build"), "aria-label": "Previous step" }, icon("back"), n > 1 ? "Back" : "Overview"),
            h("span", { class: "grow" }), nextBtn))));
  }

  function zoom(n) {
    dialog(close => {
      const im = h("img", { src: pic(n), alt: "" });
      let z = 1;
      const wrap = h("div", { class: "zoomwrap", onclick: () => { z = z === 1 ? 2.2 : 1; im.style.width = z * 100 + "%"; } }, im);
      return [h("div", { class: "row" }, h("h2", {}, `Step ${n}`), h("span", { class: "mut small" }, "Tap the picture to zoom in or out"), h("span", { class: "grow" }),
        h("button", { class: "quiet", onclick: () => close() }, "Close")), wrap];
    }).el.classList.add("zoomdlg");
  }

  keyH = e => {
    if (step <= 0 || e.target.closest("input, textarea, select, dialog")) return;
    if (e.key === "ArrowRight" && step < LAST) go("build/" + (step + 1));
    if (e.key === "ArrowLeft" && step > 1) go("build/" + (step - 1));
  };
  addEventListener("keydown", keyH);
  show(rest);
  return {
    route: show,
    crumb: () => step > 0 ? `Step ${step}` : step < 0 ? "Parts list" : "",
    unmount() { removeEventListener("keydown", keyH); },
  };
}

const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);
