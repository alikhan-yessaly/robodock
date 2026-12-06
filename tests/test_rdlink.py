"""Tests for tools/rdlink.py, including a cross check against the C++ header.

Run: tests/run.sh  (or: python3 -m unittest discover -s tests)
The cross check needs the C++ test built at build/link_test (run.sh does it).
"""
import os
import random
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import rdlink as L  # noqa: E402


class LinkTest(unittest.TestCase):
    def test_crc(self):
        self.assertEqual(L.crc16(b"123456789"), 0x29B1)

    def test_cobs_round_trip(self):
        rng = random.Random(1)
        for n in (0, 1, 253, 254, 255, 300):
            for _ in range(30):
                data = bytes(0 if rng.random() < 0.25 else rng.randrange(1, 256) for _ in range(n))
                enc = L.cobs_encode(data)
                self.assertNotIn(0, enc)
                self.assertEqual(L.cobs_decode(enc), data)

    def test_frames_and_resync(self):
        cmd = L.pack_cmd(L.D_POWER, 50, -50)
        f = L.encode_frame(L.T_CMD, 9, cmd)
        d = L.Decoder()
        got = d.feed(b"\x12\x34\x00" + f[:5] + f[6:] + f)
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0].type, L.T_CMD)
        self.assertEqual(L.unpack_cmd(got[0].payload)["drive_r"], -50)
        self.assertGreaterEqual(d.errors, 2)

    def test_cross_check_with_cpp(self):
        exe = os.path.join(ROOT, "build", "link_test")
        if not os.path.exists(exe):
            self.skipTest("build/link_test not built (run tests/run.sh)")
        lines = subprocess.run([exe, "--vectors"], capture_output=True, text=True, check=True).stdout.split()
        frames = [L.Decoder().feed(bytes.fromhex(x)) for x in lines]
        self.assertTrue(all(len(f) == 1 for f in frames))
        st, cm, he = frames[0][0], frames[1][0], frames[2][0]
        s = L.unpack_state(st.payload)
        self.assertEqual((st.type, st.seq), (L.T_STATE, 17))
        self.assertEqual(s["t_us"], 0x01020304)
        self.assertEqual(s["enc_deg"], [-7200, -3600, 0, 3600])
        self.assertEqual(s["yaw"], 45.0)
        self.assertEqual(s["batt_v"], 8.123)
        self.assertEqual(s["line"], [255 - i for i in range(10)])
        self.assertEqual(s["pad"], {"lx": 128, "ly": 0, "rx": 255, "ry": 127, "buttons": 0x0402})
        self.assertIsNone(s["dist_mm"])
        self.assertEqual(s["color"], [10, -20, 300, 0])
        self.assertEqual(s["color_id"], -1)
        self.assertEqual(s["servo_deg"], [90, 0, 0, 180])
        self.assertEqual((s["guards_fired"], s["loop_us"], s["rx_errors"]), (0x81, 4321, 2))
        self.assertEqual(L.fault_names(s["faults"]), ["i2c"])
        self.assertEqual((s["drive_task"], s["drive_task_seq"]), (L.TS_RUNNING, 77))
        c = L.unpack_cmd(cm.payload)
        self.assertEqual((cm.type, cm.seq), (L.T_CMD, 255))
        self.assertEqual(c, {"drive_mode": L.D_SYNC, "drive_l": -100, "drive_r": 100, "motor_mask": 0x0C,
                             "power": [0, 0, 42, -42], "servo_mask": 0x05, "servo_deg": [10, 0, 170, 0],
                             "servo_rate": [45, 0, 0, 0], "guards_armed": 0x02, "flags": L.CMD_CLEAR_GUARDS})
        # and Python encodes the CMD to the very same bytes
        self.assertEqual(L.encode_frame(L.T_CMD, 255, L.pack_cmd(**{k: (tuple(v) if isinstance(v, list) else v)
                                                                    for k, v in c.items()})),
                         bytes.fromhex(lines[1]))
        h = L.unpack_hello(he.payload)
        self.assertEqual(h, {"link_version": 1, "reset_cause": 1, "cycle_ms": 10, "fw": "io 0.0.1-alpha"})


if __name__ == "__main__":
    unittest.main()
