"""Python twin of firmware/shared/RobodockLink/src/RobodockLink.h.

Frames, COBS, CRC-16 and the payload structs, for tools/robodock2 and the host
tests. Keep the formats here in step with the header: tests/test_rdlink.py
decodes frames the C++ test prints and fails when the two disagree.
"""
import struct

VERSION = 1
MAX_PAYLOAD = 120
HEADER = 3
BAUD = 1_000_000
CYCLE_MS = 10
WATCHDOG_MS = 100

T_HELLO, T_STATE, T_CMD, T_REQ, T_RSP, T_EVT, T_LOG = range(1, 8)
TYPE_NAMES = {T_HELLO: "HELLO", T_STATE: "STATE", T_CMD: "CMD", T_REQ: "REQ",
              T_RSP: "RSP", T_EVT: "EVT", T_LOG: "LOG"}

# Faults, buttons, present bits
F_STM32_TIMEOUT, F_WATCHDOG, F_I2C, F_OVERRUN, F_RX_ERROR, F_STM32_INIT = (1 << i for i in range(6))
FAULT_NAMES = ["stm32_timeout", "watchdog", "i2c", "overrun", "rx_error", "stm32_init"]
B_UP, B_DOWN = 1, 2
P_LINE, P_PAD, P_COLOR, P_DIST, P_OLED = (1 << i for i in range(5))

# Drive modes and CMD flags
D_KEEP, D_COAST, D_BRAKE, D_POWER, D_SYNC = range(5)
CMD_CLEAR_FAULTS, CMD_CLEAR_GUARDS = 1, 2

# REQ ops and RSP status
(OP_PING, OP_DRIVE_SETUP, OP_MOTOR_DIR, OP_ENC_RESET, OP_IMU_ZERO, OP_PID, OP_PORTS,
 OP_GUARD_SET, OP_OLED, OP_BUZZ, OP_LED, OP_SERVO_RANGE, OP_STM32_RAW, OP_DRIVE_TASK, OP_DRIVE_RESET, OP_LINE_CAL) = range(1, 17)
S_OK, S_BAD_ARGS, S_FAILED, S_UNKNOWN_OP, S_BUSY = range(5)
E_GUARD, E_WATCHDOG, E_FAULT, E_BUTTON = range(1, 5)
TS_IDLE, TS_RUNNING, TS_DONE, TS_CANCELLED, TS_FAILED = range(5)
K_GYRO_DEGS, K_GYRO_TIME, K_TURN_GYRO, K_DEGS, K_SYNC_DEGS = range(1, 6)

# --- structs (little-endian, packed) -------------------------------------------
HELLO = struct.Struct("<BBH24s")
STATE = struct.Struct("<IBBBB4ihhH10sBBBBHH4hb4sBHHBBB")
CMD = struct.Struct("<Bbb B4b B4s4s BB")
DRIVE_SETUP = struct.Struct("<BBBBHH")
PID_SET = struct.Struct("<Bfff")
PORTS = struct.Struct("<BBBBBB")
GUARD = struct.Struct("<BBBBHB")
EVT = struct.Struct("<BBBI")
DRIVE_TASK = struct.Struct("<BhhHBBB")

assert STATE.size == 69 and CMD.size == 19 and HELLO.size == 28, "struct sizes drifted from RobodockLink.h"


def crc16(data, crc=0xFFFF):
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def cobs_encode(data):
    out = bytearray([0])
    code_at, code = 0, 1
    for b in data:
        if b == 0:
            out[code_at] = code
            code_at, code = len(out), 1
            out.append(0)
        else:
            out.append(b)
            code += 1
            if code == 0xFF:
                out[code_at] = code
                code_at, code = len(out), 1
                out.append(0)
    out[code_at] = code
    return bytes(out)


def cobs_decode(data):
    out, r, n = bytearray(), 0, len(data)
    while r < n:
        code = data[r]
        r += 1
        if code == 0:
            raise ValueError("zero in COBS data")
        for _ in range(code - 1):
            if r >= n or data[r] == 0:
                raise ValueError("COBS block runs past the end")
            out.append(data[r])
            r += 1
        if code != 0xFF and r < n:
            out.append(0)
    return bytes(out)


def encode_frame(ftype, seq, payload=b""):
    if len(payload) > MAX_PAYLOAD:
        raise ValueError("payload too big")
    raw = bytes([VERSION, ftype, seq & 0xFF]) + bytes(payload)
    c = crc16(raw)
    return cobs_encode(raw + bytes([c & 0xFF, c >> 8])) + b"\x00"


class Frame:
    __slots__ = ("type", "seq", "payload")

    def __init__(self, ftype, seq, payload):
        self.type, self.seq, self.payload = ftype, seq, payload

    def __repr__(self):
        return f"Frame({TYPE_NAMES.get(self.type, self.type)}, seq={self.seq}, {len(self.payload)} bytes)"


class Decoder:
    """Feed bytes in; get whole, checked frames out."""

    def __init__(self):
        self.buf = bytearray()
        self.frames = self.errors = self.version_errors = 0

    def feed(self, data):
        out = []
        for b in data:
            if b != 0:
                if len(self.buf) < 4 * MAX_PAYLOAD:
                    self.buf.append(b)
                else:
                    self.buf = bytearray(b"\xff" * (8 * MAX_PAYLOAD))  # poisoned: dropped at the delimiter
                continue
            got, self.buf = bytes(self.buf), bytearray()
            if not got:
                continue
            try:
                raw = cobs_decode(got)
            except ValueError:
                self.errors += 1
                continue
            if len(raw) < HEADER + 2 or len(raw) > HEADER + MAX_PAYLOAD + 2:
                self.errors += 1
                continue
            c = crc16(raw[:-2])
            if raw[-2] != c & 0xFF or raw[-1] != c >> 8:
                self.errors += 1
                continue
            if raw[0] != VERSION:
                self.version_errors += 1
                self.errors += 1
                continue
            self.frames += 1
            out.append(Frame(raw[1], raw[2], raw[HEADER:-2]))
        return out


# --- payload helpers ---------------------------------------------------------------
def unpack_state(p):
    v = STATE.unpack(p)
    return {
        "t_us": v[0], "cmd_seq": v[1], "faults": v[2], "present": v[3], "buttons": v[4],
        "enc_deg": list(v[5:9]), "yaw": v[9] / 100, "gyro_z": v[10] / 100, "batt_v": v[11] / 1000,
        "line": list(v[12]), "pad": {"lx": v[13], "ly": v[14], "rx": v[15], "ry": v[16], "buttons": v[17]},
        "dist_mm": None if v[18] == 0xFFFF else v[18], "color": list(v[19:23]), "color_id": v[23],
        "servo_deg": list(v[24]), "guards_fired": v[25], "loop_us": v[26], "rx_errors": v[27],
        "drive_task": v[28], "drive_task_seq": v[29], "line_junction": v[30],
    }


def unpack_hello(p):
    ver, cause, cycle, fw = HELLO.unpack(p)
    return {"link_version": ver, "reset_cause": cause, "cycle_ms": cycle,
            "fw": fw.rstrip(b"\x00").decode("ascii", "replace")}


def pack_cmd(drive_mode=D_KEEP, drive_l=0, drive_r=0, motor_mask=0, power=(0, 0, 0, 0),
             servo_mask=0, servo_deg=(0, 0, 0, 0), servo_rate=(0, 0, 0, 0), guards_armed=0, flags=0):
    return CMD.pack(drive_mode, drive_l, drive_r, motor_mask, *power, servo_mask,
                    bytes(servo_deg), bytes(servo_rate), guards_armed, flags)


def unpack_cmd(p):
    v = CMD.unpack(p)
    return {"drive_mode": v[0], "drive_l": v[1], "drive_r": v[2], "motor_mask": v[3],
            "power": list(v[4:8]), "servo_mask": v[8], "servo_deg": list(v[9]),
            "servo_rate": list(v[10]), "guards_armed": v[11], "flags": v[12]}


def fault_names(bits):
    return [n for i, n in enumerate(FAULT_NAMES) if bits & (1 << i)]
