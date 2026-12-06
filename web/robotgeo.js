/*
 * Robot shape for the field map (field.js): the MARC LOM 2027 season demo robot
 * (Demo Robot - MA321 + MX120 Build Guide), in 3D.
 *
 *   Frame: x forward from the drive axle, y to the left, z up from the mat, metres.
 *   The front is the ramp end (two ball casters, the battery under a sloped plate).
 *   The drive wheels sit at the back. A tower over the axle carries the arm servo;
 *   the claw (two long fingers closed by a second servo) tilts about that pivot.
 *   It stows upright, swings forward over the deck to take a cube off the ramp,
 *   and reaches pillar and hanging cubes held part way up.
 *
 * Sizes come from the build guide (8 mm MATRIX hole pitch, MA321 datasheet) and
 * are estimates where the guide gives none; every one can be overridden per
 * robot (getMm). `arm` is -1 (DIP: claw down on the ramp) .. 0 (DOWN: claw a
 * little above level, pillar / hanging cubes) .. 1 (UP: upright, the start pose)
 * .. 2 (ASCEND: leaning back over the wheels). `jaw` is the finger gap in metres.
 *
 * boxes() gives oriented boxes with a height range [z0, z1], so the map can tell
 * a claw passing over a base bar from one hitting the Trident's beam.
 */
const RG = (() => {
  const DEF = {
    body_rear_mm: 45,      // body behind the axle (rear C-beam bumper)
    body_front_mm: 175,    // body ahead of the axle (deck, controller, casters)
    body_w_mm: 168,        // deck / bumper width (21 holes)
    body_h_mm: 60,         // top of the controller lid
    track_mm: 220, wheel_d_mm: 65, wheel_w_mm: 26,
    ramp_mm: 60,           // ramp sticks out ahead of the body
    ramp_hi_mm: 50,        // ramp's high edge, at the body
    ramp_lip_mm: 8,        // ramp's front edge above the mat
    pivot_x_mm: 0,         // arm pivot ahead of the axle
    pivot_h_mm: 110,       // arm pivot above the mat
    claw_mm: 230,          // pivot to fingertip
    claw_w_mm: 104,        // across the fingers (claw base, 13 holes)
    dip_deg: -12, down_deg: 12, up_deg: 90, ascend_deg: 150,   // claw elevation, 0 = level forward
  };
  const PRONG = 0.012, CUBE = 0.048, CLAW_T = 0.02;

  // getMm(key) -> value (mm / deg), or null / undefined when unknown (then the default above)
  function dims(getMm) {
    const g = k => { const v = getMm(k); return v == null || v === "" || isNaN(+v) ? DEF[k] : +v; };
    const m = k => g(k) / 1000;
    const bx = -m("body_rear_mm"), fx = m("body_front_mm");
    return {
      bx, fx, rx: fx + m("ramp_mm"), len: fx - bx, wid: m("body_w_mm"), bodyH: m("body_h_mm"),
      track: m("track_mm"), wd: m("wheel_d_mm"), ww: m("wheel_w_mm"),
      rampHi: m("ramp_hi_mm"), rampLip: m("ramp_lip_mm"),
      px: m("pivot_x_mm"), ph: m("pivot_h_mm"), cl: m("claw_mm"), cw: m("claw_w_mm"),
      deg: [g("dip_deg"), g("down_deg"), g("up_deg"), g("ascend_deg")],
      get outerW() { return Math.max(this.wid, this.track + this.ww); },
    };
  }

  // Claw elevation (radians, 0 = level forward, + up) for arm value f.
  function elev(d, f) {
    f = Math.max(-1, Math.min(2, f == null ? 1 : f));
    const k = Math.min(2, Math.floor(f + 1)), u = f + 1 - k;
    const a = d.deg[k], b = d.deg[Math.min(3, k + 1)];
    return (a + (b - a) * u) * Math.PI / 180;
  }
  // Where the claw is: elevation, tip position, and a point along it (s in 0..1).
  function arm(d, f) {
    const e = elev(d, f), c = Math.cos(e), s = Math.sin(e);
    const at = u => [d.px + d.cl * u * c, d.ph + d.cl * u * s];
    const [tipX, tipZ] = at(1);
    return { e, at, tipX, tipZ, h: tipZ, low: tipZ < CUBE };
  }

  // Oriented boxes in the robot frame: { c: [x, y], hx, hy, z: [z0, z1], what }.
  function boxes(d, f, gap = 0.09, held = false) {
    const out = [];
    const box = (x0, x1, hy, z0, z1, what, y = 0) =>
      out.push({ c: [(x0 + x1) / 2, y], hx: Math.max(Math.abs(x1 - x0) / 2, 0.002), hy, z: [z0, z1], what });
    box(d.bx, d.fx, d.wid / 2, 0.015, d.bodyH, "chassis");
    for (const s of [1, -1]) box(-d.wd / 2, d.wd / 2, d.ww / 2, 0, d.wd, "wheel", s * d.track / 2);
    // ramp: a wedge from the body's front down to the lip, as two steps
    const rm = (d.fx + d.rx) / 2;
    box(d.fx, rm, d.wid / 2, d.rampLip, d.rampHi, "ramp");
    box(rm, d.rx, d.wid / 2, d.rampLip * 0.5, (d.rampHi + d.rampLip) / 2, "ramp");
    box(d.px - 0.02, d.px + 0.02, 0.025, d.bodyH, d.ph + 0.012, "tower");
    // claw: four slices along its length, each as tall as that slice reaches
    const a = arm(d, f), hw = Math.max(d.cw, gap + 2 * PRONG) / 2;
    for (let k = 0; k < 4; k++) {
      const [x0, z0] = a.at(k / 4), [x1, z1] = a.at((k + 1) / 4);
      box(x0, x1, k < 2 ? d.cw / 2 : hw, Math.min(z0, z1) - CLAW_T / 2, Math.max(z0, z1) + CLAW_T / 2, "gripper");
    }
    if (held) {
      const [cx, cz] = a.at(1 - CUBE / d.cl);
      box(cx - CUBE / 2, cx + CUBE / 2, CUBE / 2, cz - CUBE / 2, cz + CUBE / 2, "cube");
    }
    return out;
  }

  // Top view, drawn in the robot frame (the caller translates + rotates).
  // o: { jaw, arm, flag, fill, px, heldCol (0 plain, 1 red, 2 blue; null = none) }
  function draw(ctx, d, o = {}) {
    const px = o.px || 0.001, f = o.arm == null ? 1 : o.arm, jaw = o.jaw != null ? o.jaw : 0.09;
    const a = arm(d, f);
    ctx.fillStyle = "#0b0b0d";                       // wheels
    for (const s of [1, -1]) ctx.fillRect(-d.wd / 2, s * d.track / 2 - d.ww / 2, d.wd, d.ww);
    ctx.fillStyle = o.fill || "#e9eaee"; ctx.strokeStyle = "#6b7280"; ctx.lineWidth = 1.2 * px;
    ctx.beginPath(); ctx.roundRect(d.bx, -d.wid / 2, d.len, d.wid, 0.01); ctx.fill(); ctx.stroke();
    // ramp: lighter, with slope lines
    ctx.fillStyle = o.fill ? "#fca5a5" : "#cbd5e1";
    ctx.beginPath(); ctx.rect(d.fx, -d.wid / 2, d.rx - d.fx, d.wid); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = "rgba(71,85,105,0.6)"; ctx.lineWidth = px;
    for (let y = -d.wid / 2 + 0.02; y < d.wid / 2; y += 0.024) { ctx.beginPath(); ctx.moveTo(d.fx + 0.008, y); ctx.lineTo(d.rx - 0.006, y); ctx.stroke(); }
    // controller, mid-deck
    ctx.fillStyle = "#1f2937"; ctx.fillRect(d.px + 0.035, -0.05, 0.1, 0.1);
    ctx.fillStyle = "#0ea5e9"; ctx.fillRect(d.px + 0.04, -0.02, 0.03, 0.04);
    // front marker at the ramp tip
    ctx.fillStyle = o.flag || "#f59e0b";
    ctx.beginPath(); ctx.moveTo(d.rx - 0.004, 0); ctx.lineTo(d.rx - 0.03, 0.02); ctx.lineTo(d.rx - 0.03, -0.02); ctx.fill();

    // claw, seen from above: fingers from the pivot to the tip, shaded by height
    const x0 = d.px, x1 = a.tipX, hi = Math.max(0, Math.min(1, a.tipZ / 0.3));
    ctx.strokeStyle = "#334155"; ctx.lineWidth = 0.02; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0 + (x1 - x0) * 0.25, 0); ctx.stroke();
    ctx.fillStyle = `rgb(${Math.round(120 + 100 * hi)},${Math.round(130 + 95 * hi)},${Math.round(145 + 85 * hi)})`;
    ctx.strokeStyle = "#4b5563"; ctx.lineWidth = px;
    const lo = Math.min(x0, x1), ln = Math.max(Math.abs(x1 - x0), 0.012);
    for (const s of [1, -1]) {
      const y = s * (jaw / 2 + PRONG / 2);
      ctx.beginPath(); ctx.roundRect(lo, y - PRONG / 2, ln, PRONG, PRONG / 2); ctx.fill(); ctx.stroke();
    }
    ctx.fillStyle = "#334155"; ctx.beginPath(); ctx.arc(d.px, 0, 0.014, 0, 7); ctx.fill();   // pivot
    if (o.heldCol != null) {
      const [cx] = a.at(1 - CUBE / d.cl);
      ctx.fillStyle = "#e8e2d2"; ctx.fillRect(cx - CUBE / 2, -CUBE / 2, CUBE, CUBE);
      if (o.heldCol) { ctx.fillStyle = o.heldCol === 1 ? "#e5484d" : "#3b82f6"; ctx.fillRect(cx - CUBE / 2 + 0.008, -CUBE / 2 + 0.008, CUBE - 0.016, CUBE - 0.016); }
      ctx.strokeStyle = "#7c7566"; ctx.strokeRect(cx - CUBE / 2, -CUBE / 2, CUBE, CUBE);
    }
  }

  // Side view for the inspector: robot profile and the claw, x forward to the right.
  // ctx is in pixels; s = px per metre, (ox, oy) = axle on the mat.
  function drawSide(ctx, d, f, s, ox, oy, col = {}) {
    const X = x => ox + x * s, Z = z => oy - z * s, a = arm(d, f);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.fillStyle = col.body || "#24324a"; ctx.strokeStyle = col.line || "#7fb2ff"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.rect(X(d.bx), Z(d.bodyH), d.len * s, (d.bodyH - 0.015) * s); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(X(d.fx), Z(d.rampHi)); ctx.lineTo(X(d.rx), Z(d.rampLip)); ctx.lineWidth = 4; ctx.stroke();
    ctx.lineWidth = 1.5; ctx.fillStyle = col.bg || "#0b0d10";
    ctx.beginPath(); ctx.arc(X(0), Z(d.wd / 2), d.wd / 2 * s, 0, 7); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(X(d.fx - 0.03), Z(0.01), 0.01 * s, 0, 7); ctx.fill(); ctx.stroke();
    ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(X(d.px), Z(d.bodyH)); ctx.lineTo(X(d.px), Z(d.ph)); ctx.stroke();
    ctx.strokeStyle = col.claw || "#f5a524"; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(X(d.px), Z(d.ph)); ctx.lineTo(X(a.tipX), Z(a.tipZ)); ctx.stroke();
    ctx.fillStyle = col.line || "#7fb2ff"; ctx.beginPath(); ctx.arc(X(d.px), Z(d.ph), 3, 0, 7); ctx.fill();
    return a;
  }

  // Farthest point from the axle (in-place turns sweep this circle).
  function sweep(d, f, gap) {
    let r = 0;
    for (const b of boxes(d, f, gap))
      for (const sx of [1, -1]) for (const sy of [1, -1]) r = Math.max(r, Math.hypot(b.c[0] + sx * b.hx, b.c[1] + sy * b.hy));
    return r;
  }
  // Top-view extent in the robot frame: [xmin, xmax, ymin, ymax].
  function extent(d, f, gap) {
    const e = [Infinity, -Infinity, Infinity, -Infinity];
    for (const b of boxes(d, f, gap)) {
      e[0] = Math.min(e[0], b.c[0] - b.hx); e[1] = Math.max(e[1], b.c[0] + b.hx);
      e[2] = Math.min(e[2], b.c[1] - b.hy); e[3] = Math.max(e[3], b.c[1] + b.hy);
    }
    return e;
  }

  return { DEF, dims, elev, arm, boxes, draw, drawSide, sweep, extent };
})();

export default RG;
