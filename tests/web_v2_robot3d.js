// 3D footprint checks with the LOM 2027 demo robot: node tests/web_v2_robot3d.js
const { chromium } = require('playwright');
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8797);
  const b = await chromium.launch(); const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:8797/web-v2/app/index.html');
  const r = await p.evaluate(async () => {
    const F = await import('/web/field.js'), RG = (await import('/web/robotgeo.js')).default;
    const S = (sv, pos) => ({ a: "servo", sv, pos, wait: true });
    // along x + y = 2.35 (red side), under the Trident's main beam, away from the column
    const under = arm => F.checkPlan({ start: [1.40, 0.95, 135], pts: [
      { x: 1.40, y: 0.95, rev: false, speed: 0, acts: [S("ARM", arm)] },
      { x: 0.98, y: 1.37, rev: false, speed: 0, acts: [] }] }).issues.map(i => i.msg);
    const D = RG.dims(() => null), e = f => { const x = RG.extent(D, f); return [Math.round((x[1] - x[0]) * 1000), Math.round((x[3] - x[2]) * 1000)]; };
    const bar = F.checkPlan({ start: [1.09, 1.71, -90], pts: [      // drive back into the red base: wheels hit the bar
      { x: 1.09, y: 1.71, rev: false, speed: 0, acts: [] },
      { x: 1.45, y: 1.71, rev: false, speed: 0, acts: [] },
      { x: 1.62, y: 1.71, rev: false, speed: 0, acts: [] }] }).issues.map(i => i.msg);
    return { up: under("UP"), down: under("DOWN"), dip: under("DIP"), sizeUp: e(1), sizeAscend: e(2), sizeDip: e(-1), bar };
  });
  console.log(JSON.stringify(r, null, 1));
  const ok = r.up.some(m => /beam/.test(m)) && !r.down.length && !r.dip.length && r.sizeUp[0] <= 320 && r.sizeAscend[0] > 320 && r.bar.some(m => /base/.test(m));
  console.log(ok ? 'PASS' : 'FAIL', errs); await b.close(); process.exit(ok && !errs.length ? 0 : 1);
})();
