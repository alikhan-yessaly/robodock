// All text on the site. English here; other languages in lang/*.js with the
// same keys (a missing key falls back to English).
import ru from "./lang/ru.js";
import kk from "./lang/kk.js";

const STR = {
  en: {
    "nav.start": "Start", "nav.install": "Install", "nav.robot": "Robot", "nav.settings": "Settings",
    "nav.controller": "Controller", "nav.paths": "Paths", "nav.match": "Match", "nav.help": "Help",

    "start.title": "robodock",
    "start.lead": "Set up a MATRIX Mission Go! robot (MA321, UNO R4 WiFi on a Mini R4) from your browser: install the firmware, connect over Bluetooth, set ports and directions, map the MJ5 buttons and send paths.",
    "start.works": "What works where",
    "start.works.desktop": "Chrome or Edge on Windows, macOS, Linux, ChromeOS: everything.",
    "start.works.android": "Chrome on Android: Bluetooth setup and paths (installing firmware needs a computer).",
    "start.works.ios": "iPhone / iPad and Firefox: no Web Bluetooth. You can look around in Demo mode.",
    "start.need": "What you need",
    "start.need.1": "The robot, built and charged, with the MJ5 controller.",
    "start.need.2": "A USB-C data cable (not charge-only), for the first install.",
    "start.need.3": "Chrome or Edge on a computer.",
    "start.wiring": "Default wiring",
    "start.wiring.note": "These are the default ports. If your robot is wired differently, change them on the Settings page after connecting.",
    "start.mj5": "The MJ5 receiver goes in I2C2. The example robot guide doesn't say where it goes.",
    "start.next": "Next: install the firmware",

    "install.title": "Install the firmware",
    "install.lead": "Once per robot, and again for updates. The settings, paths and button mappings saved on the robot are kept.",
    "install.src": "Firmware",
    "install.src.latest": "Latest official release",
    "install.src.file": "A .bin file on this computer",
    "install.src.fork": "A fork's build (GitHub owner/repo)",
    "install.fork.ph": "team/robodock",
    "install.steps.1": "Plug the robot into this computer with the USB cable.",
    "install.steps.2": "Click Install and pick the board (Arduino UNO R4 WiFi) in the list.",
    "install.steps.3": "Wait, about 15 seconds. Don't unplug the cable.",
    "install.reset": "Reset the board first (untick only if the bootloader is already running)",
    "install.go": "Install",
    "install.noserial": "This browser can't use USB serial ports. Use Chrome or Edge on a computer, or the command line: tools/robodock flash.",
    "install.done": "Installed. The robot restarts; connect on the Robot page.",
    "install.cli": "Prefer the command line? See the README: tools/robodock flash.",

    "robot.title": "Robot",
    "robot.connect.ble": "Connect (Bluetooth)",
    "robot.connect.usb": "Connect (USB cable)",
    "robot.connect.demo": "Demo robot",
    "robot.disconnect": "Disconnect",
    "robot.picker": "Pick your robot: it shows as robodock-XXXX, the same name as on its screen.",
    "robot.remembered": "Robots this browser knows",
    "robot.forget": "Forget",
    "robot.none": "None yet.",
    "robot.pair.title": "Pair once",
    "robot.pair.text": "A 6-digit code is on the robot's screen. Type it here. This browser remembers the robot afterwards.",
    "robot.pair.go": "Pair",
    "robot.pair.again": "Show a new code",
    "robot.paired": "Paired. This browser remembers the robot.",
    "robot.name": "Name",
    "robot.pair.wrong": "Wrong code. Check the screen and try again.",
    "robot.pair.ready": "Pairing works only on the robot's READY screen (not while it drives).",
    "robot.dropped": "Link lost. Reconnecting...",
    "robot.back": "Reconnected.",
    "robot.proto": "This robot runs a different protocol version ({r}) from the site ({s}). Install matching firmware, or use the site of the fork it came from.",
    "robot.status": "Status",
    "robot.state": "State", "robot.batt": "Battery", "robot.fw": "Firmware", "robot.link": "Link", "robot.mj5": "MJ5",
    "robot.screen": "Robot screen",
    "robot.auto": "Program for the match",
    "robot.backup": "Download backup",
    "robot.restore": "Restore backup",
    "robot.restored": "Backup restored and saved. Ports and directions take effect after a restart.",
    "robot.reboot": "Restart robot",
    "robot.unpair": "Forget every paired browser",
    "robot.unpair.ask": "Every browser (this one too) will need the screen code again. Continue?",
    "robot.lowbatt": "Battery low or switched off.",

    "settings.title": "Settings",
    "settings.live": "Tuning (applies at once)",
    "settings.setup": "Robot setup (applies after a restart)",
    "settings.ports": "Ports",
    "settings.sensors": "Sensors fitted",
    "settings.save": "Save to robot",
    "settings.saved": "Saved on the robot.",
    "settings.unsaved": "Changed, not saved yet: Save keeps it after power-off.",
    "settings.restart": "Save and restart",
    "settings.defaults": "Factory defaults",
    "settings.defaults.ask": "Put every setting back to its default? (Not saved until you click Save.)",
    "settings.line": "Line sensor",
    "settings.line.cal": "Calibrate",
    "settings.line.calstop": "Finish calibration",
    "settings.line.calhelp": "Slide the sensor over the black line and the floor a few times, then finish.",
    "settings.line.none": "No line sensor found (it needs the battery switched on).",
    "settings.connect": "Connect a robot first (Robot page).",

    "ctl.title": "Controller",
    "ctl.lead": "Click a button on the MJ5 to choose what it does. Press a real button to see it light up. The sticks always drive.",
    "ctl.fixed": "Fixed by the LOM rules",
    "ctl.button": "Button",
    "ctl.action": "Does",
    "ctl.macros": "Macros",
    "ctl.macros.lead": "A macro is a short list of servo moves and waits. Bind a button to Macro 1-4 to run it while driving; press it again to stop it.",
    "ctl.macro.add": "Add step",
    "ctl.macro.try": "Try now (robot in free play)",
    "ctl.macro.tryerr": "Start free play on the robot first (it has to be driving with the MJ5).",
    "ctl.defaults": "Default layout",

    "act.none": "Nothing", "act.grip_open": "Gripper open (hold)", "act.grip_close": "Gripper close (hold; arm down: dip-grab)",
    "act.arm_up": "Arm up (hold)", "act.arm_down": "Arm down (hold)", "act.ascend": "Ascend (hang on the rails)",
    "act.grab": "Grab (dip, then close)", "act.slow": "Slow mode on / off", "act.sensor_view": "Sensor screen on / off",
    "act.macro1": "Macro 1", "act.macro2": "Macro 2", "act.macro3": "Macro 3", "act.macro4": "Macro 4",
    "act.activate": "Start the program (activate)", "act.estop": "Emergency stop",
    "op.end": "End", "op.open": "Gripper open", "op.close": "Gripper close", "op.arm_up": "Arm up", "op.arm_down": "Arm down",
    "op.ascend": "Ascend", "op.grab": "Grab", "op.wait": "Wait (ms)", "op.beep": "Beep (ms)",

    "paths.title": "Paths",
    "paths.lead": "Paths are saved on the robot in slots and appear in its program menu after the built-in ones. Points are in mm from where the robot stands when it starts: x forward, y left.",
    "paths.slots": "Slots on the robot",
    "paths.empty": "empty",
    "paths.steps": "steps",
    "paths.delete": "Delete",
    "paths.download": "Download",
    "paths.send": "Send to slot",
    "paths.editor": "Path",
    "paths.edit": "Edit",
    "paths.preview": "Preview",
    "paths.play": "Play",
    "paths.preview.note": "Seen from behind the start position; grid 10 cm. Shape only, not timing.",
    "paths.name": "Name",
    "paths.open": "Open file",
    "paths.save": "Save file",
    "paths.add": "Add step",
    "paths.sent": "Sent and checked (CRC). It's in the robot's menu.",
    "paths.crc": "The robot got a damaged copy. Send again.",
    "paths.col.op": "Step", "paths.col.a": "A", "paths.col.b": "B", "paths.col.speed": "Speed", "paths.col.flags": "Options",
    "pop.move": "Drive to point (A = x mm forward, B = y mm left)", "pop.open": "Gripper open", "pop.close": "Gripper close",
    "pop.arm_up": "Arm up", "pop.arm_down": "Arm down", "pop.wait": "Wait (A = ms)", "pop.face": "Turn to heading (A = deg, left +)",
    "pop.arc": "Arc (A = end heading in 0.1 deg, B = radius mm, left +)",
    "flag.rev": "backwards", "flag.nowait": "don't wait", "flag.flow": "flow into arc",

    "match.title": "Match mode",
    "match.lead": "In match mode the robot's Bluetooth is off. It drives and runs programs exactly as normal. No laptop is needed at the field.",
    "match.on": "Hold UP while switching the robot on: match mode on. The screen says MATCH ON. It stays on after every restart.",
    "match.off": "Hold DOWN while switching on: Bluetooth back on, for setup.",
    "match.both": "Hold UP and DOWN while switching on: forget every paired browser.",
    "match.site": "Or turn it on from here; it starts at the next restart.",
    "match.now": "Now", "match.next": "After restart",
    "match.set.on": "Match mode on (next restart)", "match.set.off": "Match mode off",
    "match.check": "Match day",
    "match.check.1": "Battery charged.",
    "match.check.2": "Match mode on (screen: MATCH).",
    "match.check.3": "Right program chosen (robot DOWN button, or the Robot page).",
    "match.check.4": "MJ5 paired: screen shows Pad OK.",

    "help.title": "Help",
    "help.q1": "The picker doesn't show my robot",
    "help.a1": "Is it switched on and on its READY screen? Match mode turns Bluetooth off: hold DOWN while switching it on. Only one browser can be connected at a time.",
    "help.q2": "It asks for the code every time",
    "help.a2": "The key is saved in this browser's site data. Private windows and clearing site data forget it. Holding UP and DOWN at power-on also clears every key on the robot.",
    "help.q3": "Installing fails",
    "help.a3": "Use a data cable, close other programs using the port (Arduino IDE, serial monitors), unplug and replug. If it still fails, double-press the board's reset button, untick \"Reset the board first\" and try again.",
    "help.dev": "For developers",
    "help.dev.text": "Fork the repository, change the firmware in firmware/robodock, push. GitHub builds it (Actions), and a v* tag makes a release that this site's installer can flash from your fork's address. tools/robodock builds and flashes locally.",

    "common.cancel": "Cancel", "common.ok": "OK", "common.error": "Error",
    "demo.banner": "Demo robot: nothing here reaches a real robot.",
    "lang": "Language",
  },
  kk, ru,
};
export const LANGS = { en: "English", kk: "Қазақша", ru: "Русский" };

let lang = (() => {
  try { const l = localStorage.getItem("robodock.lang"); if (STR[l]) return l; } catch (e) {}
  const nav = (navigator.language || "en").slice(0, 2);
  return STR[nav] ? nav : "en";
})();
document.documentElement.lang = lang;
export function getLang() { return lang; }
export function setLang(l) {
  if (!STR[l]) return;
  lang = l;
  document.documentElement.lang = l;
  try { localStorage.setItem("robodock.lang", l); } catch (e) {}
}
export function t(key, vars) {
  let s = (STR[lang] && STR[lang][key]) ?? STR.en[key] ?? key;
  if (vars) for (const k in vars) s = s.replace("{" + k + "}", vars[k]);
  return s;
}
