// Malzeme dokularını ekrana bağlayan ortak parçalar: three.js malzemesi, önizleme küreleri, ortam.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { renderer, rt, run, toCanvas } from './gpu';
import { Graph, type MatTex } from './graph';
import { envTexture } from './env';
import type { Material } from './types';

const pm = new T.PMREMGenerator(renderer), pcache = new Map<string, T.WebGLRenderTarget>();
export function envMap(k: string): T.Texture { const t = envTexture(k), id = k + t.uuid; let r = pcache.get(id); if (!r) { r = pm.fromEquirectangular(t); pcache.set(id, r); } return r.texture; }
export function physical(): T.MeshPhysicalMaterial { const m = new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: 1, metalness: 1 }); return m; }
/** repeat: yüzeydeki karo sayısı; disp: karo genişliğinin dünya boyu (0 = kabartma yok) */
export function bind(m: T.MeshPhysicalMaterial, t: MatTex, disp = 0) {
  const had = !!m.map, e = !!m.emissiveMap, tr = m.transparent, d = !!m.displacementMap;
  m.map = t.color.texture; m.roughnessMap = m.metalnessMap = m.aoMap = t.orm.texture; m.normalMap = t.normal.texture; m.emissiveMap = t.emit?.texture ?? null; m.emissive.set(t.emit ? 0xffffff : 0); m.emissiveIntensity = 4;
  m.displacementMap = disp && t.depth ? t.height.texture : null; m.displacementScale = disp * t.depth; m.displacementBias = -disp * t.depth * 0.5;
  m.clearcoat = t.coat; m.clearcoatRoughness = 0.04; m.sheen = t.sheen; m.sheenRoughness = 0.45; m.sheenColor.set(0xffffff).multiplyScalar(0.35); m.alphaTest = t.alpha ? 0.5 : 0; m.side = t.alpha ? T.DoubleSide : T.FrontSide; m.transparent = false;
  if (!had || e !== !!m.emissiveMap || tr !== m.transparent || d !== !!m.displacementMap) m.needsUpdate = true;
}
export type Shape3 = 'sphere' | 'cube' | 'plane' | 'cylinder' | 'cloth';
const geos = new Map<string, T.BufferGeometry>();
/** Önizleme biçimleri: UV tekrar sayısı en-boy bozulmayacak biçimde ayarlı. */
export function previewGeo(k: Shape3, fine: boolean): { geo: T.BufferGeometry; tile: number } {
  const id = k + fine; let g = geos.get(id); const n = fine ? 512 : 64;
  const uvMul = (x: T.BufferGeometry, a: number, b: number) => { const u = x.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * a, u.getY(i) * b); return x; };
  if (!g) {
    if (k === 'sphere') g = uvMul(new T.SphereGeometry(1, n * 2, n), 2, 1); else if (k === 'plane') g = new T.PlaneGeometry(2.2, 2.2, n, n).rotateX(-Math.PI / 2); else if (k === 'cylinder') g = uvMul(new T.CylinderGeometry(0.75, 0.75, 1.8, n * 2, n, false), 3, 1.146);
    else if (k === 'cube') g = new RoundedBoxGeometry(1.6, 1.6, 1.6, fine ? 24 : 6, 0.08);
    else { g = new T.PlaneGeometry(2.6, 2.6, n, n).rotateX(-Math.PI / 2); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), r = Math.max(Math.abs(x), Math.abs(z)), len = Math.hypot(x, z), a = Math.atan2(z, x), b = Math.max(0, len - 0.72); const fold = 1 + 0.13 * Math.sin(a * 7 + 0.6) * Math.min(1, b * 1.6) + 0.05 * Math.sin(a * 13) * Math.min(1, b * 1.6), q = len < 0.72 ? 1 : (0.72 + b * 0.16 * fold + 0.05 * (fold - 1) * 4) / len; void r; p.setXYZ(i, x * q * fold ** 0.5, 0.62 - b * 1.05 - Math.max(0, len - 0.62) ** 2 * 0.1, z * q * fold ** 0.5); } g.computeVertexNormals(); }
    geos.set(id, g);
  }
  return { geo: g, tile: k === 'sphere' ? Math.PI : k === 'plane' ? 2.2 : k === 'cube' ? 1.6 : k === 'cylinder' ? 1.57 : 2.6 };
}
// ---- küçük önizleme küresi
const ts = new T.Scene(), tc = new T.PerspectiveCamera(24, 1, 0.1, 20), tm = new T.Mesh(previewGeo('sphere', false).geo, physical()); ts.add(tm); tc.position.set(0, 0, 5.1); tm.rotation.set(0.25, -0.35, 0);
let tg: Graph | null = null; const TS = 256, thumbs = new Map<string, HTMLCanvasElement>();
/** Tek malzemenin küresi; graf ayrı ve küçük bir motorda hesaplanır. */
export function matThumb(m: Material, px = 128): HTMLCanvasElement {
  const key = m.id + '|' + px; const c = thumbs.get(key) as (HTMLCanvasElement & { src?: Material }) | undefined; if (c && (c.src === m || (m.key && m.id.startsWith('lib:')))) return c;
  tg ??= new Graph(TS); tg.trim(); const t = tg.eval(m); bind(tm.material, t); ts.environment = envMap('studio'); ts.environmentIntensity = 1; const out = snapshot(ts, tc, px) as HTMLCanvasElement & { src?: Material }; out.src = m; thumbs.set(key, out); return out;
}
export function forgetThumbs() { for (const k of thumbs.keys()) if (!k.startsWith('lib:')) thumbs.delete(k); }
/** Sahneyi saydam zeminli kare tuvale çizer. */
export function snapshot(s: T.Scene, c: T.Camera, px: number, h = px): HTMLCanvasElement {
  const ss = 2, r = new T.WebGLRenderTarget(px * ss, h * ss, { type: T.HalfFloatType, samples: 4 }), o = renderer.getRenderTarget(), cc = renderer.getClearColor(new T.Color()), ca = renderer.getClearAlpha(); renderer.setRenderTarget(r); renderer.setClearColor(0, 0); renderer.clear(); renderer.render(s, c); renderer.setRenderTarget(o); renderer.setClearColor(cc, ca);
  const q = rt(px, 'rgba8', { h }); tone(r.texture, q); const b = new Uint8Array(px * h * 4); renderer.readRenderTargetPixels(q, 0, 0, px, h, b); r.dispose(); q.dispose(); const e = document.createElement('canvas'); e.width = px; e.height = h; const g = e.getContext('2d')!, im = g.createImageData(px, h); for (let y = 0; y < h; y++) im.data.set(b.subarray((h - 1 - y) * px * 4, (h - y) * px * 4), y * px * 4); g.putImageData(im, 0, 0); return e;
}
const TONE = `uniform sampler2D a; out vec4 o; vec3 neutral(vec3 c){ float s=.76, d=.15, p=max(c.r,max(c.g,c.b)); if(p<s) return c; float D=1.-s, n=1.-D*D/(p+D-s); c*=n/p; float g=1.-1./(d*(p-n)+1.); return mix(c,vec3(n),g); } void main(){ vec4 c=texture(a,vUv); vec3 l=neutral(c.a>0.?c.rgb/max(c.a,1e-3):vec3(0)); o=vec4(mix(l*12.92,1.055*pow(max(l,0.),vec3(1./2.4))-.055,step(.0031308,l)),c.a); }`;
export function tone(a: T.Texture, to: T.WebGLRenderTarget) { run(TONE, { a }, to); }
export { toCanvas };
