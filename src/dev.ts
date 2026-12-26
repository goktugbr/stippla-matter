import { PRESETS, libMaterial } from './presets';
import { matThumb, bind, physical, previewGeo, envMap, snapshot } from './matview';
import { Graph } from './graph';
import * as T from 'three';
const q = new URLSearchParams(location.search), only = q.get('k')?.split(',');
const g = new Graph(+(q.get('r') ?? 512));
for (const p of PRESETS) { if (only && !only.includes(p.key)) continue; const d = document.createElement('div'); d.style.cssText = 'display:inline-block;margin:4px;text-align:center'; try { const m = libMaterial(p.key, p.n[0]); d.append(matThumb(m, 180)); if (q.get('plane')) { g.trim(); const t = g.eval(m), s = new T.Scene(), c = new T.PerspectiveCamera(30, 1.4, 0.1, 20), pg = previewGeo('plane', true), me = new T.Mesh(pg.geo, physical()); bind(me.material, t, pg.tile); s.add(me); s.environment = envMap('studio'); c.position.set(0, 2.6, 2.9); c.lookAt(0, 0, 0.1); d.append(snapshot(s, c, 420, 300)); } } catch (e) { d.append(String(e)); } d.append(document.createElement('br'), p.key); document.body.append(d); await new Promise(r => setTimeout(r)); }
document.title = 'done';
