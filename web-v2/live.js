// Live, Drive and Match tabs of the v2 alpha app: everything that runs on the
// /stream telemetry (protocol 3). Plain on purpose, like the rest of the alpha.
//
// ctx: { req(path), json(path), link(), oops(err), esc(text), desc(), params(), onTab(name, fn) }

const FAULTS = ["motor chip timeout", "io watchdog (no commands)", "sensor stopped answering", "io cycle overran",
  "bad frame on the link", "motor chip never answered"];
const BUTTONS = ["select", "l3", "r3", "start", "up", "right", "down", "left", "l2", "r2", "l1", "r1", "triangle", "circle", "cross", "square"];
const PLOT = { pl: "left power", pr: "right power", h: "heading (odometry)", yaw: "IMU yaw", gz: "gyro deg/s", v: "battery V",
  d: "laser mm", le: "line error x100", sl: "wheel slip deg", lr: "link rate Hz", lu: "io loop us" };
const HZ_RATES = [0, 5, 10, 20];

export function setupLive(ctx) {
  const $ = id => document.getElementById(id);
  const { esc } = ctx;
  let last = null, frames = 0, fps = 0, hz = 10, renewAt = 0, matchStartT = null;
  const hist = [];                          // recent frames for the plots (10 s)
  const trace = [];                         // odometry trace
  const listeners = [];

  // ------------------------------------------------------------ stream
  $("hz").innerHTML = HZ_RATES.map(h => `<option value="${h}">${h ? h + " Hz" : "off"}</option>`).join("");
  $("hz").value = hz;
  $("hz").onchange = () => { hz = +$("hz").value; renewAt = 0; };
  function attach() {
    const l = ctx.link();
    if (l && !l._liveHooked) { l._liveHooked = true; l.onStream = onFrame; renewAt = 0; }
  }
  async function renew() {                  // the robot drops the stream 10 s after the last /stream
    const l = ctx.link();
    if (!l) return;
    attach();
    const want = document.hidden ? 0 : hz;
    if (Date.now() < renewAt && want === l._liveHz) return;
    try { await ctx.req("/stream?hz=" + want); l._liveHz = want; renewAt = Date.now() + 3000; }
    catch (e) { renewAt = Date.now() + 3000; }   // old firmware (no /stream) or busy
  }
  setInterval(renew, 500);
  setInterval(() => { fps = frames; frames = 0; $("fps").textContent = last ? `${fps} frames/s` : "no stream"; }, 1000);

  function onFrame(f) {
    frames++;
    last = f;
    hist.push({ ...f, _t: performance.now() });
    while (hist.length && performance.now() - hist[0]._t > 10000) hist.shift();
    const p = trace[trace.length - 1];
    if (!p || Math.hypot(p.x - f.x, p.y - f.y) > 3 || p.h !== f.h) trace.push({ x: f.x, y: f.y, h: f.h });
    if (trace.length > 4000) trace.shift();
    listeners.forEach(fn => fn(f));
  }

  // ------------------------------------------------------------ live tab
  $("plotpick").innerHTML = Object.entries(PLOT).map(([k, n]) =>
    `<label><input type="checkbox" data-plot="${k}" ${["pl", "pr", "h"].includes(k) ? "checked" : ""}> ${n}</label> `).join("");
  $("clearTrace").onclick = () => { trace.length = 0; };
  function drawLive() {
    if ($("t-live").hidden || !last) return;
    const f = last;
    $("livenums").innerHTML = Object.entries(f).map(([k, v]) => `<tr><th>${k}</th><td>${esc(Array.isArray(v) ? v.join(", ") : v)}</td></tr>`).join("");
    const faults = FAULTS.filter((_, i) => f.f & (1 << i));
    $("faults").innerHTML = faults.length ? `<span class="err">io faults: ${faults.join(", ")}</span>` : "no io faults";
    const keys = [...document.querySelectorAll("[data-plot]:checked")].map(c => c.dataset.plot);
    const box = $("plots");
    if (box.dataset.keys !== keys.join()) {
      box.dataset.keys = keys.join();
      box.innerHTML = keys.map(k => `<div><span class="muted">${PLOT[k]}</span> <b data-val="${k}"></b><br><canvas data-c="${k}" width="560" height="70"></canvas></div>`).join("");
    }
    for (const k of keys) {
      const c = box.querySelector(`[data-c="${k}"]`), g = c.getContext("2d");
      const pts = hist.filter(h => typeof h[k] === "number");
      box.querySelector(`[data-val="${k}"]`).textContent = f[k] ?? "-";
      g.clearRect(0, 0, c.width, c.height);
      if (pts.length < 2) continue;
      let lo = Math.min(...pts.map(p => p[k])), hi = Math.max(...pts.map(p => p[k]));
      if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
      const now = performance.now(), X = t => c.width - (now - t) / 10000 * c.width, Y = v => c.height - 4 - (v - lo) / (hi - lo) * (c.height - 8);
      g.strokeStyle = "#ccc"; g.beginPath(); if (lo < 0 && hi > 0) { g.moveTo(0, Y(0)); g.lineTo(c.width, Y(0)); } g.stroke();
      g.strokeStyle = "#0a58ca"; g.beginPath();
      pts.forEach((p, i) => i ? g.lineTo(X(p._t), Y(p[k])) : g.moveTo(X(p._t), Y(p[k])));
      g.stroke();
      g.fillStyle = "#777"; g.font = "10px system-ui";
      g.fillText(hi.toFixed(1), 2, 10); g.fillText(lo.toFixed(1), 2, c.height - 2);
    }
    drawTrace($("trace"));
  }
  function drawTrace(c) {
    const g = c.getContext("2d"), W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    const pts = trace.length ? trace : [{ x: 0, y: 0, h: 0 }];
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const span = Math.max(600, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.2;
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2, s = Math.min(W, H) / span;
    const P = (x, y) => [W / 2 - (y - cy) * s, H / 2 - (x - cx) * s];   // x forward = up, y left = left
    g.strokeStyle = "#eee"; g.lineWidth = 1;
    const step = 100;
    for (let v = Math.floor((cy - span) / step) * step; v < cy + span; v += step) { const [a] = P(0, v); g.beginPath(); g.moveTo(a, 0); g.lineTo(a, H); g.stroke(); }
    for (let v = Math.floor((cx - span) / step) * step; v < cx + span; v += step) { const [, b] = P(v, 0); g.beginPath(); g.moveTo(0, b); g.lineTo(W, b); g.stroke(); }
    g.strokeStyle = "#0a58ca"; g.lineWidth = 2; g.beginPath();
    pts.forEach((p, i) => { const [a, b] = P(p.x, p.y); i ? g.lineTo(a, b) : g.moveTo(a, b); });
    g.stroke();
    const e = pts[pts.length - 1], hr = e.h * Math.PI / 180, [a, b] = P(e.x, e.y), [a2, b2] = P(e.x + 60 * Math.cos(hr), e.y + 60 * Math.sin(hr));
    g.fillStyle = "#b00"; g.beginPath(); g.arc(a, b, 5, 0, 7); g.fill();
    g.strokeStyle = "#b00"; g.beginPath(); g.moveTo(a, b); g.lineTo(a2, b2); g.stroke();
    g.fillStyle = "#777"; g.font = "11px system-ui"; g.fillText(`grid 100 mm  x ${e.x} y ${e.y} h ${e.h}`, 6, H - 6);
  }

  // hold-to-run buttons: the robot stops by itself 400 ms after the last request
  function hold(el, path) {
    let t = null, busy = false;
    const go = () => {                       // never queue a second request behind a slow one
      if (busy) return;
      busy = true;
      ctx.req(path()).catch(ctx.oops).finally(() => { busy = false; });
    };
    const stop = () => { if (!t) return; clearInterval(t); t = null; ctx.req(path(true)).catch(() => {}); };
    el.addEventListener("pointerdown", e => { e.preventDefault(); el.setPointerCapture(e.pointerId); go(); t = setInterval(go, 250); });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach(ev => el.addEventListener(ev, stop));
  }
  const pw = () => +$("rawpow").value;
  $("rawpow").oninput = () => { $("rawpowv").textContent = pw(); };
  const DIRS = { fwd: [1, 1], back: [-1, -1], left: [-1, 1], right: [1, -1] };
  for (const [id, [l, r]] of Object.entries(DIRS))
    hold($("drv-" + id), stop => stop ? "/drive?l=0&r=0&ms=0" : `/drive?l=${l * pw()}&r=${r * pw()}&ms=400`);
  $("motbtns").innerHTML = [1, 2, 3, 4].map(p => `M${p} <button data-mot="${p}" data-sign="1">+</button><button data-mot="${p}" data-sign="-1">-</button>`).join(" &nbsp; ");
  $("motbtns").querySelectorAll("[data-mot]").forEach(b =>
    hold(b, stop => `/mot?port=${b.dataset.mot}&p=${stop ? 0 : b.dataset.sign * pw()}&ms=${stop ? 0 : 400}`));

  // ------------------------------------------------------------ drive tab: controller, binds, macros
  function drawPad() {
    if ($("t-drive").hidden || !last) return;
    const [lx, ly, rx, ry] = last.pad || [0, 0, 0, 0];
    const held = BUTTONS.filter((_, i) => last.b & (1 << i));
    const pa = last.pa == null ? "" : last.pa > 0 ? "pad on" : last.pa == 0 ? "receiver only (pad off? touch a stick)" : "no receiver";
    $("padnow").innerHTML = `${pa ? pa + " &nbsp; " : ""}left stick ${lx}, ${ly} &nbsp; right stick ${rx}, ${ry} &nbsp; held: ${held.join(", ") || "none"}`;
    const c = $("padcanvas"), g = c.getContext("2d");
    g.clearRect(0, 0, c.width, c.height);
    [[60, lx, ly], [180, rx, ry]].forEach(([cx, x, y]) => {
      g.strokeStyle = "#ccc"; g.beginPath(); g.arc(cx, 60, 50, 0, 7); g.stroke();
      g.fillStyle = "#0a58ca"; g.beginPath(); g.arc(cx + x / 2, 60 - y / 2, 8, 0, 7); g.fill();
    });
    drawTrace($("trace2"));
  }

  async function loadBinds() {
    const d = ctx.desc()?.binds, b = await ctx.json("/binds");
    if (!d) { $("binds").textContent = "this firmware has no bindings"; return; }
    const sv = (await ctx.json("/servos").catch(() => ({ servos: [] }))).servos;
    const svOpts = sel => sv.map((s, i) => `<option value="${i}" ${i === sel ? "selected" : ""}>${i}: ${esc(s.name || "(unnamed)")}</option>`).join("");
    $("binds").innerHTML = `<table><tr><th>button</th><th>action</th><th>servo</th><th>pos p</th><th>pos q</th><th></th></tr>` +
      d.buttons.map((name, i) => {
        const [a, s, p, q] = b.map[i] || [0, 0, 0, 0], fixed = d.fixed?.[name];
        if (fixed) return `<tr><th>${name}</th><td colspan="5" class="muted">${fixed} (fixed by the LOM rules)</td></tr>`;
        return `<tr data-b="${i}"><th>${name}</th><td><select data-f="a">${d.actions.map((n, k) => `<option value="${k}" ${k === a ? "selected" : ""}>${n}</option>`).join("")}</select></td>
          <td><select data-f="s">${svOpts(s)}</select></td><td><input data-f="p" type="number" min="0" max="5" value="${p}"></td>
          <td><input data-f="q" type="number" min="0" max="5" value="${q}"></td><td><button data-set>set</button></td></tr>`;
      }).join("") + "</table>";
    $("binds").querySelectorAll("[data-set]").forEach(btn => btn.onclick = async () => {
      const tr = btn.closest("tr"), v = f => tr.querySelector(`[data-f="${f}"]`).value;
      try { await ctx.req(`/bind?b=${tr.dataset.b}&a=${v("a")}&s=${v("s")}&p=${v("p")}&q=${v("q")}`); btn.textContent = "set ✓"; } catch (e) { ctx.oops(e); }
    });
    // macros: one row per step, op + two argument bytes
    $("macros").innerHTML = b.macros.map((hex, m) => {
      const steps = (hex.match(/.{6}/g) || []).map(h => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);
      while (steps.length < d.steps) steps.push([0, 0, 0]);
      return `<fieldset data-m="${m}"><legend>macro ${m + 1} <input data-name size="9" value="${esc(b.names[m] || "")}" placeholder="NAME"></legend>
        <table><tr><th>#</th><th>op</th><th>lo</th><th>hi</th></tr>${steps.map(([op, lo, hi], k) =>
          `<tr><td>${k + 1}</td><td><select data-op>${d.ops.map((n, j) => `<option value="${j}" ${j === op ? "selected" : ""}>${n}</option>`).join("")}</select></td>
           <td><input data-lo type="number" min="0" max="255" value="${lo}"></td><td><input data-hi type="number" min="0" max="255" value="${hi}"></td></tr>`).join("")}</table>
        <button data-msave>send</button> <button data-mrun>try (free play)</button>
        <span class="muted">servo: lo = servo, hi = position; wait/beep: lo + 256 * hi = ms; skip: lo = servo, hi = position + 16 * steps to skip</span></fieldset>`;
    }).join("");
    $("macros").querySelectorAll("fieldset").forEach(fs => {
      const m = fs.dataset.m;
      fs.querySelector("[data-msave]").onclick = async () => {
        let hex = "";
        for (const tr of fs.querySelectorAll("tr")) {
          const op = tr.querySelector("[data-op]");
          if (!op) continue;
          if (+op.value === 0) break;              // end
          const h = v => (+v & 255).toString(16).padStart(2, "0");
          hex += h(op.value) + h(tr.querySelector("[data-lo]").value) + h(tr.querySelector("[data-hi]").value);
        }
        try { await ctx.req(`/macro?i=${m}&d=${hex}&name=${encodeURIComponent(fs.querySelector("[data-name]").value.toUpperCase())}`); fs.querySelector("[data-msave]").textContent = "sent ✓"; }
        catch (e) { ctx.oops(e); }
      };
      fs.querySelector("[data-mrun]").onclick = () => ctx.req(`/macro?i=${m}&run=1`).catch(ctx.oops);
    });
  }
  $("bindsdef").onclick = () => confirm("Bindings and macros back to defaults (not saved until Save)?") && ctx.req("/bind?defaults=1").then(loadBinds).catch(ctx.oops);
  $("bindssave").onclick = () => ctx.req("/save").catch(ctx.oops);
  ctx.onTab("drive", loadBinds);

  // ------------------------------------------------------------ match tab
  const mmss = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${Math.floor(ms / 100) % 10}`;
  ctx.onTab("match", async () => {
    const p = ctx.params() || await ctx.json("/params");
    $("mprog").innerHTML = p.autos.map((a, i) => `<option value="${i}">${esc(a)}</option>`).join("");
  });
  $("mstart").onclick = async () => {
    try { await ctx.req("/select?i=" + $("mprog").value); await ctx.req("/run"); } catch (e) { ctx.oops(e); }
  };
  $("mstop").onclick = () => ctx.req("/stop").catch(ctx.oops);
  $("logdl").onclick = async () => {
    try {
      let since = 0, text = "";
      for (let i = 0; i < 40; i++) {           // the robot keeps the last 16 KB, 4 KB per reply; take it all
        const r = (await ctx.req("/log?since=" + since)).body, nl = r.indexOf("\n");
        const next = +r.slice(0, nl), chunk = r.slice(nl + 1);
        text += chunk;
        if (next === since || !chunk) break;
        since = next;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      a.download = `robodock-log-${new Date().toISOString().slice(0, 19).replace(/:/g, "")}.txt`;
      a.click();
    } catch (e) { ctx.oops(e); }
  };
  function drawMatch() {
    if ($("t-match").hidden || !last) return;
    const f = last, mt = f.mt;
    let phase = f.st, left = "";
    if (mt !== undefined) {
      if (f.st === "AUTO" || f.st === "BUFFER") left = "auto ends in " + mmss(Math.max(0, 30000 - mt));
      else if (f.st === "TELEOP") left = "match ends in " + mmss(Math.max(0, 150000 - mt)) + (mt >= 120000 ? " (occupation period)" : "");
    }
    $("mclock").textContent = mt !== undefined ? mmss(mt) : "-:--.-";
    $("mphase").textContent = `${phase} ${left}`;
    const faults = FAULTS.filter((_, i) => f.f & (1 << i));
    $("mwarn").innerHTML = [f.low ? `<b class="err">battery low: ${f.v} V</b>` : `battery ${f.v} V`,
      faults.length ? `<span class="err">io faults: ${faults.join(", ")}</span>` : "no io faults",
      `link ${f.lr} Hz`].join(" · ");
  }

  setInterval(() => { drawLive(); drawPad(); drawMatch(); }, 100);
  return { onFrame: fn => listeners.push(fn) };
}
