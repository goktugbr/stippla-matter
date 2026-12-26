// Kil gibi birleşen şekiller: uzaklık alanı + yüzey ağı (surface nets). Hem işçide hem testte çalışır.
import type { Shape } from './types';
export interface Tri { pos: Float32Array; nor: Float32Array; idx: Uint32Array }
type Fn = (x: number, y: number, z: number) => number;
const D = Math.PI / 180;
interface Prep { op: Shape['op']; k: number; d: Fn; near: (cx: number, cy: number, cz: number, r: number) => Fn; box: number[] }
/** Dönüş: XYZ sıralı derece. Dünya → yerel matris (satırlar). */
export function rotM(r: number[]): number[] { const a = r[0] * D, b = r[1] * D, c = r[2] * D, A = Math.cos(a), B = Math.sin(a), C = Math.cos(b), S = Math.sin(b), E = Math.cos(c), F = Math.sin(c); return [C * E, -C * F, S, A * F + B * E * S, A * E - B * F * S, -B * C, B * F - A * E * S, B * E + A * F * S, A * C]; }
function local(s: Shape): Fn {
  const [a, b, c] = s.size.map(v => Math.max(v, 1e-3)), m = Math.min(a, b, c), rr = Math.min(1, Math.max(0, s.round)) * m, xz = Math.min(a, c), H = Math.hypot;
  if (s.k === 'sphere') return (x, y, z) => { const k0 = H(x / a, y / b, z / c), k1 = H(x / a / a, y / b / b, z / c / c); return k1 < 1e-9 ? -m : k0 * (k0 - 1) / k1; };
  if (s.k === 'box') return (x, y, z) => { const p = Math.abs(x) - a + rr, q = Math.abs(y) - b + rr, w = Math.abs(z) - c + rr; return H(Math.max(p, 0), Math.max(q, 0), Math.max(w, 0)) + Math.min(Math.max(p, q, w), 0) - rr; };
  if (s.k === 'cylinder') return (x, y, z) => { const p = (H(x / a, z / c) - 1) * xz + rr, q = Math.abs(y) - b + rr; return H(Math.max(p, 0), Math.max(q, 0)) + Math.min(Math.max(p, q), 0) - rr; };
  if (s.k === 'cone') { const cs = 2 * b / H(2 * b, xz); return (x, y, z) => Math.max((H(x / a, z / c) - (b - y) / (2 * b)) * xz * cs, -y - b); }
  if (s.k === 'capsule') { const h = Math.max(0, b - xz); return (x, y, z) => { const q = Math.max(0, Math.abs(y) - h); return (H(x / a, z / c) ** 2 + (q / xz) ** 2) ** 0.5 * xz - xz; }; }
  if (s.k === 'torus') { const t = Math.min(b, xz * 0.98); return (x, y, z) => H((H(x / a, z / c) - 1) * xz + t, y) - t; }
  return () => 9;
}
/** Kil darbesi: x,y,z,r dizisi; yarıçapı değişen boru. */
function clay(p: number[], segs: Uint32Array): Fn { return (x, y, z) => { let d = 9; for (let n = 0; n < segs.length; n++) { const i = segs[n], X = p[i], Y = p[i + 1], Z = p[i + 2]; let t = 0, bx = 0, by = 0, bz = 0; if (i + 4 < p.length) { bx = p[i + 4] - X; by = p[i + 5] - Y; bz = p[i + 6] - Z; const l = bx * bx + by * by + bz * bz; t = l > 1e-12 ? Math.min(1, Math.max(0, ((x - X) * bx + (y - Y) * by + (z - Z) * bz) / l)) : 0; } const ux = x - X - bx * t, uy = y - Y - by * t, uz = z - Z - bz * t, q = Math.sqrt(ux * ux + uy * uy + uz * uz) - (p[i + 3] + (i + 4 < p.length ? (p[i + 7] - p[i + 3]) * t : 0)); if (q < d) d = q; } return d; }; }
function prep(s: Shape): Prep {
  const M = rotM(s.rot), [px, py, pz] = s.pos, k = Math.max(0, s.blend), mir = s.mirror;
  const wrap = (f: Fn): Fn => { const g: Fn = (x, y, z) => { x -= px; y -= py; z -= pz; return f(M[0] * x + M[3] * y + M[6] * z, M[1] * x + M[4] * y + M[7] * z, M[2] * x + M[5] * y + M[8] * z); }; return mir ? (x, y, z) => Math.min(g(x, y, z), g(-x, y, z)) : g; };
  let R = Math.hypot(...s.size) * 1.02; if (s.k === 'torus') R = Math.hypot(Math.max(s.size[0], s.size[2]), s.size[1]);
  if (s.k === 'clay') { const p = s.pts ?? [], sc = s.size[0]; let q = p; if (sc !== 1) q = p.map(v => v * sc); const n = q.length / 4, all = new Uint32Array(n); R = 0; for (let i = 0; i < n; i++) { all[i] = i * 4; R = Math.max(R, Math.hypot(q[i * 4], q[i * 4 + 1], q[i * 4 + 2]) + q[i * 4 + 3]); } const full = wrap(clay(q, all));
    return { op: s.op, k, d: full, box: bounds(px, py, pz, R, mir), near: (cx, cy, cz, r) => { const keep = (mx: number) => { const X = mx - px, Y = cy - py, Z = cz - pz, a = M[0] * X + M[3] * Y + M[6] * Z, b = M[1] * X + M[4] * Y + M[7] * Z, c = M[2] * X + M[5] * Y + M[8] * Z, l: number[] = [], d = new Float64Array(n); let best = 9; for (let i = 0; i < n; i++) { d[i] = clay(q, all.subarray(i, i + 1))(a, b, c); if (d[i] < best) best = d[i]; } for (let i = 0; i < n; i++) if (d[i] < best + 2 * r + k) l.push(i * 4); return l; }; const a = keep(cx), l = mir ? [...new Set([...a, ...keep(-cx)])] : a; return wrap(clay(q, Uint32Array.from(l))); } }; }
  const d = wrap(local(s)); return { op: s.op, k, d, near: () => d, box: bounds(px, py, pz, R, mir) };
}
const bounds = (x: number, y: number, z: number, r: number, m: boolean) => m ? [-Math.abs(x) - r, y - r, z - r, Math.abs(x) + r, y + r, z + r] : [x - r, y - r, z - r, x + r, y + r, z + r];
const smin = (a: number, b: number, k: number) => { if (k < 1e-5) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const join = (op: Shape['op'], a: number, b: number, k: number) => op === 'add' ? smin(a, b, k) : op === 'sub' ? -smin(-a, b, k) : -smin(-a, -b, k);
export function field(shapes: Shape[]): Fn { const l = shapes.filter(s => s.visible).map(prep); return (x, y, z) => { let v = 9; for (const s of l) v = join(s.op, v, s.d(x, y, z), s.k); return v; }; }
/** res: en uzun kenardaki hücre sayısı. */
export function mesh(shapes: Shape[], res: number): Tri {
  const L = shapes.filter(s => s.visible).map(prep), adds = L.filter(s => s.op === 'add'), none = { pos: new Float32Array(0), nor: new Float32Array(0), idx: new Uint32Array(0) }; if (!adds.length) return none;
  const lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9]; for (const s of adds) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], s.box[i] - s.k * 0.3); hi[i] = Math.max(hi[i], s.box[i + 3] + s.k * 0.3); }
  const h = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / res, B = 8, bn = [0, 1, 2].map(i => Math.ceil((hi[i] - lo[i] + 4 * h) / h / B)), N = bn.map(b => b * B + 1), [nx, ny, nz] = N, o = lo.map(v => v - 2 * h), F = new Float32Array(nx * ny * nz).fill(1), rad = B * h * 0.8661, act = new Uint8Array(bn[0] * bn[1] * bn[2]);
  for (let bz = 0; bz < bn[2]; bz++) for (let by = 0; by < bn[1]; by++) for (let bx = 0; bx < bn[0]; bx++) {
    const cx = o[0] + (bx + 0.5) * B * h, cy = o[1] + (by + 0.5) * B * h, cz = o[2] + (bz + 0.5) * B * h, use: { op: Shape['op']; k: number; d: Fn }[] = []; let v = 9, solid = false, sure = false;
    for (const s of L) { const d = s.d(cx, cy, cz); v = join(s.op, v, d, s.k); const far = d - rad * 1.15 > s.k; if (s.op !== 'int' && far) continue; if (s.op === 'int' && d + rad * 1.15 < -s.k) continue; use.push({ op: s.op, k: s.k, d: s.near(cx, cy, cz, rad) }); }
    solid = v < 0; sure = Math.abs(v) > rad * 1.35 + 0.02; const c = sure ? (solid ? -1 : 1) : 0, x1 = (bx + 1) * B, y1 = (by + 1) * B, z1 = (bz + 1) * B; if (!sure) act[(bz * bn[1] + by) * bn[0] + bx] = 1;
    for (let z = bz * B; z < z1 + +(bz === bn[2] - 1); z++) for (let y = by * B; y < y1 + +(by === bn[1] - 1); y++) { let i = (z * ny + y) * nx + bx * B; for (let x = bx * B; x < x1 + +(bx === bn[0] - 1); x++, i++) { if (c) { F[i] = c; continue; } const X = o[0] + x * h, Y = o[1] + y * h, Z = o[2] + z * h; let q = 9; for (const s of use) q = join(s.op, q, s.d(X, Y, Z), s.k); F[i] = q; } }
  }
  const pos: number[] = [], nor: number[] = [], idx: number[] = [], id = new Int32Array(nx * ny * nz).fill(-1), sx = 1, sy = nx, sz = nx * ny, E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]], off = [0, sx, sy, sx + sy, sz, sz + sx, sz + sy, sz + sy + sx], c = new Float64Array(8), at = (x: number, y: number, z: number) => F[(Math.min(nz - 1, Math.max(0, z)) * ny + Math.min(ny - 1, Math.max(0, y))) * nx + Math.min(nx - 1, Math.max(0, x))];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const i = (z * ny + y) * nx + x; let m = 0; for (let j = 0; j < 8; j++) { c[j] = F[i + off[j]]; if (c[j] < 0) m |= 1 << j; } if (m === 0 || m === 255) continue; let X = 0, Y = 0, Z = 0, n = 0;
    for (const [a, b] of E) { if ((c[a] < 0) === (c[b] < 0)) continue; const t = c[a] / (c[a] - c[b]); X += (a & 1) + ((b & 1) - (a & 1)) * t; Y += (a >> 1 & 1) + ((b >> 1 & 1) - (a >> 1 & 1)) * t; Z += (a >> 2) + ((b >> 2) - (a >> 2)) * t; n++; } X /= n; Y /= n; Z /= n;
    id[i] = pos.length / 3; pos.push(o[0] + (x + X) * h, o[1] + (y + Y) * h, o[2] + (z + Z) * h);
    let gx = 0, gy = 0, gz = 0; for (let j = 0; j < 8; j++) { const dx = j & 1, dy = j >> 1 & 1, dz = j >> 2, w = (dx ? X : 1 - X) * (dy ? Y : 1 - Y) * (dz ? Z : 1 - Z); gx += w * (at(x + dx + 1, y + dy, z + dz) - at(x + dx - 1, y + dy, z + dz)); gy += w * (at(x + dx, y + dy + 1, z + dz) - at(x + dx, y + dy - 1, z + dz)); gz += w * (at(x + dx, y + dy, z + dz + 1) - at(x + dx, y + dy, z + dz - 1)); } const l = Math.hypot(gx, gy, gz) || 1; nor.push(gx / l, gy / l, gz / l);
  }
  const face = (a: number, b: number, c2: number, d: number, flip: boolean) => { if (a < 0 || b < 0 || c2 < 0 || d < 0) return; if (flip) idx.push(a, c2, b, a, d, c2); else idx.push(a, b, c2, a, c2, d); };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const i = (z * ny + y) * nx + x, s = F[i] < 0; if (s !== F[i + sx] < 0) face(id[i - sy - sz], id[i - sz], id[i], id[i - sy], !s); if (s !== F[i + sy] < 0) face(id[i - sx - sz], id[i - sx], id[i], id[i - sz], !s); if (s !== F[i + sz] < 0) face(id[i - sx - sy], id[i - sy], id[i], id[i - sx], !s); }
  void act; return { pos: Float32Array.from(pos), nor: Float32Array.from(nor), idx: Uint32Array.from(idx) };
}
