// Drawings ported from the v0.2 site (web/app.js): the MATRIX Mini R4 board
// with its ports, and the MJ5 controller. Both return SVG markup; app.css styles them.
export function boardSvg(used, clash = {}) {
  const W = 860;   // drawn in the photo's coordinates; right half mirrors the left
  const o = [`<svg viewBox="52 18 756 760" role="img" aria-label="MATRIX Mini R4 ports">`];
  // side rails with mounting holes
  for (const x of [58, 724]) {
    o.push(`<rect class="rail" x="${x}" y="26" width="78" height="742" rx="16"/>`);
    for (let i = 0; i < 12; i++) o.push(`<circle class="hole" cx="${x + 39}" cy="${58 + i * 60}" r="${i % 2 ? 9 : 11}"/>`);
  }
  o.push(`<path class="shell" d="M140 22H720L736 40V752L720 770H140L124 752V40Z"/>`);
  const port = (id, inner, title) => { const u = used[id];
    return `<g class="bport${u ? " used" : ""}${clash[id] ? " clash" : ""}" data-port="${id}"><title>${id}${u ? ": " + u : ""}</title>${inner}</g>`; };
  // white JST socket (horizontal or vertical), black pin header
  const jst = (x, y, w, hgt) => { const v = hgt > w; let p = `<rect class="jst" x="${x}" y="${y}" width="${w}" height="${hgt}" rx="3"/>`;
    for (let k = 0; k < 4; k++) p += v ? `<rect class="pin" x="${x + w / 2 - 6}" y="${y + 14 + k * (hgt - 28) / 3 - 4}" width="12" height="8" rx="1"/>`
      : `<rect class="pin" x="${x + 14 + k * (w - 28) / 3 - 4}" y="${y + hgt / 2 - 6}" width="8" height="12" rx="1"/>`;
    return p; };
  const hdr = (x, y, n) => { let p = `<rect class="hdr" x="${x}" y="${y}" width="${n * 20 + 6}" height="24" rx="2"/>`;
    for (let k = 0; k < n; k++) p += `<rect class="hpin" x="${x + 6 + k * 20}" y="${y + 6}" width="14" height="12" rx="1"/>`;
    return p; };
  const mx = (x, w = 0) => W - x - w;   // mirror a left-side x to the right half
  // I2C 1-4
  for (let n = 1; n <= 4; n++) { const x = 318 + (n - 1) * 60;
    o.push(port("I2C" + n, jst(x, 48, 38, 92)), `<text class="onum" x="${x + 19}" y="162" text-anchor="middle">${n}</text>`); }
  o.push(`<rect class="bar" x="314" y="170" width="210" height="22" rx="3"/><text class="bart" x="419" y="187" text-anchor="middle">I²C</text>`);
  // motor blocks: 4 top-left, 3 top-right, 1 bottom-left, 2 bottom-right
  const block = (n, right, top) => {
    const X = (x, w) => right ? mx(x, w) : x;
    const y0 = top ? 84 : 464;
    o.push(`<rect class="blk" x="${X(142, 144)}" y="${y0}" width="144" height="${top ? 156 : 158}" rx="10"/>`);
    // number tab: top corner on the upper blocks, bottom corner on the lower ones
    const ty = top ? y0 : y0 + 158 - 18;
    o.push(`<path class="tab" d="M${X(right ? 142 : 142, 0) + (right ? -60 : 0)} ${ty}h60v18h-60z"/>`,
      `<text class="tabt" x="${right ? X(142, 0) - 12 : 154}" y="${ty + 14}" text-anchor="middle">${n}</text>`);
    if (!top) o.push(`<path class="tri" d="M${X(240, 0)} ${y0 + 150}L${X(280, 0)} ${y0 + 112}V${y0 + 150}Z"/>`);
    const mY = top ? y0 + 26 : y0 + 108, eY = top ? y0 + 70 : y0 + 50, sY = top ? y0 + 124 : y0 + 14;
    o.push(port("M" + n, hdr(X(156, 46), mY, 2) + jst(X(150, 96), eY, 96, 40)));
    o.push(port("RC" + n, hdr(X(150, 66), sY, 3)));
    o.push(`<text class="silk" x="${X(212, 0)}" y="${mY + 17}" text-anchor="${right ? "end" : "start"}">• MOTOR</text>`,
      `<text class="silk" x="${X(224, 0)}" y="${sY + 17}" text-anchor="${right ? "end" : "start"}">• SERVO</text>`,
      `<text class="silk" transform="translate(${X(262, 0)} ${eY + 20}) rotate(90)" text-anchor="middle">ENCODER</text>`);
    if (top) o.push(`<circle class="led" cx="${X(266, 0)}" cy="${y0 + 26}" r="11"/>`);
  };
  block(4, false, true); block(3, true, true); block(1, false, false); block(2, true, false);
  // DIGITAL 1-4 (left), UART + ANALOG 1-3 (right)
  for (let n = 1; n <= 4; n++) { const y = 248 + (n - 1) * 52;
    o.push(jst(150, y, 96, 40), `<text class="onum" x="256" y="${y + 26}" text-anchor="middle">${n}</text>`); }
  o.push(`<rect class="bar" x="266" y="246" width="20" height="200" rx="3"/><text class="bart v" transform="translate(271 346) rotate(90)" text-anchor="middle">DIGITAL</text>`);
  ["UART", "1", "2", "3"].forEach((lab, k) => { const y = 248 + k * 52;
    o.push(jst(mx(150, 96), y, 96, 40), lab === "UART" ? `<text class="silk b" x="${mx(256)}" y="${y + 24}" text-anchor="end">UART</text>`
      : `<text class="onum" x="${mx(256)}" y="${y + 26}" text-anchor="middle">${lab}</text>`); });
  o.push(`<rect class="bar" x="${mx(266, 20)}" y="298" width="20" height="148" rx="3"/><text class="bart v" transform="translate(${mx(266, 20) + 15} 372) rotate(-90)" text-anchor="middle">ANALOG</text>`);
  // logos
  o.push(`<path class="arm" d="M316 372l10-30 18-6 14 12-8 6-10-6-8 4-6 22zM350 334l14-8 6 6-12 9z"/>`,
    `<text class="mtx" x="466" y="368" text-anchor="middle">MATRIX</text><text class="mtx2" x="466" y="384" text-anchor="middle">ROBOTICS SYSTEM</text>`,
    `<text class="partner" x="430" y="458" text-anchor="middle">in partnership with</text>`,
    `<circle class="ard" cx="400" cy="502" r="28"/><circle class="ard" cx="460" cy="502" r="28"/>`,
    `<path class="ardm" d="M388 502h24M448 502h24M460 490v24"/>`,
    `<text class="ardt" x="430" y="562" text-anchor="middle">ARDUINO</text>`,
    `<rect class="edu" x="358" y="578" width="144" height="26" rx="2"/><text class="edut" x="430" y="597" text-anchor="middle">EDUCATION</text>`);
  // bottom: power + button, OLED, two buttons
  o.push(`<path class="pwr" d="M162 670a12 12 0 1 0 16 0M170 662v12"/>`,
    `<rect class="key" x="204" y="654" width="72" height="50" rx="6"/>`,
    `<rect class="oled" x="318" y="642" width="200" height="76" rx="6"/><rect class="scr" x="338" y="660" width="160" height="40" rx="2"/>`,
    `<rect class="key" x="562" y="626" width="70" height="48" rx="6"/><rect class="key" x="562" y="686" width="70" height="48" rx="6"/>`);
  o.push("</svg>");
  return o.join("");
}

// MJ5 controller, drawn after the real one; button index = PSB bit
// (MJ5 datasheet: SELECT 0x0001, L3 0x0002 ... SQUARE 0x8000; firmware binds.h).
// L3 / R3 are the sticks pressed down. MODE (the logo button) only switches
// the MJ5 between analog and digital and isn't readable, so it can't be bound.
// [list label, x, y, kind]
export const PADB = [
  ["Select", 270, 177, "pill"], ["L3", 186, 180, "stick"], ["R3", 354, 180, "stick"], ["Start", 270, 197, "pill"],
  ["▲", 111, 80, "dpad"], ["▶", 139, 108, "dpad"], ["▼", 111, 136, "dpad"], ["◀", 83, 108, "dpad"],
  ["L2", 120, -14, "shoulder"], ["R2", 420, -14, "shoulder"], ["L1", 120, 6, "shoulder"], ["R1", 420, 6, "shoulder"],
  ["△", 420, 66, "act"], ["○", 457, 103, "act"], ["✕", 420, 140, "act"], ["□", 383, 103, "act"],
];
const DPAD_ROT = { 4: 0, 5: 90, 6: 180, 7: 270 };
const GLYPH = {   // action-button marks, as printed on the MJ5
  12: `<path class="g" d="M0 1V-9M0 1L8.5 6M0 1L-8.5 6"/>`,
  13: `<circle class="g" r="8"/>`,
  14: `<path class="g" d="M-7-7L7 7M7-7L-7 7"/>`,
  15: `<rect class="g" x="-7.5" y="-7.5" width="15" height="15" rx="1.5"/><path class="g thin" d="M-3.5-3.5V3.5H3.5"/>`,
};
export function padSvg(sel, map, stickF, stickT) {
  const parts = [`<svg viewBox="0 -16 540 328" role="img" aria-label="MJ5 controller">`];
  const btn = (i, inner) => {
    const cls = "b" + (i === sel ? " sel" : "") + (i === 12 || i === 13 ? " fixed" : "") + (map && !map[i]?.[0] && i !== 12 && i !== 13 ? " unused" : "");
    return `<g class="${cls}" data-b="${i}" tabindex="0" role="button" aria-label="${PADB[i][0]}">${inner}</g>`;
  };
  // shoulders sit behind the body: L2 further back, L1 in front
  [8, 9, 10, 11].forEach(i => { const [lab, x, y] = PADB[i];
    parts.push(btn(i, `<rect class="k sh${i > 9 ? " front" : ""}" x="${x - 40}" y="${y}" width="80" height="20" rx="9"/><text x="${x}" y="${y + 14}" text-anchor="middle">${lab}</text>`)); });
  parts.push(`<path class="body" d="M96 30Q270 14 444 30Q500 36 507 82L520 222Q528 304 470 304Q432 304 402 258Q384 230 352 226H188Q156 230 138 258Q108 304 70 304Q12 304 20 222L33 82Q40 36 96 30Z"/>`,
    `<path class="x-deco" d="M160 46Q232 62 270 104Q308 62 380 46M232 140Q252 120 270 104Q288 120 308 140"/>`,
    `<text class="brand-mj" x="270" y="60" text-anchor="middle">MATRIX</text>`);
  // d-pad: four keys pointing at the centre
  [4, 5, 6, 7].forEach(i => { const [, x, y] = PADB[i];
    parts.push(btn(i, `<g transform="translate(${x} ${y}) rotate(${DPAD_ROT[i]})"><path class="k" d="M-13-11Q-13-15-9-15H9Q13-15 13-11V5L0 15L-13 5Z"/><path class="g fill" d="M0-10L5-3H-5Z"/></g>`)); });
  [12, 13, 14, 15].forEach(i => { const [, x, y] = PADB[i];
    parts.push(btn(i, `<g transform="translate(${x} ${y})"><circle class="k" r="17"/>${GLYPH[i]}</g>`)); });
  // MODE (logo): not bindable
  parts.push(`<g class="mode"><title>MODE: analog / digital (keep analog, LED solid). Not a robot button.</title><circle cx="270" cy="148" r="14"/><text x="270" y="152" text-anchor="middle">M</text></g>`);
  [0, 3].forEach(i => { const [lab, x, y] = PADB[i];
    parts.push(btn(i, `<rect class="k" x="${x - 25}" y="${y - 7}" width="50" height="14" rx="7"/><text class="pl" x="${x}" y="${y + 3}" text-anchor="middle">${lab.toUpperCase()}</text>`)); });
  // sticks: drive; pressing one down is L3 / R3
  [1, 2].forEach(i => { const [lab, x, y] = PADB[i];
    parts.push(`<circle class="ring" cx="${x}" cy="${y}" r="46"/>`,
      btn(i, `<circle class="k cap" cx="${x}" cy="${y}" r="33"/><circle class="cap2" cx="${x}" cy="${y}" r="24"/><text class="on-cap" x="${x}" y="${y + 4}" text-anchor="middle">${lab}</text>`)); });
  // what each stick does (stick_fwd / stick_turn): arrows on the ring
  const mark = (v, cls) => { if (!v) return;
    const n = Math.abs(v), [cx, cy] = n <= 2 ? [PADB[1][1], PADB[1][2]] : [PADB[2][1], PADB[2][2]];
    (n % 2 ? [90, 270] : [0, 180]).forEach(r => parts.push(`<path class="ax ${cls}" transform="rotate(${r} ${cx} ${cy})" d="M${cx} ${cy - 45}l6 7h-12z"/>`)); };
  mark(stickF, "f"); mark(stickT, "t");
  parts.push(`</svg>`);
  return parts.join("");
}

