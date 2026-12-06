// The MARC LOM 2027 demo robot, step by step. Pictures come from the official
// build guide ("Demo Robot - MA321 + MX120 Build Guide.pdf"): steps/NN.webp is
// the step's picture with its parts box removed, parts/<key>.webp is that part
// as the guide draws it. Kits are from MATRIX's own part lists for the
// MA321 Mission Go set and the MX120 Expansion set.
//
// kit: "MA321" or "MX120" when only that box has the part, "both" when either
// box has it. have: how many of that part each box holds.

export const KITS = {
  MA321: { name: "MA321 Mission Go", short: "MA321" },
  MX120: { name: "MX120 Expansion", short: "MX120" },
};

export const PARTS = {
  c5: { name: "Black connector, 5 mm", code: "11-6050", kit: "both", have: { MA321: 40, MX120: 60 }, small: true },
  c7: { name: "White connector, 7 mm", code: "11-6070", kit: "both", have: { MA321: 20, MX120: 20 }, small: true },
  c12: { name: "Blue connector, 12 mm", code: "11-6120", kit: "MA321", have: { MA321: 20 }, small: true },
  washer: { name: "Clear shoulder washer", code: "11-4403", kit: "MA321", have: { MA321: 20 }, small: true },
  plate921: { name: "Big plate 9×21", code: "04-0921", kit: "MX120", have: { MX120: 3 } },
  gus35: { name: "Flat plate 3×5", code: "04-0305", kit: "both", have: { MA321: 1, MX120: 2 } },
  c13: { name: "C-beam, 13 holes", code: "06-0013", kit: "both", have: { MA321: 2, MX120: 1 } },
  c21: { name: "C-beam, 21 holes", code: "06-0021", kit: "MX120", have: { MX120: 1 } },
  c05: { name: "C-beam, 5 holes", code: "06-0005", kit: "MX120", have: { MX120: 2 } },
  l3: { name: "L-beam, 3 holes", code: "01-0003", kit: "MA321", have: { MA321: 2 } },
  l9: { name: "L-beam, 9 holes", code: "01-0009", kit: "MX120", have: { MX120: 2 } },
  l21: { name: "L-beam, 21 holes", code: "01-0021", kit: "both", have: { MA321: 1, MX120: 2 } },
  flat7: { name: "Flat beam, 7 holes", code: "02-0007", kit: "both", have: { MA321: 1, MX120: 4 } },
  fp35: { name: "Flanged plate 3×5", code: "05-0305", kit: "both", have: { MA321: 1, MX120: 2 } },
  fp37: { name: "Flanged plate 3×7", code: "05-0307", kit: "MA321", have: { MA321: 1 } },
  fp39: { name: "Flanged plate 3×9", code: "05-0309", kit: "MX120", have: { MX120: 4 } },
  j1d: { name: "Blue straight joiner", code: "03-0001", kit: "both", have: { MA321: 1, MX120: 2 } },
  j3d: { name: "Blue 3D corner joiner", code: "03-0003", kit: "MX120", have: { MX120: 2 } },
  tri: { name: "Triangle plate", code: "17-0709", kit: "MX120", have: { MX120: 4 } },
  ctrl: { name: "MATRIX R4 controller", code: "MA-000V1-S", kit: "MA321", have: { MA321: 1 } },
  color: { name: "Line sensor, 10 channels", code: "MS-018V2", kit: "MA321", have: { MA321: 1 } },
  tt: { name: "TT encoder motor", code: "METT-MG001", kit: "MA321", have: { MA321: 2 } },
  ttbr: { name: "Motor bracket (comes with the motor)", code: "METT-MG001", kit: "MA321", have: { MA321: 2 } },
  rim: { name: "Wheel rim", code: "TT-TIRE_B", kit: "MA321", have: { MA321: 2 } },
  tire: { name: "Tyre", code: "TT-TIRE_B", kit: "MA321", have: { MA321: 2 } },
  caster: { name: "Ball caster", code: "13-0010", kit: "both", have: { MA321: 1, MX120: 1 } },
  servo: { name: "Big servo (MG15)", code: "MRC-MG15-180", kit: "both", have: { MA321: 1, MX120: 2 } },
  servobr: { name: "Big servo bracket (comes with the servo)", code: "MRC-MG15-180", kit: "both", have: { MA321: 1, MX120: 2 } },
  horn: { name: "Big servo horn (comes with the servo)", code: "MRC-MG15-180", kit: "both", have: { MA321: 1, MX120: 2 } },
  micro: { name: "Micro servo (MG90S)", code: "MMRC-MG90S", kit: "MA321", have: { MA321: 1 } },
  microbr: { name: "Micro servo bracket (comes with the servo)", code: "MMRC-MG90S", kit: "MA321", have: { MA321: 1 } },
  microhorn: { name: "Micro servo horn (comes with the servo)", code: "MMRC-MG90S", kit: "MA321", have: { MA321: 1 } },
  batt: { name: "Battery box, 2×18650", code: "18650-HD", kit: "MA321", have: { MA321: 1 } },
};

export const CHAPTERS = [
  { title: "Base and controller", from: 1, to: 5, about: "big plate, controller, line sensor" },
  { title: "Side rails", from: 6, to: 10, about: "the beams that hold the frame together" },
  { title: "Motors and wheels", from: 11, to: 15, about: "two TT motors and two wheels" },
  { title: "Caster bridge", from: 16, to: 20, about: "built on the table, then two ball casters" },
  { title: "Arm servo tower", from: 21, to: 25, about: "the big servo stands up on the frame" },
  { title: "Claw", from: 26, to: 34, about: "built on the table, then put on the tower" },
  { title: "Ramp and battery", from: 35, to: 43, about: "sloped ramp at the front, battery under it" },
];

// [title, tip, parts]; parts are [key, how many] in the order the guide draws them.
export const STEPS = [
  null,
  ["Start the base", "Lay the big 9×21 plate flat. Stand a 13-hole C-beam along one long edge and fix it with 2 black connectors.", [["c5", 2], ["c13", 1], ["plate921", 1]]],
  ["Put on the controller", "Set the controller on the plate next to the C-beam. Push 4 white connectors through its corner holes into the plate.", [["c7", 4], ["ctrl", 1]]],
  ["Turn the base over", "The round arrows mean: turn the model over. Fix the small 3×5 plate where the red outline shows, with 2 white connectors.", [["c7", 2], ["gus35", 1]]],
  ["Add the line sensor", "Put a clear washer on each blue connector, push them through the line sensor, then into the small plate. The washers keep the sensor at the right height above the floor.", [["washer", 2], ["c12", 2], ["color", 1]]],
  ["Check the line sensor", "This is how it should look: the line sensor sits flat under the robot, facing the floor. Nothing new to add.", []],
  ["Second C-beam", "Turn the base back over. Join a second 13-hole C-beam to the end of the first one, where the arrows point.", [["c5", 2], ["c13", 1]]],
  ["Small L-beam", "Fix a 3-hole L-beam on the outside of the new C-beam, at the top.", [["c5", 2], ["l3", 1]]],
  ["Second small L-beam", "Fix the other 3-hole L-beam lower down, under the first one.", [["c5", 2], ["l3", 1]]],
  ["Long side rail", "The 21-hole C-beam goes along the side. It hangs on the two small L-beams: 2 connectors in each.", [["c5", 4], ["c21", 1]]],
  ["Motor mount", "A short 5-hole C-beam goes next to the controller. The motor will hang from it in the next step.", [["c5", 3], ["c05", 1]]],
  ["First drive motor", "Fit the bracket on the motor, then fix the bracket to the 5-hole C-beam with 3 black connectors. The shaft points out to the side.", [["c5", 3], ["ttbr", 1], ["tt", 1]]],
  ["First wheel", "Stretch the tyre over the rim, then press the wheel onto the motor shaft until it stops.", [["rim", 1], ["tire", 1]]],
  ["Other motor mount", "Turn the robot around. Fix the second 5-hole C-beam on the other side, the same way as step 10.", [["c5", 3], ["c05", 1]]],
  ["Second drive motor", "Same as step 11, mirrored: bracket on the motor, 3 connectors, shaft facing out.", [["c5", 3], ["ttbr", 1], ["tt", 1]]],
  ["Second wheel", "Tyre on the rim, wheel on the shaft. Both wheels should now spin freely.", [["rim", 1], ["tire", 1]]],
  ["Build the bridge", "Build this on the table, not on the robot. The small yellow picture shows the finished bridge. Join a 3×5 and a 3×9 flanged plate, offset like a step.", [["c5", 2], ["fp35", 1], ["fp39", 1]]],
  ["Finish the bridge", "Add a second 3×9 flanged plate on the other side so the bridge looks like a Z.", [["c5", 2], ["fp39", 1]]],
  ["Fit the bridge", "Put the bridge under the front of the robot and fix it with 4 white connectors through the controller's holes.", [["c7", 4]]],
  ["First ball caster", "Fix a ball caster under one end of the bridge with 2 white connectors, ball facing down.", [["c7", 2], ["caster", 1]]],
  ["Second ball caster", "Same on the other end. Put the robot down: it should stand on two wheels and two casters.", [["c7", 2], ["caster", 1]]],
  ["Arm servo", "Put the big servo in its bracket and the round horn on its shaft. Stand the bracket on the frame where the red outline shows.", [["c5", 2], ["c7", 4], ["servo", 1], ["servobr", 1], ["horn", 1]]],
  ["Tower wall", "Stand a 3×9 flanged plate up beside the servo. It is the tower's second wall.", [["c5", 2], ["fp39", 1]]],
  ["Tower roof", "A 3×5 plate on top joins the servo bracket and the wall, so the tower stays square.", [["c5", 4], ["gus35", 1]]],
  ["Tower brace", "A 3×7 flanged plate goes on at an angle, held by one white connector.", [["c7", 1], ["fp37", 1]]],
  ["Back brace", "Turn the robot around. A 3×9 flanged plate braces the tower from the other side.", [["c7", 2], ["fp39", 1]]],
  ["Claw base", "Build the claw on the table. Micro servo into its bracket, horn on, bracket on a 13-hole C-beam. The yellow picture shows the finished claw.", [["c5", 2], ["micro", 1], ["microbr", 1], ["microhorn", 1], ["c13", 1]]],
  ["Claw arms", "Stand a 21-hole L-beam at each end of the C-beam.", [["c5", 2], ["l21", 2]]],
  ["Claw links", "Two 7-hole flat beams link the servo horn to the arms. Use white connectors here so the links can turn.", [["c7", 4], ["flat7", 2]]],
  ["Right finger, part 1", "Fix a 9-hole L-beam to the top of the right arm.", [["c5", 2], ["l9", 1]]],
  ["Right finger, part 2", "A 3×5 flanged plate on the right arm makes the finger.", [["c5", 2], ["fp35", 1]]],
  ["Left finger, part 1", "Fix the other 9-hole L-beam to the top of the left arm.", [["c5", 2], ["l9", 1]]],
  ["Left finger, part 2", "A 3×5 flanged plate on the left arm. The claw is finished.", [["c5", 2], ["fp35", 1]]],
  ["Put the claw on", "Lift the claw onto the tower and line its holes up with the big servo's horn.", []],
  ["Fix the claw", "4 black connectors hold the claw to the servo horn. Move it by hand gently: the whole claw should swing with the horn.", [["c5", 4]]],
  ["Ramp corner, right", "Fix a blue 3D corner joiner at the front corner.", [["c5", 2], ["j3d", 1]]],
  ["Ramp corner, left", "The second 3D corner joiner on the other front corner.", [["c5", 2], ["j3d", 1]]],
  ["Ramp side", "Build the ramp on the table (yellow picture). Fix a blue straight joiner along a triangle plate's long edge.", [["c5", 2], ["j1d", 1], ["tri", 1]]],
  ["Ramp floor", "The second big 9×21 plate goes on the straight joiner. This is the ramp the cubes slide up.", [["c5", 2], ["plate921", 1]]],
  ["Other joiner", "Fix the second straight joiner along the plate's other edge.", [["c5", 2], ["j1d", 1]]],
  ["Other ramp side", "The second triangle plate goes on that joiner. The ramp is finished.", [["c5", 2], ["tri", 1]]],
  ["Battery box", "Put the battery box under the ramp, in the space the red outline shows.", [["batt", 1]]],
  ["Fit the ramp", "Fix the ramp to the two corner joiners with 4 black connectors, as the arrows show.", [["c5", 4]]],
  ["Finished!", "Plug in the cables: the motors into the M ports and the servos into the RC ports. Then go to Robot › Guided setup so the app learns which port is which.", []],
];

export const LAST = STEPS.length - 1;
export const chapterOf = n => CHAPTERS.findIndex(c => n >= c.from && n <= c.to);
export const pic = n => new URL(`./steps/${String(n).padStart(2, "0")}.webp`, import.meta.url).href;
export const partPic = k => new URL(`./parts/${k}.webp`, import.meta.url).href;

// pieces a range of steps needs from each box. Small parts (connectors) are
// counted apart, since both boxes have plenty.
export function tally(from = 1, to = LAST) {
  const t = { MA321: 0, MX120: 0, both: 0, small: 0 };
  for (let n = from; n <= to; n++) for (const [k, q] of STEPS[n][2]) PARTS[k].small ? t.small += q : t[PARTS[k].kit] += q;
  return t;
}
// every part the whole robot needs, with how many
export function bom() {
  const m = new Map();
  for (let n = 1; n <= LAST; n++) for (const [k, q] of STEPS[n][2]) m.set(k, (m.get(k) || 0) + q);
  return [...m].map(([k, q]) => ({ key: k, q, ...PARTS[k] }));
}
