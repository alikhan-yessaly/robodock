// Smoke test of the v2 app against the demo robot: node tests/web_v2_app.js
const { chromium } = require('playwright');
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8791);
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const shot = async n => { await p.waitForTimeout(700); await p.screenshot({ path: `/tmp/shots/${n}.png` }); };
  await p.goto('http://localhost:8791/web-v2/app/index.html'); await shot('01-home-off');
  await p.click('text=Try the demo robot'); await p.waitForTimeout(1500); await shot('02-home-on');
  for (const r of ['paths', 'drive', 'match', 'robot/setup/1', 'robot/setup/2', 'robot/setup/3', 'robot/setup/4', 'robot/setup/5', 'robot/servos', 'robot/settings', 'robot/firmware', 'robot/diag']) {
    await p.evaluate(r => { location.hash = '#/' + r; }, r); await shot('03-' + r.replace(/\//g, '-'));
  }
  console.log('errors:', errs);
  await b.close(); srv.close();
})();
