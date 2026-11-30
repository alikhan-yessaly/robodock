// Browser flasher for the UNO R4 WiFi (Web Serial, Chrome / Edge on a computer).
// What arduino-cli does with bossac, done here: a 1200-baud "touch" puts the
// board in its bootloader, then the SAM-BA protocol at 230400 baud (the
// bootloader is silent at 115200, and 921600 failed in Chrome) erases the
// flash, writes the .bin in 4 KB blocks and resets the board.
// Measured: a 157 KB build in ~14 s on macOS Chrome.

const APPLET = "09480a490a4a02e008c908c0013a002afad10448002801d1014885467047c0460000000000000000000000000000000000000000";
const BLOCK = 0x1000, BUF = 0x34;
const hex8 = n => n.toString(16).toUpperCase().padStart(8, "0");
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function canFlash() { return !!navigator.serial; }

// opts: {log(text), progress(0..1), touch: true}. Asks for the port itself.
export async function flash(bin, opts = {}) {
  const log = opts.log || (() => {});
  const progress = opts.progress || (() => {});
  const port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x2341 }] });
  let reader = null, writer = null, rx = new Uint8Array(0);
  const send = b => writer.write(typeof b === "string" ? new TextEncoder().encode(b) : b);

  async function readUntil(suffix, ms = 3000) {
    const t = performance.now();
    while (performance.now() - t < ms) {
      const s = new TextDecoder("latin1").decode(rx);
      const i = s.indexOf(suffix);
      if (i >= 0) { rx = rx.slice(i + suffix.length); return s.slice(0, i); }
      await sleep(2);
    }
    throw new Error("the board stopped answering");
  }
  async function cleanup() {
    try { if (reader) { await reader.cancel(); reader.releaseLock(); } } catch (e) {}
    try { if (writer) writer.releaseLock(); } catch (e) {}
    try { await port.close(); } catch (e) {}
  }

  const t0 = performance.now();
  try {
    if (opts.touch !== false) {                // 1200 baud open + close = "enter the bootloader"
      await port.open({ baudRate: 1200 });
      await port.setSignals({ dataTerminalReady: false, requestToSend: false });
      await sleep(100);
      await port.close();
      log("board reset into its bootloader");
      await sleep(2000);
    }
    await port.open({ baudRate: 230400, bufferSize: 65536 });
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const n = new Uint8Array(rx.length + value.length); n.set(rx); n.set(value, rx.length); rx = n;
        }
      } catch (e) {}
    })();
    let ok = false;
    for (let i = 0; i < 5 && !ok; i++) {
      rx = new Uint8Array(0);
      await send("N#");
      try { await readUntil("\n\r", 800); ok = true; } catch (e) {}
    }
    if (!ok) throw new Error("the bootloader is not answering. Unplug and replug the cable, then try again (or double-press the board's reset button and untick \"reset first\").");
    await send("V#"); log("bootloader " + (await readUntil("\n\r")).trim());
    const ap = new Uint8Array(APPLET.match(/../g).map(h => parseInt(h, 16)));
    await send("S00000000," + hex8(ap.length) + "#"); await send(ap);
    await send("W00000030,00000400#"); await send("W00000020,00000000#");
    log("erasing...");
    await send("X00000000#"); await readUntil("X\n\r", 20000);
    for (let off = 0; off < bin.length; off += BLOCK) {
      const blk = new Uint8Array(BLOCK).fill(0xff);
      blk.set(bin.subarray(off, off + BLOCK));
      await send("S" + hex8(BUF) + "," + hex8(BLOCK) + "#"); await send(blk);
      await send("Y" + hex8(BUF) + ",0#"); await readUntil("Y\n\r");
      await send("Y" + hex8(off) + "," + hex8(BLOCK) + "#"); await readUntil("Y\n\r");
      progress(Math.min(1, (off + BLOCK) / bin.length));
    }
    await send("K#");                          // reset: the new firmware starts
    await sleep(300);
    log(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  } finally {
    await cleanup();
  }
}

export async function sha256(bytes) {
  const h = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}
