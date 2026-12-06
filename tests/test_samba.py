"""samba.py against a model of the RA4M1 bootloader (src/bossa.c), race included."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import samba  # noqa: E402


class FakeLoader:
    """Bytes arrive by 'interrupt' (write); commands run in the loop (between writes / on read)."""
    def __init__(self):
        self.cmd, self.out = bytearray(), bytearray()
        self.flash = bytearray(b"\xff" * 65536)
        self.buf = bytearray(8192)
        self.rx = None        # [index, remaining] while receiving S data
        self.copy = 0
        self.reset = False

    def isr(self, data):
        for b in data:
            if self.rx:
                self.buf[self.rx[0]] = b; self.rx[0] += 1; self.rx[1] -= 1
                if self.rx[1] == 0: self.rx = None
            elif len(self.cmd) < 64:
                self.cmd.append(b)

    def task(self):
        if not self.cmd or self.cmd[-1:] != b"#" or self.rx: return
        c = bytes(self.cmd); self.cmd.clear()
        a1 = int(c[1:9] or b"0", 16) if len(c) > 9 else 0
        a2 = int(c[10:18], 16) if len(c) > 18 else 0
        k = c[:1]
        if k == b"N": self.out += b"\n\r"
        elif k == b"V": self.out += b"Arduino Bootloader (SAM-BA extended) 2.0 [Arduino:IKXYZ]\n\r"
        elif k == b"S": self.rx = [a1, a2]
        elif k == b"Y":
            if a2:
                if a1 % 2048 == 0: self.flash[a1:a1 + 4096] = b"\xff" * 4096
                self.flash[a1:a1 + a2] = self.buf[self.copy:self.copy + a2]
            else: self.copy = a1
            self.out += b"Y\n\r"
        elif k == b"Z": self.out += b"Z%08X#\n\r" % samba.crc16(self.flash[a1:a1 + a2])
        elif k == b"K": self.reset = True

    def write(self, data):
        self.task(); self.isr(data)

    def read(self, timeout=0):
        self.task(); o = bytes(self.out); self.out.clear(); return o


class SamBaTest(unittest.TestCase):
    def test_crc16_xmodem(self):
        self.assertEqual(samba.crc16(b"123456789"), 0x31C3)

    def test_flash_and_verify(self):
        f = FakeLoader()
        img = bytes((i * 7 + 3) & 255 for i in range(10000))
        s = samba.SamBa(f, gap=0, log=lambda *a: None)
        self.assertIn("SAM-BA extended", s.hello())
        s.flash(img, verify=True)
        s.run()
        f.read()
        self.assertEqual(bytes(f.flash[:len(img)]), img)
        self.assertEqual(bytes(f.flash[len(img):12288]), b"\xff" * (12288 - len(img)))
        self.assertTrue(f.reset)

    def test_glued_s_command_is_the_race(self):
        f = FakeLoader()
        f.isr(b"S00000000,00000004#ABCD")   # data glued to the command, no loop pass between
        f.task()
        self.assertNotEqual(bytes(f.buf[:4]), b"ABCD")   # the data went into the command buffer


if __name__ == "__main__":
    unittest.main()
