// v2 app in Russian and Kazakh on the demo robot: node tests/web_v2_lang.js
// Fails on page errors, sideways overflow, or English left on a page
// (names, units and the MJ5's own button labels are allowed).
const { chromium } = require('playwright');
const KEEP = /^(Robodock|robodock(-DEMO)?|Bluetooth|USB|Servo|Arm|Gripper|Claw|Brain \(ESP32\)|Path\d*|Red [AB]|Blue [AB]|Start|Select|io demo|[\d.]+-demo|[\d, ]+ mm|Language)$/;
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8797);
  const b = await chromium.launch(); let bad = 0;
  for (const L of ['ru', 'kk']) {
    const p = await b.newPage({ viewport: { width: 390, height: 844 } });
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(l => localStorage.setItem('robodock.lang', l), L);
    await p.goto('http://localhost:8797/web-v2/app/index.html'); await p.waitForTimeout(600);
    await p.evaluate(() => import('./main.js').then(m => m.doConnect('demo'))); await p.waitForTimeout(1500);
    const left = new Set(), over = [];
    for (const r of ['', 'paths', 'drive', 'match', 'robot/setup/1', 'robot/setup/2', 'robot/setup/3', 'robot/setup/4', 'robot/setup/5',
      'robot/servos', 'robot/shape', 'robot/settings', 'robot/firmware', 'robot/firmware/update', 'robot/firmware/install', 'robot/firmware/stock', 'robot/diag']) {
      await p.evaluate(h => { location.hash = '#/' + h; }, r); await p.waitForTimeout(700);
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) over.push(r);
      for (const s of await p.evaluate(() => {
        const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const s = n.data.trim();
          if (/[a-z]{2}/.test(s) && !/[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]/.test(s) && !n.parentElement.closest('[translate="no"], script, style, svg, code, pre, textarea')) out.push(s);
        }
        return out;
      })) if (!KEEP.test(s)) left.add(r + ': ' + s);
    }
    const title = await p.evaluate(() => { location.hash = '#/paths'; return new Promise(r => setTimeout(() => r(document.title), 400)); });
    console.log(L, '| title:', title, '| overflow:', over, '| English left:', [...left], '| errors:', errs);
    if (over.length || left.size || errs.length || !/·/.test(title) || /Paths/.test(title)) bad++;
  }
  console.log(bad ? 'FAIL' : 'PASS');
  await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
