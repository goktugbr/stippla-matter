// Belge yapısı. Belge değişmezdir: her düzenleme yeni nesneler üretir (store.ts).
export type V3 = [number, number, number];
export type PVal = number | string | boolean | number[];
export interface GNode { id: string; k: string; x: number; y: number; p: Record<string, PVal> }
export interface Link { from: string; to: string; slot: string }
/** Bir malzeme her zaman bir düğüm grafiğidir; fotoğraftan gelen de öyle. */
export interface Material { id: string; name: string; nodes: GNode[]; links: Link[]; photo?: boolean; key?: string }

export type ShapeKind = 'sphere' | 'box' | 'cylinder' | 'cone' | 'torus' | 'capsule' | 'clay';
export type Op = 'add' | 'sub' | 'int';
export interface Shape { id: string; name: string; k: ShapeKind; op: Op; pos: V3; rot: V3; size: V3; round: number; blend: number; mirror: boolean; visible: boolean; pts?: number[] }
export interface Model { shapes: Shape[]; res: number }

export type GenKind = 'edges' | 'cavity' | 'top' | 'noise' | 'gradient';
export interface Gen { k: GenKind; amount: number; soft: number; breakup: number; scale: number; invert: boolean }
export interface Mask { base: 0 | 1; tex: string | null; gen: Gen | null }
export type Blend = 'normal' | 'multiply' | 'screen' | 'overlay' | 'add';
export interface Layer {
  id: string; name: string; kind: 'fill' | 'paint'; visible: boolean; opacity: number; blend: Blend;
  mat: string | null; color: string; rough: number; metal: number; height: number;
  proj: 'uv' | 'box'; tile: number; angle: number; ch: { c: boolean; r: boolean; m: boolean; h: boolean };
  mask: Mask | null; tex: string | null;
}
export interface Obj { id: string; name: string; mesh: string; model: Model | null; pos: V3; rot: V3; scale: V3; visible: boolean; layers: Layer[]; res: number }

export type LightKind = 'sun' | 'area' | 'spot' | 'point';
export interface Light { id: string; name: string; k: LightKind; on: boolean; color: string; power: number; pos: V3; target: V3; size: number }
export interface Scene {
  env: string; envRot: number; envPower: number; back: 'env' | 'color' | 'none'; backColor: string; blur: number;
  floor: boolean; floorMat: string | null; floorColor: string; floorTile: number; lights: Light[];
  cam: { pos: V3; target: V3; fov: number; fstop: number }; look: 'neutral' | 'film' | 'soft'; exposure: number;
}
export interface Doc { v: 1; materials: Material[]; objects: Obj[]; scene: Scene }

export interface MeshData { pos: Float32Array; nor: Float32Array; uv: Float32Array; isl: Float32Array; /** dosyadaki merkez ve ölçek: [x,y,z,s] */ k?: number[] }
export type Asset =
  | { t: 'image'; name: string; mime: string; data: Uint8Array }
  | { t: 'mesh'; mesh: MeshData }
  | { t: 'tex'; w: number; ch: 1 | 4; data: Uint8Array };
let n = 0;
export const uid = () => Date.now().toString(36) + (n++).toString(36) + Math.random().toString(36).slice(2, 6);
