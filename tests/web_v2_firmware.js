// Robot › Firmware on the demo robot: node tests/web_v2_firmware.js
// Overview tiles, a pretend update, the install steps, and the stock page
// listing a backup kept in this browser. Real writes need a board.
const { chromium } = require('playwright');
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8800);
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));   // no fw/ files here: 404s are expected
  const go = async h => { await p.evaluate(h => { location.hash = h; }, h); await p.waitForTimeout(600); };
  let bad = 0; const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) bad++; };
  // a pretend USB picker: window.__vid says which board is plugged in (0x2341 Arduino firmware, 0x303a Robodock)
  await p.addInitScript(() => Object.defineProperty(navigator, 'serial', { configurable: true, value: {
    requestPort: async () => ({ getInfo: () => ({ usbVendorId: window.__vid || 0x303a, usbProductId: window.__vid === 0x2341 ? 0x1002 : 0x1001 }) }), getPorts: async () => [] } }));
  await p.goto('http://localhost:8800/web-v2/app/index.html#/robot/firmware'); await p.waitForTimeout(800);
  check(await p.$$eval('.fwtile', e => e.length) === 3, 'three firmware jobs offline');
  await go('#/robot/firmware/install');
  check((await p.$$('.fwstep')).length === 3 && await p.$eval('.fwstep.on b', e => e.textContent) === 'Find the board', 'install starts by finding the board');
  check(await p.$$eval('.fwjobs button', b => b.map(x => x.className).join()) === ',on,', 'the three jobs show, install lit');
  await p.evaluate(() => { window.__vid = 0x2341; }); await p.click('.fwstep.on button.primary'); await p.waitForTimeout(300);
  check(await p.$eval('.fwstep.on b', e => e.textContent) === 'Find the board' && /Open it for writing/.test(await p.textContent('.fwstep.on')), 'Arduino board: asks to open it for writing');
  await go('#/robot/firmware'); await go('#/robot/firmware/install');
  await p.evaluate(() => { window.__vid = 0x303a; }); await p.click('.fwstep.on button.primary'); await p.waitForTimeout(300);
  check(await p.$eval('.fwstep.on b', e => e.textContent) === 'Write the brain', 'Robodock board: straight to writing the brain');
  check(await p.$eval('.fwstep.on input[type=checkbox]', e => e.checked), 'no stock copy on the site: keeping a copy is ticked');
  // a kept backup shows on the stock page and is picked
  await p.evaluate(async () => { const FW = await import('../fwtools.js'); const img = new Uint8Array(0x20000); img[0] = 0xE9; await FW.backups.save('ac:a7:04:39:c1:54', img); });
  await go('#/robot/firmware/stock');
  const opt = await p.$eval('.fwopt.on', e => e.textContent).catch(() => '');
  check(/Saved when Robodock was installed/.test(opt) && /ac:a7/.test(opt), 'no site copy: kept backup picked: ' + opt.slice(0, 70));
  // with Arduino's firmware on the site it is the default, nothing to pick
  const stock = Buffer.alloc(0x30000, 0xff); stock[0] = 0xE9;
  const sha = require('crypto').createHash('sha256').update(stock).digest('hex');
  await p.route('**/fw/stock-bridge.bin', r => r.fulfill({ body: stock }));
  await p.route('**/fw/stock-bridge.json', r => r.fulfill({ body: JSON.stringify({ version: '0.6.0', sha256: sha }) }));
  await go('#/robot/firmware'); await go('#/robot/firmware/stock'); await p.waitForTimeout(400);
  const said = await p.$eval('.fwtile, section:nth-of-type(2) p.mut', e => e.textContent).catch(() => '');
  const def = await p.$eval('.fwopt.on', e => e.textContent).catch(() => '');
  check(/Arduino's original firmware 0\.6\.0/.test(def) && !(await p.$eval('details.adv', d => d.open)), 'site copy is the default, other choices folded: ' + def.slice(0, 60));
  check(/Nothing to download or pick/.test(await p.textContent('.content')), 'says nothing to pick');
  await p.evaluate(() => { window.__vid = 0x2341; }); await p.click('button.danger'); await p.waitForTimeout(300);
  check(/already has Arduino's original firmware/.test(await p.textContent('.content')) && !!(await p.$('text=Write it again anyway')), 'stock page on an Arduino board: nothing to do, can write again');
  await go('#/robot/firmware'); await go('#/robot/firmware/install'); await p.waitForTimeout(400);
  await p.evaluate(() => { window.__vid = 0x303a; }); await p.click('.fwstep.on button.primary'); await p.waitForTimeout(300);
  check(!(await p.$eval('.fwstep.on input[type=checkbox]', e => e.checked)), 'stock copy on the site: no slow backup by default');
  await p.unroute('**/fw/stock-bridge.json');
  await p.route('**/fw/stock-bridge.json', r => r.fulfill({ body: JSON.stringify({ version: '0.6.0', sha256: '00' }) }));
  await go('#/robot/firmware'); await go('#/robot/firmware/stock'); await p.waitForTimeout(400);
  check(!/Arduino's original firmware 0/.test(await p.textContent('.content')), 'a damaged site copy is not offered');
  await p.unroute('**/fw/stock-bridge.bin'); await p.unroute('**/fw/stock-bridge.json');
  check(await p.evaluate(async () => { const FW = await import('../fwtools.js'); const l = await FW.backups.list(); const d = await FW.backups.load(l[0].id); return FW.isFlashImage(d); }), 'kept backup loads back');
  await p.evaluate(() => import('./main.js').then(m => m.doConnect('demo'))); await p.waitForTimeout(1500);
  await go('#/robot/firmware');
  check(/2\.0\.0-demo/.test(await p.textContent('.kv')), 'versions shown');
  await go('#/robot/firmware/update');
  await p.click('.fwchip button.primary'); await p.waitForTimeout(200); await p.click('dialog button.primary'); await p.waitForTimeout(2300);
  check(/Reconnecting/.test(await p.textContent('.fwrun .fw-say').catch(() => '')), 'the restart shows on the page while the link is down');
  await p.waitForTimeout(1500);
  check(/Done/.test(await p.textContent('.fwrun .fw-say')), 'pretend update finishes, progress still on screen');
  console.log('errors:', errs); if (errs.length) bad++;
  console.log(bad ? 'FAIL' : 'PASS');
  await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
