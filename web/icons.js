// RoboDock icons, drawn by hand on a 24px grid: 2px strokes, square ends,
// sharp joins and 45° cut corners, so every icon reads as one set.
// ic("undo") gives SVG markup; icEl("undo") gives a DOM node.
const P = {
  // edit history
  undo: '<path d="M8.5 5 3.5 10l5 5"/><path d="M3.5 10H15l4.5 4.5L15 19h-4"/>',
  redo: '<path d="M15.5 5l5 5-5 5"/><path d="M20.5 10H9l-4.5 4.5L9 19h4"/>',
  // playback
  play: '<path class="f" d="M7 4.5v15l12-7.5z"/>',
  stop: '<path class="f" d="M6 6h9l3 3v9H9l-3-3z"/>',
  // small marks
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="M4.5 12.5l5 5 10-11"/>',
  caret: '<path d="M6.5 9.5 12 15l5.5-5.5"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  // map visibility and the action menu
  eye: '<path d="M2.5 12 7 7.5h10l4.5 4.5L17 16.5H7z"/><path d="M10.5 10h3v4h-3z"/>',
  eyeoff: '<path d="M2.5 12 7 7.5h10l4.5 4.5L17 16.5H7z"/><path d="M4 20 20 4"/>',
  more: '<path class="f" d="M4.5 10.5h3v3h-3zM10.5 10.5h3v3h-3zM16.5 10.5h3v3h-3z"/>',
  fwd: '<path d="M4 12h15M14 7l5 5-5 5"/>',
  back: '<path d="M20 12H5M10 7l-5 5 5 5"/>',
  sub: '<path d="M6 4v8h12"/><path d="M14 8l4 4-4 4"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v6H4V6h6"/>',
  // actions
  edit: '<path d="M4 20l1-5L15 5l4 4L9 19z"/><path d="M12.5 7.5l4 4"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  send: '<path d="M12 15V4M7 9l5-5 5 5"/><path d="M4 14v6h16v-6"/>',
  save: '<path d="M4 4h12l4 4v12H4z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  list: '<path d="M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  file: '<path d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/>',
  // rail panels
  paths: '<path d="M5 19l5-6h4l5-6"/><path class="f" d="M3 17h4v4H3zM17 3h4v4h-4z"/>',
  tuning: '<path d="M4 7h9M19 7h1M4 17h3M13 17h7"/><path d="M13 4h6v6h-6zM7 14h6v6H7z"/>',
  setup: '<path d="M8 6h8l2 2v8l-2 2H8l-2-2V8z"/><path d="M10 10h4v4h-4zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  controller: '<path d="M6 7h12l4 6v4l-2 2h-3l-2-3H9l-2 3H4l-2-2v-4z"/><path d="M7 10v4M5 12h4"/><path class="f" d="M15 10h2v2h-2zM17.5 12.5h2v2h-2z"/>',
  robot: '<path d="M5 9h14v8l-3 3H8l-3-3z"/><path d="M12 5v4"/><path class="f" d="M10.5 2.5h3v3h-3zM8.5 12.5h2v2h-2zM13.5 12.5h2v2h-2z"/>',
};
export const ic = (k, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[k] || ""}</svg>`;
export function icEl(k, cls = "") {
  const t = document.createElement("template");
  t.innerHTML = ic(k, cls);
  return t.content.firstChild;
}
