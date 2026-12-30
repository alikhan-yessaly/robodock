// Bluetooth connect in the v2 app with a pretend Web Bluetooth robot: node tests/web_v2_ble.js
// The pretend browser matches the picker's filters against what the robot broadcasts, like Chrome.
const { chromium } = require('playwright');
const SVC = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const CASES = {
  'robot broadcasts its name': { adv: { name: 'robodock-TEST', uuids: [SVC] } },
  'brain 2.0.0-beta.1 (no name)': { adv: { uuids: [SVC] } },
  'some other device': { adv: { name: 'Headphones', uuids: [] }, listed: false },
  'robot never answers': { adv: { name: 'robodock-TEST', uuids: [SVC] }, silent: true },
  'link breaks while opening': { adv: { name: 'robodock-TEST', uuids: [SVC] }, broken: true },
  'picker cancelled': { throws: 'User cancelled the requestDevice() chooser.', toast: '' },
  'Chrome not allowed to scan': { throws: 'User denied the browser permission to scan for Bluetooth devices.' },
  'blocked by policy': { throws: 'User or their enterprise policy has disabled Web Bluetooth.' },
};
(async () => {
  const srv = await require('./serve.js')(require('path').resolve(__dirname, '..'), 8797);
  const b = await chromium.launch();
  let bad = 0;
  const check = (name, what, ok, got) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${what}${ok ? '' : ' (got ' + JSON.stringify(got) + ')'}`); };
  for (const [name, c] of Object.entries(CASES)) {
    const p = await b.newPage();
    await p.addInitScript(c => {
      const F = window.__fake = { connects: 0, connected: false, sent: [] };
      const dev = new EventTarget(), tx = new EventTarget();
      dev.name = c.adv?.name;
      tx.startNotifications = async () => {};
      const reply = s => setTimeout(() => {
        const e = new Event('characteristicvaluechanged');
        Object.defineProperty(e, 'target', { value: { value: new TextEncoder().encode(s) } });
        tx.dispatchEvent(e);
      }, 5);
      const rx = { writeValueWithoutResponse: async v => {
        const l = new TextDecoder().decode(v).trim(); F.sent.push(l);
        if (c.silent) return;
        if (l.includes('/hello')) reply('@@R 200 application/json\n{"name":"robodock-TEST","proto":3,"auth":false,"nonce":"00"}\n@@E\n');
        else reply('@@R 200 text/plain\nOK\n@@E\n');
      } };
      dev.gatt = {
        connect: async () => { F.connects++; F.connected = true;
          return { getPrimaryService: async () => {
            if (c.broken) { F.connected = false; setTimeout(() => dev.dispatchEvent(new Event('gattserverdisconnected'))); throw new DOMException('GATT Server is disconnected.', 'NetworkError'); }
            return { getCharacteristic: async u => u.startsWith('6e400002') ? rx : tx }; } }; },
        disconnect: () => { F.connected = false; },
      };
      const hit = f => (!f.namePrefix || (c.adv.name || '').startsWith(f.namePrefix)) && (!f.name || c.adv.name === f.name) && (f.services || []).every(s => c.adv.uuids.includes(s));
      Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async o => {
        if (c.throws) throw new DOMException(c.throws, 'NotFoundError');
        F.listed = o.filters.some(hit);
        if (!F.listed) throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError');   // nothing to pick
        return dev;
      } } });
    }, c);
    await p.goto('http://localhost:8797/web-v2/app/index.html');
    await p.click('.connect-big button >> nth=0');
    await p.waitForTimeout(c.silent ? 11000 : c.broken ? 5000 : 700);
    const s = await p.evaluate(() => ({ ...window.__fake, chip: document.querySelector('#top .chip')?.innerText, off: document.querySelector('#top .chip')?.disabled, dialog: document.querySelector('dialog')?.innerText || '' }));
    if (c.adv) check(name, c.listed === false ? 'not in the list' : 'in the list', s.listed === (c.listed !== false), s.listed);
    if (c.silent || c.broken) {
      check(name, 'the app can connect again', s.chip === 'Connect' && !s.off, s.chip);
      check(name, 'the robot is let go', !s.connected && s.connects === 1, { connected: s.connected, connects: s.connects });
    } else if (c.adv && c.listed !== false) check(name, 'asks for the code', s.dialog.includes('Pair with robodock-TEST') && s.sent.includes('@@G /pair'), s.dialog.slice(0, 60));
    if (c.throws) {
      const seen = await p.evaluate(t => document.body.innerText.includes(t), c.throws);
      check(name, c.toast === '' ? 'no message' : 'says why', seen === (c.toast !== ''), seen);
    }
    await p.close();
  }
  await b.close(); srv.close();
  if (bad) { console.log(bad + ' failed'); process.exit(1); }
})();
