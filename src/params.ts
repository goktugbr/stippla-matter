// Bir düğümün ayarlarını denetimlere çevirir.
import { A, addImage, s } from './app';
import { DEF, type Param } from './nodes';
import type { GNode, PVal } from './types';
import { checkFormula } from './graph';
import { IMG, extOf } from './io';
import { pickFiles } from './platform';
import { h, icon, row, select, slider, toast, toggle } from './ui';
import { num, t, tl } from './i18n';
const hx = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
export const colour = (label: string, v: string, set: (c: string) => void) => h('label', { className: 'frow' }, h('span', {}, label), h('span', { className: 'csw', style: `background:${v}` }, h('input', { type: 'color', value: v, 'aria-label': label, oninput: (e: Event) => { const c = (e.target as HTMLInputElement).value; (e.target as HTMLElement).parentElement!.style.background = c; set(c); }, onchange: () => s.seal() })));
export async function pickImage(): Promise<string | null> { const f = (await pickFiles(Object.keys(IMG), t('wPhoto')).catch(() => []))[0]; if (!f) return null; try { return await addImage(f.name, IMG[extOf(f.name)], f.data); } catch (e) { console.error(e); toast(t('errOpen'), true); return null; } }
function ramp(v: number[], set: (v: number[], tag: boolean) => void) {
  const stops = Array.from({ length: v.length / 4 }, (_, i) => v.slice(i * 4, i * 4 + 4)).sort((a, b) => a[0] - b[0]), bar = h('div', { className: 'ramp' }), css = () => `linear-gradient(90deg,${stops.map(q => `${hx(q[1], q[2], q[3])} ${q[0] * 100}%`).join(',')})`; bar.style.background = css();
  const out = (tag: boolean) => { bar.style.background = css(); set(stops.flat(), tag); }, box = h('div', { className: 'ramps' }, bar);
  stops.forEach((q, i) => { const r = h('div', { className: 'stop' }, h('span', { className: 'csw', style: `background:${hx(q[1], q[2], q[3])}` }, h('input', { type: 'color', value: hx(q[1], q[2], q[3]), 'aria-label': `${t('colour')} ${i + 1}`, oninput: (e: Event) => { const c = parseInt((e.target as HTMLInputElement).value.slice(1), 16); q[1] = (c >> 16 & 255) / 255; q[2] = (c >> 8 & 255) / 255; q[3] = (c & 255) / 255; (e.target as HTMLElement).parentElement!.style.background = (e.target as HTMLInputElement).value; out(true); } })), slider('', q[0], 0, 1, 0.01, x => num(x), x => { q[0] = x; out(true); }, () => { s.seal(); A.ui(); }), h('button', { className: 'mini', title: t('del'), 'aria-label': t('del'), disabled: stops.length <= 2, onclick: () => { stops.splice(i, 1); out(false); } }, icon('close'))); r.querySelector('input[type=range]')?.setAttribute('aria-label', `${t('position')} ${i + 1}`); box.append(r); });
  if (stops.length < 8) box.append(h('button', { className: 'btn sm', onclick: () => { const a = stops.at(-2)!, b = stops.at(-1)!; stops.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, (a[3] + b[3]) / 2]); stops.sort((x, y) => x[0] - y[0]); out(false); } }, t('addStop'))); return box;
}
export function params(mat: string, n: GNode, only?: string[]): HTMLElement[] {
  const d = DEF.get(n.k)!, set = (k: string, v: PVal, tag = true) => s.setMat(mat, m => ({ ...m, nodes: m.nodes.map(x => x.id === n.id ? { ...x, p: { ...x.p, [k]: v } } : x) }), tag ? n.id + k : '');
  return d.p.filter(p => (!only || only.includes(p.k)) && (!p.when || p.when(n.p))).map((p: Param): HTMLElement => { const v = n.p[p.k] ?? p.d, l = tl(p.n); switch (p.t) {
    case 'f': case 'i': return slider(l, v as number, p.min!, p.max!, p.step!, x => num(x, 3), x => set(p.k, x), () => s.seal());
    case 'b': return toggle(l, v as boolean, x => set(p.k, x, false)); case 'c': return colour(l, v as string, x => set(p.k, x)); case 'ramp': return ramp(v as number[], (x, tag) => set(p.k, x, tag));
    case 'o': return row(l, select(p.opts!.map((o, i) => [String(i), tl(o)]), String(v), x => set(p.k, +x, false), l)); case 'img': return h('button', { className: 'btn', onclick: async () => { const id = await pickImage(); if (id) set(p.k, id, false); } }, t('chooseImg'));
    case 'code': { const err = h('p', { className: 'bad', hidden: true }), a = h('textarea', { className: 'field code', value: v as string, spellcheck: false, 'aria-label': l, rows: 4, onchange: () => { const e = checkFormula(a.value); err.hidden = !e; err.textContent = e ? `${t('badCode')}: ${e}` : ''; if (!e) set(p.k, a.value, false); } }); return h('div', { className: 'ramps' }, h('span', {}, l), a, err); }
  } });
}
