// Uygulamanın ortak durumu ve çalışma alanlarının paylaştığı işler.
import { kept, PREFIX } from './files';
import * as T from 'three';
import type { Asset, Layer, Light, Material, Model, Obj, Scene, Shape } from './types';
import { uid } from './types';
import { Store } from './store';
import { View } from './view';
import { ensure, bake, liveOf, meshKey, primitive, register, keepOnly, importModel, type Prim } from './mesh';
import { dispose, findMat, keepSurf, keepTex, newLayer, quality, retarget, texBytes, trimGraphs, type Brush } from './paint';
import { fromLib } from './presets';
import { images } from './graph';
import { loadImage, refs } from './io';
import { t, tl } from './i18n';
import { PRESETS } from './presets';
import { toast } from './ui';
export type WsId = 'mat' | 'photo' | 'model' | 'paint' | 'stage';
export interface Prefs { theme: '' | 'system' | 'light' | 'dark'; lang: '' | 'en' | 'tr' | 'de'; matQ: number; paintQ: number; brush: Brush; split: number; detail: number }
const KEY = PREFIX + 'prefs', DEF: Prefs = { theme: '', lang: '', matQ: 1024, paintQ: 2048, split: 0.46, detail: 96, brush: { size: 0.12, hard: 0.4, flow: 1, tip: 'soft', color: '#c8553d', value: 1, sym: false, erase: false } };
export const prefs: Prefs = (() => { try { const s = JSON.parse(kept('prefs') ?? '{}'); return { ...DEF, ...s, brush: { ...DEF.brush, ...s.brush } }; } catch { return { ...DEF, brush: { ...DEF.brush } }; } })(); quality.mat = prefs.matQ;
let pt = 0; export const persist = () => { clearTimeout(pt); pt = window.setTimeout(() => localStorage.setItem(KEY, JSON.stringify(prefs)), 200); };
export const s = new Store(); export const view = new View();
export const A = { ws: 'mat' as WsId, ui: () => { }, sync: () => { }, busy: (_: boolean) => { }, go: (_: WsId) => { } };
export const libName = (key: string) => tl(PRESETS.find(p => p.key === key)!.n);

// ---- malzemeler
/** Kütüphane malzemesini projeye alır (zaten varsa onu verir). */
export function useLib(key: string): { id: string; add: Material[] } { const o = s.doc.materials.find(m => m.key === key); if (o) return { id: o.id, add: [] }; const m = fromLib(key, libName(key)); return { id: m.id, add: [m] }; }
export function addMaterial(m: Material) { s.commit({ ...s.doc, materials: [...s.doc.materials, m] }, '', { mat: m.id }); }
export function removeMaterial(id: string) { const d = s.doc; s.commit({ ...d, materials: d.materials.filter(m => m.id !== id), objects: d.objects.map(o => o.layers.some(l => l.mat === id) ? { ...o, layers: o.layers.map(l => l.mat === id ? { ...l, mat: null, color: '#8a8a8e' } : l) } : o), scene: d.scene.floorMat === id ? { ...d.scene, floorMat: null } : d.scene }); }
export async function addImage(name: string, mime: string, data: Uint8Array): Promise<string> { const id = uid(), a: Asset = { t: 'image', name, mime, data }; await loadImage(id, a as Extract<Asset, { t: 'image' }>); if (mime !== 'image/vnd.radiance' && !images.has(id)) throw new Error('image'); s.assets.set(id, a); return id; }
/** Malzemeyi seçili nesneye uygular: temel dolgu varsa değiştirir, yoksa katman ekler. */
export function applyMat(id: string, add: Material[] = [], fresh = false) {
  const o = s.obj; if (!o) return; const doc = { ...s.doc, materials: [...s.doc.materials, ...add] }, name = doc.materials.find(m => m.id === id)?.name ?? ''; const cur = o.layers.find(l => l.id === s.sel.layer) ?? o.layers.at(-1), re = !fresh && cur?.kind === 'fill';
  const layers = re ? o.layers.map(l => l === cur ? { ...l, mat: id, name, color: '#ffffff', height: l.mat ? l.height : 0 } : l) : [...o.layers, newLayer('fill', name, { mat: id, color: '#ffffff' })]; s.commit({ ...doc, objects: doc.objects.map(x => x.id === o.id ? { ...x, layers } : x) }, '', { layer: re ? cur!.id : layers.at(-1)!.id });
}
// ---- nesneler
export const newObj = (name: string, o: Partial<Obj> = {}): Obj => ({ id: uid(), name, mesh: '', model: null, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], visible: true, layers: [], res: prefs.paintQ, ...o });
/** Üst üste binmesin diye yanına koyar. */
const spot = (): [number, number, number] => { const n = s.doc.objects.length; return n ? [(n % 2 ? 1 : -1) * Math.ceil(n / 2) * 2.2, 0, 0] : [0, 0, 0]; };
export async function addPrimitive(k: Prim): Promise<Obj> { A.busy(true); try { const id = 'prim-' + k; let mesh = (s.assets.get(id) as Extract<Asset, { t: 'mesh' }> | undefined)?.mesh; if (!mesh) { mesh = await primitive(k); s.assets.set(id, { t: 'mesh', mesh }); } register(id, mesh); const o = newObj(t(k), { mesh: id, pos: spot() }); s.commit({ ...s.doc, objects: [...s.doc.objects, o] }, '', { obj: o.id, light: '', shape: '' }); return o; } finally { A.busy(false); } }
export async function addFile(name: string, data: Uint8Array): Promise<void> { A.busy(true); try { const l = await importModel(name, data), objs: Obj[] = []; for (const x of l) { const id = uid(); s.assets.set(id, { t: 'mesh', mesh: x.mesh }); register(id, x.mesh); objs.push(newObj(x.name, { mesh: id })); } s.commit({ ...s.doc, objects: [...s.doc.objects, ...objs] }, '', { obj: objs[0].id, light: '', shape: '' }); } finally { A.busy(false); } }
export const newShape = (k: Shape['k'], o: Partial<Shape> = {}): Shape => ({ id: uid(), name: t(k), k, op: 'add', pos: [0, 0.8, 0], rot: [0, 0, 0], size: k === 'torus' ? [0.7, 0.18, 0.7] : k === 'capsule' ? [0.35, 0.8, 0.35] : k === 'clay' ? [1, 1, 1] : [0.6, 0.6, 0.6], round: k === 'box' || k === 'cylinder' ? 0.15 : 0, blend: 0.12, mirror: false, visible: true, ...o });
export function addModel(): Obj { const sh = newShape('sphere', { size: [0.8, 0.8, 0.8] }), o = newObj(t('model3'), { model: { shapes: [sh], res: prefs.detail }, pos: spot() }); s.commit({ ...s.doc, objects: [...s.doc.objects, o] }, '', { obj: o.id, shape: sh.id, light: '' }); return o; }
export const setModel = (f: (m: Model) => Model, tag = '', shape?: string) => { const o = s.obj; if (o?.model) s.setObj(o.id, x => ({ ...x, model: f(x.model!) }), tag, shape !== undefined ? { shape } : undefined); };
export const setShape = (id: string, p: Partial<Shape>, tag = '') => setModel(m => ({ ...m, shapes: m.shapes.map(x => x.id === id ? { ...x, ...p } : x) }), tag);
export const setLayer = (id: string, p: Partial<Layer>, tag = '') => { const o = s.obj; if (o) s.setObj(o.id, x => ({ ...x, layers: x.layers.map(l => l.id === id ? { ...l, ...p } : l) }), tag); };
export const removeObj = (id: string) => { s.commit({ ...s.doc, objects: s.doc.objects.filter(o => o.id !== id) }); };
export const dupObj = (id: string) => { const o = s.doc.objects.find(x => x.id === id); if (!o) return; const n: Obj = { ...o, id: uid(), pos: [o.pos[0] + 0.6, o.pos[1], o.pos[2] + 0.6], layers: o.layers.map(l => ({ ...l, id: uid() })) }; s.commit({ ...s.doc, objects: [...s.doc.objects, n] }, '', { obj: n.id }); };
export const setScene = (p: Partial<Scene>, tag = '') => s.setScene(p, tag);
export const setLight = (id: string, p: Partial<Light>, tag = '') => setScene({ lights: s.doc.scene.lights.map(l => l.id === id ? { ...l, ...p } : l) }, tag);

/** Kil modellerin UV'li ağını, taşınan boyayı ve gereken aşınma haritalarını hazırlar. */
let run = 0;
export async function ready(all: boolean) {
  const n = ++run, list = all ? s.doc.objects.filter(o => o.visible) : s.obj ? [s.obj] : []; const slow = list.some(o => o.model && !liveOf(o)); if (slow) A.busy(true);
  try { for (const o of list) { await ensure(o); if (n !== run) return; } } catch (e) { console.error(e); toast(String(e), true); } finally { if (slow) A.busy(false); }
  let doc = s.doc; for (const o of doc.objects) { const r = retarget(o); if (r) doc = { ...doc, objects: doc.objects.map(x => x.id === o.id ? r : x) }; } if (doc !== s.doc) { const d = s.dirty; s.commit(doc, 'retarget'); s.seal(); if (!d) s.markSaved(); }
  for (const o of list) { const l = liveOf(o); if (l && !l.bake && o.layers.length && (A.ws === 'paint' ? true : o.layers.some(y => y.mask?.gen))) bake(l, () => { A.sync(); A.ui(); }); }
  A.sync();
}
/** Geçmişte de kullanılmayan ağ ve dokuları bırakır. */
export function sweep() { const mesh = new Set<string>(), tex = new Set<string>(), mats = new Set<string>(), objs = new Set(s.doc.objects.map(o => o.id)); while (texBytes() > 900e6 && s.depth > 3) { s.onTrim = () => { }; s.dropOldest(2); collect(); keepTex(tex); } function collect() { mesh.clear(); tex.clear(); for (const d of s.alive()) { const r = refs(d); r.mesh.forEach(x => mesh.add(x)); r.tex.forEach(x => tex.add(x)); d.objects.forEach(o => mesh.add(meshKey(o))); } } collect(); s.onTrim = sweep; keepOnly(mesh); keepTex(tex); keepSurf(objs); for (const m of s.doc.materials) mats.add(m.id); for (const o of s.doc.objects) for (const l of o.layers) if (l.mat && findMat(l.mat, s.doc.materials)) mats.add(l.mat); trimGraphs(A.ws === 'mat' || A.ws === 'photo' ? s.sel.mat : '', mats); }
s.onTrim = () => { if (s.doc) sweep(); };
export const redoSurface = (id: string) => dispose(id);
export { T };
