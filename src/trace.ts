// Gerçekçi render: ışın izleme, ekran kartında, kademeli olarak keskinleşir.
import * as T from 'three';
import { WebGLPathTracer, PhysicalCamera } from 'three-gpu-pathtracer';
import type { Scene } from './types';
import { renderer, rt } from './gpu';
import { develop, type View } from './view';
let pt: WebGLPathTracer | null = null;
export interface Job { stop(): void; pause(p: boolean): void; readonly samples: number; pixels(): ImageData; done: Promise<void> }
type Inner = { _pathTracer: { setSize(w: number, h: number): void; reset(): void; target: T.WebGLRenderTarget; material: { textures: { hashes: unknown[] }; dispose(): void } } };
export function trace(view: View, s: Scene, w: number, h: number, max: number, onTick: (n: number) => void): Job {
  view.paused = true; const warn = console.warn; console.warn = (...a) => { if (!String(a[0]).includes('deprecated')) warn(...a); }; pt ??= new WebGLPathTracer(renderer); console.warn = warn; const p = pt, inner = p as unknown as Inner;
  p.synchronizeRenderSize = false; p.renderToCanvas = false; p.rasterizeScene = false; p.renderDelay = 0; p.minSamples = 0; p.fadeDuration = 0; p.bounces = 6; p.filterGlossyFactor = 0.4; p.textureSize.set(2048, 2048); const t = Math.max(1, Math.ceil(w * h / 700000)); p.tiles.set(t, t);
  const c = new PhysicalCamera(s.cam.fov, w / h, 0.02, 400); c.position.set(...s.cam.pos); c.lookAt(new T.Vector3(...s.cam.target)); c.fStop = s.cam.fstop > 0 ? s.cam.fstop : 1e6; c.focusDistance = new T.Vector3(...s.cam.pos).distanceTo(new T.Vector3(...s.cam.target)); c.updateMatrixWorld(); c.updateProjectionMatrix();
  const S = view.stageScene(); inner._pathTracer.material.textures.hashes?.fill(null); view.clean(() => { view.lightScene(S, s, true); const hid: T.Object3D[] = []; S.traverse(o => { if (o instanceof T.Light && !o.visible) hid.push(o); }); const par = hid.map(o => o.parent); hid.forEach(o => o.parent?.remove(o)); const col = S.background; if (col instanceof T.Color) { const g = col.clone(); S.background = g; } inner._pathTracer.setSize(w, h); p.setScene(S, c); hid.forEach((o, i) => par[i]?.add(o)); }); inner._pathTracer.setSize(w, h);
  let on = true, held = false, ok: () => void; const done = new Promise<void>(r => ok = r), tick = () => { if (!on) return; if (!held) { const t0 = performance.now(); do p.renderSample(); while (performance.now() - t0 < 12 && p.samples < max); onTick(p.samples); if (p.samples >= max) { ok(); return; } } requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  return { get samples() { return p.samples; }, stop() { on = false; view.paused = false; view.redraw(); ok(); }, pause(x) { held = x; }, done, pixels() { const r = rt(w, 'rgba8', { h, clamp: true }); develop(p.target.texture, s.look, s.exposure, r); const b = new Uint8Array(w * h * 4); renderer.readRenderTargetPixels(r, 0, 0, w, h, b); r.dispose(); const im = new ImageData(w, h); for (let y = 0; y < h; y++) im.data.set(b.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4); return im; } };
}
