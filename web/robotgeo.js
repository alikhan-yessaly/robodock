/*
 * Robot shape for the field map (field.js): an approximate Mission Go! robot
 * with the arm and gripper on its back.
 *
 *   x forward from the drive axle, y to the left, metres.
 *   Chassis from axle_front_mm ahead of the axle to robot_len_mm behind the front.
 *   Arm: pivot at the back centre, arm_pivot_h_mm above the floor, arm_len_mm
 *   long, pointing backwards. Down = tip on the floor behind the robot;
 *   up = arm_up_deg above horizontal (over 90 leans over the robot).
 *   Gripper: two chopstick prongs, the last jaw_len_mm of the arm.
 *
 * `arm` is -1 (dip: tips on the floor) .. 0 (down: tips arm_hover_mm up) .. 1 (up)
 * .. 2 (ascend: swung forward over the robot, arm_ascend_deg);
 * `jaw` is the prong gap in metres.
 */
const RG = (() => {
  const DEF = { robot_len_mm: 260, robot_w_mm: 245, axle_front_mm: 185, track_mm: 215, wheel_d_mm: 65,
                jaw_len_mm: 60, arm_len_mm: 250, arm_pivot_h_mm: 100, arm_up_deg: 95, arm_hover_mm: 30, arm_ascend_deg: 165 };
  const WHEEL_W = 0.03, PRONG = 0.008, CUBE = 0.048, LOW_H = CUBE;

  // getMm(key) -> mm, or null / 0 when unknown (then the default above)
  function dims(getMm) {
    const g = (k) => { const v = getMm(k); return (v == null || v === 0 ? DEF[k] : v) / 1000; };
    const len = g('robot_len_mm'), fx = g('axle_front_mm');
    return { len, wid: g('robot_w_mm'), fx, bx: fx - len, track: g('track_mm'), wd: g('wheel_d_mm'),
             jl: g('jaw_len_mm'), armL: g('arm_len_mm'), armH: g('arm_pivot_h_mm'), upDeg: g('arm_up_deg') * 1000,
             hover: g('arm_hover_mm'), ascDeg: g('arm_ascend_deg') * 1000 };
  }

  // Where the arm is for f (0 down .. 1 up): elevation, tip height, and the prongs'
  // x range in the robot frame (projected on the floor).
  function arm(d, f) {
    const eDip = -Math.asin(Math.min(1, d.armH / d.armL)), eUp = d.upDeg * Math.PI / 180;
    const eDown = Math.asin(Math.max(-1, Math.min(1, (d.hover - d.armH) / d.armL)));
    const eAsc = d.ascDeg * Math.PI / 180;
    f = Math.max(-1, Math.min(2, f));
    const e = f < 0 ? eDown + f * (eDown - eDip) : f <= 1 ? eDown + f * (eUp - eDown) : eUp + (f - 1) * (eAsc - eUp);
    const c = Math.cos(e);
    const tipX = d.bx - d.armL * c, p0X = d.bx - (d.armL - d.jl) * c;
    const h = d.armH + d.armL * Math.sin(e);
    return { e, tipX, p0X, cx: (tipX + p0X) / 2, h, low: h < LOW_H };
  }

  // Collision boxes in the robot frame. The prongs and a held cube count only
  // while the arm is down (up, they are above everything on the floor).
  function boxes(d, f, gap, held) {
    const out = [{ c: [d.bx + d.len / 2, 0], hx: d.len / 2, hy: d.wid / 2, what: 'chassis' }];
    const a = arm(d, f);
    if (!a.low) return out;
    const hx = Math.max(Math.abs(a.p0X - a.tipX) / 2, PRONG / 2);
    for (const s of [1, -1]) out.push({ c: [a.cx, s * (gap / 2 + PRONG / 2)], hx, hy: PRONG / 2, what: 'gripper' });
    if (held) out.push({ c: [a.cx, 0], hx: CUBE / 2, hy: CUBE / 2, what: 'cube' });
    return out;
  }

  // Top view, drawn in the robot frame (the caller translates + rotates).
  // o: { jaw, arm, flag, fill, px, heldCol (0 plain, 1 red, 2 blue; null = none) }
  function draw(ctx, d, o = {}) {
    const px = o.px || 0.001, f = o.arm == null ? 1 : o.arm, jaw = o.jaw != null ? o.jaw : 0.105;
    const a = arm(d, f), body = d.wid - 2 * WHEEL_W - 0.01;
    // wheels: outer edges at robot_w_mm
    ctx.fillStyle = '#0b0b0d';
    for (const s of [1, -1]) ctx.fillRect(-d.wd / 2, s * d.track / 2 - WHEEL_W / 2, d.wd, WHEEL_W);
    // chassis
    ctx.fillStyle = o.fill || '#e9eaee'; ctx.strokeStyle = '#6b7280'; ctx.lineWidth = 1.2 * px;
    ctx.beginPath(); ctx.roundRect(d.bx, -body / 2, d.len, body, 0.012); ctx.fill(); ctx.stroke();
    // controller board, mid-body
    ctx.fillStyle = '#1f2937'; ctx.fillRect(d.bx + d.len * 0.45, -0.045, 0.085, 0.09);
    ctx.fillStyle = '#0ea5e9'; ctx.fillRect(d.bx + d.len * 0.45 + 0.005, -0.02, 0.03, 0.04);
    // front marker
    ctx.fillStyle = o.flag || '#f59e0b';
    ctx.beginPath(); ctx.moveTo(d.fx - 0.005, 0); ctx.lineTo(d.fx - 0.035, 0.022); ctx.lineTo(d.fx - 0.035, -0.022); ctx.fill();

    // arm: down = long bar behind the robot, up = short stub over the back
    const down = a.e < 0.2;
    ctx.lineCap = 'round';
    if (down) {   // its shadow on the mat
      ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.02;
      ctx.beginPath(); ctx.moveTo(d.bx + 0.004, -0.004); ctx.lineTo(a.p0X + 0.004, -0.004); ctx.stroke();
    }
    ctx.strokeStyle = down ? '#475569' : '#64748b'; ctx.lineWidth = 0.018;
    ctx.beginPath(); ctx.moveTo(d.bx, 0); ctx.lineTo(a.p0X, 0); ctx.stroke();
    ctx.fillStyle = '#334155';               // pivot
    ctx.beginPath(); ctx.arc(d.bx, 0, 0.014, 0, 7); ctx.fill();
    // prongs (chopsticks)
    const pl = Math.max(Math.abs(a.p0X - a.tipX), 0.01), pStart = Math.min(a.tipX, a.p0X);
    ctx.fillStyle = '#9ca3af'; ctx.strokeStyle = '#4b5563'; ctx.lineWidth = px;
    for (const s of [1, -1]) {
      const y = s * (jaw / 2 + PRONG / 2);
      ctx.beginPath(); ctx.roundRect(pStart, y - PRONG / 2, pl, PRONG, PRONG / 2); ctx.fill(); ctx.stroke();
    }
    ctx.fillStyle = '#4b5563';               // prong holder across the arm
    ctx.fillRect(a.p0X - 0.006, -jaw / 2 - PRONG, 0.012, jaw + 2 * PRONG);
    if (o.heldCol != null) {                 // the held cube, on top
      ctx.fillStyle = '#e8e2d2'; ctx.fillRect(a.cx - CUBE / 2, -CUBE / 2, CUBE, CUBE);
      if (o.heldCol) { ctx.fillStyle = o.heldCol === 1 ? '#e5484d' : '#3b82f6'; ctx.fillRect(a.cx - CUBE / 2 + 0.008, -CUBE / 2 + 0.008, CUBE - 0.016, CUBE - 0.016); }
      ctx.strokeStyle = '#7c7566'; ctx.strokeRect(a.cx - CUBE / 2, -CUBE / 2, CUBE, CUBE);
    }
    if (f > 1.5) {                           // ascend: hooks over the rail, double badge
      ctx.strokeStyle = 'rgba(250,204,21,0.9)'; ctx.lineWidth = 2 * px;
      ctx.beginPath(); ctx.arc(a.cx, 0, Math.max(jaw / 2 + PRONG + 0.012, 0.036), 0, 7); ctx.stroke();
    }
    if (!down) {                             // "up" badge on the gripper
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.5 * px;
      ctx.beginPath(); ctx.arc(a.cx, 0, Math.max(jaw / 2 + PRONG + 0.006, 0.03), 0, 7); ctx.stroke();
    }
  }

  // Farthest point from the axle (in-place turns sweep this circle).
  function sweep(d, f) {
    const a = arm(d, f);
    let r = Math.max(Math.hypot(d.fx, d.wid / 2), Math.hypot(d.bx, d.wid / 2));
    if (a.low) r = Math.max(r, Math.hypot(a.tipX, 0.06));
    return r;
  }

  // Outline points in the robot frame (centre-line checks).
  function outline(d, f, gap) {
    const pts = [[d.fx, d.wid / 2], [d.fx, -d.wid / 2], [d.bx, d.wid / 2], [d.bx, -d.wid / 2]];
    const a = arm(d, f);
    if (a.low) pts.push([a.tipX, gap / 2 + PRONG], [a.tipX, -gap / 2 - PRONG]);
    return pts;
  }

  return { DEF, dims, arm, boxes, draw, sweep, outline };
})();

export default RG;
