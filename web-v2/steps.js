// Path steps: 7 bytes each (docs/protocol.md, Step format) and the CRC-32 the robot checks.
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export const crc32 = b => { let c = 0xFFFFFFFF; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
export function encodeSteps(steps) {
  const b = new Uint8Array(steps.length * 7), dv = new DataView(b.buffer);
  steps.forEach((s, i) => { const o = i * 7; dv.setUint8(o, s.op); dv.setUint8(o + 1, s.flags); dv.setInt16(o + 2, s.a, true); dv.setInt16(o + 4, s.b, true); dv.setInt8(o + 6, s.speed); });
  return b;
}
export function decodeSteps(hex) {
  const b = new Uint8Array(hex.match(/../g)?.map(h => parseInt(h, 16)) || []), dv = new DataView(b.buffer), out = [];
  for (let o = 0; o + 7 <= b.length; o += 7) out.push({ op: dv.getUint8(o), flags: dv.getUint8(o + 1), a: dv.getInt16(o + 2, true), b: dv.getInt16(o + 4, true), speed: dv.getInt8(o + 6) });
  return out;
}
