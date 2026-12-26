// Katmanları tek yüzeyde birleştirir; fırça darbelerini UV uzayında çizer.
import * as T from 'three';
import type { Asset, Blend, Gen, Layer, Material, Obj } from './types';
import { uid } from './types';
import { clearRt, dataTex, readRgba8, renderer, rt, run, copy, type U } from './gpu';
import { Graph, type MatTex } from './graph';
import { gbuf, liveById, liveOf, meshKey, transfer, type Live } from './mesh';
import { libMaterial } from './presets';

// ---- doku deposu (boya ve maske): kimlik → ekran kartı dokusu. İçerik asla değişmez.
export const texs = new Map<string, { rt: T.WebGLRenderTarget; ch: 1 | 4 }>();
export function loadTex(id: string, a: Extract<Asset, { t: 'tex' }>) { if (texs.has(id)) return; const d = dataTex(a.data, a.w, a.ch), r = rt(a.w, a.ch === 1 ? 'r8' : 'rgba8', { clamp: true }); copy(d, r); d.dispose(); texs.set(id, { rt: r, ch: a.ch }); }
export function readTex(id: string): Extract<Asset, { t: 'tex' }> | null { const t = texs.get(id); if (!t) return null; const w = t.rt.width, r = t.ch === 1 ? rt(w, 'rgba8') : t.rt; if (t.ch === 1) copy(t.rt.texture, r, 1); const b = readRgba8(r); if (t.ch === 1) { r.dispose(); const g = new Uint8Array(w * w); for (let i = 0; i < g.length; i++) g[i] = b[i * 4]; return { t: 'tex', w, ch: 1, data: g }; } return { t: 'tex', w, ch: 4, data: b }; }
export function keepTex(ids: Set<string>) { for (const [k, t] of texs) if (!ids.has(k)) { t.rt.dispose(); texs.delete(k); } }
export const texBytes = () => [...texs.values()].reduce((s, t) => s + t.rt.width ** 2 * t.ch, 0);

// ---- malzeme dokuları
const graphs = new Map<string, Graph>();
export const quality = { mat: 1024 };
/** Malzemenin çıktı dokuları; kütüphane malzemesi de olur. */
export function matTex(m: Material, size = quality.mat): MatTex { let g = graphs.get(m.id); if (g && g.size !== size) { g.dispose(); g = undefined; } if (!g) { g = new Graph(size); graphs.set(m.id, g); } return g.eval(m); }
export const graphOf = (id: string) => graphs.get(id);
export function trimGraphs(active: string, used: Set<string>) { for (const [k, g] of graphs) { if (!used.has(k)) { g.dispose(); graphs.delete(k); } else if (k !== active) g.trim(); } }
export const findMat = (id: string | null, list: Material[]): Material | null => !id ? null : id.startsWith('lib:') ? libMaterial(id.slice(4), '') : list.find(m => m.id === id) ?? null;

export const newLayer = (kind: Layer['kind'], name: string, o: Partial<Layer> = {}): Layer => ({ id: uid(), name, kind, visible: true, opacity: 1, blend: 'normal', mat: null, color: '#b04a3a', rough: 0.5, metal: 0, height: 0, proj: 'box', tile: 1.5, angle: 0, ch: { c: true, r: true, m: true, h: true }, mask: null, tex: null, ...o });
export const newGen = (k: Gen['k']): Gen => ({ k, amount: k === 'gradient' || k === 'top' ? 0.5 : 0.6, soft: k === 'edges' || k === 'cavity' ? 0.12 : 0.2, breakup: k === 'noise' ? 0 : 0.6, scale: 4, invert: false });

const LIB = `
float h13(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float n3(vec3 p){ vec3 i=floor(p), f=p-i; f=f*f*(3.-2.*f); return mix(mix(mix(h13(i),h13(i+vec3(1,0,0)),f.x),mix(h13(i+vec3(0,1,0)),h13(i+vec3(1,1,0)),f.x),f.y),mix(mix(h13(i+vec3(0,0,1)),h13(i+vec3(1,0,1)),f.x),mix(h13(i+vec3(0,1,1)),h13(i+vec3(1,1,1)),f.x),f.y),f.z); }
float f3(vec3 p){ float a=.5,t=0.; for(int i=0;i<6;i++){ t+=a*n3(p); p=p*2.03+17.1; a*=.55; } return t/1.05; }
vec3 enc(vec3 c){ return mix(c*12.92,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c)); }
vec3 dec(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }`;
const MASK = `uniform int mb; uniform bool hasM; uniform sampler2D mt; uniform int gk; uniform float ga; uniform float gs; uniform float gb; uniform float gc; uniform bool gi; uniform sampler2D bk; uniform vec2 yr;
float maskAt(vec2 uv, vec3 p, vec3 n){ float m= mb==1?1.:0.; if(gk>=0){ vec4 b=texture(bk,uv); float nz=f3(p*gc*2.5+7.3); float v= gk==0? pow(b.g,.6) : gk==1? max(b.b,(1.-b.r)*.9) : gk==2? n.y*.5+.5 : gk==3? clamp((nz-.5)*2.2+.5,0.,1.) : clamp((p.y-yr.x)/max(yr.y-yr.x,1e-4),0.,1.); v+=(nz-.5)*gb*(gk<2? .9*smoothstep(0.,.15,v) : 1.2); float t=1.-ga; float s=max(gs,.004)*.6; float g=smoothstep(t-s,t+s,v)*step(.0001,ga); if(gi) g=1.-g; m= mb==1? m*g : max(m,g); } if(hasM){ float q=texture(mt,uv).r; m= gk>=0? clamp(m+(q-.5)*2.*step(.004,abs(q-.5)),0.,1.) : q; } return clamp(m,0.,1.); }`;
const LAYER = LIB + MASK + `
uniform sampler2D A; uniform sampler2D B; uniform sampler2D P; uniform sampler2D N; uniform sampler2D mc; uniform sampler2D mo; uniform sampler2D mh; uniform sampler2D pt;
uniform int src; uniform vec3 col; uniform float rough; uniform float metal; uniform float hc; uniform bool box; uniform float tile; uniform float ang; uniform float hs; uniform float op; uniform int bl; uniform vec4 ch;
layout(location=0) out vec4 oa; layout(location=1) out vec4 ob;
vec2 R(vec2 u){ float c=cos(ang),s=sin(ang); return mat2(c,s,-s,c)*u; }
void S(vec2 uv, vec3 p, vec3 n, out vec3 c, out vec4 o, out float h){ if(!box){ vec2 u=R(uv-.5)*tile+.5; c=texture(mc,u).rgb; o=texture(mo,u); h=texture(mh,u).r; return; }
 vec3 w=pow(abs(n),vec3(8.)); w/=w.x+w.y+w.z; float k=tile*.5; vec2 x=R(vec2(n.x>0.?-p.z:p.z,p.y))*k+.5, y=R(vec2(p.x,n.y>0.?-p.z:p.z))*k+.5, z=R(vec2(n.z>0.?p.x:-p.x,p.y))*k+.5; vec2 dx=dFdx(p.xy)*0.+vec2(0); float l=0.; vec2 e=vec2(textureSize(mc,0)); vec3 q=max(abs(dFdx(p)),abs(dFdy(p))); l=log2(max(max(q.x,max(q.y,q.z))*k*e.x,1.)); if(l>6.) l=0.; h=w.x*textureLod(mh,x,l).r+w.y*textureLod(mh,y,l).r+w.z*textureLod(mh,z,l).r; c=w.x*textureLod(mc,x,l).rgb+w.y*textureLod(mc,y,l).rgb+w.z*textureLod(mc,z,l).rgb; o=w.x*textureLod(mo,x,l)+w.y*textureLod(mo,y,l)+w.z*textureLod(mo,z,l); }
void main(){ vec4 a=texture(A,vUv), b=texture(B,vUv); vec3 p=texture(P,vUv).xyz, n=texture(N,vUv).xyz; vec3 c=col; vec4 o=vec4(1.,rough,metal,1.); float h=.5; float m=maskAt(vUv,p,n)*op;
 if(src==1){ S(vUv,p,n,c,o,h); c=enc(c)*col; } if(src==2){ vec4 q=texture(pt,vUv); c=q.rgb; m*=q.a; }
 vec3 x=a.rgb, r=c; if(bl==1) r=x*c; else if(bl==2) r=1.-(1.-x)*(1.-c); else if(bl==3) r=mix(2.*x*c,1.-2.*(1.-x)*(1.-c),step(.5,x)); else if(bl==4) r=min(x+c,1.);
 oa=vec4(mix(x,r,m*ch.x),1.); float hn=b.z; if(src==1) hn=mix(hn,(h-.5)*hs,m*ch.w); hn+=hc*m*ch.w; ob=vec4(mix(b.x,o.g,m*ch.y),mix(b.y,o.b,m*ch.z),hn,src==1? mix(b.w,o.r,m*ch.w) : b.w); }`;
const one = new T.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1); one.needsUpdate = true;
const BL: Blend[] = ['normal', 'multiply', 'screen', 'overlay', 'add'], GK: Gen['k'][] = ['edges', 'cavity', 'top', 'noise', 'gradient'];
const hex = (h: string) => { const n = parseInt(h.slice(1), 16); return new T.Vector3((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const maskU = (l: Layer, lv: Live, paint?: T.Texture | null): U => { const m = l.mask, g = m?.gen, mt = paint ?? (m?.tex ? texs.get(m.tex)?.rt.texture : null) ?? null; return { mb: m ? m.base : 1, hasM: !!m && !!mt, mt: mt ?? one, gk: m && g ? GK.indexOf(g.k) : -1, ga: g?.amount ?? 0, gs: g?.soft ?? 0.1, gb: g?.breakup ?? 0, gc: g?.scale ?? 1, gi: g?.invert ?? false, bk: lv.bake?.texture ?? one, yr: new T.Vector2(lv.lo, lv.hi) }; };

interface Surf { tex: MatTex; key: string; size: number }
const surfs = new Map<string, Surf>();
/** Tek tam kaplayan dolgu: dokuyu yeniden örneklemeden, doğrudan karo olarak kullan. */
export function direct(o: Obj): Layer | null { const v = o.layers.filter(l => l.visible); const l = v[0]; return v.length === 1 && l.kind === 'fill' && l.mat && l.proj === 'uv' && !l.mask && l.opacity === 1 && !l.angle && l.height === 0 && l.color === '#ffffff' && l.ch.c && l.ch.r && l.ch.m && l.ch.h ? l : null; }
export interface Live2 { layer: string; tex: T.Texture; mask: boolean }
/** Nesnenin yüzey dokuları. stroke: sürmekte olan darbenin geçici dokusu. */
export function surface(o: Obj, mats: Material[], stroke?: Live2, size = o.res): MatTex | null {
  const lv = liveOf(o); if (!lv) return null; const layers = o.layers.filter(l => l.visible), mt = new Map<string, MatTex>(); for (const l of layers) { const m = l.kind === 'fill' ? findMat(l.mat, mats) : null; if (m) mt.set(l.id, matTex(m)); }
  const need = layers.some(l => l.mask?.gen && (l.mask.gen.k === 'edges' || l.mask.gen.k === 'cavity')); void need;
  const key = stroke ? '' : JSON.stringify([lv.id, size, !!lv.bake, layers.map(l => [l, findMat(l.mat, mats)?.nodes, findMat(l.mat, mats)?.links, l.mat && graphs.get(l.mat)?.size])]);
  let s = surfs.get(o.id); if (s && !stroke && s.key === key) return s.tex; if (s && s.size !== size) { dispose(o.id); s = undefined; }
  if (!s) { const k = (f: 'rgba16' | 'rgba8') => rt(size, f, { mips: true, clamp: true }); s = { size, key: '', tex: { color: k('rgba16'), orm: k('rgba8'), normal: k('rgba16'), height: rt(size, 'r16', { clamp: true, near: true }), emit: null, depth: 0, coat: 0, sheen: 0, alpha: false, size } }; surfs.set(o.id, s); }
  const g = gbuf(lv, size); let a = rt(size, 'rgba16', { clamp: true, near: true, count: 2 }), b = rt(size, 'rgba16', { clamp: true, near: true, count: 2 }); run('layout(location=0) out vec4 a; layout(location=1) out vec4 b; void main(){ a=vec4(.62,.62,.64,1.); b=vec4(.55,0.,0.,1.); }', {}, a); let coat = 0, sheen = 0;
  for (const l of layers) {
    const m = mt.get(l.id), st = stroke?.layer === l.id ? stroke : null, pt = l.kind === 'paint' ? (st && !st.mask ? st.tex : l.tex ? texs.get(l.tex)?.rt.texture ?? null : null) : null; if (l.kind === 'paint' && !pt) continue; if (m && !l.mask) { coat = m.coat * l.opacity; sheen = m.sheen * l.opacity; }
    const tw = l.proj === 'box' ? 2 / l.tile : lv.uvWorld / l.tile;
    run(LAYER, { ...maskU(l, lv, st?.mask ? st.tex : null), A: a.textures[0], B: a.textures[1], P: g.pos.texture, N: g.nor.texture, mc: m?.color.texture ?? one, mo: m?.orm.texture ?? one, mh: m?.height.texture ?? one, pt: pt ?? one, src: l.kind === 'paint' ? 2 : m ? 1 : 0, col: hex(l.color), rough: l.rough, metal: l.metal, hc: l.height * 0.04, box: l.proj === 'box', tile: l.tile, ang: l.angle * Math.PI / 180, hs: m ? m.depth * tw : 0, op: l.opacity, bl: BL.indexOf(l.blend), ch: new T.Vector4(+l.ch.c, +l.ch.r, +l.ch.m, +l.ch.h) }, b);[a, b] = [b, a];
  }
  const t = s.tex; run(LIB + 'uniform sampler2D A; out vec4 o; void main(){ o=vec4(dec(clamp(texture(A,vUv).rgb,0.,1.)),1.); }', { A: a.textures[0] }, t.color); run('uniform sampler2D B; uniform sampler2D bk; out vec4 o; void main(){ vec4 b=texture(B,vUv); o=vec4(b.w*mix(1.,texture(bk,vUv).r,.8),clamp(b.x,.02,1.),clamp(b.y,0.,1.),1.); }', { B: a.textures[1], bk: lv.bake?.texture ?? one }, t.orm); run('uniform sampler2D B; out vec4 o; void main(){ o=vec4(texture(B,vUv).z,0,0,1); }', { B: a.textures[1] }, t.height);
  // eğim, yüzey üstündeki gerçek uzaklığa göre: UV yoğunluğu farklı adalar aynı görünür
  run(`uniform sampler2D H; uniform sampler2D P; uniform sampler2D N; uniform sampler2D S; uniform float px; out vec4 o; float g(vec2 c, vec2 e){ vec4 p=texture(P,c), a=texture(P,c+e), b=texture(P,c-e); bool A=a.w==p.w&&texture(N,c+e).w>.5, B=b.w==p.w&&texture(N,c-e).w>.5; vec4 x=A?a:p, y=B?b:p; float d=distance(x.xyz,y.xyz); if(d<1e-7) return 0.; return (texture(H,A?c+e:c).r-texture(H,B?c-e:c).r)/d; } void main(){ vec2 c=texture(S,vUv).xy; vec2 d=clamp(vec2(g(c,vec2(px,0)),g(c,vec2(0,px))),-4.,4.); o=vec4(normalize(vec3(-d,1.))*.5+.5,1.); }`, { H: t.height.texture, P: g.pos.texture, N: g.nor.texture, S: g.src.texture, px: 1 / size }, t.normal);
  a.dispose(); b.dispose(); t.coat = coat; t.sheen = sheen; s.key = key; return t;
}
export function dispose(id: string) { const s = surfs.get(id); if (s) { const t = s.tex;[t.color, t.orm, t.normal, t.height].forEach(x => x.dispose()); surfs.delete(id); } }
export function keepSurf(ids: Set<string>) { for (const k of [...surfs.keys()]) if (!ids.has(k)) dispose(k); }
/** Maskeyi gri görüntü olarak verir (küçük resim için). */
export function maskPreview(o: Obj, l: Layer, w = 64): T.WebGLRenderTarget | null { const lv = liveOf(o); if (!lv) return null; const g = gbuf(lv, o.res), r = rt(w, 'rgba8'); run(LIB + MASK + 'uniform sampler2D P; uniform sampler2D N; out vec4 o; void main(){ vec3 n=texture(N,vUv).xyz; float c=texture(N,vUv).w; float m=maskAt(vUv,texture(P,vUv).xyz,n); o=vec4(vec3(c>.5?m:.13),1.); }', { ...maskU(l, lv), P: g.pos.texture, N: g.nor.texture }, r); return r; }

// ---- fırça
export type Tip = 'soft' | 'hard' | 'grain' | 'spray' | 'dry';
export interface Brush { size: number; hard: number; flow: number; tip: Tip; color: string; value: number; sym: boolean; erase: boolean }
const DAB = LIB + `uniform sampler2D P; uniform sampler2D N; uniform vec4 a; uniform vec4 b; uniform vec3 n; uniform float hard; uniform int tip; uniform bool sym; uniform float s0; uniform float ps; out vec4 o;
float dab(vec3 p, vec3 q){ vec3 d=b.xyz-a.xyz; float l=dot(d,d), t=l>1e-12?clamp(dot(p-a.xyz,d)/l,0.,1.):0., r=mix(a.w,b.w,t), x=distance(p,a.xyz+d*t)/max(r,1e-5); if(x>1.) return 0.; float f=1.-smoothstep(min(hard,.98),1.,x); f*=smoothstep(-.1,.25,dot(q,n)); float k=40./max(r*20.,.2); vec3 c=p*k+s0; if(tip==2) f*=smoothstep(.42-f*.25,.62,f3(c*.8)); else if(tip==3) f=step(1.-f*.35,h13(floor(p*k*3.5)+s0))*.9; else if(tip==4){ float g=f3(vec3(c.x*.35,c.y*3.,c.z*.35)); f*=smoothstep(.45,.6,g+f*.12); } return f*mix(1.,ps,.0); }
void main(){ vec4 p=texture(P,vUv); vec3 q=texture(N,vUv).xyz; if(p.w<.5){ o=vec4(0); return; } float v=dab(p.xyz,q); if(sym) v=max(v,dab(p.xyz*vec3(-1,1,1),q*vec3(-1,1,1))); o=vec4(v); }`;
/** Bir darbe: önce tepe değerleri toplanır, sonra tek seferde katmana karışır (üst üste binme olmaz). */
export class Stroke {
  private buf: T.WebGLRenderTarget; readonly out: T.WebGLRenderTarget; private last: [T.Vector3, number] | null = null; private seed = Math.random() * 50; readonly live: Live2; private base: T.Texture | null;
  constructor(private o: Obj, private lv: Live, private l: Layer, private br: Brush, private mask: boolean) { const w = o.res; this.buf = rt(w, 'r16', { clamp: true }); clearRt(this.buf); const id = mask ? l.mask?.tex : l.tex; this.base = id ? texs.get(id)?.rt.texture ?? null : null; this.out = rt(w, mask ? 'r8' : 'rgba8', { clamp: true }); this.live = { layer: l.id, tex: this.out.texture, mask }; this.mix(); }
  /** p, n nesnenin kendi uzayında; r yarıçap */
  to(p: T.Vector3, n: T.Vector3, r: number) { const g = gbuf(this.lv, this.o.res), a = this.last ?? [p, r]; run(DAB, { P: g.pos.texture, N: g.nor.texture, a: new T.Vector4(a[0].x, a[0].y, a[0].z, a[1]), b: new T.Vector4(p.x, p.y, p.z, r), n, hard: this.br.tip === 'hard' ? 0.92 : this.br.hard, tip: ['soft', 'hard', 'grain', 'spray', 'dry'].indexOf(this.br.tip), sym: this.br.sym, s0: this.seed, ps: 1 }, this.buf, { max: true }); this.last = [p.clone(), r]; this.mix(); }
  /** Bir UV adasını ya da nesnenin tamamını doldurur. */
  fill(isl: number | null) { const g = gbuf(this.lv, this.o.res); run('uniform sampler2D P; uniform float i; out vec4 o; void main(){ float w=texture(P,vUv).w; o=vec4(w>.5&&(i<0.||abs(w-1.-i)<.5)?1.:0.); }', { P: g.pos.texture, i: isl ?? -1 }, this.buf, { max: true }); this.mix(); }
  private mix() { const u = { s: this.buf.texture, t: this.base ?? one, has: !!this.base, f: this.br.flow }; if (this.mask) run('uniform sampler2D s; uniform sampler2D t; uniform bool has; uniform float f; uniform float v; uniform float d; out vec4 o; void main(){ float a=has?texture(t,vUv).r:d; o=vec4(mix(a,v,texture(s,vUv).r*f)); }', { ...u, v: this.br.erase ? 1 - this.br.value : this.br.value, d: this.l.mask?.gen ? 0.5 : this.l.mask?.base ?? 0 }, this.out); else run('uniform sampler2D s; uniform sampler2D t; uniform bool has; uniform float f; uniform vec3 c; uniform bool e; out vec4 o; void main(){ vec4 a=has?texture(t,vUv):vec4(c,0.); float m=texture(s,vUv).r*f; if(e){ o=vec4(a.rgb,a.a*(1.-m)); return; } float al=m+a.a*(1.-m); o=vec4(al>0.?(c*m+a.rgb*a.a*(1.-m))/al:c,al); }', { ...u, c: hex(this.br.color), e: this.br.erase }, this.out); }
  /** Yeni doku kimliği; belgeye yazılır. */
  done(): string { this.buf.dispose(); const id = uid(); texs.set(id, { rt: this.out, ch: this.mask ? 1 : 4 }); return id; }
  cancel() { this.buf.dispose(); this.out.dispose(); }
}
/** Model değiştiyse boyayı yeni yüzeye taşır. Taşınacak bir şey yoksa null. */
export function retarget(o: Obj): Obj | null { const k = meshKey(o), old = o.mesh; if (!o.model || !old || old === k) return null; const has = o.layers.some(l => l.tex || l.mask?.tex), a = liveById(old), b = liveById(k); if (!b) return null; if (!has || !a) return { ...o, mesh: k }; const mv = (id: string | null) => { const t = id ? texs.get(id) : null; if (!t) return null; const r = rt(o.res, t.ch === 1 ? 'r8' : 'rgba8', { clamp: true }); transfer(a, b, t.rt.texture, o.res, r); const n = uid(); texs.set(n, { rt: r, ch: t.ch }); return n; }; return { ...o, mesh: k, layers: o.layers.map(l => ({ ...l, tex: mv(l.tex), mask: l.mask && { ...l.mask, tex: mv(l.mask.tex) } })) }; }
export const flush = () => renderer.getContext().flush();
