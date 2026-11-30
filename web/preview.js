// Top-down preview of a path (firmware autonomous.h semantics), with a play
// animation. Start frame: the robot at (0,0) facing +x; x forward, y left,
// headings in degrees, left (counter-clockwise) positive. Drawn with x up and
// y to the left, the way the robot sees the field from behind.
// It shows the geometry only: no speeds, slip or servo timing.

const RAD = Math.PI / 180;
const norm360 = a => ((a % 360) + 360) % 360;

// steps: [{op, flags, a, b}] -> {poses: [{x, y, hd, k}], marks: [{x, y, k, op}]}
// poses are sampled along the drive (every ~20 mm / 3 deg), k = step index.
export function tracePath(steps) {
  let x = 0, y = 0, hd = 0;
  const poses = [{ x, y, hd, k: -1 }], marks = [];
  const turnTo = (to, k) => {                 // turn in place, shortest way
    let d = norm360(to - hd); if (d > 180) d -= 360;
    const n = Math.max(1, Math.ceil(Math.abs(d) / 6));
    for (let i = 1; i <= n; i++) poses.push({ x, y, hd: hd + d * i / n, k });
    hd = to;
  };
  steps.forEach((s, k) => {
    if (s.op === 0) {                         // move to (a, b), turning toward it first
      const dx = s.a - x, dy = s.b - y, dist = Math.hypot(dx, dy);
      if (dist < 1) return;
      const rev = s.flags & 1;
      turnTo(Math.atan2(dy, dx) / RAD + (rev ? 180 : 0), k);
      const n = Math.max(1, Math.ceil(dist / 20)), x0 = x, y0 = y;
      for (let i = 1; i <= n; i++) poses.push({ x: x0 + dx * i / n, y: y0 + dy * i / n, hd, k });
      x = s.a; y = s.b;
    } else if (s.op === 6) {                  // face heading a
      turnTo(s.a, k);
    } else if (s.op === 7) {                  // arc to heading a/10, radius b (+ left)
      const r = s.b, to = s.a / 10;
      if (!r) { turnTo(to, k); return; }
      const q = s.flags & 1 ? -r : r;         // backwards: same turn, centre on the other side
      const cx = x - q * Math.sin(hd * RAD), cy = y + q * Math.cos(hd * RAD);
      const d = r > 0 ? norm360(to - hd) : -norm360(hd - to);
      const n = Math.max(1, Math.ceil(Math.abs(d) / 3)), h0 = hd;
      for (let i = 1; i <= n; i++) {
        const th = h0 + d * i / n;
        poses.push({ x: cx + q * Math.sin(th * RAD), y: cy - q * Math.cos(th * RAD), hd: th, k });
      }
      ({ x, y } = poses[poses.length - 1]); hd = h0 + d;
    } else {                                  // gripper / arm / wait: a mark on the path
      marks.push({ x, y, k, op: s.op });
      if (s.op === 5) for (let i = 0; i < Math.min(25, s.a / 40); i++) poses.push({ x, y, hd, k });
    }
  });
  return { poses, marks };
}

const MARK = { 1: "O", 2: "C", 3: "↑", 4: "↓", 5: "…" };

// Draws into `box` (an element). Returns {play()}.
export function preview(box, steps, opts = {}) {
  const { poses, marks } = tracePath(steps);
  const L = opts.length || 200, W = opts.width || 180;   // robot outline, mm
  // screen: sx = -y, sy = -x
  let x0 = -L, x1 = L, y0 = -L, y1 = L;
  for (const p of poses) { x0 = Math.min(x0, -p.y); x1 = Math.max(x1, -p.y); y0 = Math.min(y0, -p.x); y1 = Math.max(y1, -p.x); }
  const pad = 150;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const grid = [];
  for (let g = Math.ceil(x0 / 100) * 100; g <= x1; g += 100) grid.push(`<line x1="${g}" y1="${y0}" x2="${g}" y2="${y1}" class="${g % 500 ? "g" : "g5"}"/>`);
  for (let g = Math.ceil(y0 / 100) * 100; g <= y1; g += 100) grid.push(`<line x1="${x0}" y1="${g}" x2="${x1}" y2="${g}" class="${g % 500 ? "g" : "g5"}"/>`);
  const pts = poses.map(p => `${(-p.y).toFixed(1)},${(-p.x).toFixed(1)}`).join(" ");
  const robot = `<g class="bot"><rect x="${-W / 2}" y="${-L / 2}" width="${W}" height="${L}" rx="18"/><path d="M0 ${-L / 2 + 15} l-25 40 h50 z"/></g>`;
  const fs = Math.max(30, (x1 - x0) / 25);
  const lab = [];
  // a number at the end of every drive step
  const ends = new Map();
  for (const p of poses) if (p.k >= 0) ends.set(p.k, p);
  for (const [k, p] of ends) lab.push(`<text x="${-p.y + fs * .4}" y="${-p.x - fs * .4}" font-size="${fs}">${k + 1}</text>`);
  for (const m of marks) lab.push(`<g class="mk"><circle cx="${-m.y}" cy="${-m.x}" r="${fs * .55}"/><text x="${-m.y}" y="${-m.x + fs * .2}" font-size="${fs * .6}" text-anchor="middle">${MARK[m.op] || ""}</text></g>`);
  box.innerHTML = `<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" class="pv" role="img" aria-label="path preview">
    ${grid.join("")}
    <line x1="${x0}" y1="0" x2="${x1}" y2="0" class="ax"/><line x1="0" y1="${y0}" x2="0" y2="${y1}" class="ax"/>
    <g class="ghost" transform="rotate(0)">${robot}</g>
    <polyline points="${pts}" class="trail" stroke-width="${fs / 6}"/>
    ${lab.join("")}
    <g class="live" transform="rotate(0)">${robot}</g>
  </svg>`;
  const live = box.querySelector(".live");
  const place = p => live.setAttribute("transform", `translate(${-p.y} ${-p.x}) rotate(${-p.hd})`);
  const end = poses[poses.length - 1];
  place(end);
  let timer = 0;
  return {
    play() {
      clearInterval(timer);
      let i = 0;
      timer = setInterval(() => {
        place(poses[i]);
        if (opts.onStep) opts.onStep(poses[i].k);
        if (++i >= poses.length) { clearInterval(timer); if (opts.onStep) opts.onStep(-1); }
      }, 25);
    },
    stop() { clearInterval(timer); place(end); },
  };
}
