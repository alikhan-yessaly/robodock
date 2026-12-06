// Translates the v2 app in place. Pages are written in English; this module
// watches the page and swaps every text node and placeholder / title /
// aria-label whose English text is in the dictionary of the chosen language
// (lang/ru.js, lang/kk.js). Strings built from numbers or names match the
// dictionary's patterns. Anything unknown stays English, so a missing
// translation never breaks a page. Put translate="no" on user content
// (robot, path, servo names) so it is never translated by accident.
// The map (web/field.js) uses i18n.js keys directly; both share one setting.
import { getLang, setLang, LANGS } from "../../web/i18n.js";
import ru from "./lang/ru.js";
import kk from "./lang/kk.js";

const DICTS = { ru, kk };
let D = null;
export { LANGS, getLang };
// the firmware's own programs; every other program is a path, named by the team
export const BUILTIN = new Set(["Manual drive", "Match no auto"]);

// English -> current language. Keeps leading and trailing spaces.
export function tr(s) {
  if (!D || !s) return s;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  const core = m[2];
  if (!core || !/[A-Za-z]/.test(core)) return s;
  let out = D.words[core];
  if (out == null) {
    for (const [re, rep] of D.re) {
      const g = re.exec(core);
      if (g) { out = rep.replace(/\$(\d)/g, (_, i) => list(g[i] ?? "")); break; }   // parts translate too
    }
  }
  if (out == null && core.includes(" · ")) {            // "Drive · Robodock", "2.0 · Demo robot"
    const p = core.split(" · "), q = p.map(tr);
    if (q.some((x, i) => x !== p[i])) out = q.join(" · ");
  }
  if (out == null) return s;
  return m[1] + out + m[3];
}

// a captured part: one word, or a list such as "Parts, Directions, Servos"
const list = s => s.split(", ").map(tr).join(", ");

const done = new WeakMap();            // node -> the text we put there
const ATTRS = ["placeholder", "title", "aria-label"];
function skip(el) { return el?.closest?.('[translate="no"], script, style, svg, code, pre, textarea'); }
function text(n) {
  if (done.get(n) === n.data) return;
  if (skip(n.parentElement)) return;
  const t = tr(n.data);
  if (t !== n.data) n.data = t;
  done.set(n, n.data);
}
function attrs(el) {
  if (skip(el) && !(el.tagName === "svg" && el.getAttribute("aria-label"))) return;
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (v) { const t = tr(v); if (t !== v) el.setAttribute(a, t); }
  }
}
function walk(root) {
  if (root.nodeType === 3) return text(root);
  if (root.nodeType !== 1) return;
  attrs(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? text(n) : attrs(n);
}

export function startLang() {
  const l = getLang();
  if (!DICTS[l]) return;
  const d = DICTS[l];
  D = { words: d.words, re: d.patterns.map(([p, r]) => [new RegExp("^" + p + "$"), r]) };
  walk(document.body);
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === "childList") m.addedNodes.forEach(walk);
      else if (m.type === "characterData") text(m.target);
      else if (m.type === "attributes") attrs(m.target);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  const t0 = Object.getOwnPropertyDescriptor(Document.prototype, "title");
  Object.defineProperty(document, "title", { get: () => t0.get.call(document), set: v => t0.set.call(document, tr(v)) });
}

// Switch language: everything (map included) redraws from a fresh load.
export function useLang(l) {
  if (l === getLang()) return;
  setLang(l);
  location.reload();
}

// English / Қазақша / Русский, the current one lit. Language names never translate.
export function langSwitch() {
  const cur = getLang(), box = document.createElement("div");
  box.className = "seg lang"; box.setAttribute("translate", "no"); box.setAttribute("role", "group"); box.setAttribute("aria-label", tr("Language"));
  for (const [code, name] of Object.entries(LANGS)) {
    const b = document.createElement("button");
    b.textContent = name; b.lang = code; b.setAttribute("aria-pressed", code === cur);
    if (code === cur) b.className = "on";
    b.onclick = () => useLang(code);
    box.append(b);
  }
  return box;
}
