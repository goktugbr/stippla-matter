// Stippla Matter. SPDX-License-Identifier: GPL-3.0-or-later
import './style.css';
import { A, addFile, addImage, addMaterial, addModel, addPrimitive, persist, prefs, s, setLayer, view, type WsId } from './app';
import { changed, exportDialog, framed, graph, key, mount, renderDialog, testSize } from './work';
import { newFromPhoto, openMatFile } from './parts';
import { renderHome } from './home';
import { PRESETS, blankMaterial, libMaterial, photoMaterial } from './presets';
import { MODEL_EXT, bakeQ, liveOf } from './mesh';
import { IMG, extOf, newDoc, pack, realize, unpack } from './io';
import { useHdr } from './env';
import { matThumb } from './matview';
import { desktop, fromFile, pickFiles, readPath, recovery, saveAs, startup, win, writePath, type Picked } from './platform';
import { recents } from './files';
import { closeMenu, dialog, h, row, segment, select, toast } from './ui';
import { lang, setLang, t, type Lang } from './i18n';
import { quality } from './paint';
import logo from './logo.png';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';

const app = document.getElementById('app')!; let version = '', studioTheme: string | null = null, home = true; type Theme = 'system' | 'light' | 'dark';
const dark = matchMedia('(prefers-color-scheme: dark)'), themeOf = () => (prefs.theme || studioTheme || 'system') as Theme; const isDark = () => document.documentElement.dataset.theme === 'dark';
const applyTheme = () => { document.documentElement.dataset.theme = themeOf() === 'system' ? dark.matches ? 'dark' : 'light' : themeOf(); view.redraw(); }; dark.addEventListener('change', applyTheme);
const setTheme = (x: Theme) => { prefs.theme = x; persist(); applyTheme(); };
const nameOf = () => s.name.replace(/\.(stpmatter|stpsub)$/i, '') || t('untitled');
const about = () => dialog(t('about'), [h('div', { className: 'aboutd' }, h('img', { src: logo, alt: '' }), h('b', {}, 'Stippla Matter'), h('span', { className: 'muted' }, `${t('version')} ${version}`)), h('p', {}, t('aboutLine')), h('p', {}, t('licence')), h('p', {}, t('credits'))], [{ label: t('licences'), value: 'l' }, { label: t('done'), value: 'ok' }]).then(r => { if (r === 'l') void licences(); });
async function licences() { const text = await fetch('/licences.txt').then(r => r.text()).catch(() => ''); await dialog(t('licences'), [h('pre', { className: 'licences', tabIndex: 0 }, text)], [{ label: t('done'), value: 'ok' }], 680); }
async function settings() {
  const relang = (l: Lang) => { prefs.lang = l; persist(); setLang(l); graph.relabel(); document.querySelector<HTMLDialogElement>('dialog[open]')?.close(); if (home) show(true); else A.go(A.ws); void settings(); }, q = (['512', '1024', '2048', '4096'] as const).map(x => [x, `${x} px`] as [string, string]);
  await dialog(t('settings'), [h('h3', {}, t('appearance')), segment<Theme>([['system', t('system')], ['light', t('light')], ['dark', t('dark')]], themeOf(), setTheme), h('h3', {}, t('language')), segment<Lang>([['en', 'English'], ['tr', 'Türkçe'], ['de', 'Deutsch']], lang, relang), h('h3', {}, t('quality')), h('div', {}, row(t('matQ'), select(q, String(prefs.matQ), v => { prefs.matQ = quality.mat = +v; persist(); if (!home) A.sync(); }, t('matQ'))), row(t('paintQ'), select(q.slice(1), String(prefs.paintQ), v => { prefs.paintQ = +v; persist(); }, t('paintQ'))))], [{ label: t('done'), value: 'ok' }]); if (home) show(true);
}
function show(hm: boolean) { home = hm; closeMenu(); if (!hm) return; view.attach(null); renderHome(app, { version, theme: themeOf, setTheme: x => { setTheme(x); show(true); }, create: w => void create(w), openAny: () => void openAny(), openPath: p => void openPath(p), settings: () => void settings(), about: () => void about() }); }
const enter = (w: WsId) => { framed.clear(); home = false; mount(app, { home: () => void leave().then(ok => { if (ok) show(true); }), save: as => void save(as), settings: () => void settings(), name: nameOf }); A.go(w); };
const blank = () => { const d = newDoc(); if (isDark()) d.scene = { ...d.scene, backColor: '#2b2c30', floorColor: '#3a3b40' }; s.open(d, new Map(), null, ''); };
async function create(w: WsId | '') {
  if (!home && !await leave()) return; blank(); if (w === 'mat') { addMaterial(blankMaterial(t('blankMat'))); s.seal(); } enter(w || 'mat'); if (w === 'model') { addModel(); view.frame(); } else if (w === 'stage') { const o = await addPrimitive('pedestal'); s.commit({ ...s.doc, scene: { ...s.doc.scene, lights: [{ id: 'key', name: t('l_area'), k: 'area', on: true, color: '#fff4e6', power: 6, pos: [2.6, 3.4, 2.4], target: [0, 0.8, 0], size: 1.6 }] } }, '', { obj: o.id }); view.frame(); } else if (w === 'photo') await newFromPhoto();
}
const PROJECT = ['stpmatter', 'stpsub'], FILES = [...PROJECT, 'stpmat', ...Object.keys(IMG), 'hdr', ...MODEL_EXT];
async function openAny() { const f = await pickFiles(FILES, 'Stippla Matter', true).catch(() => []); if (f.length) await load(f); }
async function openPath(p: string) { try { await load([await readPath(p)]); } catch (e) { console.error(e); toast(t('errOpen'), true); } }
/** Proje açar; diğer dosyalar açık projeye, yoksa yeni projeye eklenir. */
async function load(f: Picked[]) {
  try {
    const p = f.find(x => PROJECT.includes(extOf(x.name))); if (p) { if (!home && !await leave()) return; await openDoc(p.data, p.path, p.name, true); if (p.path) recents.add(p.path, nameOf(), thumb()); return; }
    const ok = f.filter(x => FILES.includes(extOf(x.name))); if (!ok.length) { toast(t('errOpen'), true); return; } const was = home; if (was) { blank(); s.name = ok[0].name.replace(/\.[^.]+$/, ''); } let go: WsId | null = null, bad = 0;
    for (const x of ok) { const e = extOf(x.name); try { if (e === 'stpmat') { await openMatFile(x.data); go ??= 'mat'; } else if (IMG[e]) { const id = await addImage(x.name, IMG[e], x.data); addMaterial(photoMaterial(x.name.replace(/\.[^.]+$/, ''), id)); go ??= 'photo'; } else if (e === 'hdr') { const id = await addImage(x.name, 'image/vnd.radiance', x.data); useHdr('hdr:' + id, x.data); s.setScene({ env: 'hdr:' + id, back: 'env' }); go ??= 'stage'; } else { await addFile(x.name, x.data); go ??= was || A.ws === 'mat' || A.ws === 'photo' ? 'paint' : A.ws === 'model' ? 'paint' : A.ws; } } catch (err) { console.error(err); bad++; } }
    if (bad) toast(t('errOpen'), true); if (!go) { if (was) show(true); return; } if (was) enter(go); else A.go(go); if (go === 'paint' || go === 'stage') { await A.sync(); view.frame(); }
  } catch (e) { console.error(e); toast(t('errOpen'), true); }
}
async function openDoc(data: Uint8Array, path: string | null, name: string, clean: boolean) { const r = unpack(data); await realize(r.assets); for (const [id, a] of r.assets) if (a.t === 'image' && a.mime === 'image/vnd.radiance') useHdr('hdr:' + id, a.data); s.open(r.doc, r.assets, path, name, clean); enter(r.doc.objects.length ? r.doc.scene.lights.length ? 'stage' : 'paint' : s.mat?.photo ? 'photo' : 'mat'); }
const thumb = () => { try { if ((A.ws === 'mat' || A.ws === 'photo') && s.mat) return matThumb(s.mat, 176).toDataURL('image/webp', 0.85); return s.doc.objects.length ? view.thumb(352, 248) : ''; } catch { return ''; } };
let saving = false;
async function save(as = false): Promise<boolean> {
  if (saving) return false; saving = true; const d = s.doc; try { const data = () => pack(d, s.assets); if (s.path && !as) await writePath(s.path, data()); else { const r = await saveAs(nameOf(), 'stpmatter', 'Stippla Matter', async () => data()); if (!r) return false; if (desktop) s.path = r; s.name = r.split(/[\\/]/).pop()!; } s.markSaved(d); void recovery.clear(); toast(t('saved')); if (s.path) recents.add(s.path, nameOf(), thumb()); return true; } catch (e) { console.error(e); toast(t('errSave'), true); return false; } finally { saving = false; }
}
/** Kaydedilmemiş iş varsa sorar; devam edilebilirse true. */
async function leave(): Promise<boolean> { if (home || !s.doc || !s.dirty || (!s.canUndo && !s.path)) return true; const r = await dialog(t('saveQ'), [h('p', {}, t('saveQ2'))], [{ label: t('dontSave'), value: 'no', cls: 'left' }, { label: t('cancel'), value: '' }, { label: t('save'), value: 'ok' }]); if (r === 'no') { void recovery.clear(); return true; } return r === 'ok' ? save() : false; }
// kaza sonucu kapanmaya karşı: durunca kurtarma dosyası
let last: unknown = null, idle = 0; s.on(() => { if (!home) changed(); clearTimeout(idle); idle = window.setTimeout(() => { if (!home && s.dirty && s.canUndo && s.doc !== last) { last = s.doc; void Promise.resolve(recovery.write(pack(s.doc, s.assets))).catch(console.error); } }, 4000); });
document.addEventListener('contextmenu', e => { if (!(e.target as HTMLElement).closest('input,textarea')) e.preventDefault(); });
document.addEventListener('keydown', e => { const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(); if (c && !document.querySelector('dialog[open]')) { if (k === 'n') { e.preventDefault(); void create(''); return; } if (k === 'o') { e.preventDefault(); void openAny(); return; } if (k === ',' && home) { e.preventDefault(); void settings(); return; } } if (!home) key(e); });
document.addEventListener('paste', e => { if ((e.target as HTMLElement).closest('input,textarea')) return; const f = [...e.clipboardData!.files].filter(x => FILES.includes(extOf(x.name))); if (f.length) { e.preventDefault(); void Promise.all(f.map(fromFile)).then(load); } });
const drop = (on: boolean) => { app.dataset.drop = t('drop'); app.classList.toggle('dropping', on); };
document.addEventListener('dragover', e => { e.preventDefault(); if (e.dataTransfer?.types.includes('Files')) drop(true); }); document.addEventListener('dragleave', e => { if (!e.relatedTarget) drop(false); }); document.addEventListener('drop', e => { e.preventDefault(); drop(false); const f = [...(e.dataTransfer?.files ?? [])]; if (f.length) void Promise.all(f.map(fromFile)).then(load); });
/** Sayfa gerçekten çizilene kadar bekler (çizim durursa en çok 1,5 sn). */
const painted = () => new Promise<void>(ok => { setTimeout(ok, 1500); void Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode().catch(() => { }))]).then(() => requestAnimationFrame(() => requestAnimationFrame(() => ok()))); });
/** Pencere son boyutuna geldikten sonra o boyutta birkaç kare çizilmesini bekler: eski boyuttaki ya da boş kare görünmesin (en çok 2 sn). */
const redrawn = (width: number) => new Promise<void>(ok => { setTimeout(ok, 2000); let n = 0; const f = () => { if (!width || Math.abs(innerWidth * devicePixelRatio - width) < 3) n++; if (n > 6) ok(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
async function boot() {
  const st = await startup(); version = st.version; studioTheme = st.theme; setLang(prefs.lang || (st.language as Lang) || 'en'); applyTheme(); show(true);
  if (win) {
    await painted(); await redrawn(await invoke<number>('settle_window', { dark: document.documentElement.dataset.theme === 'dark' })); await invoke('show_window'); await win.onCloseRequested(async e => { e.preventDefault(); if (await leave()) await win!.destroy(); });
    await win.onDragDropEvent(e => { const d = e.payload; if (d.type === 'enter' || d.type === 'over') drop(true); else { drop(false); if (d.type === 'drop' && d.paths.length) void Promise.all(d.paths.map(readPath)).then(load, () => toast(t('errOpen'), true)); } });
    await listen<string>('open-file', e => void openPath(e.payload)); await listen('studio-settings', async () => { const n = await invoke<{ theme: string | null; language: string | null }>('startup'); studioTheme = n.theme; if (!prefs.lang && n.language) { setLang(n.language as Lang); graph.relabel(); } applyTheme(); if (home) show(true); else A.ui(); });
  }
  if (st.file) await openPath(st.file); else if (st.recovery) { const r = await dialog(t('recovered'), [h('p', {}, t('recovered2'))], [{ label: t('discard'), value: 'no' }, { label: t('recover'), value: 'ok' }]); if (r === 'ok') try { await openDoc(await recovery.read(), null, '', false); s.commit({ ...s.doc }); } catch (e) { console.error(e); toast(t('errOpen'), true); } else void recovery.clear(); }
}
// Uçtan uca testler için; ağdan erişilmez.
Object.assign(window, { stp: { s, view, A, pack, unpack, openDoc, load, create, prefs, exportDialog, renderDialog, setLayer, bakeQ, testSize, bakesDone: () => s.doc.objects.every(o => !!liveOf(o)?.bake), keys: PRESETS.map(p => p.key), libThumb: (k: string) => matThumb(libMaterial(k, k), 256).toDataURL('image/webp', 0.9) } });
void boot();
