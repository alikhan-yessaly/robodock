"""SAM-BA client for the UNO R4 WiFi's RA4M1 bootloader (Arduino Bootloader
"SAM-BA extended" 2.0, arduino-renesas-bootloader src/bossa.c), talking over
a byte pipe: the brain's /bridge on USB, or anything with read/write.

The bootloader speaks a tiny subset, one command at a time, each ending in '#':
  N#                     -> "\\n\\r"                 (hello)
  V#                     -> "Arduino Bootloader ...\\n\\r"
  S<addr>,<len>#<bytes>  -> nothing; bytes land in its RAM buffer at <addr>
  Y<off>,0#              -> "Y\\n\\r"                 copy source = buffer offset
  Y<addr>,<len>#         -> "Y\\n\\r"                 erase (at 2 KB-aligned addr) + write flash
  Z<addr>,<len>#         -> "Z<crc16>#\\n\\r"          CRC-16/XMODEM of flash (listed, but
                                                  the bootloaders on our boards never answer it)
  K#                     -> resets into the sketch
Addresses are relative to the sketch start (16 KB in). Bytes sent right after
S..# can be taken as more command bytes until the bootloader's loop sees the
'#', so the data goes a moment later (what tripped bossac through the bridge).
The data itself goes in small paced pieces: the brain's USB side buffers only
a few KB and drains at the bootloader's 230400 baud.
"""
import time

PAGE = 4096


def crc16(data, crc=0):
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


class SamBa:
    def __init__(self, port, gap=0.01, log=print, piece=128, baud=230400):
        """port: .write(bytes) and .read(timeout) -> bytes (may be empty)."""
        self.p, self.gap, self.log = port, gap, log
        self.piece, self.byte_s = piece, (10 / baud if gap else 0)

    def _until(self, end, timeout):
        got, t = b"", time.time() + timeout
        while time.time() < t:
            got += self.p.read(0.02)
            if end in got:
                return got
        raise TimeoutError(f"bootloader did not answer (got {got[-60:]!r})")

    def cmd(self, s, end=b"\n\r", timeout=2.0):
        self.p.write(s.encode())
        return self._until(end, timeout)

    def hello(self):
        self.p.write(b"#")                 # ends any half command left in its buffer
        time.sleep(self.gap)
        self.p.read(0.05)
        self.cmd("N#")
        return self.cmd("V#").decode(errors="replace").strip()

    def write_page(self, addr, page):
        assert len(page) == PAGE and addr % PAGE == 0
        self.p.write(f"S{0:08X},{PAGE:08X}#".encode())
        time.sleep(self.gap)
        for i in range(0, PAGE, self.piece):
            self.p.write(page[i:i + self.piece])
            time.sleep(self.piece * self.byte_s)
        self.cmd(f"Y{0:08X},0#", b"Y\n\r")
        self.cmd(f"Y{addr:08X},{PAGE:08X}#", b"Y\n\r", timeout=3.0)

    def crc(self, addr, n):
        r = self.cmd(f"Z{addr:08X},{n:08X}#", b"#\n\r")
        i = r.rindex(b"Z")
        return int(r[i + 1:i + 9], 16)

    def flash(self, image, progress=None, verify=False):
        pages = [image[i:i + PAGE].ljust(PAGE, b"\xff") for i in range(0, len(image), PAGE)]
        for k, pg in enumerate(pages):
            self.write_page(k * PAGE, pg)
            if verify and self.crc(k * PAGE, PAGE) != crc16(pg):
                raise IOError(f"verify failed at 0x{k * PAGE:x}")
            if progress:
                progress(k + 1, len(pages))

    def run(self):
        self.p.write(b"K#")
