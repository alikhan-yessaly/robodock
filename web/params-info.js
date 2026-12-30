// How the site shows each robot setting: unit, kind of control, and which
// group it sits in. Servos and their positions are not settings (servos.js). Names and hints are in
// i18n (prm.<key>, prm.<key>.h). A setting a fork adds and this file doesn't
// know still shows, under "Other", with its raw key.
export const PARAM_INFO = {
  drive_speed: { unit: "%" }, turn_speed: { unit: "%" }, tele_drive: { unit: "%" }, tele_turn: { unit: "%" }, tele_ramp: { unit: "s" }, near_mm: { unit: "mm" },
  line_thr: { unit: "%" }, batt_warn: { unit: "V" }, stop_mm: { unit: "mm" }, soft_mm: { unit: "mm" },
  turn_tol: { unit: "°" }, turn_ms: { unit: "ms" }, vref: { unit: "V" }, min_pow: { unit: "%" }, min_pow_turn: { unit: "%" },
  arc_k: { unit: "%" }, flow_ramp: { unit: "%" }, flow_kp: {}, arc_kp: {},
  cal_wheel: { unit: "mm" }, cal_track: { unit: "mm" },
  cal_imu: { kind: "sign" }, cal_enc_l: { kind: "sign" }, cal_enc_r: { kind: "sign" },
  cal_mot_l: { kind: "rev" }, cal_mot_r: { kind: "rev" },
};
export const GROUPS = {
  tuning: [
    { id: "drive", keys: ["drive_speed", "turn_speed"] },
    { id: "sense", keys: ["line_thr", "near_mm"] },
    { id: "batt", keys: ["batt_warn", "vref"] },
    { id: "turns", keys: ["turn_tol", "turn_ms", "min_pow_turn", "min_pow"], advanced: true },
    { id: "motion", keys: ["arc_k", "flow_ramp", "flow_kp", "arc_kp", "stop_mm", "soft_mm"], advanced: true },
    { id: "pid", keys: ["pid_move_p", "pid_move_i", "pid_move_d", "pid_turn_p", "pid_turn_i", "pid_turn_d", "pid_sync_p", "pid_sync_i", "pid_sync_d"], advanced: true },
  ],
  ports: ["port_mot_l", "port_mot_r", "port_mj5", "port_line", "port_color", "port_dist"],
  sensors: ["has_line", "has_color", "has_dist"],
  controller: ["stick_fwd", "stick_turn", "tele_drive", "tele_turn", "tele_ramp"],   // Controller panel, not Tuning
  dirs: ["cal_mot_l", "cal_mot_r", "cal_enc_l", "cal_enc_r", "cal_imu"],
  size: ["cal_wheel", "cal_track"],
};
