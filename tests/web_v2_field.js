// Field page smoke test against the demo robot: node tests/web_v2_field.js
const { chromium } = require('playwright');
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8790); const b = await chromium.launch(); const p = await b.newPage({viewport:{width:1400,height:900}});
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type()==='error' && errs.push(m.text()));
  await p.goto('http://localhost:8790/web-v2/field.html'); await p.waitForTimeout(800);
  await p.click('#demo'); await p.waitForTimeout(1500);
  const c = p.locator('#stage canvas'); const bb = await c.boundingBox();
  await p.mouse.click(bb.x + bb.width*0.5, bb.y + bb.height*0.5); await p.waitForTimeout(300);
  await p.mouse.click(bb.x + bb.width*0.3, bb.y + bb.height*0.4); await p.waitForTimeout(300);
  console.log('n:', await p.textContent('#n'));
  await p.selectOption('#slot','3'); await p.fill('#name','Field1'); await p.click('#send'); await p.waitForTimeout(1500);
  await p.click('#load'); await p.waitForTimeout(800);
  await p.click('#run'); await p.waitForTimeout(800);
  console.log('out:', await p.textContent('#out'));
  await p.screenshot({path:'/tmp/field.png'});
  console.log('errors:', errs); await b.close(); srv.close();
})();
