// Build tutorial (#/build) on desktop and phone: node tests/web_v2_build.js
// Fails on page errors, missing pictures, sideways overflow, or parts that
// add up to more than the MA321 + MX120 boxes hold.
const { chromium } = require('playwright');
(async () => {
  const root = require('path').resolve(__dirname, '..');
  const srv = await require('./serve.js')(root, 8798);
  const { PARTS, STEPS, LAST, bom } = await import(require('url').pathToFileURL(root + '/web-v2/app/buildguide/guide.js'));
  const fs = require('fs'); let bad = 0;
  const fail = m => { console.log('FAIL', m); bad++; };
  if (LAST !== 43) fail('steps: ' + LAST);
  for (const p of bom()) { const have = (p.have.MA321 || 0) + (p.have.MX120 || 0); if (p.q > have) fail(`${p.key}: needs ${p.q}, boxes have ${have}`); }
  for (let n = 1; n <= LAST; n++) {
    if (!fs.existsSync(`${root}/web-v2/app/buildguide/steps/${String(n).padStart(2, '0')}.webp`)) fail('no picture for step ' + n);
    for (const [k] of STEPS[n][2]) if (!PARTS[k] || !fs.existsSync(`${root}/web-v2/app/buildguide/parts/${k}.webp`)) fail(`step ${n}: part ${k}`);
  }
  const b = await chromium.launch();
  for (const vp of [{ width: 1440, height: 900, n: 'd' }, { width: 390, height: 844, n: 'm' }]) {
    const p = await b.newPage({ viewport: vp });
    const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
    p.on('response', r => r.status() >= 400 && errs.push(r.status() + ' ' + r.url()));
    await p.goto('http://localhost:8798/web-v2/app/index.html#/build'); await p.waitForTimeout(800);
    await p.screenshot({ path: `/tmp/shots/build-${vp.n}-ov.png`, fullPage: true });
    for (const r of ['build/parts', 'build/1', 'build/11', 'build/21', 'build/43']) {
      await p.evaluate(h => { location.hash = '#/' + h; }, r); await p.waitForTimeout(600);
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) fail(vp.n + ' overflow on ' + r);
      if (await p.evaluate(() => [...document.images].some(i => i.complete && !i.naturalWidth))) fail(vp.n + ' broken picture on ' + r);
      await p.screenshot({ path: `/tmp/shots/build-${vp.n}-${r.replace('/', '-')}.png`, fullPage: true });
    }
    await p.evaluate(() => { location.hash = '#/build/11'; }); await p.waitForTimeout(400);
    await p.click('text=Done, next step'); await p.waitForTimeout(300);
    if (!(await p.evaluate(() => location.hash)).endsWith('/12')) fail('next did not go to step 12');
    await p.evaluate(() => { location.hash = '#/build'; }); await p.waitForTimeout(400);
    if (!(await p.textContent('body')).includes('Continue at step')) fail('progress not kept');
    if (errs.length) fail(vp.n + ' errors: ' + errs.join(' | '));
    await p.close();
  }
  // every step in Russian and Kazakh: no English left on the page
  for (const L of ['ru', 'kk']) {
    const p = await b.newPage({ viewport: { width: 1280, height: 860 } });
    await p.addInitScript(l => localStorage.setItem('robodock.lang', l), L);
    await p.goto('http://localhost:8798/web-v2/app/index.html#/build'); await p.waitForTimeout(600);
    const left = new Set();
    for (const r of ['build', 'build/parts', ...Array.from({ length: LAST }, (_, i) => 'build/' + (i + 1))]) {
      await p.evaluate(h => { location.hash = '#/' + h; }, r); await p.waitForTimeout(250);
      for (const s of await p.evaluate(() => {
        const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const s = n.data.trim();
          if (/[a-z]{2}/.test(s) && !/[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]/.test(s) && !n.parentElement.closest('[translate="no"], script, style, svg')) out.push(s);
        }
        return out;
      })) if (!/^(Robodock|robodock|Servo|(\d+ · )?(Arm|Gripper|Claw)( servo)?)$/.test(s))   // part names stay English (Alikhan, 6 Dec)
        left.add(r + ': ' + s);
    }
    if (left.size) fail(L + ' English left: ' + [...left].join(' | '));
    await p.close();
  }
  console.log(bad ? 'FAIL' : 'PASS');
  await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
