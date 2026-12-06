// Small DOM helpers shared by the pages: element builder, icons, toast, dialogs, popovers.
import { ic as ic1 } from "../../web/icons.js";

// append / replaceChildren skip null, undefined and false, so pages can write
// el.append(cond ? x : null) the way h() takes children.
for (const m of ["append", "prepend", "replaceChildren"]) {
  const orig = Element.prototype[m];
  Element.prototype[m] = function (...kids) { return orig.apply(this, kids.filter(k => k != null && k !== false)); };
}

export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (k === "html") e.innerHTML = v;
    else if (k === "style" && typeof v === "object") Object.assign(e.style, v);
    else if (k in e && typeof v !== "string") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false && c !== "") e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);

// Icons: the v0.2 set plus a few the new app needs (24-unit stroke paths).
const MORE = {
  home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>',
  path: '<path d="M4 18c4 0 4-12 8-12s4 12 8 12"/><circle cx="4" cy="18" r="1.6" class="f"/><circle cx="20" cy="18" r="1.6" class="f"/>',
  pad: '<rect x="2.5" y="7.5" width="19" height="10" rx="5"/><path d="M7.5 10.5v4M5.5 12.5h4"/><circle cx="16" cy="11.5" r="1" class="f"/><circle cx="18" cy="13.5" r="1" class="f"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M10 2h4"/>',
  bot: '<rect x="5" y="7" width="14" height="11" rx="2.5"/><path d="M12 3v4M3 12v3M21 12v3"/><circle cx="9.5" cy="12" r="1.2" class="f"/><circle cx="14.5" cy="12" r="1.2" class="f"/>',
  ble: '<path d="M7 7l10 10-5 4V3l5 4L7 17"/>',
  usb: '<path d="M12 3v14M8 7l4-4 4 4M7 13h0M7 11v3l5 3M17 10v3l-5 3"/><circle cx="12" cy="19" r="2"/>',
  play2: '<path class="f" d="M7 4.5v15l12-7.5z"/>',
  wrench: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4 4 0 0 0 5.3-5.3l-2.5 2.5-2.5-.5-.5-2.5z"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h3M11 12h9M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  servo: '<rect x="4" y="9" width="12" height="9" rx="1.5"/><circle cx="10" cy="9" r="2.5"/><path d="M10 9l8-5"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  pulse: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  steps: '<path d="M5 6h14M5 12h14M5 18h9"/><circle cx="19" cy="18" r="1.5" class="f"/>',
  power: '<path d="M12 3v8"/><path d="M6.3 7.5a8 8 0 1 0 11.4 0"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  more: '<circle cx="5" cy="12" r="1.6" class="f"/><circle cx="12" cy="12" r="1.6" class="f"/><circle cx="19" cy="12" r="1.6" class="f"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M4 4h16"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>', arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  rotL: '<path d="M4 4v6h6"/><path d="M4.5 10A8 8 0 1 1 6 16"/>', rotR: '<path d="M20 4v6h-6"/><path d="M19.5 10A8 8 0 1 0 18 16"/>',
};
export function ic(name, cls = "") {
  if (MORE[name]) return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${MORE[name]}</svg>`;
  return ic1(name, cls);
}
export const icon = (name, cls) => { const s = h("span", { html: ic(name, cls) }); return s.firstChild; };

// ---------------------------------------------------------------- toast
let toastEl = null, toastT = 0;
export function toast(msg, bad = false, action = null) {
  toastEl?.remove();
  toastEl = h("div", { class: "toast" + (bad ? " bad" : ""), role: "status" }, h("span", {}, msg),
    action ? h("button", { onclick: () => { toastEl?.remove(); action.run(); } }, action.label) : null);
  document.body.append(toastEl);
  clearTimeout(toastT);
  const el = toastEl;
  toastT = setTimeout(() => el.remove(), action ? 9000 : bad ? 6000 : 3500);
}
export const oops = e => { console.error(e); toast(String(e?.message || e), true); };

// ---------------------------------------------------------------- dialogs
export function dialog(build, { onClose } = {}) {
  const d = h("dialog");
  const close = v => { d.close(); d.remove(); onClose?.(v); };
  d.append(h("div", { class: "dbody" }, build(close)));
  d.addEventListener("cancel", e => { e.preventDefault(); close(null); });
  document.body.append(d);
  d.showModal();
  return { el: d, close };
}
// ask("Title", "text", "Do it", {danger}) resolves true / false
export function ask(title, text, ok = "OK", { danger = false, cancel = "Cancel" } = {}) {
  return new Promise(res => dialog(close => [
    h("h2", {}, title), text ? h("p", { class: "mut" }, text) : null,
    h("div", { class: "acts" }, h("button", { class: "quiet", onclick: () => close(false) }, cancel),
      h("button", { class: danger ? "danger" : "primary", onclick: () => close(true), autofocus: true }, ok)),
  ], { onClose: v => res(!!v) }));
}
export function promptText(title, text, value = "", ok = "OK") {
  return new Promise(res => dialog(close => {
    const i = h("input", { value, onkeydown: e => { if (e.key === "Enter") close(i.value); } });
    setTimeout(() => { i.focus(); i.select(); });
    return [h("h2", {}, title), text ? h("p", { class: "mut" }, text) : null, i,
      h("div", { class: "acts" }, h("button", { class: "quiet", onclick: () => close(null) }, "Cancel"), h("button", { class: "primary", onclick: () => close(i.value) }, ok))];
  }, { onClose: v => res(v) }));
}

// ---------------------------------------------------------------- popover menu
let popEl = null;
export function closePop() { popEl?.remove(); popEl = null; }
// items: [{label, icon, run, danger}] | "-" | {head, sub}
export function popover(anchor, items) {
  closePop();
  const p = h("div", { class: "pop", role: "menu" });
  for (const it of items) {
    if (!it) continue;
    if (it === "-") { p.append(h("div", { class: "sep" })); continue; }
    if (it.el) { p.append(it.el); continue; }
    if (it.head) { p.append(h("div", { class: "head" }, h("b", {}, it.head), it.sub ? h("span", { class: "mut small" }, it.sub) : null)); continue; }
    p.append(h("button", { role: "menuitem", class: it.danger ? "danger" : "", disabled: !!it.disabled, onclick: () => { closePop(); it.run(); } },
      it.icon ? icon(it.icon) : null, it.label));
  }
  document.body.append(p);
  const r = anchor.getBoundingClientRect(), w = p.offsetWidth;
  p.style.top = Math.min(r.bottom + 8, innerHeight - p.offsetHeight - 8) + "px";
  p.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + "px";
  popEl = p;
  setTimeout(() => p.querySelector("button:not(:disabled)")?.focus());
}
document.addEventListener("pointerdown", e => { if (popEl && !popEl.contains(e.target)) closePop(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closePop(); });

// throttle a function per key (slider drags)
const timers = {};
export const later = (key, f, ms = 120) => { clearTimeout(timers[key]); timers[key] = setTimeout(f, ms); };
export const download = (name, text, type = "application/json") => {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
};
export const pickFile = accept => new Promise(res => { const i = h("input", { type: "file", accept, onchange: () => res(i.files[0] || null) }); i.click(); });
export const store = {
  get(k, d) { try { const v = localStorage.getItem("robodock2." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("robodock2." + k, JSON.stringify(v)); } catch (e) {} },
};
