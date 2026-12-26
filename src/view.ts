// 3D görünüm: tek tuval, dört çalışma kipi. Yalnızca gerektiğinde çizer.
import * as T from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import type { Doc, Light, Obj, Scene, Shape, V3 } from './types';
import { renderer, run } from './gpu';
import { envTexture } from './env';
import { bind, envMap, physical, previewGeo, type Shape3 } from './matview';
import { direct, findMat, matTex, surface, type Live2 } from './paint';
import { liveOf, type Live } from './mesh';
import type { MatTex } from './graph';
import type { Tri } from './sdf';
RectAreaLightUniformsLib.init();
// Khronos PBR Neutral eğrisi (Apache-2.0, The Khronos Group), siyah düzeltmesi olmadan.
export const NEUTRAL = 'float sN=.76, dN=.15, pN=max(color.r,max(color.g,color.b)); if(pN<sN) return color; float DN=1.-sN, nN=1.-DN*DN/(pN+DN-sN); color*=nN/pN; float gN=1.-1./(dN*(pN-nN)+1.); return mix(color,vec3(nN),gN);';
T.ShaderChunk.tonemapping_pars_fragment = T.ShaderChunk.tonemapping_pars_fragment.replace(/vec3 CustomToneMapping\( vec3 color \) \{ return color; \}/, `vec3 CustomToneMapping( vec3 color ) { color *= toneMappingExposure; ${NEUTRAL} }`);
// Az üçgenli yuvarlak yüzeylerde üçgen üçgen leke yapan geometrik pürüzlülük kapalı.
T.ShaderChunk.lights_physical_fragment = T.ShaderChunk.lights_physical_fragment.replace(/float geometryRoughness = [^;]+;/, 'float geometryRoughness = 0.0;');
export const LOOK: Record<Scene['look'], T.ToneMapping> = { neutral: T.CustomToneMapping, film: T.ACESFilmicToneMapping, soft: T.AgXToneMapping };
const FN: Record<Scene['look'], string> = { neutral: 'CustomToneMapping', film: 'ACESFilmicToneMapping', soft: 'AgXToneMapping' };
/** Işın izlenmiş görüntüyü ekrandakiyle aynı ton eğrisinden geçirir. */
export function develop(tex: T.Texture, look: Scene['look'], exposure: number, to: T.WebGLRenderTarget) { run(`#define saturate(a) clamp(a,0.,1.)\n${T.ShaderChunk.tonemapping_pars_fragment}\nuniform sampler2D a; out vec4 o; void main(){ vec4 c=texture(a,vUv); vec3 l=clamp(${FN[look]}(c.a>0.?c.rgb/max(c.a,1e-4):vec3(0)),0.,1.); o=vec4(mix(l*12.92,1.055*pow(max(l,0.),vec3(1./2.4))-.055,step(.0031308,l)),c.a); }`, { a: tex, toneMappingExposure: exposure }, to); }

export type Mode = 'material' | 'model' | 'paint' | 'stage';
interface Orbit { t: T.Vector3; th: number; ph: number; d: number; fov: number }
const orb = (d: number, y: number, th = 0.6, ph = 1.15, fov = 32): Orbit => ({ t: new T.Vector3(0, y, 0), th, ph, d, fov });
export interface Hit { p: T.Vector3; n: T.Vector3; world: T.Vector3; wn: T.Vector3; dist: number; isl: number; obj: string }
const v3 = (v: V3) => new T.Vector3(...v), D = Math.PI / 180;
export const makeLight = (l: Light): T.Light => {
  const c = new T.Color(l.color); if (l.k === 'sun') { const x = new T.DirectionalLight(c, l.power); x.castShadow = true; x.shadow.mapSize.set(2048, 2048); const s = x.shadow.camera; s.left = s.bottom = -5; s.right = s.top = 5; s.near = 0.1; s.far = 60; x.shadow.bias = -0.0004; x.shadow.normalBias = 0.02; x.shadow.radius = 3; return x; }
  if (l.k === 'area') return new T.RectAreaLight(c, l.power, l.size, l.size); if (l.k === 'spot') { const x = new T.SpotLight(c, l.power * 20, 0, Math.min(80, 10 + l.size * 20) * D, 0.5); x.castShadow = true; x.shadow.mapSize.set(1024, 1024); x.shadow.bias = -0.0005; x.shadow.normalBias = 0.02; return x; } const p = new T.PointLight(c, l.power * 8); p.castShadow = true; p.shadow.bias = -0.002; return p;
};
export class View {
  readonly el = renderer.domElement; readonly cam = new T.PerspectiveCamera(32, 1, 0.02, 200); mode: Mode = 'material'; host: HTMLElement | null = null;
  private orbits: Record<Mode, Orbit> = { material: orb(5.8, 0, 0.5, 1.2), model: orb(7, 0.8), paint: orb(7, 0.9), stage: orb(9, 0.8, 0.7, 1.2, 35) };
  private scenes: Record<Mode, T.Scene>; private pm = new T.Mesh(previewGeo('sphere', true).geo, physical()); private clay = new T.Mesh(new T.BufferGeometry(), new T.MeshPhysicalMaterial({ color: 0xb9b4ae, roughness: 0.7, metalness: 0 }));
  private po = new T.Mesh(new T.BufferGeometry(), physical()); private objs = new Map<string, { m: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>; tile: number; live: Live | null }>(); private lights = new Map<string, { l: T.Light; dot: T.Mesh; src: Light }>(); private floor = new T.Mesh(new T.CircleGeometry(280, 128).rotateX(-Math.PI / 2), physical()); private grid = new T.GridHelper(20, 40, 0x6a6a70, 0x3c3c41); private cursor: T.LineLoop; private box = new T.Box3Helper(new T.Box3(), 0x6fb1ff);
  readonly tc: TransformControls; private proxy = new T.Object3D(); private dirty = true; onGizmo: (done: boolean, o: T.Object3D) => void = () => { }; onCam: () => void = () => { }; shape: Shape3 = 'sphere'; env = 'studio'; envRot = 0; private last: { doc: Doc; sel: string } | null = null; paused = false; private keyLight = new T.DirectionalLight(0xffffff, 1.2);
  constructor() {
    const mk = () => new T.Scene(); this.scenes = { material: mk(), model: mk(), paint: mk(), stage: mk() }; const ring = Array.from({ length: 64 }, (_, i) => new T.Vector3(Math.cos(i / 32 * Math.PI), Math.sin(i / 32 * Math.PI), 0));
    this.cursor = new T.LineLoop(new T.BufferGeometry().setFromPoints(ring), new T.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true })); this.cursor.renderOrder = 9; this.cursor.visible = false; this.cursor.raycast = () => { }; this.scenes.material.add(this.pm); this.clay.visible = false; this.po.visible = false; /* normalsiz boş ağla derlenirse three yüzeyi köşeli çizer */ this.scenes.model.add(this.clay); this.scenes.paint.add(this.po); this.scenes.stage.add(this.floor, this.grid, this.box); this.floor.receiveShadow = true; this.box.visible = false; this.keyLight.position.set(3, 6, 4); this.scenes.model.add(this.keyLight);
    this.tc = new TransformControls(this.cam, this.el); this.tc.setSize(0.8); this.tc.addEventListener('change', () => this.redraw()); this.tc.addEventListener('objectChange', () => this.onGizmo(false, this.proxy)); this.tc.addEventListener('dragging-changed', e => { if (!e.value) this.onGizmo(true, this.proxy); });
    new ResizeObserver(() => this.resize()).observe(this.el); this.el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none'; const loop = () => { requestAnimationFrame(loop); if (this.dirty && !this.paused && this.host) { this.dirty = false; this.render(); } }; loop();
  }
  attach(h: HTMLElement | null) { this.host = h; if (h && this.el.parentElement !== h) h.prepend(this.el); this.resize(); }
  redraw() { this.dirty = true; }
  resize() { const w = this.host?.clientWidth ?? 0, h = this.host?.clientHeight ?? 0; if (!w || !h) return; renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h, false); this.cam.aspect = w / h; this.dirty = true; }
  get orbit() { return this.orbits[this.mode]; }
  setMode(m: Mode) { if (this.mode !== m) { this.gizmo(null); this.cursor.visible = false; } this.mode = m; this.scenes[m].add(this.proxy, this.tc.getHelper(), this.cursor); this.dirty = true; }
  private place() { const o = this.orbit; o.ph = Math.min(Math.PI - 0.02, Math.max(0.02, o.ph)); this.cam.fov = o.fov; this.cam.position.set(o.t.x + o.d * Math.sin(o.ph) * Math.sin(o.th), o.t.y + o.d * Math.cos(o.ph), o.t.z + o.d * Math.sin(o.ph) * Math.cos(o.th)); this.cam.lookAt(o.t); this.cam.near = Math.max(0.01, o.d * 0.01); this.cam.far = 600; this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld(); }
  rotate(dx: number, dy: number) { this.orbit.th -= dx * 0.008; this.orbit.ph -= dy * 0.008; this.moved(); }
  pan(dx: number, dy: number) { const o = this.orbit, k = 2 * o.d * Math.tan(o.fov * D / 2) / (this.host?.clientHeight || 1); o.t.addScaledVector(new T.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 0), -dx * k).addScaledVector(new T.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 1), dy * k); this.moved(); }
  zoom(f: number) { this.orbit.d = Math.min(60, Math.max(0.3, this.orbit.d * f)); this.moved(); }
  private moved() { this.place(); this.dirty = true; if (this.mode === 'stage') this.onCam(); }
  camState() { this.place(); const o = this.orbits.stage; return { pos: [this.cam.position.x, this.cam.position.y, this.cam.position.z] as V3, target: o.t.toArray() as V3, fov: o.fov }; }
  setCam(c: Scene['cam']) { const o = this.orbits.stage, p = v3(c.pos).sub(v3(c.target)), s = new T.Spherical().setFromVector3(p); o.t = v3(c.target); o.d = s.radius; o.ph = s.phi; o.th = s.theta; o.fov = c.fov; this.dirty = true; }
  frame() { const o = this.orbit, b = new T.Box3(); if (this.mode === 'material') { o.t.set(0, 0, 0); o.d = 5.8; } else { if (this.mode === 'paint') b.setFromObject(this.po); else if (this.mode === 'model') b.setFromObject(this.clay); else { const s = this.last && this.objs.get(this.last.sel); if (s) b.setFromObject(s.m); else this.objs.forEach(x => x.m.visible && b.expandByObject(x.m)); } if (b.isEmpty()) return; const r = b.getSize(new T.Vector3()).length() / 2; b.getCenter(o.t); o.d = r / Math.sin(o.fov * D / 2) * 1.22; } this.moved(); }
  // ---- içerik
  setMaterial(t: MatTex) { const g = previewGeo(this.shape, true); if (this.pm.geometry !== g.geo) this.pm.geometry = g.geo; bind(this.pm.material, t, g.tile); this.dirty = true; }
  setClay(t: Tri) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(t.pos, 3)); g.setAttribute('normal', new T.BufferAttribute(t.nor, 3)); g.setIndex(new T.BufferAttribute(t.idx, 1)); this.clay.geometry.dispose(); this.clay.geometry = g; this.clay.visible = t.idx.length > 0; this.dirty = true; }
  setPaint(o: Obj | undefined, doc: Doc, stroke?: Live2) { const l = o && liveOf(o); this.po.visible = !!l; if (o && l) { if (this.po.geometry !== l.geo) this.po.geometry = l.geo; const t = surface(o, doc.materials, stroke); if (t) bind(this.po.material, t); this.po.scale.set(...o.scale); } this.dirty = true; }
  private uvGeo(l: Live, tile: number) { if (tile === 1) return l.geo; const g = new T.BufferGeometry(); g.setAttribute('position', l.geo.attributes.position); g.setAttribute('normal', l.geo.attributes.normal); g.setIndex(l.geo.index); const u = l.data.uv.map(v => v * tile); g.setAttribute('uv', new T.BufferAttribute(u, 2)); g.boundingSphere = l.geo.boundingSphere; g.boundingBox = l.geo.boundingBox; g.boundsTree = l.bvh; return g; }
  setStage(doc: Doc, sel: string) {
    this.last = { doc, sel }; const s = doc.scene, S = this.scenes.stage, ids = new Set(doc.objects.map(o => o.id)); for (const [k, x] of this.objs) if (!ids.has(k)) { S.remove(x.m); this.objs.delete(k); }
    for (const o of doc.objects) { let x = this.objs.get(o.id); if (!x) { const m = new T.Mesh(new T.BufferGeometry(), physical()); m.castShadow = m.receiveShadow = true; m.userData.id = o.id; x = { m, tile: 0, live: null }; this.objs.set(o.id, x); S.add(m); } const l = liveOf(o) ?? null; x.m.visible = o.visible && !!l; if (!l) continue; const d = direct(o), tile = d?.tile ?? 1; if (x.live !== l || x.tile !== tile) { x.m.geometry = this.uvGeo(l, tile); x.live = l; x.tile = tile; } const mt = d && findMat(d.mat, doc.materials), t = mt ? matTex(mt) : surface(o, doc.materials); if (t) bind(x.m.material, t); if (this.gz !== o.id || !this.tc.dragging) { x.m.position.set(...o.pos); x.m.rotation.set(o.rot[0] * D, o.rot[1] * D, o.rot[2] * D); x.m.scale.set(...o.scale); } }
    this.floor.visible = s.floor; this.grid.visible = !s.floor; const fm = findMat(s.floorMat, doc.materials); const fp = this.floor.material; if (fm) { const u = this.floor.geometry.attributes.uv, q = this.floor.geometry.attributes.position; if (u.getX(1) !== Math.fround(140 * s.floorTile)) { for (let i = 0; i < u.count; i++) u.setXY(i, q.getX(i) * 0.5 * s.floorTile, -q.getZ(i) * 0.5 * s.floorTile); u.needsUpdate = true; } bind(fp, matTex(fm)); fp.color.set(0xffffff); } else { fp.map = fp.normalMap = fp.roughnessMap = fp.metalnessMap = fp.aoMap = fp.emissiveMap = fp.displacementMap = null; fp.color.set(s.floorColor); fp.emissive.set(0); fp.clearcoat = fp.sheen = 0; } fp.roughness = fm ? 1 : 0.75; fp.metalness = fm ? 1 : 0; fp.needsUpdate = true;
    const li = new Set(s.lights.map(l => l.id)); for (const [k, x] of this.lights) if (!li.has(k) || s.lights.find(l => l.id === k) !== x.src) { S.remove(x.l, x.dot); if ('target' in x.l) S.remove(x.l.target as T.Object3D); x.l.dispose(); this.lights.delete(k); }
    for (const l of s.lights) if (!this.lights.has(l.id)) { const x = makeLight(l); x.position.set(...l.pos); if ('target' in x) { (x.target as T.Object3D).position.set(...l.target); S.add(x.target as T.Object3D); } else x.lookAt(v3(l.target)); x.visible = l.on; const dot = new T.Mesh(l.k === 'area' ? new T.PlaneGeometry(l.size, l.size) : new T.SphereGeometry(0.08, 16, 12), new T.MeshBasicMaterial({ color: l.color, side: T.DoubleSide, toneMapped: false, transparent: true, opacity: l.on ? (l.k === 'area' ? 0.35 : 0.9) : 0.15 })); dot.position.copy(x.position); if (l.k === 'area') dot.lookAt(v3(l.target)); dot.userData.light = l.id; S.add(x, dot); this.lights.set(l.id, { l: x, dot, src: l }); }
    const h = sel && this.objs.get(sel); this.box.visible = !!h && h.m.visible; if (h) this.box.box.setFromObject(h.m); this.dirty = true;
  }
  meshOf(id: string) { return this.objs.get(id)?.m; }
  stageScene() { return this.scenes.stage; }
  // ---- tutamaç
  private gz = '';
  gizmo(at: { id: string; pos: V3; rot?: V3; scale?: V3 } | null, mode: 'translate' | 'rotate' | 'scale' = 'translate', snap = false) { if (!at) { this.gz = ''; this.tc.detach(); this.dirty = true; return; } if (!this.tc.dragging) { this.proxy.position.set(...at.pos); this.proxy.rotation.set(...(at.rot ?? [0, 0, 0]).map(x => x * D) as V3); this.proxy.scale.set(...at.scale ?? [1, 1, 1]); } this.gz = at.id; if (this.tc.object !== this.proxy) this.tc.attach(this.proxy); this.tc.setMode(mode); this.tc.setSpace(mode === 'translate' ? 'world' : 'local'); this.tc.setTranslationSnap(snap ? 0.1 : null); this.tc.setRotationSnap(snap ? 15 * D : null); this.tc.setScaleSnap(snap ? 0.1 : null); this.dirty = true; }
  dragObject(o: T.Object3D) { const x = this.objs.get(this.gz); if (x) { x.m.position.copy(o.position); x.m.rotation.copy(o.rotation); x.m.scale.copy(o.scale); this.box.box.setFromObject(x.m); } this.dirty = true; }
  get onGizmoAxis() { return !!this.tc.object && !!this.tc.axis; }
  // ---- ışın
  private rc = new T.Raycaster();
  private ray(e: { clientX: number; clientY: number }) { const r = this.el.getBoundingClientRect(); this.place(); this.rc.setFromCamera(new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.cam); (this.rc as unknown as { firstHitOnly: boolean }).firstHitOnly = true; return this.rc; }
  hit(e: { clientX: number; clientY: number }): Hit | null {
    const l = this.mode === 'paint' ? [this.po] : this.mode === 'model' ? [this.clay] : this.mode === 'stage' ? [...this.objs.values()].map(x => x.m).filter(m => m.visible) : [this.pm]; l.forEach(m => m.updateMatrixWorld()); const h = this.ray(e).intersectObjects(l, false)[0]; if (!h?.face) return null; const m = h.object as T.Mesh, n = new T.Vector3(), g = m.geometry.attributes, b = h.barycoord ?? new T.Vector3(1, 0, 0), i = [h.face.a, h.face.b, h.face.c]; n.set(0, 0, 0); i.forEach((v, k) => n.addScaledVector(new T.Vector3().fromBufferAttribute(g.normal as T.BufferAttribute, v), b.getComponent(k))); n.normalize(); const wn = n.clone().transformDirection(m.matrixWorld); return { p: m.worldToLocal(h.point.clone()), n, world: h.point, wn, dist: h.distance, isl: g.isl ? g.isl.getX(h.face.a) : 0, obj: String(m.userData.id ?? '') };
  }
  hitLight(e: { clientX: number; clientY: number }): string | null { const l = [...this.lights.values()].map(x => x.dot); return (this.ray(e).intersectObjects(l, false)[0]?.object.userData.light as string) ?? null; }
  /** Fare noktasının, verilen noktadan geçen ekrana paralel düzlemdeki yeri. */
  onPlane(e: { clientX: number; clientY: number }, at: T.Vector3) { const n = new T.Vector3(); this.cam.getWorldDirection(n); return this.ray(e).ray.intersectPlane(new T.Plane().setFromNormalAndCoplanarPoint(n, at), new T.Vector3()); }
  showCursor(h: { world: T.Vector3; wn: T.Vector3 } | null, r = 0.1, color = 0xffffff) { this.cursor.visible = !!h; if (h) { this.cursor.position.copy(h.world).addScaledVector(h.wn, 0.004); this.cursor.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), h.wn); this.cursor.scale.setScalar(r); (this.cursor.material as T.LineBasicMaterial).color.set(color); } this.dirty = true; }
  // ---- çizim
  lightScene(S: T.Scene, s: Scene | null, tracing = false) { const k = s?.env ?? this.env, rot = (s?.envRot ?? this.envRot) * D; S.environment = tracing ? envTexture(k) : envMap(k); S.environmentIntensity = s?.envPower ?? 1; S.environmentRotation.set(0, rot, 0); S.backgroundRotation.set(0, rot, 0); S.background = s?.back === 'env' ? envTexture(k) : s?.back === 'color' ? new T.Color(s.backColor) : null; S.backgroundBlurriness = s?.back === 'env' ? s.blur : 0; S.backgroundIntensity = s?.back === 'env' ? s.envPower : 1; }
  render() { this.place(); const S = this.scenes[this.mode], s = this.mode === 'stage' ? this.last?.doc.scene ?? null : null; this.lightScene(S, s); S.environmentIntensity = this.mode === 'model' ? 0.6 : S.environmentIntensity; renderer.toneMapping = LOOK[s?.look ?? 'neutral']; renderer.toneMappingExposure = s?.exposure ?? 1; renderer.setRenderTarget(null); const bg = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() || '#121214'; renderer.setClearColor(new T.Color(bg), 1); renderer.render(S, this.cam); }
  /** Küçük resim ya da ışın izleme için yardımcıları gizler. */
  clean<R>(f: () => R): R { const h = this.tc.getHelper(), l: T.Object3D[] = [h, this.cursor, this.box, this.grid, this.proxy, ...[...this.lights.values()].map(x => x.dot)], was = l.map(x => x.visible), par = l.map(x => x.parent); l.forEach(x => { x.visible = false; x.parent?.remove(x); }); try { return f(); } finally { l.forEach((x, i) => { x.visible = was[i]; par[i]?.add(x); }); this.dirty = true; } }
  thumb(w: number, h: number): string { this.clean(() => { this.render(); const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!, a = this.el.width / this.el.height, sw = a > w / h ? this.el.height * w / h : this.el.width, sh = sw * h / w; g.drawImage(this.el, (this.el.width - sw) / 2, (this.el.height - sh) / 2, sw, sh, 0, 0, w, h); this.shot = c.toDataURL('image/jpeg', 0.82); }); return this.shot; }
  private shot = '';
}
export const shapeName = (s: Shape) => s.name;
