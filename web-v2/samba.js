// SAM-BA client for the RA4M1 bootloader, same steps as tools/samba.py (see
// there for the commands). `io` is { write(Uint8Array), read(ms) -> Uint8Array }.
export const PAGE = 4096;
const enc = new TextEncoder(), dec = new TextDecoder();
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class SamBa {
  constructor(io, { gap = 10, piece = 128, baud = 230400 } = {}) {
    this.io = io; this.gap = gap; this.piece = piece; this.pieceMs = gap ? (piece * 10 / baud) * 1000 : 0;
  }
  async until(end, ms) {
    let got = "";
    const t = Date.now() + ms;
    while (Date.now() < t) {
      got += dec.decode(await this.io.read(20));
      if (got.includes(end)) return got;
    }
    throw new Error(`bootloader did not answer (got ${JSON.stringify(got.slice(-60))})`);
  }
  async cmd(s, end = "\n\r", ms = 2000) { await this.io.write(enc.encode(s)); return this.until(end, ms); }
  async hello() {
    await this.io.write(enc.encode("#"));
    await sleep(this.gap); await this.io.read(50);
    await this.cmd("N#");
    return (await this.cmd("V#")).trim();
  }
  async writePage(addr, page) {
    const h = n => n.toString(16).toUpperCase().padStart(8, "0");
    await this.io.write(enc.encode(`S${h(0)},${h(PAGE)}#`));
    await sleep(this.gap);
    for (let i = 0; i < PAGE; i += this.piece) {
      await this.io.write(page.subarray(i, i + this.piece));
      if (this.pieceMs) await sleep(this.pieceMs);
    }
    await this.cmd(`Y${h(0)},0#`, "Y\n\r");
    await this.cmd(`Y${h(addr)},${h(PAGE)}#`, "Y\n\r", 3000);
  }
  async flash(image, progress) {
    const n = Math.ceil(image.length / PAGE);
    for (let k = 0; k < n; k++) {
      const page = new Uint8Array(PAGE).fill(0xFF);
      page.set(image.subarray(k * PAGE, (k + 1) * PAGE));
      await this.writePage(k * PAGE, page);
      progress?.(k + 1, n);
    }
  }
  async run() { await this.io.write(enc.encode("K#")); }
}
