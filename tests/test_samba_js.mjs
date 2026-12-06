// web-v2/samba.js against a model of the RA4M1 bootloader (as tests/test_samba.py). node tests/test_samba_js.mjs
import { SamBa } from "../web-v2/samba.js";
const dec = new TextDecoder();
class Fake {
  constructor() { this.cmd = []; this.out = []; this.flash = new Uint8Array(65536).fill(255); this.buf = new Uint8Array(8192); this.rx = null; this.copy = 0; this.reset = false; }
  isr(d) { for (const b of d) { if (this.rx) { this.buf[this.rx[0]++] = b; if (--this.rx[1] === 0) this.rx = null; } else if (this.cmd.length < 64) this.cmd.push(b); } }
  task() {
    if (!this.cmd.length || this.cmd[this.cmd.length - 1] !== 35 || this.rx) return;
    const c = dec.decode(new Uint8Array(this.cmd)); this.cmd = [];
    const a1 = parseInt(c.slice(1, 9), 16) || 0, a2 = parseInt(c.slice(10, 18), 16) || 0, put = s => this.out.push(...new TextEncoder().encode(s));
    switch (c[0]) {
      case "N": put("\n\r"); break;
      case "V": put("Arduino Bootloader (SAM-BA extended) 2.0\n\r"); break;
      case "S": this.rx = [a1, a2]; break;
      case "Y": if (a2) { if (a1 % 2048 === 0) this.flash.fill(255, a1, a1 + 4096); this.flash.set(this.buf.subarray(this.copy, this.copy + a2), a1); } else this.copy = a1; put("Y\n\r"); break;
      case "K": this.reset = true;
    }
  }
  async write(d) { this.task(); this.isr(d); }
  async read() { this.task(); const o = new Uint8Array(this.out); this.out = []; return o; }
}
const f = new Fake(), img = Uint8Array.from({ length: 10000 }, (_, i) => (i * 7 + 3) & 255);
const s = new SamBa(f, { gap: 0 });
const v = await s.hello();
await s.flash(img); await s.run(); await f.read();
const ok = v.includes("SAM-BA") && img.every((b, i) => f.flash[i] === b) && f.flash.subarray(10000, 12288).every(b => b === 255) && f.reset;
console.log(ok ? "samba.js: all passed" : "samba.js: FAILED"); process.exit(ok ? 0 : 1);
