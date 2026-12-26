// Işık ortamları: hepsi burada hesaplanır, dosya gerekmez. HDR dosyası da açılabilir.
import * as T from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { L3 } from './nodes';
export const ENVS: [string, L3][] = [['studio', ['Studio', 'Stüdyo', 'Studio']], ['soft', ['Soft light', 'Yumuşak ışık', 'Weiches Licht']], ['contrast', ['Contrast studio', 'Kontrast stüdyo', 'Kontraststudio']], ['day', ['Clear day', 'Açık hava', 'Klarer Tag']], ['sunset', ['Sunset', 'Gün batımı', 'Sonnenuntergang']], ['overcast', ['Overcast', 'Bulutlu', 'Bewölkt']], ['night', ['Night city', 'Gece şehir', 'Nachtstadt']]];
type C = [number, number, number];
const mix = (a: C, b: C, t: number): C => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Yön başına ışık kutusu: merkez açıları ve yarı boyları derece. */
const box = (az: number, el: number, w: number, h: number, c: C, soft = 4) => (a: number, e: number): C => { let d = Math.abs(a - az); if (d > 180) d = 360 - d; const k = (1 - ss(w - soft, w + soft, d * Math.cos(e * Math.PI / 180))) * (1 - ss(h - soft, h + soft, Math.abs(e - el))); return [c[0] * k, c[1] * k, c[2] * k]; };
const sun = (az: number, el: number, r: number, c: C) => { const v = dir(az, el); return (a: number, e: number): C => { const d = dir(a, e), k = 1 - ss(r * 0.6, r, Math.acos(Math.min(1, d[0] * v[0] + d[1] * v[1] + d[2] * v[2])) * 180 / Math.PI); return [c[0] * k, c[1] * k, c[2] * k]; }; };
const dir = (a: number, e: number): C => { const x = a * Math.PI / 180, y = e * Math.PI / 180; return [Math.cos(y) * Math.cos(x), Math.sin(y), Math.cos(y) * Math.sin(x)]; };
const SKY: Record<string, { bg: (e: number, a: number) => C; l: ((a: number, e: number) => C)[] }> = {
  studio: { bg: e => mix([0.09, 0.09, 0.095], [0.34, 0.345, 0.355], ss(-60, 80, e)), l: [box(-55, 38, 28, 22, [5.2, 5.1, 4.9]), box(60, 25, 14, 34, [2.8, 3, 3.3]), box(180, 50, 50, 12, [2, 2, 2]), box(0, 85, 60, 10, [1.5, 1.5, 1.5])] },
  soft: { bg: e => mix([0.45, 0.44, 0.43], [1.15, 1.15, 1.17], ss(-40, 60, e)), l: [box(-40, 50, 55, 30, [1.6, 1.55, 1.5], 25)] },
  contrast: { bg: () => [0.015, 0.015, 0.018], l: [box(-80, 20, 7, 55, [22, 22, 23], 2), box(80, 20, 7, 55, [16, 17, 20], 2), box(0, 80, 40, 9, [9, 9, 9], 2)] },
  day: { bg: e => e > 0 ? mix([0.78, 0.86, 0.95], [0.16, 0.34, 0.75], ss(0, 65, e)) : mix([0.33, 0.31, 0.28], [0.2, 0.19, 0.17], ss(0, 40, -e)), l: [sun(-50, 48, 3.2, [260, 240, 205])] },
  sunset: { bg: (e, a) => { const g = Math.cos((a + 40) * Math.PI / 180) * 0.5 + 0.5; return e > 0 ? mix(mix([0.5, 0.35, 0.42], [1.9, 0.85, 0.32], g), [0.13, 0.17, 0.35], ss(0, 50, e)) : [0.12, 0.1, 0.1]; }, l: [sun(-40, 8, 4, [150, 70, 22])] },
  overcast: { bg: e => e > 0 ? mix([0.7, 0.73, 0.77], [1.15, 1.18, 1.22], ss(0, 80, e)) : [0.22, 0.22, 0.21], l: [] },
  night: { bg: e => e > 0 ? mix([0.05, 0.045, 0.07], [0.008, 0.01, 0.025], ss(0, 40, e)) : [0.02, 0.02, 0.025], l: [box(-70, 14, 5, 14, [22, 7, 14], 1), box(-30, 10, 8, 5, [3, 9, 22], 1), box(45, 18, 4, 18, [24, 15, 6], 1), box(100, 9, 14, 3, [3, 16, 16], 1), box(170, 20, 8, 8, [9, 8, 14], 1)] },
};
const cache = new Map<string, T.DataTexture>(); let hdr: { id: string; tex: T.DataTexture } | null = null;
export function envTexture(k: string): T.DataTexture {
  if (hdr && k === hdr.id) return hdr.tex; if (!SKY[k]) k = 'studio'; const c = cache.get(k); if (c) return c; const W = 512, H = 256, d = new Float32Array(W * H * 4), s = SKY[k];
  for (let y = 0; y < H; y++) { const e = (y + 0.5) / H * 180 - 90; for (let x = 0; x < W; x++) { const a = (x + 0.5) / W * 360 - 180, c0 = [...s.bg(e, a)] as C; for (const f of s.l) { const q = f(a, e); c0[0] += q[0]; c0[1] += q[1]; c0[2] += q[2]; } d.set([...c0, 1], (y * W + x) * 4); } }
  return keep(k, d, W, H);
}
function keep(k: string, d: Float32Array, W: number, H: number) { const h = new Uint16Array(d.length); for (let i = 0; i < d.length; i++) h[i] = T.DataUtils.toHalfFloat(Math.min(d[i], 60000)); const t = new T.DataTexture(h, W, H, T.RGBAFormat, T.HalfFloatType); t.mapping = T.EquirectangularReflectionMapping; t.minFilter = t.magFilter = T.LinearFilter; t.wrapS = T.RepeatWrapping; t.colorSpace = T.LinearSRGBColorSpace; t.needsUpdate = true; cache.set(k, t); return t; }
/** Projedeki HDR görselini ortam yapar. */
export function useHdr(id: string, data: Uint8Array) { if (hdr?.id === id) return; const r = new HDRLoader().parse(data.slice().buffer as ArrayBuffer) as unknown as { data: Uint16Array; width: number; height: number }; const row = r.width * 4, f = new Uint16Array(r.data.length); for (let y = 0; y < r.height; y++) f.set(r.data.subarray(y * row, (y + 1) * row), (r.height - 1 - y) * row); const t = new T.DataTexture(f, r.width, r.height, T.RGBAFormat, T.HalfFloatType); t.mapping = T.EquirectangularReflectionMapping; t.minFilter = t.magFilter = T.LinearFilter; t.wrapS = T.RepeatWrapping; t.colorSpace = T.LinearSRGBColorSpace; t.needsUpdate = true; hdr?.tex.dispose(); hdr = { id, tex: t }; }
