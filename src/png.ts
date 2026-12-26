// PNG yazıcı (8 ve 16 bit). Satırlar alttan üste gelir, dosyada üstten alta yazılır.
import { zlibSync } from 'fflate';
const tab = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = tab[(c ^ b[i]) & 255] ^ c >>> 8; return (c ^ 0xffffffff) >>> 0; };
/** ch: 1 gri, 3 RGB, 4 RGBA; data: satır başına w*ch*(bit/8) bayt, büyük uçlu */
export function png(w: number, h: number, ch: 1 | 3 | 4, bit: 8 | 16, data: Uint8Array): Uint8Array {
  const row = w * ch * bit / 8, raw = new Uint8Array((row + 1) * h); for (let y = 0; y < h; y++) { raw[y * (row + 1)] = 0; raw.set(data.subarray((h - 1 - y) * row, (h - y) * row), y * (row + 1) + 1); }
  const z = zlibSync(raw, { level: 4 }), out = new Uint8Array(8 + 25 + 12 + z.length + 12), v = new DataView(out.buffer); out.set([137, 80, 78, 71, 13, 10, 26, 10]); let o = 8;
  const chunk = (t: string, b: Uint8Array) => { v.setUint32(o, b.length); for (let i = 0; i < 4; i++) out[o + 4 + i] = t.charCodeAt(i); out.set(b, o + 8); v.setUint32(o + 8 + b.length, crc(out.subarray(o + 4, o + 8 + b.length))); o += 12 + b.length; };
  const ih = new Uint8Array(13), iv = new DataView(ih.buffer); iv.setUint32(0, w); iv.setUint32(4, h); ih[8] = bit; ih[9] = ch === 1 ? 0 : ch === 3 ? 2 : 6; chunk('IHDR', ih); chunk('IDAT', z); chunk('IEND', new Uint8Array(0)); return out;
}
