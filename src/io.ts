// Proje dosyası (.stpmatter: zip; ilk sürümlerin .stpsub dosyaları da açılır), malzeme dosyası (.stpmat) ve dışa aktarma.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import * as T from 'three';
import type { Asset, Doc, Material, MeshData, Obj } from './types';
import { uid } from './types';
import { readRgba8, rt, run, toCanvas } from './gpu';
import { direct, findMat, loadTex, matTex, readTex, surface } from './paint';
import { liveOf, register } from './mesh';
import { images, type MatTex } from './graph';
import { png } from './png';

export const IMG: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp' };
export const extOf = (n: string) => n.split('.').pop()!.toLowerCase();
/** Belgenin kullandığı varlık kimlikleri. */
export function refs(d: Doc) { const img = new Set<string>(), mesh = new Set<string>(), tex = new Set<string>(); for (const m of d.materials) for (const n of m.nodes) if (n.p.img) img.add(n.p.img as string); for (const o of d.objects) { if (o.mesh) mesh.add(o.mesh); for (const l of o.layers) { if (l.tex) tex.add(l.tex); if (l.mask?.tex) tex.add(l.mask.tex); } } if (d.scene.env.startsWith('hdr:')) img.add(d.scene.env.slice(4)); return { img, mesh, tex }; }
const bytes = (f: Float32Array) => new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
function packMesh(m: MeshData): Uint8Array { const n = m.pos.length / 3, out = new Uint8Array(24 + n * 36), h = new DataView(out.buffer); h.setUint32(0, n, true); h.setUint32(4, m.k ? 1 : 0, true); (m.k ?? [0, 0, 0, 1]).forEach((v, i) => h.setFloat32(8 + i * 4, v, true)); let o = 24; for (const a of [m.pos, m.nor, m.uv, m.isl]) { out.set(bytes(a), o); o += a.byteLength; } return out; }
function readMesh(b: Uint8Array): MeshData { const c = b.slice().buffer, h = new DataView(c), n = h.getUint32(0, true); if (b.length !== 24 + n * 36) throw new Error('mesh'); let o = 24; const f = (k: number) => { const a = new Float32Array(c, o, n * k); o += n * k * 4; return a; }; const m: MeshData = { pos: f(3), nor: f(3), uv: f(2), isl: f(1) }; if (h.getUint32(4, true)) m.k = [0, 1, 2, 3].map(i => h.getFloat32(8 + i * 4, true)); return m; }
const cache = new Map<string, Uint8Array>();
/** Boya dokuları değişmez olduğundan bir kez okunur. */
export function pack(d: Doc, assets: Map<string, Asset>): Uint8Array {
  const r = refs(d), z: Zippable = {}, meta: Record<string, object> = {}; for (const id of r.img) { const a = assets.get(id); if (a?.t === 'image') { z['a/' + id] = [a.data, { level: 0 }]; meta[id] = { t: 'image', name: a.name, mime: a.mime }; } }
  for (const id of r.mesh) { const a = assets.get(id); if (a?.t === 'mesh') { let b = cache.get(id); if (!b) { b = packMesh(a.mesh); cache.set(id, b); } z['a/' + id] = [b, { level: 1 }]; meta[id] = { t: 'mesh' }; } }
  for (const id of r.tex) { let b = cache.get(id); const t = b ? null : readTex(id); if (t) { b = t.data; cache.set(id, b); } if (b) { z['a/' + id] = [b, { level: 1 }]; const o = d.objects.find(x => x.layers.some(l => l.tex === id || l.mask?.tex === id))!; const ch = o.layers.some(l => l.tex === id) ? 4 : 1; meta[id] = { t: 'tex', w: Math.sqrt(b.length / ch), ch }; } }
  for (const k of cache.keys()) if (!r.tex.has(k) && !r.mesh.has(k)) cache.delete(k); z['project.json'] = strToU8(JSON.stringify({ app: 'Stippla Matter', v: 1, doc: d, assets: meta })); return zipSync(z);
}
export function unpack(data: Uint8Array): { doc: Doc; assets: Map<string, Asset> } {
  const z = unzipSync(data), j = JSON.parse(strFromU8(z['project.json'])) as { v: number; doc: Doc; assets: Record<string, { t: string; name: string; mime: string; w: number; ch: 1 | 4 }> }; if (j.v !== 1 || !Array.isArray(j.doc?.materials) || !Array.isArray(j.doc.objects) || !j.doc.scene) throw new Error('version'); const assets = new Map<string, Asset>();
  for (const [id, m] of Object.entries(j.assets)) { const b = z['a/' + id]; if (!b) continue; if (m.t === 'image') assets.set(id, { t: 'image', name: m.name, mime: m.mime, data: b }); else if (m.t === 'mesh') assets.set(id, { t: 'mesh', mesh: readMesh(b) }); else if (b.length === m.w * m.w * m.ch) assets.set(id, { t: 'tex', w: m.w, ch: m.ch, data: b }); } return { doc: j.doc, assets };
}
/** Varlıkları ekran kartına yükler. */
export async function realize(assets: Map<string, Asset>) { for (const [id, a] of assets) { if (a.t === 'image') await loadImage(id, a); else if (a.t === 'mesh') register(id, a.mesh); else { loadTex(id, a); assets.delete(id); } } }
export async function loadImage(id: string, a: Extract<Asset, { t: 'image' }>) { if (images.has(id) || a.mime === 'image/vnd.radiance') return; const b = await createImageBitmap(new Blob([a.data as BlobPart], { type: a.mime }), { imageOrientation: 'flipY', ...await limit(a) }); const t = new T.Texture(b as unknown as HTMLImageElement); t.flipY = false; t.wrapS = t.wrapT = T.ClampToEdgeWrapping; t.anisotropy = 4; t.needsUpdate = true; images.set(id, t); }
async function limit(a: Extract<Asset, { t: 'image' }>): Promise<ImageBitmapOptions> { const b = await createImageBitmap(new Blob([a.data as BlobPart], { type: a.mime })), m = Math.max(b.width, b.height), o = m > 4096 ? { resizeWidth: Math.round(b.width * 4096 / m), resizeHeight: Math.round(b.height * 4096 / m), resizeQuality: 'high' as const } : {}; b.close(); return o; }
export const newDoc = (): Doc => ({ v: 1, materials: [], objects: [], scene: { env: 'studio', envRot: 0, envPower: 1, back: 'color', backColor: '#c9ccd1', blur: 0.3, floor: true, floorMat: null, floorColor: '#c9ccd1', floorTile: 1, lights: [], cam: { pos: [4.2, 2.6, 6.2], target: [0, 0.8, 0], fov: 30, fstop: 0 }, look: 'neutral', exposure: 1 } });

// ---- malzeme dosyası
export function packMat(m: Material, assets: Map<string, Asset>): Uint8Array { const z: Zippable = {}, meta: Record<string, object> = {}; for (const n of m.nodes) { const a = n.p.img && assets.get(n.p.img as string); if (a && a.t === 'image') { z['a/' + n.p.img] = [a.data, { level: 0 }]; meta[n.p.img as string] = { name: a.name, mime: a.mime }; } } z['material.json'] = strToU8(JSON.stringify({ v: 1, mat: m, assets: meta })); return zipSync(z); }
export function unpackMat(b: Uint8Array): { mat: Material; assets: Map<string, Asset> } { const z = unzipSync(b), j = JSON.parse(strFromU8(z['material.json'])) as { mat: Material; assets: Record<string, { name: string; mime: string }> }, assets = new Map<string, Asset>(); for (const [id, a] of Object.entries(j.assets)) assets.set(id, { t: 'image', ...a, data: z['a/' + id] }); if (!Array.isArray(j.mat?.nodes)) throw new Error('mat'); return { mat: { ...j.mat, id: uid() }, assets }; }

// ---- dışa aktarma
export type Packing = 'gl' | 'dx' | 'ms';
const read = (t: T.Texture, w: number, body: string) => { const r = rt(w, 'rgba8', { clamp: true }); run(`uniform sampler2D a; out vec4 o; vec3 enc(vec3 c){ return mix(c*12.92,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c)); } void main(){ vec4 c=texture(a,vUv); ${body} }`, { a: t }, r); const b = readRgba8(r); r.dispose(); return b; };
const pick = (b: Uint8Array, ch: number[]) => { const n = b.length / 4, o = new Uint8Array(n * ch.length); for (let i = 0; i < n; i++) for (let k = 0; k < ch.length; k++) o[i * ch.length + k] = b[i * 4 + ch[k]]; return o; };
/** Bir doku takımını PNG'lere çevirir. */
export function maps(t: MatTex, name: string, p: Packing): Record<string, Uint8Array> {
  const w = t.size, f: Record<string, Uint8Array> = {}, orm = readRgba8(t.orm), rgb = (b: Uint8Array) => png(w, w, 3, 8, pick(b, [0, 1, 2])), g = (b: Uint8Array, c: number) => png(w, w, 1, 8, pick(b, [c]));
  if (t.alpha) f[`${name}_BaseColor.png`] = png(w, w, 4, 8, read(t.color.texture, w, 'o=vec4(enc(c.rgb),c.a);')); else f[`${name}_BaseColor.png`] = rgb(read(t.color.texture, w, 'o=vec4(enc(c.rgb),1.);'));
  f[`${name}_Normal${p === 'dx' ? 'DX' : 'GL'}.png`] = rgb(read(t.normal.texture, w, p === 'dx' ? 'o=vec4(c.r,1.-c.g,c.b,1.);' : 'o=vec4(c.rgb,1.);'));
  if (p === 'gl') { f[`${name}_Roughness.png`] = g(orm, 1); f[`${name}_Metallic.png`] = g(orm, 2); f[`${name}_AO.png`] = g(orm, 0); } else if (p === 'dx') f[`${name}_ORM.png`] = rgb(orm); else { const b = new Uint8Array(w * w * 4); for (let i = 0; i < b.length; i += 4) { b[i] = b[i + 1] = b[i + 2] = orm[i + 2]; b[i + 3] = 255 - orm[i + 1]; } f[`${name}_MetallicSmoothness.png`] = png(w, w, 4, 8, b); f[`${name}_AO.png`] = g(orm, 0); }
  // Nesnelerde yükseklik dünya birimindedir; orta gri = yüzey
  const hb = read(t.height.texture, w, `float v=clamp(${t.depth || t.height.texture.minFilter !== T.NearestFilter ? 'c.r' : 'c.r*5.+.5'},0.,1.)*65535.; float hi=floor(v/256.); o=vec4(hi/255.,floor(v-hi*256.)/255.,0.,1.);`); f[`${name}_Height.png`] = png(w, w, 1, 16, pick(hb, [0, 1])); if (t.emit) f[`${name}_Emissive.png`] = rgb(read(t.emit.texture, w, 'o=vec4(enc(c.rgb),1.);')); return f;
}
export const safe = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || 'texture';
export const zipFiles = (f: Record<string, Uint8Array>) => zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, [v, { level: 0 }] as [Uint8Array, { level: 0 }]])));
const canvasTex = (t: T.Texture, w: number, mode: number, srgb: boolean) => { const x = new T.CanvasTexture(toCanvas(t, w, mode)); x.wrapS = x.wrapT = T.RepeatWrapping; x.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; return x; };
/** Nesneleri dokularıyla tek GLB dosyasına yazar. Tek nesnede dosyadaki özgün boyuta döner. */
export async function glb(list: Obj[], mats: Material[], restore: boolean): Promise<Uint8Array> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js'), S = new T.Scene(), D = Math.PI / 180; const made: T.Texture[] = [];
  for (const o of list) { const l = liveOf(o); if (!l) continue; const d = direct(o), m = d && findMat(d.mat, mats), t = m ? matTex(m) : surface(o, mats); if (!t) continue; const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(l.data.pos, 3)); g.setAttribute('normal', new T.BufferAttribute(l.data.nor, 3)); const uv = l.data.uv.slice(), k = d?.tile ?? 1; for (let i = 0; i < uv.length; i += 2) { uv[i] *= k; uv[i + 1] = 1 - uv[i + 1] * k; } g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    // glTF'te dokunun üst satırı v=0'dır; tuval de üstten başlar
    const x = new T.MeshPhysicalMaterial({ name: o.name, roughness: 1, metalness: 1 }), orm = canvasTex(t.orm.texture, t.size, 0, false); x.map = canvasTex(t.color.texture, t.size, 2, true); x.normalMap = canvasTex(t.normal.texture, t.size, 0, false); x.aoMap = x.roughnessMap = x.metalnessMap = orm; if (t.emit) { x.emissiveMap = canvasTex(t.emit.texture, t.size, 2, true); x.emissive.set(0xffffff); } x.clearcoat = t.coat; if (t.alpha) x.alphaTest = 0.5; for (const y of [x.map, x.normalMap, orm, x.emissiveMap]) if (y) { y.flipY = false; made.push(y); }
    const me = new T.Mesh(g, x); me.name = o.name; if (restore && list.length === 1 && l.data.k) { const q = l.data.k; me.position.set(q[0], q[1], q[2]); me.scale.setScalar(1 / q[3]); } else { me.position.set(...o.pos); me.rotation.set(o.rot[0] * D, o.rot[1] * D, o.rot[2] * D); me.scale.set(...o.scale); } S.add(me); }
  const r = await new GLTFExporter().parseAsync(S, { binary: true, maxTextureSize: 4096 }) as ArrayBuffer; made.forEach(x => x.dispose()); return new Uint8Array(r);
}
