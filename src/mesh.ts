// Nesne ağları: hazır biçimler, dosyadan açma, UV uzayında konum haritaları ve aşınma pişirme.
import * as T from 'three';
import { MeshBVH, MeshBVHUniformStruct, BVHShaderGLSL, acceleratedRaycast, SAH, VertexAttributeTexture } from 'three-mesh-bvh';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { MeshData, Model, Obj, Shape } from './types';
import { islands } from './unwrap';
import type { Tri } from './sdf';
import { renderer, rt, run } from './gpu';
T.Mesh.prototype.raycast = acceleratedRaycast;

// ---- işçi
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }); let wid = 0; const wait = new Map<number, [(v: { tri?: Tri; mesh?: MeshData }) => void, (e: Error) => void]>();
worker.onmessage = e => { const w = wait.get(e.data.id); wait.delete(e.data.id); if (e.data.error) w?.[1](new Error(e.data.error)); else w?.[0](e.data); };
const ask = (m: object) => new Promise<{ tri?: Tri; mesh?: MeshData }>((ok, no) => { const id = ++wid; wait.set(id, [ok, no]); worker.postMessage({ ...m, id }); });
export const sdfPreview = async (shapes: Shape[], res: number) => (await ask({ shapes, res })).tri!;
export const unwrapped = async (pos: Float32Array, nor: Float32Array) => (await ask({ pos, nor })).mesh!;

// ---- ağ kaydı
export interface Live { id: string; data: MeshData; geo: T.BufferGeometry; bvh: MeshBVH; uvWorld: number; g: Map<number, Gbuf>; bake: T.WebGLRenderTarget | null; baking: Promise<void> | null; lo: number; hi: number }
export interface Gbuf { pos: T.WebGLRenderTarget; nor: T.WebGLRenderTarget; src: T.WebGLRenderTarget }
const live = new Map<string, Live>(), pending = new Map<string, Promise<string>>();
export function register(id: string, d: MeshData): Live {
  const old = live.get(id); if (old) return old; const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(d.pos, 3)); geo.setAttribute('normal', new T.BufferAttribute(d.nor, 3)); geo.setAttribute('uv', new T.BufferAttribute(d.uv, 2)); geo.setAttribute('isl', new T.BufferAttribute(d.isl, 1)); geo.computeBoundingBox(); geo.computeBoundingSphere();
  const bvh = new MeshBVH(geo, { strategy: SAH, targetLeafSize: 4, indirect: false }); geo.boundsTree = bvh; let a = 0, u = 0; const p = d.pos, t = d.uv; for (let i = 0; i < p.length / 9; i++) { const k = i * 9, j = i * 6, x1 = p[k + 3] - p[k], y1 = p[k + 4] - p[k + 1], z1 = p[k + 5] - p[k + 2], x2 = p[k + 6] - p[k], y2 = p[k + 7] - p[k + 1], z2 = p[k + 8] - p[k + 2]; a += Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2); u += Math.abs((t[j + 2] - t[j]) * (t[j + 5] - t[j + 1]) - (t[j + 4] - t[j]) * (t[j + 3] - t[j + 1])); }
  const l: Live = { id, data: d, geo, bvh, uvWorld: Math.sqrt(a / Math.max(u, 1e-9)), g: new Map(), bake: null, baking: null, lo: geo.boundingBox!.min.y, hi: geo.boundingBox!.max.y }; live.set(id, l); return l;
}
/** Artık hiçbir belgede geçmeyen ağları bırakır. */
export function keepOnly(ids: Set<string>) { for (const [k, l] of live) if (!ids.has(k)) { l.geo.dispose(); l.g.forEach(g => { g.pos.dispose(); g.nor.dispose(); g.src.dispose(); }); l.bake?.dispose(); live.delete(k); } }
const keys = new WeakMap<Model, string>();
export function modelKey(m: Model): string { let k = keys.get(m); if (!k) { const s = JSON.stringify([m.res, m.shapes.filter(x => x.visible).map(x => [x.k, x.op, x.pos, x.rot, x.size, x.round, x.blend, x.mirror, x.pts])]); let a = 5381, b = 52711; for (let i = 0; i < s.length; i++) { a = Math.imul(a, 33) ^ s.charCodeAt(i); b = Math.imul(b, 31) + s.charCodeAt(i) | 0; } k = 'sdf' + (a >>> 0).toString(36) + (b >>> 0).toString(36); keys.set(m, k); } return k; }
export const meshKey = (o: Obj) => o.model ? modelKey(o.model) : o.mesh;
export const liveOf = (o: Obj): Live | undefined => live.get(meshKey(o));
export const liveById = (k: string) => live.get(k);
/** Modelin UV'li son ağını hazırlar. */
export async function ensure(o: Obj): Promise<Live | null> { const k = meshKey(o), l = live.get(k); if (l) return l; if (!o.model) return null; let p = pending.get(k); if (!p) { p = ask({ shapes: o.model.shapes, res: o.model.res, uv: true }).then(r => { if (r.mesh) register(k, r.mesh); return k; }).finally(() => pending.delete(k)); pending.set(k, p); } await p; return live.get(k) ?? null; }

// ---- hazır biçimler
export type Prim = 'sphere' | 'cube' | 'cylinder' | 'cone' | 'torus' | 'plane' | 'capsule' | 'pedestal' | 'vase' | 'chair';
export function fromGeometry(g0: T.BufferGeometry): MeshData { const g = g0.index ? g0.toNonIndexed() : g0; const uv = Float32Array.from(g.attributes.uv.array as ArrayLike<number>); return { pos: Float32Array.from(g.attributes.position.array as ArrayLike<number>), nor: Float32Array.from(g.attributes.normal.array as ArrayLike<number>), uv, isl: islands(uv) }; }
export async function primitive(k: Prim): Promise<MeshData> {
  const lathe = (p: number[][]) => new T.LatheGeometry(new T.SplineCurve(p.map(q => new T.Vector2(q[0], q[1]))).getPoints(96), 128); const merged = async (l: T.BufferGeometry[]) => { const ps: number[] = [], ns: number[] = []; for (const x of l) { const y = x.index ? x.toNonIndexed() : x; ps.push(...y.attributes.position.array as unknown as number[]); ns.push(...y.attributes.normal.array as unknown as number[]); } return unwrapped(Float32Array.from(ps), Float32Array.from(ns)); };
  const at = (g: T.BufferGeometry, x: number, y: number, z: number, rx = 0) => g.rotateX(rx).translate(x, y, z), rb = (x: number, y: number, z: number, r: number) => new RoundedBoxGeometry(x, y, z, 5, r);
  switch (k) {
    case 'plane': { const g = new T.PlaneGeometry(2, 2, 1, 1).rotateX(-Math.PI / 2); return fromGeometry(g); }
    case 'sphere': return merged([new T.SphereGeometry(1, 128, 64).translate(0, 1, 0)]);
    case 'cube': return merged([rb(1.6, 1.6, 1.6, 0.06).translate(0, 0.8, 0)]);
    case 'cylinder': return merged([new T.LatheGeometry([[0, 0], [0.68, 0], [0.72, 0.012], [0.74, 0.05], [0.74, 1.55], [0.72, 1.588], [0.68, 1.6], [0, 1.6]].map(p => new T.Vector2(p[0], p[1])), 128)]);
    case 'cone': return merged([new T.ConeGeometry(0.9, 1.8, 128, 24).translate(0, 0.9, 0)]);
    case 'torus': return merged([new T.TorusGeometry(0.75, 0.28, 64, 160).rotateX(Math.PI / 2).translate(0, 0.28, 0)]);
    case 'capsule': return merged([new T.CapsuleGeometry(0.5, 1, 24, 96).translate(0, 1, 0)]);
    case 'pedestal': return merged([rb(1.7, 0.16, 1.7, 0.03).translate(0, 0.08, 0), rb(1.45, 0.12, 1.45, 0.03).translate(0, 0.22, 0), rb(1.2, 1.2, 1.2, 0.03).translate(0, 0.88, 0), rb(1.45, 0.14, 1.45, 0.04).translate(0, 1.55, 0)]);
    case 'vase': return merged([lathe([[0.001, 0], [0.38, 0], [0.45, 0.04], [0.68, 0.45], [0.72, 0.85], [0.5, 1.3], [0.28, 1.6], [0.3, 1.8], [0.4, 1.95], [0.36, 1.96], [0.24, 1.78], [0.22, 1.6], [0.44, 1.25], [0.64, 0.8], [0.4, 0.15], [0.001, 0.12]])]);
    case 'chair': { const l: T.BufferGeometry[] = [rb(1, 0.09, 0.95, 0.04).translate(0, 0.9, 0)]; for (const [x, z] of [[-0.42, 0.4], [0.42, 0.4]]) l.push(rb(0.08, 0.88, 0.08, 0.025).translate(x, 0.44, z)); for (const x of [-0.42, 0.42]) l.push(at(rb(0.08, 1.95, 0.08, 0.025), x, 0.96, -0.46, -0.09)); for (const y of [1.25, 1.5, 1.75]) l.push(rb(0.78, 0.13, 0.04, 0.018).translate(0, y, -0.49 - (y - 0.96) * 0.09)); l.push(rb(0.78, 0.05, 0.05, 0.02).translate(0, 0.4, 0.4), rb(0.05, 0.05, 0.8, 0.02).translate(-0.42, 0.5, -0.02), rb(0.05, 0.05, 0.8, 0.02).translate(0.42, 0.5, -0.02)); return merged(l); }
  }
}

// ---- dosyadan
export const MODEL_EXT = ['glb', 'gltf', 'obj', 'fbx', 'stl', 'ply'];
/** Malzemesine göre ayrılmış parçalar; en uzun kenar 2 birim olacak biçimde ölçeklenir. */
export async function importModel(name: string, data: Uint8Array): Promise<{ name: string; mesh: MeshData }[]> {
  const ext = name.split('.').pop()!.toLowerCase(), buf = data.slice().buffer as ArrayBuffer; let root: T.Object3D;
  if (ext === 'glb' || ext === 'gltf') { const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'); const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js'); root = (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf, '')).scene; }
  else if (ext === 'obj') { const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js'); root = new OBJLoader().parse(new TextDecoder().decode(data)); }
  else if (ext === 'fbx') { const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js'); root = new FBXLoader().parse(buf, ''); }
  else if (ext === 'stl') { const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js'); root = new T.Mesh(new STLLoader().parse(buf)); }
  else { const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js'); root = new T.Mesh(new PLYLoader().parse(buf)); }
  root.updateMatrixWorld(true); const groups = new Map<string, { name: string; pos: number[][]; nor: number[][]; uv: (number[] | null)[] }>();
  root.traverse(x => { const m = x as T.Mesh; if (!m.isMesh) return; let g = m.geometry; if (!g.attributes.position) return; const mats = Array.isArray(m.material) ? m.material : [m.material], had = !!g.attributes.normal; g = g.index ? g.toNonIndexed() : g.clone(); if (!had) g = toCreasedNormals(g, 0.6); g.applyMatrix4(m.matrixWorld); const flip = m.matrixWorld.determinant() < 0; const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, parts = g.groups.length && mats.length > 1 ? g.groups : [{ start: 0, count: P.count, materialIndex: 0 }];
    for (const q of parts) { const mt = mats[q.materialIndex ?? 0], key = mt?.name || mt?.uuid || 'x'; let e = groups.get(key); if (!e) { e = { name: mt?.name || m.name || name.replace(/\.[^.]+$/, ''), pos: [], nor: [], uv: [] }; groups.set(key, e); } const a: number[] = [], b: number[] = [], c: number[] | null = U ? [] : null, end = Math.min(P.count, q.start + q.count); for (let i = q.start; i + 2 < end; i += 3) for (const j of flip ? [i, i + 2, i + 1] : [i, i + 1, i + 2]) { a.push(P.getX(j), P.getY(j), P.getZ(j)); b.push(N.getX(j), N.getY(j), N.getZ(j)); c?.push(U.getX(j), ext === 'glb' || ext === 'gltf' ? 1 - U.getY(j) : U.getY(j)); } e.pos.push(a); e.nor.push(b); e.uv.push(c); } });
  let list = [...groups.values()]; if (!list.length) throw new Error('empty'); if (list.length > 24) list = [{ name: name.replace(/\.[^.]+$/, ''), pos: list.flatMap(l => l.pos), nor: list.flatMap(l => l.nor), uv: list.flatMap(() => [null]) }];
  const lo = [9e30, 9e30, 9e30], hi = [-9e30, -9e30, -9e30]; for (const l of list) for (const p of l.pos) for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < lo[k]) lo[k] = p[i]; if (p[i] > hi[k]) hi[k] = p[i]; }
  const s = 2 / (Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1), c = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2], out: { name: string; mesh: MeshData }[] = [];
  const flat = (l: number[][]) => { const n = l.reduce((a, b) => a + b.length, 0), f = new Float32Array(n); let o = 0; for (const x of l) { f.set(x, o); o += x.length; } return f; };
  for (const l of list) { const pos = flat(l.pos), nor = flat(l.nor); if (!pos.length) continue; for (let i = 0; i < pos.length; i++) pos[i] = (pos[i] - c[i % 3]) * s; for (let i = 0; i < nor.length; i += 3) { const q = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1; nor[i] /= q; nor[i + 1] /= q; nor[i + 2] /= q; } const uv = l.uv.every(u => u) ? flat(l.uv as number[][]) : null; out.push({ name: l.name, mesh: { ...(uv && goodUv(uv) ? { pos, nor, uv, isl: islands(uv) } : await unwrapped(pos, nor)), k: [...c, s] } }); }
  return out;
}
/** UV'ler 0–1 karesinde ve üst üste binmiyor mu? Boyama için ikisi de gerekir. */
export function goodUv(uv: Float32Array): boolean { const N = 256, g = new Uint8Array(N * N); let area = 0, over = 0, on = 0; for (let f = 0; f < uv.length; f += 6) { const p = uv.subarray(f, f + 6); for (const v of p) if (!(v > -0.001 && v < 1.001)) return false; const s = (p[2] - p[0]) * (p[5] - p[1]) - (p[4] - p[0]) * (p[3] - p[1]); area += Math.abs(s) / 2; if (!s) continue; const x0 = Math.floor(Math.min(p[0], p[2], p[4]) * N), x1 = Math.ceil(Math.max(p[0], p[2], p[4]) * N), y0 = Math.floor(Math.min(p[1], p[3], p[5]) * N), y1 = Math.ceil(Math.max(p[1], p[3], p[5]) * N), sg = Math.sign(s); for (let y = Math.max(0, y0); y < Math.min(N, y1); y++) for (let x = Math.max(0, x0); x < Math.min(N, x1); x++) { const X = (x + 0.5) / N, Y = (y + 0.5) / N, e = (a: number, b: number) => ((p[b] - p[a]) * (Y - p[a + 1]) - (p[b + 1] - p[a + 1]) * (X - p[a])) * sg; if (e(0, 2) > 1e-7 && e(2, 4) > 1e-7 && e(4, 0) > 1e-7) { if (g[y * N + x]++) over++; on++; } } } return area > 0.02 && over < on * 0.04; }

// ---- UV uzayı haritaları
const scene = new T.Scene(), cam = new T.Camera(), gm = new T.RawShaderMaterial({ glslVersion: T.GLSL3, side: T.DoubleSide, depthTest: false, depthWrite: false, vertexShader: 'precision highp float; in vec3 position; in vec3 normal; in vec2 uv; in float isl; out vec3 p; out vec3 n; flat out float i; void main(){ p=position; n=normal; i=isl; gl_Position=vec4(uv*2.-1.,0.,1.); }', fragmentShader: 'precision highp float; in vec3 p; in vec3 n; flat in float i; layout(location=0) out vec4 a; layout(location=1) out vec4 b; void main(){ a=vec4(p,i+1.); b=vec4(normalize(n),1.); }' });
export function gbuf(l: Live, w: number): Gbuf {
  const o = l.g.get(w); if (o) return o; const raw = rt(w, 'rgba32', { near: true, clamp: true, count: 2 }), m = new T.Mesh(l.geo, gm); m.frustumCulled = false; scene.add(m); const old = renderer.getRenderTarget(), cc = renderer.getClearColor(new T.Color()), ca = renderer.getClearAlpha(); renderer.setRenderTarget(raw); renderer.setClearColor(0, 0); renderer.clear(); renderer.render(scene, cam); renderer.setRenderTarget(old); renderer.setClearColor(cc, ca); scene.remove(m);
  // boş dokuları en yakın dolu dokuyla doldur (dikişler görünmesin)
  let a = rt(w, 'rg32', { near: true, clamp: true }), b = rt(w, 'rg32', { near: true, clamp: true }); run('uniform sampler2D t; out vec4 o; void main(){ o=texture(t,vUv).w>.5? vec4(vUv,0,1) : vec4(-9,-9,0,1); }', { t: raw.textures[0] }, a);
  for (let s = w / 2; s >= 1; s = Math.floor(s / 2)) { run('uniform sampler2D t; uniform float s; out vec4 o; void main(){ vec2 r=vec2(-9); float d=1e9; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 q=vUv+vec2(x,y)*s; if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) continue; vec2 c=texture(t,q).xy; if(c.x<0.) continue; float e=distance(c,vUv); if(e<d){ d=e; r=c; } } o=vec4(r,0,1); }', { t: a.texture, s: s / w }, b);[a, b] = [b, a]; } b.dispose();
  const pos = rt(w, 'rgba32', { near: true, clamp: true }), nor = rt(w, 'rgba16', { near: true, clamp: true }); run('uniform sampler2D t; uniform sampler2D s; out vec4 o; void main(){ vec2 c=texture(s,vUv).xy; o=c.x<0.?vec4(0):texture(t,c); }', { t: raw.textures[0], s: a.texture }, pos); run('uniform sampler2D t; uniform sampler2D s; out vec4 o; void main(){ vec2 c=texture(s,vUv).xy; o=c.x<0.?vec4(0,1,0,0):vec4(texture(t,c).xyz, texture(t,vUv).w); }', { t: raw.textures[1], s: a.texture }, nor); raw.dispose();
  const g = { pos, nor, src: a }; for (const [k, x] of l.g) if (k !== w && k !== BW) { x.pos.dispose(); x.nor.dispose(); x.src.dispose(); l.g.delete(k); } l.g.set(w, g); return g;
}
const BW = 1024; export const bakeQ = { size: BW, samples: 64 };
const BVH = `precision highp isampler2D; precision highp usampler2D;\n${BVHShaderGLSL.common_functions}\n${BVHShaderGLSL.bvh_struct_definitions}\n${BVHShaderGLSL.bvh_ray_functions}\n${BVHShaderGLSL.bvh_distance_functions}\n`;
const BAKE = BVH + `uniform BVH bvh; uniform sampler2D P; uniform sampler2D N; uniform int k0; uniform int cnt; out vec4 o;
float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float ray(vec3 a, vec3 d){ uvec4 f; vec3 n,b; float s,t=1e9; return bvhIntersectFirstHit(bvh,a,d,f,n,b,s,t)? t : 1e9; }
void main(){ vec4 p=texture(P,vUv); if(p.w<.5){ o=vec4(0); return; } vec3 n=normalize(texture(N,vUv).xyz), t=normalize(abs(n.y)<.9?cross(n,vec3(0,1,0)):cross(n,vec3(1,0,0))), b=cross(n,t); vec4 s=vec4(0); float r1=h(gl_FragCoord.xy), r2=h(gl_FragCoord.yx+71.);
 for(int i=0;i<cnt;i++){ float k=float(k0+i), u=fract(r1+k*.7548777), v=fract(r2+k*.5698403), a=u*6.2831853, r=sqrt(v), z=sqrt(max(0.,1.-v)); vec3 d=t*cos(a)*r+b*sin(a)*r+n*z; float q=ray(p.xyz+n*1e-3,d); s.r+= q<1.2? 1.-pow(q/1.2,.7) : 0.; s.b+= q<.08? 1.:0.; q=ray(p.xyz-n*1e-3,-d); s.g+= q<.045? 1.-q/.045 : 0.; s.a+= min(q,1.); } o=s; }`;
/** R kapanma, G çıkıntılı kenar, B çukur, A kalınlık. Kademeli çalışır, ekranı kilitlemez. */
export function bake(l: Live, done: () => void): void {
  if (l.bake || l.baking) return; l.baking = (async () => {
    const w = bakeQ.size, g = gbuf(l, w), st = new MeshBVHUniformStruct(); st.updateFrom(l.bvh); let a = rt(w, 'rgba16', { near: true, clamp: true }), b = rt(w, 'rgba16', { near: true, clamp: true }); const s = rt(w, 'rgba16', { near: true, clamp: true }), step = 4;
    run('out vec4 o; void main(){ o=vec4(0); }', {}, a); for (let k = 0; k < bakeQ.samples; k += step) { run(BAKE, { bvh: st, P: g.pos.texture, N: g.nor.texture, k0: k, cnt: step }, s); run('uniform sampler2D a; uniform sampler2D b; out vec4 o; void main(){ o=texture(a,vUv)+texture(b,vUv); }', { a: a.texture, b: s.texture }, b);[a, b] = [b, a]; await new Promise(r => setTimeout(r)); if (!live.has(l.id)) return; }
    const out = rt(w, 'rgba8', { mips: true, clamp: true }); run(`uniform sampler2D a; uniform sampler2D P; uniform sampler2D N; uniform sampler2D S; uniform float n; uniform float px; out vec4 o; void main(){ vec2 c=texture(S,vUv).xy; float id=texture(P,c).w; vec3 m=texture(N,c).xyz; vec4 t=vec4(0); float q=0.; for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ vec2 u=c+vec2(x,y)*px; vec4 nn=texture(N,u); if(texture(P,u).w!=id||nn.w<.5) continue; float w=max(0.,dot(nn.xyz,m)-.7)+1e-3; t+=w*texture(a,u); q+=w; } t/=max(q,1e-6)*n; o=vec4(1.-t.r,clamp(t.g*3.2,0.,1.),clamp(t.b*1.6,0.,1.),t.a); }`, { a: a.texture, P: g.pos.texture, N: g.nor.texture, S: g.src.texture, n: bakeQ.samples, px: 1 / w }, out);
    a.dispose(); b.dispose(); s.dispose(); st.dispose(); l.bake = out; done();
  })().finally(() => { l.baking = null; });
}
/** Boyanmış dokuyu eski ağdan yenisine taşır (en yakın yüzey noktası). */
export function transfer(from: Live, to: Live, tex: T.Texture, w: number, target: T.WebGLRenderTarget) { const st = new MeshBVHUniformStruct(), ut = new VertexAttributeTexture(); st.updateFrom(from.bvh); ut.updateFrom(from.geo.attributes.uv as T.BufferAttribute); run(BVH + 'uniform BVH bvh; uniform sampler2D U; uniform sampler2D P; uniform sampler2D tex; out vec4 o; void main(){ vec4 p=texture(P,vUv); uvec4 f; vec3 n,b,q; float s; bvhClosestPointToPoint(bvh,p.xyz,1e6,f,n,b,s,q); o=textureLod(tex,textureSampleBarycoord(U,b,f.xyz).xy,0.); }', { bvh: st, U: ut, P: gbuf(to, w).pos.texture, tex }, target); st.dispose(); ut.dispose(); }
