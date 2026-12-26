import { mesh } from './sdf';
import { unwrap } from './unwrap';
import type { Shape } from './types';
onmessage = (e: MessageEvent<{ id: number; shapes?: Shape[]; res?: number; uv?: boolean; pos?: Float32Array; nor?: Float32Array }>) => {
  const { id, shapes, res, uv, pos, nor } = e.data; const post = (r: unknown, t: Transferable[] = []) => (postMessage as (m: unknown, t: Transferable[]) => void)(r, t);
  try { if (shapes) { const m = mesh(shapes, res!); if (!uv || !m.idx.length) post({ id, tri: m }, [m.pos.buffer, m.nor.buffer, m.idx.buffer]); else post({ id, mesh: unwrap(m.pos, m.nor, m.idx) }); } else post({ id, mesh: unwrap(pos!, nor!) }); } catch (x) { post({ id, error: String(x) }); }
};
