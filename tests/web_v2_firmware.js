// Robot › Firmware on the demo robot: node tests/web_v2_firmware.js
// Overview tiles, a pretend update, the install steps, and the stock page
// listing a backup kept in this browser. Real writes need a board.
const { chromium } = require('playwright');
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8800);
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const go = async h => { await p.evaluate(h => { location.hash = h; }, h); await p.waitForTimeout(600); };
  let bad = 0; const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) bad++; };
  await p.goto('http://localhost:8800/web-v2/app/index.html#/robot/firmware'); await p.waitForTimeout(800);
  check(await p.$$eval('.fwtile', e => e.length) === 3, 'three firmware jobs offline');
  await go('#/robot/firmware/install');
  check((await p.$$('.fwstep')).length === 3 && await p.$eval('.fwstep.on b', e => e.textContent) === 'Open the board for writing', 'install starts at step 1');
  await p.click('.fwstep.on >> text=Skip'); await p.waitForTimeout(200);
  check(/Save the original/.test(await p.$eval('.fwstep.on b', e => e.textContent)), 'skip goes to step 2');
  // a kept backup shows on the stock page and is picked
  await p.evaluate(async () => { const FW = await import('../fwtools.js'); const img = new Uint8Array(0x20000); img[0] = 0xE9; await FW.backups.save('ac:a7:04:39:c1:54', img); });
  await go('#/robot/firmware/stock');
  const opt = await p.$eval('.fwopt.on', e => e.textContent).catch(() => '');
  check(/Saved when Robodock was installed/.test(opt) && /ac:a7/.test(opt), 'kept backup listed and picked: ' + opt.slice(0, 70));
  check(await p.evaluate(async () => { const FW = await import('../fwtools.js'); const l = await FW.backups.list(); const d = await FW.backups.load(l[0].id); return FW.isFlashImage(d); }), 'kept backup loads back');
  await p.evaluate(() => import('./main.js').then(m => m.doConnect('demo'))); await p.waitForTimeout(1500);
  await go('#/robot/firmware');
  check(/2\.0\.0-demo/.test(await p.textContent('.kv')), 'versions shown');
  await go('#/robot/firmware/update');
  await p.click('.fwchip button.primary'); await p.waitForTimeout(200); await p.click('dialog button.primary'); await p.waitForTimeout(2500);
  check(/Done/.test(await p.textContent('.fwrun .fw-say')), 'pretend update finishes');
  console.log('errors:', errs); if (errs.length) bad++;
  console.log(bad ? 'FAIL' : 'PASS');
  await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
