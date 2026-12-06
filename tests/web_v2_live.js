// Live, Drive and Match tabs against the demo robot (serves the repo itself): node tests/web_v2_live.js
const { chromium } = require('playwright');
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8791); const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1300, height: 1000 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto('http://localhost:8791/web-v2/index.html');
  await p.click('#demo'); await p.waitForTimeout(800);
  console.log('who:', await p.textContent('#who'));
  await p.click('[data-tab=live]'); await p.waitForTimeout(1500);
  console.log('fps:', await p.textContent('#fps'));
  // hold forward 1.2 s
  const bx = await p.$('#drv-fwd'); await bx.scrollIntoViewIfNeeded(); const r = await bx.boundingBox();
  await p.mouse.move(r.x + 5, r.y + 5); await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up();
  await p.waitForTimeout(800);
  const nums = await p.$$eval('#livenums tr', trs => Object.fromEntries(trs.map(t => [t.cells[0].textContent, t.cells[1].textContent])));
  console.log('who after:', await p.textContent('#who'));
  console.log('after forward: x', nums.x, 'pl', nums.pl, 'el', nums.el);
  
  await p.click('[data-tab=drive]'); await p.waitForTimeout(1000);
  console.log('binds rows:', await p.$$eval('#binds tr', t => t.length), 'macros:', await p.$$eval('#macros fieldset', t => t.length));
  await p.click('#binds tr[data-b="0"] [data-set]'); await p.waitForTimeout(300);
  console.log('set btn:', await p.textContent('#binds tr[data-b="0"] [data-set]'));
  await p.click('#macros fieldset [data-msave]'); await p.waitForTimeout(300);
  console.log('macro btn:', await p.textContent('#macros fieldset [data-msave]'));
  
  await p.click('[data-tab=match]'); await p.waitForTimeout(500);
  await p.selectOption('#mprog', '1'); await p.click('#mstart'); await p.waitForTimeout(1500);
  console.log('match:', await p.textContent('#mclock'), '|', await p.textContent('#mphase'), '|', await p.textContent('#mwarn'));
  
  console.log('errors', JSON.stringify(errs)); await b.close(); srv.close();
})();
