// Düğüm grafiğini dokulara çevirir; değişmeyen düğümler önbellekten gelir.
import * as T from 'three';
import { DEF, HEAD, type Def } from './nodes';
import type { GNode, Material, PVal } from './types';
import { renderer, rt, run, type U } from './gpu';

export interface MatTex { color: T.WebGLRenderTarget; orm: T.WebGLRenderTarget; normal: T.WebGLRenderTarget; height: T.WebGLRenderTarget; emit: T.WebGLRenderTarget | null; depth: number; coat: number; sheen: number; alpha: boolean; size: number }
/** Görsel dokular: varlık kimliği → doku. main.ts doldurur. */
export const images = new Map<string, T.Texture>();
const white = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;

type Res = { rt: T.WebGLRenderTarget; gray: boolean; key: string };
const rgb = (h: string) => { const n = parseInt(h.slice(1), 16); return new T.Vector3((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const vec = (d: number[]) => d.length > 1 ? `vec4(${d.map(x => x.toFixed(4)).join(',')},1.)` : `vec4(vec3(${d[0].toFixed(4)}),1.)`;
const srcCache = new Map<string, string>();
function source(d: Def, wired: { k: string; gray: boolean }[], code: string): string {
  const id = d.k + '|' + wired.map(w => w.k + +w.gray).join() + '|' + code; const hit = srcCache.get(id); if (hit) return hit;
  let s = HEAD + 'vec4 texLod(sampler2D t, vec2 u, float l){ return textureLod(t,u,l); }\n';
  const allGray = d.out === 'as' && wired.length > 0 && wired.every(w => w.gray); s += `vec4 fix4(vec4 c){ return ${allGray ? 'vec4(c.rrr,1.)' : 'c'}; }\n`;
  for (const p of d.p) s += p.k === 'seed' ? '' : p.t === 'f' ? `uniform float p_${p.k};\n` : p.t === 'i' || p.t === 'o' ? `uniform int p_${p.k};\n` : p.t === 'b' ? `uniform bool p_${p.k};\n` : p.t === 'c' ? `uniform vec3 p_${p.k};\n` : p.t === 'ramp' ? `uniform vec4 p_${p.k}[8]; uniform int n_${p.k};\n` : p.t === 'img' ? `uniform sampler2D p_${p.k}; uniform bool has_img; uniform float asp;\n` : '';
  for (const i of d.in) { const w = wired.find(x => x.k === i.k); const fix = w?.gray ? 'vec4(c.rrr,1.)' : 'c'; s += w ? `uniform sampler2D i_${i.k}; vec4 S_${i.k}(vec2 u){ vec4 c=texture(i_${i.k},u); return ${fix}; } vec4 L_${i.k}(vec2 u,float l){ vec4 c=textureLod(i_${i.k},u,l); return ${fix}; } float G_${i.k}(vec2 u){ vec4 c=texture(i_${i.k},u); return ${w.gray ? 'c.r' : 'lum(c.rgb)'}; }\n` : `vec4 S_${i.k}(vec2 u){ return ${vec(i.d)}; } vec4 L_${i.k}(vec2 u,float l){ return ${vec(i.d)}; } float G_${i.k}(vec2 u){ return ${i.d.length > 1 ? 'lum(' + vec(i.d) + '.rgb)' : i.d[0].toFixed(4)}; }\n`; }
  s += (d.k === 'formula' ? `vec4 f(vec2 uv){ vec3 a=S_a(uv).rgb, b=S_b(uv).rgb; return vec4(clamp(vec3(${code}),0.,1.),1.); }` : d.f) + '\nvoid main(){ outc=f(vUv); }';
  if (s.includes('uniform float p_seed;\nuniform float p_seed')) s = s.replace('uniform float p_seed;\n', '');
  srcCache.set(id, s); return s;
}
/** Kullanıcının formülü derleniyor mu? */
export function checkFormula(code: string): string | null {
  if (/[;{}#]/.test(code)) return '; { } #';
  const gl = renderer.getContext(), sh = gl.createShader(gl.FRAGMENT_SHADER)!; gl.shaderSource(sh, '#version 300 es\nprecision highp float; precision highp int; precision highp sampler2D;\nin vec2 vUv;\n' + source(DEF.get('formula')!, [], code)); gl.compileShader(sh);
  const err = gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? null : (gl.getShaderInfoLog(sh) ?? 'error').split('\n')[0].replace(/^ERROR: \d+:\d+: /, ''); gl.deleteShader(sh); return err;
}
function uniforms(d: Def, p: Record<string, PVal>, u: U) {
  for (const q of d.p) { const v = p[q.k] ?? q.d; if (q.t === 'c') u['p_' + q.k] = rgb(v as string); else if (q.t === 'ramp') { const a = v as number[], l: T.Vector4[] = []; for (let i = 0; i < 8; i++) { const j = Math.min(i, a.length / 4 - 1) * 4; l.push(new T.Vector4(a[j], a[j + 1], a[j + 2], a[j + 3])); } u['p_' + q.k] = l; u['n_' + q.k] = Math.min(8, a.length / 4); } else if (q.t === 'img') { const t = images.get(v as string), im = t?.image as { width: number; height: number } | undefined; u['p_' + q.k] = t ?? white; u.has_img = !!t; u.asp = im ? im.width / im.height : 1; } else if (q.t !== 'code') u['p_' + q.k] = v; }
}
export class Graph {
  private cache = new Map<string, Res>(); out: MatTex | null = null; private outKey = '';
  constructor(public size: number) { }
  dispose() { for (const r of this.cache.values()) r.rt.dispose(); this.cache.clear(); this.freeOut(); }
  private freeOut() { if (this.out) { const o = this.out; [o.color, o.orm, o.normal, o.height, o.emit].forEach(t => t?.dispose()); this.out = null; } this.outKey = ''; }
  /** Yalnız çıktı kalsın (etkin olmayan malzemeler ekran belleği tutmasın). */
  trim() { for (const r of this.cache.values()) r.rt.dispose(); this.cache.clear(); }
  has(id: string) { return this.cache.get(id); }
  /** Bir düğümü (ve gerekiyorsa öncekilerini) hesaplar. */
  node(m: Material, id: string, stack: string[] = []): Res | null {
    const n = m.nodes.find(x => x.id === id), d = n && DEF.get(n.k); if (!n || !d || d.k === 'output' || stack.includes(id)) return null;
    const ins: { k: string; r: Res }[] = []; for (const s of d.in) { const l = m.links.find(x => x.to === id && x.slot === s.k); const r = l && this.node(m, l.from, [...stack, id]); if (r) ins.push({ k: s.k, r }); }
    const img = d.k === 'image' ? String(images.has(n.p.img as string)) : '';
    const key = d.k + JSON.stringify(n.p) + img + ins.map(i => i.k + i.r.key).join('/'), old = this.cache.get(id);
    const short = hash(key);
    if (old?.key === short) return old;
    const gray = d.out === 'g' || (d.out === 'as' && ins.length > 0 && ins.every(i => i.r.gray));
    const u: U = { px: 1 / this.size, p_seed: (n.p.seed as number) ?? 1, pass: 0 }; uniforms(d, n.p, u); for (const i of ins) u['i_' + i.k] = i.r.rt.texture;
    const src = source(d, ins.map(i => ({ k: i.k, gray: i.r.gray })), d.k === 'formula' ? String(n.p.code) : '');
    let t = old && old.gray === gray ? old.rt : null; if (!t) { old?.rt.dispose(); t = rt(this.size, gray ? 'r16' : 'rgba16', { mips: true }); }
    if (d.passes === 2) { const tmp = rt(this.size, gray ? 'r16' : 'rgba16', { mips: true }); run(src, { ...u, prev: white }, tmp); run(src, { ...u, pass: 1, prev: tmp.texture }, t); tmp.dispose(); } else run(src, { ...u, prev: white }, t);
    const r = { rt: t, gray, key: short }; this.cache.set(id, r); return r;
  }
  eval(m: Material): MatTex {
    const on = m.nodes.find(n => n.k === 'output'), d = DEF.get('output')!, p: Record<string, PVal> = { ...Object.fromEntries(d.p.map(x => [x.k, x.d])), ...on?.p };
    const w = new Map<string, Res>(); if (on) for (const s of d.in) { const l = m.links.find(x => x.to === on.id && x.slot === s.k), r = l && this.node(m, l.from, [on.id]); if (r) w.set(s.k, r); }
    const key = hash([...w].map(([k, r]) => k + r.key).join() + p.depth + p.aoa); const ids = new Set(m.nodes.map(n => n.id)); for (const [k, r] of this.cache) if (!ids.has(k)) { r.rt.dispose(); this.cache.delete(k); }
    if (this.out && this.outKey === key) { this.out.coat = p.coat as number; this.out.sheen = p.sheen as number; return this.out; }
    if (this.out && !!this.out.emit !== w.has('emit')) this.freeOut();
    const mk = (f: 'rgba16' | 'rgba8' | 'r16') => rt(this.size, f, { mips: true });
    const o = this.out ??= { color: mk('rgba16'), orm: mk('rgba8'), normal: mk('rgba16'), height: mk('r16'), emit: w.has('emit') ? mk('rgba16') : null, depth: 0, coat: 0, sheen: 0, alpha: false, size: this.size };
    o.depth = p.depth as number; o.coat = p.coat as number; o.sheen = p.sheen as number; o.alpha = w.has('alpha'); this.outKey = key;
    const fake = (slots: string[], body: string): [string, U] => { const df: Def = { ...d, k: 'out:' + slots.join() + body.length, p: [], in: d.in.filter(s => slots.includes(s.k)), f: 'uniform float dep; uniform float aoa; uniform sampler2D hh; vec3 lin(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }' + body }; const l = slots.filter(s => w.has(s)), u: U = { px: 1 / this.size, p_seed: 1, dep: o.depth, aoa: p.aoa }; l.forEach(s => u['i_' + s] = w.get(s)!.rt.texture); return [source(df, l.map(k => ({ k, gray: w.get(k)!.gray })), ''), u]; };
    const go = (t: T.WebGLRenderTarget, slots: string[], body: string, extra: U = {}) => { const [s, u] = fake(slots, body); run(s, { ...u, ...extra }, t); };
    go(o.height, ['height'], 'vec4 f(vec2 uv){ return vec4(G_height(uv)); }');
    go(o.color, ['color', 'alpha'], 'vec4 f(vec2 uv){ return vec4(lin(clamp(S_color(uv).rgb,0.,1.)),G_alpha(uv)); }');
    // Kabartma derinliği karo genişliğinin oranıdır, normal bu yüzden doğru eğimi verir.
    go(o.normal, ['normal'], 'vec4 f(vec2 uv){ vec2 e=vec2(px,0); vec2 d=vec2(texture(hh,uv+e).r-texture(hh,uv-e).r,texture(hh,uv+e.yx).r-texture(hh,uv-e.yx).r)/(2.*px)*dep; vec3 n=S_normal(uv).rgb*2.-1.; return vec4(normalize(vec3(-d+n.xy/max(n.z,.05),1.))*.5+.5,1.); }', { hh: o.height.texture });
    go(o.orm, ['rough', 'metal', 'ao'], `vec4 f(vec2 uv){ float h=texture(hh,uv).r, t=0.; for(int i=0;i<8;i++){ float g=float(i)/8.*2.*PI, m=0.; for(int k=1;k<=5;k++){ float q=float(k)/5.; m=max(m,(texture(hh,uv+vec2(cos(g),sin(g))*q*.03).r-h)*(1.1-q)); } t+=m; } float a=clamp(1.-t/8.*aoa*2.,0.,1.)*G_ao(uv); return vec4(a,clamp(G_rough(uv),.02,1.),clamp(G_metal(uv),0.,1.),1.); }`, { hh: o.height.texture });
    if (o.emit) go(o.emit, ['emit'], 'vec4 f(vec2 uv){ return vec4(lin(S_emit(uv).rgb),1.); }');
    return o;
  }
}
function hash(s: string): string { let a = 0x811c9dc5, b = 0x1234567; for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 16777619); b = Math.imul(b + s.charCodeAt(i), 2654435761) ^ b >>> 13; } return (a >>> 0).toString(36) + (b >>> 0).toString(36); }
export const newNode = (n: Omit<GNode, 'id'>, id: string): GNode => ({ ...n, id });
