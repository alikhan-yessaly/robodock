// First-run guide: a small checklist card. Steps tick themselves when app.js
// calls done(id); each can also be ticked by hand. Progress lives in
// localStorage (via the app's store, which swallows storage errors).
const STEPS = ["install", "connect", "spin", "calibrate", "example", "play"];

export function initGuide({ h, t, store, actions, onChange }) {
  const root = h("aside", { class: "guide", id: "guide", "aria-label": t("guide.title"), hidden: true });
  document.body.append(root);
  const load = () => { const g = store.get("guide", null); return g && typeof g === "object" ? g : {}; };
  const save = g => store.set("guide", g);
  let g = load();
  g.done = g.done || {};
  if (g.min == null) g.min = matchMedia("(max-width: 760px)").matches;   // phones: start folded, the map stays visible

  const everUsed = () => !!store.get("paired", 0);
  // New users: nothing dismissed yet, and no robot ever connected over BLE/USB.
  const visible = () => !g.dismissed && (g.reopened || !everUsed());
  const allDone = () => STEPS.every(s => g.done[s]);

  function render() {
    root.hidden = !visible();
    onChange?.();
    if (root.hidden) return;
    const n = STEPS.filter(s => g.done[s]).length;
    root.classList.toggle("min", !!g.min);
    root.replaceChildren(
      h("div", { class: "guide-head" },
        h("button", { class: "guide-title", "aria-expanded": !g.min, onclick: () => { g.min = !g.min; save(g); render(); } },
          h("b", {}, t("guide.title")), h("span", { class: "mut" }, ` ${n}/${STEPS.length}`)),
        h("button", { class: "ico-btn", "aria-label": t("guide.hide"), title: t("guide.hide"), onclick: dismiss }, "×")),
      g.min ? "" : h("div", { class: "guide-body" },
        h("ol", {}, ...STEPS.map(id => {
          const d = !!g.done[id];
          return h("li", { class: d ? "done" : "" },
            h("button", { class: "guide-tick", role: "checkbox", "aria-checked": d, "aria-label": t("guide.tick"), title: t("guide.tick"),
              onclick: () => set(id, !d) }, d ? "✓" : ""),
            h("div", { class: "guide-txt" }, h("b", {}, t("guide." + id)), h("small", { class: "mut" }, t("guide." + id + ".h"))),
            h("button", { class: "small", onclick: () => actions[id]?.() }, t("guide." + id + ".go")));
        })),
        allDone() ? h("p", { class: "guide-fin" }, t("guide.finished")) : ""));
  }
  function set(id, v) { g.done[id] = v; save(g); render(); }
  function dismiss() { g.dismissed = true; g.reopened = false; save(g); render(); }
  render();
  return {
    done(id) { if (!g.done[id]) set(id, true); },
    // a robot was connected over BLE/USB: not a new user any more next visit
    paired() { if (!store.get("paired", 0)) store.set("paired", 1); },
    open() { g.dismissed = false; g.reopened = true; g.min = false; save(g); render(); },
    toggle() { if (visible()) dismiss(); else this.open(); },
    shown: () => visible(),
    progress: () => [STEPS.filter(s => g.done[s]).length, STEPS.length],
    render,
  };
}
