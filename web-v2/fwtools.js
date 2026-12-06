// Firmware writing for the v2 app, without any page around it: the same
// steps as install.html and update.html (which stay as plain test tools).
//   hidToLoader()      stock Arduino bridge -> ESP32 ROM loader (WebHID)
//   esp(port)          esptool-js session on the ESP32's own USB port
//   ioViaOta(port)     RA4M1 io firmware through the brain's /ota over USB (keeps a copy for self-repair)
//   ioViaBridge(port)  the same through /bridge + SAM-BA (no self-repair copy; fallback)
//   otaBle(link, ...)  wireless update of brain or io over the app's BLE link
// Firmware files live in web-v2/fw/ (tools/robodock2 web-fw).
import { SamBa } from "./samba.js";
import { md5 } from "./md5.js";
import { SVC, UsbLink } from "./link.js";

const FW = new URL("./fw/", import.meta.url).href;
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const BRAIN_FILES = [[0x0, "brain.ino.bootloader.bin"], [0x8000, "brain.ino.partitions.bin"], [0xe000, "boot_app0.bin"], [0x10000, "brain.ino.bin"]];
export const can = { hid: !!navigator.hid, serial: !!navigator.serial };

// a firmware file shipped with this site, or null
export async function siteFile(name) {
  try { const r = await fetch(FW + name, { cache: "no-cache" }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch (e) { return null; }
}
// Arduino's original ESP32 firmware (the UNO R4 WiFi USB bridge), shipped
// with the site as fw/stock-bridge.bin + .json { version, sha256, url }
// (tools/robodock2 web-fw downloads it from Arduino). null if missing or damaged.
export async function stockFirmware() {
  const data = await siteFile("stock-bridge.bin");
  if (!isFlashImage(data)) return null;
  let meta = {};
  try { meta = await (await fetch(FW + "stock-bridge.json", { cache: "no-cache" })).json(); } catch (e) { /* version unknown */ }
  if (meta.sha256 && crypto.subtle) {
    const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map(b => b.toString(16).padStart(2, "0")).join("");
    if (hex !== meta.sha256.toLowerCase()) return null;
  }
  return { data, version: meta.version || "" };
}
// what an ESP32 app image says about itself (esp_app_desc_t), or null
export function appInfo(img) {
  if (!img || img[0] !== 0xE9 || img.length < 0xA0) return null;
  const dv = new DataView(img.buffer, img.byteOffset), s = (o, n) => new TextDecoder().decode(img.subarray(o, o + n)).replace(/\0.*$/s, "");
  if (dv.getUint32(0x20, true) !== 0xABCD5432) return null;
  return { version: s(0x30, 32), project: s(0x50, 32), time: s(0x70, 16), date: s(0x80, 16) };
}
// a whole-flash image (backup, or Arduino's UNOR4-WIFI-S3 bridge .bin) starts with the bootloader
export const isFlashImage = img => img && img.length >= 0x10000 && img.length <= 0x800000 && img[0] === 0xE9;

// 1. Arduino's USB bridge reboots the ESP32 into its ROM loader on this HID
//    report (what Arduino's unor4wifi-reboot sends: report 0, first byte 0xAA).
export async function hidToLoader() {
  const [d] = await navigator.hid.requestDevice({ filters: [{ vendorId: 0x2341, productId: 0x1002 }] });
  if (!d) throw new Error("No board picked.");
  await d.open();
  const b = new Uint8Array(64); b[0] = 0xAA;
  await d.sendFeatureReport(0, b);
  try { await d.close(); } catch (e) { /* it is gone already */ }
  await sleep(3000);
}

// Which firmware is on the board, from the USB device the person picks:
// "stock" = Arduino's bridge (2341, shows as "UNO WiFi R4 CMSIS-DAP"),
// "esp" = ESP32 USB-JTAG (303a, "USB JTAG/serial debug unit": Robodock, or the loader).
export async function findBoard() {
  const port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x2341 }, { usbVendorId: 0x303a }] });
  return { port, kind: port.getInfo().usbVendorId === 0x303a ? "esp" : "stock" };
}
export const pickEspPort = () => navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] });
export async function knownEspPort() { return (await navigator.serial.getPorts()).find(p => p.getInfo().usbVendorId === 0x303a) || null; }

// 2. An esptool session. reset: "default_reset" (USB-JTAG resets the chip
//    into its loader itself) or "no_reset" (already in the loader).
let session = null;              // the open esptool session, so a stuck one never keeps the port
export async function closeEsp() { const s = session; session = null; if (s) await s.close(); }
const ANSWER = "The ESP32 stopped answering. Unplug the USB cable, plug it back in, and try again.";
// run job(), but give up when tick() (time of the last progress) is older than ms
async function watched(job, tick, ms, transport) {
  let timer, stalled = false;
  const dog = new Promise((_, no) => { timer = setInterval(() => { if (Date.now() - tick() > ms) { stalled = true; no(new Error(ANSWER)); } }, 500); });
  try { return await Promise.race([job, dog]); }
  catch (e) { if (stalled) { try { await transport.disconnect(); } catch (x) {} } throw stalled ? new Error(ANSWER) : e; }
  finally { clearInterval(timer); job.catch(() => {}); }
}
export async function esp(port, log = () => {}) {
  await closeEsp();
  const { ESPLoader, Transport } = await import("./vendor/esptool-js-0.7.1.js");
  const transport = new Transport(port, false);
  const loader = new ESPLoader({ transport, baudrate: 115200, terminal: { clean() {}, writeLine: log, write: log } });
  const t0 = Date.now();
  let chip;
  try { chip = await watched(loader.main("default_reset"), () => t0, 25000, transport); }
  catch (e) { try { await transport.disconnect(); } catch (x) {} throw /open/i.test(String(e)) ? new Error("The USB port is busy. Close other tabs or apps that use the robot (Arduino IDE, a serial monitor), then try again.") : e; }
  let mac = "";
  try { mac = await loader.chip.readMac(loader); } catch (e) { /* not needed */ }
  let last = Date.now();
  const me = session = {
    chip, mac,
    read(size, progress) {
      last = Date.now();
      return watched(loader.readFlash(0, size, (_, got, total) => { last = Date.now(); progress?.(got, total); }), () => last, 15000, transport);
    },
    async write(files, progress) {
      last = Date.now();
      await watched(loader.writeFlash({ fileArray: files.map(([address, data]) => ({ address, data })), flashSize: "keep", flashMode: "keep", flashFreq: "keep",
        eraseAll: false, compress: true, calculateMD5Hash: md5, reportProgress: (i, w, t) => { last = Date.now(); progress?.(i + w / t, files.length); } }), () => last, 45000, transport);
    },
    // Restart into the new firmware. An RTS reset can leave a USB-JTAG chip
    // in its loader; esptool's watchdog reset (ESP32-S3 RTC registers) boots the app.
    async run() {
      const RTC = 0x60008000, WPROTECT = RTC + 0xB0, CONFIG0 = RTC + 0x98, CONFIG1 = RTC + 0x9C;
      try {
        await loader.writeReg(WPROTECT, 0x50D83AA1);
        await loader.writeReg(CONFIG1, 5000);
        await loader.writeReg(CONFIG0, ((1 << 31) | (5 << 28) | (1 << 8) | 2) >>> 0);
        await loader.writeReg(WPROTECT, 0);
      } catch (e) { /* the chip resets mid-reply */ }
      await me.close();
    },
    async close() { if (session === me) session = null; try { await transport.disconnect(); } catch (e) {} },
  };
  return me;
}

// 3. The io firmware through the brain's /ota over USB (same path as a wireless
// update): the brain writes it with the RA4M1 bootloader and keeps a copy, so it
// can repair the io by itself at boot.
export async function ioViaOta(port, image, progress, log = () => {}) {
  await closeEsp();
  const link = new UsbLink(port);
  await link.open();
  const req = async (path, ms = 5000) => {
    const r = await link.req(path, ms);
    if (r.code !== 200) throw new Error(`The robot refused the io update: ${r.code} ${r.body.trim()}`);
    return r.body;
  };
  try {
    await req(`/ota?begin=${image.length}&md5=${md5(image)}&target=io`, 15000);
    const N = 160, hex = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
    for (let off = 0; off < image.length; off += N) {
      const st = JSON.parse(await req(`/ota?put=${off}&d=${hex(image.subarray(off, off + N))}`));
      if (st.err) throw new Error("io update: " + st.err);
      progress?.(Math.min(off + N, image.length), image.length);
    }
    log("sent; the brain is writing it to the io board (about 10 s)");
    log((await req("/ota?end=1", 60000)).trim());
  } catch (e) {
    try { await link.req("/ota?abort=1"); } catch (_) {}
    throw e;
  } finally {
    try { await link.close(); } catch (e) {}
  }
}

// The io firmware through the brain: /bridge, then SAM-BA.
export async function ioViaBridge(port, image, progress, log = () => {}) {
  await closeEsp();
  await port.open({ baudRate: 115200, bufferSize: 65536 });
  const w = port.writable.getWriter(), r = port.readable.getReader();
  let reading = null;
  const read = async ms => {                       // whatever arrives within ms
    reading ??= r.read();
    const t = await Promise.race([reading, sleep(ms).then(() => null)]);
    if (!t) return new Uint8Array(0);
    reading = null;
    return t.value || new Uint8Array(0);
  };
  try {
    await w.write(new TextEncoder().encode("\n@@G /bridge\n"));
    let got = "";
    for (let t = Date.now() + 10000; Date.now() < t && !got.includes("OK bridge");) got += new TextDecoder().decode(await read(100));
    if (!got.includes("OK bridge")) throw new Error("The brain did not answer. Is Robodock's brain on this board?");
    await sleep(1000); await read(100);
    const s = new SamBa({ write: d => w.write(d), read });
    log("io bootloader: " + await s.hello());
    await s.flash(image, progress);
    await s.run();
  } finally {
    try { await r.cancel(); } catch (e) {}
    try { r.releaseLock(); w.releaseLock(); await port.close(); } catch (e) {}
  }
}

// Wireless update over a logged-in BLE link. target: "brain" or "io".
const OTA = "6e400010-b5a3-f393-e0a9-e50e24dcca9e";
const DATA = 176, WINDOW = 24;     // 176 + 4 bytes fit a 185-byte MTU; ~4 KB between progress checks
export async function otaBle(link, image, target, progress, log = () => {}) {
  const status = async () => JSON.parse((await link.req("/ota", 4000)).body);
  const ch = await (await link.dev.gatt.getPrimaryService(SVC)).getCharacteristic(OTA);
  let r = await link.req(`/ota?begin=${image.length}&md5=${md5(image)}` + (target === "io" ? "&target=io" : ""));
  if (r.code !== 200) throw new Error("The robot refused the update: " + r.body.trim());
  try {
    let got = 0, stuck = 0;
    while (got < image.length) {
      for (let k = 0, off = got; k < WINDOW && off < image.length; k++, off += DATA) {
        const part = image.subarray(off, Math.min(off + DATA, image.length));
        const pkt = new Uint8Array(4 + part.length);
        new DataView(pkt.buffer).setUint32(0, off, true);
        pkt.set(part, 4);
        await ch.writeValueWithoutResponse(pkt);
      }
      let s = null;
      for (let t = 0; t < 4 && !s; t++) { try { s = await status(); } catch (e) { /* retry */ } }
      if (!s) throw new Error("The robot stopped answering.");
      if (s.err) throw new Error("The robot reported " + s.err + ".");
      if (s.got === got) { if (++stuck >= 5) throw new Error("The update made no progress."); log("resending from " + got); } else stuck = 0;
      got = s.got;
      progress?.(got, image.length);
    }
    for (let i = 0; i < 20; i++) { const s = await status(); if (s.got >= image.length || s.err) break; await sleep(100); }
    r = await link.req("/ota?end=1", 60000);
    if (r.code !== 200) throw new Error("The robot rejected the file: " + r.body.trim());
    return r.body.trim();
  } catch (e) {
    try { await link.req("/ota?abort=1"); } catch (_) {}
    throw e;
  }
}

// Stock-flash backups kept in this browser (IndexedDB), so going back to
// stock works even when the downloaded file is lost.
const DB = () => new Promise((res, rej) => {
  const q = indexedDB.open("robodock-fw", 1);
  q.onupgradeneeded = () => q.result.createObjectStore("backups", { keyPath: "id" });
  q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
});
const tx = async (mode, f) => { const db = await DB(); return new Promise((res, rej) => { const t = db.transaction("backups", mode); const r = f(t.objectStore("backups")); t.oncomplete = () => res(r?.result); t.onerror = () => rej(t.error); }); };
export const backups = {
  save: (mac, data) => tx("readwrite", s => s.put({ id: (mac || "board") + "-" + Date.now(), mac, at: Date.now(), size: data.length, data: new Blob([data]) })),
  list: async () => ((await tx("readonly", s => s.getAll())) || []).sort((a, b) => b.at - a.at),
  load: async id => { const b = await tx("readonly", s => s.get(id)); return b ? new Uint8Array(await b.data.arrayBuffer()) : null; },
  remove: id => tx("readwrite", s => s.delete(id)),
};
