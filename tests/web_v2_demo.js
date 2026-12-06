// Smoke test of web-v2 against the demo robot: python3 -m http.server 8790 (repo root), then node tests/web_v2_demo.js
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type()==='error' && errs.push(m.text()));
  await p.goto('process.env.URL || 'http://localhost:8790/web-v2/index.html'');
  await p.click('#demo'); await p.waitForTimeout(1500);
  console.log('who:', await p.textContent('#who'));
  console.log('summary rows:', await p.locator('#summary tr').count());
  await p.click('[data-tab=settings]'); await p.waitForTimeout(800);
  console.log('param inputs:', await p.locator('#params input').count());
  await p.fill('#params input[data-k=drive_speed]', '60'); await p.dispatchEvent('#params input[data-k=drive_speed]', 'change'); await p.waitForTimeout(500);
  await p.click('[data-tab=servos]'); await p.waitForTimeout(800);
  console.log('servo rows:', await p.locator('#servos tr').count());
  await p.click('[data-tab=paths]'); await p.waitForTimeout(800);
  console.log('slots:', await p.textContent('#slotlist'));
  await p.click('#slotread'); await p.waitForTimeout(500);
  console.log('steps read:', await p.locator('#steps tr').count()-1);
  await p.selectOption('#slot','2'); await p.fill('#slotname','T2'); await p.click('#slotwrite'); await p.waitForTimeout(1200);
  console.log('slots after write:', await p.textContent('#slotlist'));
  await p.click('[data-tab=tests]'); await p.click('#runtest'); await p.waitForTimeout(2500);
  console.log('test:', await p.textContent('#testout'));
  await p.click('[data-tab=raw]'); await p.click('#rqgo'); await p.waitForTimeout(400);
  console.log('raw:', (await p.textContent('#rqout')).slice(0,80));
  await p.screenshot({path:'/tmp/v2.png'});
  console.log('errors:', errs);
  await b.close();
})();
