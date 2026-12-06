// Robot › Firmware: what runs on the robot, and three jobs in the app's own
// design (the plain install.html / update.html stay as developer tools):
//   #/robot/firmware/update   new Robodock firmware, over Bluetooth or USB
//   #/robot/firmware/install  Robodock on a board that still has its original firmware
//   #/robot/firmware/stock    back to Arduino's original ESP32 firmware
import * as RB from "./robot.js";
import { R, online } from "./robot.js";
import { h, icon, oops, toast, ask, pickFile } from "./ui.js";
import * as FW from "../fwtools.js";
import { needRobot, backup } from "./robotpage.js";
import { doConnect } from "./main.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LINK = { ble: "Bluetooth", usb: "USB cable", demo: "Demo robot" };
const kb = n => Math.round(n / 1024) + " KB";
const when = t => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// progress box: one sentence, a bar, and the details for when it goes wrong
function runner() {
  const say = h("p", { class: "fw-say" }), bar = h("progress", { max: 1, value: 0 }), log = h("pre", { class: "log", style: { maxHeight: "160px" } });
  const el = h("div", { class: "fwrun col", hidden: true }, say, bar, h("details", { class: "adv" }, h("summary", {}, "Details"), log));
  let busy = false;
  return {
    el, get busy() { return busy; },
    log: s => { log.textContent += s + "\n"; log.scrollTop = 1e9; },
    step(s) { el.hidden = false; say.className = "fw-say"; say.textContent = s; bar.hidden = false; bar.removeAttribute("value"); this.log("· " + s); },
    pct: (a, b) => { bar.value = b ? a / b : 0; },
    async run(f) {
      if (busy) return; busy = true;
      document.body.classList.add("fw-busy");
      try { await f(); } catch (e) {
        await FW.closeEsp();
        if (/cancel|No port|No device|not selected|chose/i.test(String(e))) { el.hidden = true; return; }
        say.className = "fw-say msg bad"; say.textContent = e.message || String(e); bar.hidden = true; this.log("error: " + (e.message || e));
      } finally { busy = false; document.body.classList.remove("fw-busy"); }
    },
    done(s) { say.className = "fw-say msg ok"; say.textContent = s; bar.value = 1; bar.hidden = true; this.log("✓ " + s); },
  };
}
// keep the page from being closed in the middle of a write
addEventListener("beforeunload", e => { if (document.body.classList.contains("fw-busy")) { e.preventDefault(); e.returnValue = ""; } });

export function firmwarePage(box, rest) {
  const sub = rest[0];
  if (sub === "update") return updatePage(box);
  if (sub === "install") return installPage(box);
  if (sub === "stock") return stockPage(box);
  return overview(box);
}

// ---------------------------------------------------------------- overview
function overview(box) {
  box.append(h("h1", {}, "Firmware"),
    h("p", { class: "lead" }, "Robodock runs on two chips: the brain (ESP32: Bluetooth, paths, settings) and the io board (RA4M1: motors, sensors, servos). Update them here, put Robodock on a new board, or go back to the board's original firmware."));
  const hi = R.hello || {};
  if (online()) box.append(h("section", { class: "card" }, h("h2", {}, "On this robot"),
    h("dl", { class: "kv", style: { marginTop: "12px" } },
      h("dt", {}, "Brain (ESP32)"), h("dd", {}, hi.ver || hi.fw || "?"),
      h("dt", {}, "io board (RA4M1)"), h("dd", {}, hi.io || "?"),
      h("dt", {}, "Protocol"), h("dd", {}, String(hi.proto ?? "?")),
      h("dt", {}, "Connected over"), h("dd", {}, LINK[R.link?.kind] || ""))));
  const tile = (href, ico, title, text, extra) => h("a", { class: "fwtile card", href }, h("span", { class: "fwico" }, icon(ico)),
    h("span", { class: "col", style: { gap: "4px" } }, h("b", {}, title), h("span", { class: "mut" }, text), extra || null), h("span", { class: "go" }, "›"));
  box.append(h("div", { class: "fwtiles" },
    tile("#/robot/firmware/update", "upload", "Update Robodock", "For a robot that already runs Robodock. Over Bluetooth or the USB cable, under a minute. Settings, servos and paths stay."),
    tile("#/robot/firmware/install", "download", "Put Robodock on a new board", "For any MATRIX Mini R4: new, on Arduino's original firmware, or one where Robodock stopped working. USB cable and a computer, about 2 minutes, no jumpers."),
    tile("#/robot/firmware/stock", "rotL", "Go back to the original firmware", "Removes Robodock and puts Arduino's own firmware back, so the board works like a normal UNO R4 WiFi in the Arduino IDE. Works whatever the board runs now.")));
  box.append(h("p", { class: "mut small" }, "Robot still on Robodock v1? Put Robodock on it above, or keep using ",
    h("a", { href: new URL("../../v1/", location.href).href }, "the old app (v1)"), "."));
  return {};
}

const back = () => h("a", { class: "btn quiet backlink", href: "#/robot/firmware" }, "‹ Firmware");
// the three firmware jobs, so each page shows where the other two are
const JOBS = [["update", "Update Robodock"], ["install", "Put Robodock on a new board"], ["stock", "Go back to the original firmware"]];
const jobs = now => h("nav", { class: "seg fwjobs" }, ...JOBS.map(([id, t]) => h("button", { class: id === now ? "on" : "", onclick: () => { if (id !== now) location.hash = "#/robot/firmware/" + id; } }, t)));
const FIND_HELP = "The list shows the board as “UNO WiFi R4 CMSIS-DAP” (Arduino's firmware) or “USB JTAG/serial debug unit” (Robodock): pick whichever you see. Nothing there? Use a cable that carries data, plug it straight into the computer, switch the robot on and try again.";
const needChrome = () => !FW.can.serial ? h("p", { class: "msg warn" }, "This needs Chrome or Edge on a computer, with the USB cable.") : null;

// ---------------------------------------------------------------- update
function updatePage(box) {
  box.append(back(), jobs("update"), h("h1", {}, "Update Robodock"));
  if (!online()) { needRobot(box, "Connect the robot you want to update, over Bluetooth or the USB cable."); return {}; }
  const kind = R.link?.kind;
  box.append(h("p", { class: "lead" }, kind === "usb"
    ? "Over the USB cable. Keep it plugged in until the app says it is done. Settings, servos and paths stay on the robot."
    : kind === "ble" ? "Over Bluetooth, about 20 seconds per chip. Keep the robot switched on and close by. Settings, servos and paths stay on the robot."
    : "The demo robot pretends to update, so you can see how it goes."));
  const run = runner();
  const files = { brain: null, io: null }, from = { brain: "", io: "" };
  const rows = h("div", { class: "col", style: { gap: "12px" } });
  const CHIPS = [
    { id: "brain", name: "Brain (ESP32)", now: () => R.hello?.ver || R.hello?.fw || "?", file: "brain.ino.bin" },
    { id: "io", name: "io board (RA4M1)", now: () => R.hello?.io || "?", file: "io.ino.bin" },
  ];
  function draw() {
    rows.replaceChildren(...CHIPS.map(c => {
      const f = files[c.id], inf = c.id === "brain" ? FW.appInfo(f) : null;
      const what = f ? (from[c.id] === "site" ? "New firmware from this site" : "Your file") + " · " + kb(f.length) + (inf ? " · built " + inf.date + " " + inf.time : "")
        : kind === "demo" ? "Demo firmware" : "No firmware file on this site";
      return h("div", { class: "card fwchip" },
        h("div", { class: "col grow", style: { gap: "4px" } }, h("b", {}, c.name), h("span", { class: "mut small" }, "Now: ", h("span", { class: "mono" }, c.now())), h("span", { class: "mut small" }, what)),
        h("div", { class: "row" },
          h("button", { class: "quiet", onclick: () => choose(c) }, "Use a file…"),
          h("button", { class: "primary", disabled: !f && kind !== "demo", onclick: () => update(c) }, icon("upload"), "Update")));
    }));
  }
  async function choose(c) {
    const f = await pickFile(".bin"); if (!f) return;
    const b = new Uint8Array(await f.arrayBuffer());
    if (c.id === "brain" && b[0] !== 0xE9) return toast("This is not ESP32 firmware. Pick brain.ino.bin.", true);
    if (c.id === "brain" && FW.isFlashImage(b) && b.length > 0x200000) return toast("This is a whole-flash backup. To put it back, use Go back to the original firmware.", true);
    files[c.id] = b; from[c.id] = "file"; draw();
  }
  // wait until the robot is back and logged in with a fresh hello (after a restart)
  async function backOnline(before, ms) {
    for (const t = Date.now() + ms; Date.now() < t; await sleep(300)) if (online() && R.hello && R.hello !== before) return true;
    return false;
  }
  const verOf = c => c.id === "brain" ? (R.hello?.ver || R.hello?.fw) : R.hello?.io;
  async function update(c) {
    if (!await ask("Update the " + c.name + "?", c.id === "brain" ? "The robot restarts at the end and the app reconnects." : "The motors stop for about 10 seconds while the io board is written.", "Update")) return;
    run.run(async () => {
      RB.setStreamHz(0);
      const before = R.hello, was = verOf(c);
      try {
        if (kind === "demo") {
          run.step("Sending the firmware…");
          for (let i = 0; i <= 20; i++) { run.pct(i, 20); await sleep(80); }
          if (c.id === "brain") {   // act out the restart: the link drops and comes back
            run.step("The robot restarts with the new firmware. Reconnecting…");
            R.link.onDrop?.(); await sleep(1200); await R.link.onBack?.();
          }
          return run.done("Done. The demo robot runs the new firmware.");
        }
        const img = files[c.id];
        if (kind === "ble") {
          run.step("Sending the firmware over Bluetooth…");
          const r = await FW.otaBle(R.link, img, c.id, run.pct, run.log);
          run.log(r);
          if (c.id === "io") {
            run.step("Checking the io board…");
            await sleep(3000);
            try { R.hello = { ...R.hello, ...await RB.json("/hello") }; } catch (e) { /* the version shows after the next connect */ }
          } else {
            // the robot restarts: the Bluetooth link drops and the app reconnects by itself
            run.step("The robot restarts with the new firmware. Reconnecting…");
            if (!await backOnline(before, 60000)) throw new Error("The firmware was sent, but the robot didn't come back within a minute. Switch it off and on, then connect again.");
          }
          return finish(c, was);
        }
        // USB: the app lets go of the port, the write uses it, then the app takes it back
        const port = R.link.port;
        await RB.disconnect();
        if (c.id === "brain") {
          run.step("Writing the brain over USB…");
          // with this site's files, the bootloader and partition table go too (same as a fresh install)
          const parts = [];
          if (from.brain === "site") for (const [a, n] of FW.BRAIN_FILES.slice(0, 3)) { const b = await FW.siteFile(n); if (b) parts.push([a, b]); }
          const e = await FW.esp(port, run.log);
          await e.write([...parts, [0x10000, img]], run.pct);
          run.step("Restarting the robot…");
          await e.run();
          await sleep(7000);
        } else {
          run.step("Writing the io board over USB…");
          await FW.ioViaOta(port, img, run.pct, run.log);
          run.step("The robot restarts…");
          await sleep(6000);
        }
        run.step("Connecting again…");
        // after a restart the browser may hand out a new port object for the same board
        for (const t = Date.now() + 20000; !online() && Date.now() < t; await sleep(1000)) {
          try { await RB.connect("usb", await FW.knownEspPort() || port); } catch (e) { run.log("not back yet: " + (e.message || e)); }
        }
        if (!online()) throw new Error("The firmware was written, but the robot didn't come back over USB. Unplug the cable, plug it back in, and connect again.");
        finish(c, was);
      } finally { RB.setStreamHz(10); }
    });
  }
  function finish(c, was) {
    const now = verOf(c);
    draw();
    run.done(now ? (now !== was ? "Done. The " + c.name + " now runs " + now + "." : "Done. The " + c.name + " runs " + now + " (the same version as before).") : "Done. The robot runs the new firmware.");
  }
  box.append(rows, run.el, needChrome());
  draw();
  if (kind !== "demo") for (const c of CHIPS) FW.siteFile(c.file).then(b => { if (b && !files[c.id]) { files[c.id] = b; from[c.id] = "site"; draw(); } });
  return {};
}

// ---------------------------------------------------------------- install on a new board
function installPage(box) {
  box.append(back(), jobs("install"), h("h1", {}, "Put Robodock on a new board"),
    h("p", { class: "lead" }, "For any MATRIX Mini R4 (UNO R4 WiFi): new, on Arduino's original firmware, or one where Robodock stopped working. You need Chrome or Edge on a computer and a USB-C data cable. It takes about two minutes, nothing on the robot moves, and no jumpers are needed."),
    h("div", { class: "msg" }, "Before you start: plug the robot into the computer with the USB cable and switch it on. Don't unplug it until the last step says Done."), needChrome());
  const run = runner();
  const st = { at: 0, found: "", keep: false };
  const STEPS = [
    { title: "Find the board", text: "The browser shows a list of devices. The app sees what the board runs now and gets it ready for writing." },
    { title: "Write the brain", text: "If the browser asks for a port, pick “USB JTAG/serial debug unit”. Robodock's brain is written to the ESP32. You can always go back: Arduino's original firmware comes with this site." },
    { title: "Write the io board", text: "Pick the same port again if the browser asks. The brain passes the io firmware on to the RA4M1." },
  ];
  const list = h("div", { class: "col", style: { gap: "12px" } });
  const keep = h("input", { type: "checkbox", checked: false, onchange: e => { st.keep = e.target.checked; } });
  // without Arduino's firmware on this site, a copy of the board's own is the only way back
  FW.stockFirmware().then(x => { if (!x) { st.keep = keep.checked = true; } }).catch(() => {});
  const btn = (t, f, cls = "primary") => h("button", { class: cls, disabled: !FW.can.serial, onclick: f }, t);
  function body(i) {
    if (i === 0 && st.found === "stock") return [
      h("p", { class: "msg ok small" }, "This board has Arduino's original firmware."),
      h("p", { class: "mut" }, "One more click opens it for writing: the browser asks again, pick “UNO WiFi R4 CMSIS-DAP”. The board restarts into its update mode."),
      h("div", { class: "row" }, btn("Open it for writing", () => go(0)))];
    if (i === 0) return [h("div", { class: "row" }, btn("Find the board", () => go(0))), h("span", { class: "hint" }, FIND_HELP)];
    if (i === 1) return [h("label", { class: "chk small" }, keep, "Also keep a copy of this board's own firmware (optional, adds about a minute)"),
      h("div", { class: "row" }, btn("Write the brain", () => go(1))),
      h("p", { class: "msg warn small" }, "No “USB JTAG/serial debug unit” in the list after about 10 seconds? Unplug the USB cable, plug it back in, and find the board again. ",
        h("button", { class: "quiet", onclick: () => { st.at = 0; st.found = ""; draw(); } }, "Find the board again"))];
    return [h("div", { class: "row" }, btn("Write the io board", () => go(2)))];
  }
  function draw() {
    list.replaceChildren(...STEPS.map((s, i) => h("section", { class: "card fwstep" + (i === st.at ? " on" : i < st.at ? " done" : "") },
      h("span", { class: "n" }, i < st.at ? "✓" : String(i + 1)),
      h("div", { class: "col grow", style: { gap: "8px" } }, h("b", {}, s.title), h("p", { class: "mut" }, s.text), ...(i === st.at ? body(i) : [])))));
    if (st.at === 3) list.append(h("section", { class: "card col" }, h("h2", {}, "Robodock is on the board"),
      h("p", { class: "mut" }, "The robot restarts by itself. Connect to it, then go through Guided setup."),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => doConnect("usb") }, icon("usb"), "Connect over USB"),
        h("a", { class: "btn", href: "#/robot/setup/1" }, "Guided setup"))));
  }
  const go = i => run.run(async () => {
    if (R.link?.kind === "usb") await RB.disconnect();
    if (i === 0 && st.found === "stock") {
      run.step("Opening the board…");
      await FW.hidToLoader();
      run.done("The board is ready for writing.");
    } else if (i === 0) {
      const b = await FW.findBoard();
      if (b.kind === "stock") { st.found = "stock"; run.el.hidden = true; draw(); return; }
      run.done("This board runs Robodock or is ready for writing. Writing it again also repairs it.");
    }
    if (i === 1) {
      const files = [];
      run.step("Loading the firmware files…");
      for (const [a, n] of FW.BRAIN_FILES) { const b = await FW.siteFile(n); if (!b) throw new Error("This site has no " + n + ". Ask whoever runs it to add the firmware files."); files.push([a, b]); }
      const port = await FW.knownEspPort() || await FW.pickEspPort();
      run.step("Connecting to the ESP32…");
      let e = await FW.esp(port, run.log);
      if (st.keep) {
        run.step("Keeping a copy of this board's firmware (8 MB, about a minute)…");
        run.pct(0, 1);
        try {
          const img = await e.read(0x800000, run.pct);
          await FW.backups.save(e.mac, img).catch(x => run.log("not kept in the browser: " + x.message));
          const a = h("a", { href: URL.createObjectURL(new Blob([img])), download: `original-firmware-${(e.mac || "board").replace(/:/g, "")}.bin` });
          document.body.append(a); a.click(); a.remove();
          run.log("saved to Downloads and kept in this browser");
        } catch (x) {
          // the copy is a nice-to-have: carry on with a fresh session
          run.log("copy not made: " + (x.message || x));
          toast("Couldn't keep a copy of the old firmware. Going on without it.", true);
          run.step("Connecting to the ESP32 again…");
          e = await FW.esp(port, run.log);
        }
      }
      run.step("Writing the brain…");
      await e.write(files, run.pct);
      run.step("Starting the brain…");
      await e.run();
      await sleep(7000);
      run.done("The brain is on. One step to go.");
    }
    if (i === 2) {
      const img = await FW.siteFile("io.ino.bin");
      if (!img) throw new Error("This site has no io.ino.bin. Ask whoever runs it to add the firmware files.");
      run.step("Writing the io board…");
      await FW.ioViaOta(await FW.knownEspPort() || await FW.pickEspPort(), img, run.pct, run.log);
      run.step("The robot restarts…");
      await sleep(5000);
      run.done("Done. Robodock is installed.");
    }
    st.at = i + 1; draw();
  });
  box.append(list, run.el);
  draw();
  return {};
}

// ---------------------------------------------------------------- back to stock
function stockPage(box) {
  box.append(back(), jobs("stock"), h("h1", {}, "Go back to the original firmware"),
    h("p", { class: "lead" }, "Removes Robodock and puts Arduino's own firmware back on the ESP32. Afterwards the board works like a normal UNO R4 WiFi: the Arduino IDE can upload sketches to it again. It works whatever the board runs now, also when Robodock stopped working. To use Robodock again later, use Put Robodock on a new board."),
    h("ul", { class: "fwnotes" },
      h("li", {}, "Settings, servos, buttons and paths stored on the robot are erased. Download a backup of them first if you want to keep them."),
      h("li", {}, "The RA4M1 keeps the Robodock io program until you upload any sketch to it from the Arduino IDE."),
      h("li", {}, "You need Chrome or Edge on a computer and the USB cable.")), needChrome());
  const run = runner();
  let pick = null, site = null;
  const opts = h("div", { class: "col", style: { gap: "8px" } });
  const chosen = h("p", { class: "mut" });
  const others = h("details", { class: "adv" }, h("summary", {}, "Use another copy instead"), opts);
  const option = (id, title, sub, onpick) => h("label", { class: "fwopt" + (pick?.id === id ? " on" : "") },
    h("input", { type: "radio", name: "fwsrc", checked: pick?.id === id, onchange: onpick }), h("span", { class: "col" }, h("b", {}, title), h("span", { class: "mut small" }, sub)));
  async function draw() {
    const list = await FW.backups.list().catch(() => []);
    if (!pick && site) pick = { id: "site", kind: "site", data: site.data };
    if (!pick && list[0]) pick = { id: list[0].id, kind: "kept", meta: list[0] };
    opts.replaceChildren(
      site ? option("site", "Arduino's original firmware" + (site.version ? " " + site.version : ""), "Comes with this site · " + kb(site.data.length),
        () => { pick = { id: "site", kind: "site", data: site.data }; draw(); }) : null,
      ...list.map(b => option(b.id, "Saved when Robodock was installed, " + when(b.at), (b.mac ? "Board " + b.mac + " · " : "") + kb(b.size) + " · kept in this browser",
        () => { pick = { id: b.id, kind: "kept", meta: b }; draw(); })),
      option("file", pick?.kind === "file" ? pick.name : "A file on this computer", pick?.kind === "file" ? kb(pick.data.length) : "The original-firmware .bin the installer saved, or Arduino's UNOR4-WIFI-S3 .bin from its firmware updater",
        async () => {
          const f = await pickFile(".bin");
          if (!f) { draw(); return; }
          const d = new Uint8Array(await f.arrayBuffer());
          if (!FW.isFlashImage(d)) { toast("This file is not a whole ESP32 firmware image.", true); draw(); return; }
          pick = { id: "file", kind: "file", name: f.name, data: d }; draw();
        }));
    chosen.textContent = pick?.kind === "site" ? "Writes Arduino's original firmware" + (site.version ? " " + site.version : "") + ", which comes with this site. Nothing to download or pick."
      : pick?.kind === "kept" ? "Writes the copy saved when Robodock was installed, " + when(pick.meta.at) + "."
      : pick?.kind === "file" ? "Writes " + pick.name + "."
      : "This site has no copy of the original firmware. Pick the file the installer downloaded.";
    others.open = !pick || pick.kind === "file";
  }
  // found: "" (not looked yet), "stock" (already Arduino's), "opened" (stock board in its loader)
  const st = { found: "" };
  const action = h("div", { class: "col", style: { gap: "8px" } });
  function drawAction() {
    const b = (cls, t, f, ico) => h("button", { class: cls, disabled: !FW.can.serial, onclick: f }, ico ? icon(ico) : null, t);
    action.replaceChildren(...(st.found === "stock" ? [
        h("p", { class: "msg ok small" }, "This board already has Arduino's original firmware. Nothing to do: it works with the Arduino IDE as it is."),
        h("div", { class: "row" }, b("quiet", "Write it again anyway", () => again()), b("quiet", "Look again", () => { st.found = ""; drawAction(); })),
        h("span", { class: "hint" }, "Writing again helps when the board acts strangely. The browser asks twice: first “UNO WiFi R4 CMSIS-DAP”, then “USB JTAG/serial debug unit”.")]
      : st.found === "opened" ? [
        h("p", { class: "mut" }, "The board is ready for writing. Pick “USB JTAG/serial debug unit” if the browser asks."),
        h("div", {}, b("danger", "Put the original firmware back", () => write(null), "rotL"))]
      : [h("div", {}, b("danger", "Put the original firmware back", () => start(), "rotL")), h("span", { class: "hint" }, FIND_HELP)]));
  }
  async function start() {
    if (!pick) return toast("Pick the firmware to put back first.", true);
    // pick the board while the click still counts as a user gesture, then ask
    let found;
    try { found = await FW.findBoard(); } catch (e) { return; }
    if (found.kind === "stock") { st.found = "stock"; drawAction(); return; }
    if (!await ask("Erase Robodock from this board?", "Settings, servos, buttons and paths on the robot are erased, and the ESP32 gets its original firmware back. This takes about a minute.", "Erase and put back", { danger: true })) return;
    write(found.port);
  }
  function again() {
    if (!pick) return toast("Pick the firmware to put back first.", true);
    run.run(async () => {
      run.step("Opening the board…");
      await FW.hidToLoader();
      st.found = "opened"; drawAction();
      run.done("The board is ready for writing.");
    });
  }
  function write(port) {
    run.run(async () => {
      const img = pick.kind === "kept" ? await FW.backups.load(pick.id) : pick.data;
      if (!FW.isFlashImage(img)) throw new Error("That firmware image is damaged.");
      port ||= await FW.knownEspPort() || await FW.pickEspPort();
      if (R.link) await RB.disconnect();
      run.step("Connecting to the ESP32…");
      const e = await FW.esp(port, run.log);
      run.step("Writing the original firmware…");
      await e.write([[0x0, img]], run.pct);
      run.step("Restarting the board…");
      await e.run();
      st.found = ""; drawAction();
      run.done("Done. The board runs Arduino's original firmware again.");
    });
  }
  box.append(h("section", { class: "card col" }, h("h2", {}, "1. Keep your robot's settings (optional)"),
      online() ? h("div", {}, h("button", { onclick: backup }, icon("download"), "Download a backup")) : h("p", { class: "hint" }, "Connect the robot to download a backup of its settings, servos, buttons and paths.")),
    h("section", { class: "card col" }, h("h2", {}, "2. Put the original firmware back"), chosen,
      h("p", { class: "mut" }, "Plug in the USB cable and switch the robot on. The browser shows the board; the app sees what it runs now."), action, run.el, others));
  draw(); drawAction();
  FW.stockFirmware().then(x => { if (x) { site = x; if (!pick || pick.kind === "kept") pick = null; draw(); } });
  return {};
}
