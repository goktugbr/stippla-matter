// Ekran kartında doku üreten küçük motor: tam ekran geçişler, tek ortak WebGLRenderer.
import * as T from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
export const MAX_ANISO = renderer.capabilities.getMaxAnisotropy();
const quad = new FullScreenQuad();
const VERT = 'in vec3 position; in vec2 uv; out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const programs = new Map<string, T.RawShaderMaterial>();
export type U = Record<string, unknown>;
/** Aynı kaynak kod bir kez derlenir; değerler her çağrıda yazılır. */
export function program(frag: string, blend = false): T.RawShaderMaterial {
  const key = (blend ? 'M' : '') + frag; let m = programs.get(key);
  if (!m) { m = new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: 'precision highp float;' + VERT, fragmentShader: 'precision highp float; precision highp int; precision highp sampler2D;\nin vec2 vUv;\n' + frag, depthTest: false, depthWrite: false, uniforms: {} }); if (blend) { m.transparent = true; m.blending = T.CustomBlending; m.blendEquation = T.MaxEquation; m.blendSrc = T.OneFactor; m.blendDst = T.OneFactor; } programs.set(key, m); }
  return m;
}
export function run(frag: string, u: U, target: T.WebGLRenderTarget | null, opt: { clear?: boolean; max?: boolean } = {}) {
  const m = program(frag, opt.max); for (const k in u) { if (m.uniforms[k]) m.uniforms[k].value = u[k]; else m.uniforms[k] = { value: u[k] }; }
  m.uniformsNeedUpdate = true; quad.material = m; const old = renderer.getRenderTarget(), ac = renderer.autoClear, sh = renderer.shadowMap.autoUpdate; renderer.autoClear = opt.clear ?? !opt.max; renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(target); quad.render(renderer); renderer.setRenderTarget(old); renderer.autoClear = ac; renderer.shadowMap.autoUpdate = sh;
  for (const k in u) if ((u[k] as T.Texture | null)?.isTexture) m.uniforms[k].value = null; // silinen dokuyu tutma
}
export type Fmt = 'rg32' | 'rgba16' | 'r16' | 'rgba8' | 'r8' | 'rgba32';
const FMT: Record<Fmt, [T.PixelFormat, T.TextureDataType]> = { rg32: [T.RGFormat, T.FloatType], rgba16: [T.RGBAFormat, T.HalfFloatType], r16: [T.RedFormat, T.HalfFloatType], rgba8: [T.RGBAFormat, T.UnsignedByteType], r8: [T.RedFormat, T.UnsignedByteType], rgba32: [T.RGBAFormat, T.FloatType] };
export function rt(w: number, f: Fmt, o: { mips?: boolean; near?: boolean; clamp?: boolean; count?: number; h?: number } = {}) {
  const [format, type] = FMT[f], wrap = o.clamp ? T.ClampToEdgeWrapping : T.RepeatWrapping;
  const r = new T.WebGLRenderTarget(w, o.h ?? w, { format, type, depthBuffer: false, count: o.count ?? 1, wrapS: wrap, wrapT: wrap, generateMipmaps: !!o.mips, minFilter: o.near ? T.NearestFilter : o.mips ? T.LinearMipmapLinearFilter : T.LinearFilter, magFilter: o.near ? T.NearestFilter : T.LinearFilter, colorSpace: T.NoColorSpace });
  if (o.mips) r.textures.forEach(t => { t.anisotropy = Math.min(8, MAX_ANISO); }); return r;
}
export function clearRt(r: T.WebGLRenderTarget, c = 0, a = 0) { const o = renderer.getRenderTarget(), cc = renderer.getClearColor(new T.Color()), ca = renderer.getClearAlpha(); renderer.setRenderTarget(r); renderer.setClearColor(new T.Color(c, c, c), a); renderer.clear(true, false, false); renderer.setRenderTarget(o); renderer.setClearColor(cc, ca); }
export function readRgba8(r: T.WebGLRenderTarget): Uint8Array { const b = new Uint8Array(r.width * r.height * 4); renderer.readRenderTargetPixels(r, 0, 0, r.width, r.height, b); return b; }
export function dataTex(data: Uint8Array, w: number, ch: 1 | 4, h = w) { const t = new T.DataTexture(data as Uint8Array<ArrayBuffer>, w, h, ch === 1 ? T.RedFormat : T.RGBAFormat, T.UnsignedByteType); t.unpackAlignment = 1; t.minFilter = t.magFilter = T.LinearFilter; t.wrapS = t.wrapT = T.RepeatWrapping; t.needsUpdate = true; return t; }
const COPY = 'uniform sampler2D a; uniform int mode; out vec4 o; vec3 enc(vec3 c){ return mix(c*12.92, 1.055*pow(max(c,0.),vec3(1./2.4))-.055, step(.0031308,c)); } void main(){ vec4 c = texture(a, vUv); if(mode==1) c = vec4(c.rrr,1.); else if(mode==2) c = vec4(enc(c.rgb), c.a); else if(mode==3) c=vec4(c.rgb,1.); else if(mode==4) c=vec4(c.ggg,1.); else if(mode==5) c=vec4(c.bbb,1.); else if(mode==6) c=vec4(c.aaa,1.); else if(mode==7) c=vec4(c.r,1.-c.g,c.b,1.); else if(mode==8) c=vec4(c.b,c.b,c.b,1.-c.g); o = c; }';
/** kip: 0 olduğu gibi, 1 kırmızı kanal, 2 doğrusal→sRGB, 3 opak, 4 yeşil, 5 mavi, 6 alfa, 7 DirectX normali, 8 metallic+smoothness */
export function copy(tex: T.Texture, to: T.WebGLRenderTarget, mode = 0) { run(COPY, { a: tex, mode }, to); }
/** Doku → tuval (üst satır üstte). */
export function toCanvas(tex: T.Texture, w: number, mode = 0, c = document.createElement('canvas')): HTMLCanvasElement {
  const r = rt(w, 'rgba8'); copy(tex, r, mode); const b = readRgba8(r); r.dispose(); c.width = c.height = w; const g = c.getContext('2d')!, im = g.createImageData(w, w), row = w * 4;
  for (let y = 0; y < w; y++) im.data.set(b.subarray((w - 1 - y) * row, (w - y) * row), y * row); g.putImageData(im, 0, 0); return c;
}
