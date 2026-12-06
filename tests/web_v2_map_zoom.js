// Map zoom / pan and the servo wait switch on the demo robot: node tests/web_v2_map_zoom.js
const { chromium } = require('playwright');
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8793);
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const W = ms => p.waitForTimeout(ms);
  await p.goto('http://localhost:8793/web-v2/app/index.html');
  await p.click('text=Try the demo robot'); await W(1200);
  await p.evaluate(() => location.hash = '#/paths'); await W(900);
  const z = s => p.$eval('.map-zoom [data-z=fit]', e => e.textContent);
  console.log('zoom start', await z(), 'out disabled', await p.$eval('.map-zoom [data-z=out]', e => e.disabled));
  await p.click('.map-zoom [data-z=in]'); await W(150); await p.click('.map-zoom [data-z=in]'); await W(150);
  console.log('after 2x in', await z());
  const c = await p.$('.mapbox canvas'); const bb = await c.boundingBox();
  await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); await W(300);
  const lastXY = () => p.$$eval('.map .pt[data-i]', r => { const t = r[r.length-1].textContent.replace(/\s+/g,' '); return t.slice(0, 80); });
  console.log('point at centre (zoomed):', await lastXY());
  // pan with right drag
  await p.mouse.move(bb.x + 300, bb.y + 300); await p.mouse.down({ button: 'right' }); await p.mouse.move(bb.x + 150, bb.y + 300, { steps: 5 }); await p.mouse.up({ button: 'right' }); await W(200);
  const n0 = await p.$$eval('.map .pt[data-i]', r => r.length);
  console.log('points after right-drag (should be same):', n0);
  await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); await W(300);
  console.log('point at centre after pan:', await lastXY());
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/z-zoomed.png' });
  // wait switch: add a servo action to the last point
  await p.click('.map .pt[data-i]:last-child [data-add=servo]').catch(async e => { const btn = await p.$$('[data-add=servo]'); await btn[btn.length-1].click(); }); await W(300);
  const seg = () => p.$$eval('.seg[role=radiogroup] button', bs => bs.map(b => b.textContent + (b.classList.contains('on') ? '*' : '')).join(' | '));
  console.log('seg', await seg());
  await p.click('.seg button[data-v="0"]'); await W(200); console.log('after keep', await seg());
  await p.click('.seg button[data-v="0"]'); await W(200); console.log('click again (no change)', await seg());
  await p.click('.seg button[data-v="1"]'); await W(200); console.log('after wait', await seg());
  await p.click('.seg button[data-v="0"]'); await W(200);
  await p.click('.map-zoom [data-z=fit]'); await W(200); console.log('fit', await z());
  const side = await p.$('.paths .insp, .paths aside, .paths > :last-child');
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/z-side.png' });
  await p.setViewportSize({ width: 390, height: 844 }); await W(500); await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/z-phone.png' });
  console.log('errors', errs); await b.close(); srv.close && srv.close(); process.exit(0);
})();
