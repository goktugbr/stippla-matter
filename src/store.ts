import type { Asset, Doc, Material, Obj } from './types';
export interface Sel { mat: string; obj: string; layer: string; shape: string; light: string }
type Snap = { doc: Doc; sel: Sel };
const none = (): Sel => ({ mat: '', obj: '', layer: '', shape: '', light: '' });
/** Belge ve geri alma. Boya dokuları da değişmezdir: her fırça darbesi yeni bir doku kimliği yazar. */
export class Store {
  doc!: Doc; sel: Sel = none(); assets = new Map<string, Asset>(); path: string | null = null; name = '';
  /** Geri alma geçmişinden düşen belge olduğunda çağrılır (kullanılmayan dokular silinsin). */
  onTrim: () => void = () => { };
  private undoS: Snap[] = []; private redoS: Snap[] = []; private saved: Doc | null = null; private tag = ''; private subs = new Set<() => void>(); private started = false;
  on(f: () => void) { this.subs.add(f); }
  emit() { this.subs.forEach(f => f()); }
  open(doc: Doc, assets: Map<string, Asset>, path: string | null, name: string, clean = true) {
    this.doc = doc; this.assets = assets; this.path = path; this.name = name; this.undoS = []; this.redoS = []; this.tag = ''; this.sel = none(); this.fix(); this.saved = clean ? doc : null; this.started = true; this.onTrim(); this.emit();
  }
  get dirty() { return this.started && this.doc !== this.saved; }
  markSaved(d = this.doc) { this.saved = d; this.emit(); }
  get mat(): Material | undefined { return this.doc.materials.find(m => m.id === this.sel.mat); }
  get obj(): Obj | undefined { return this.doc.objects.find(o => o.id === this.sel.obj); }
  get canUndo() { return this.undoS.length > 0; }
  get canRedo() { return this.redoS.length > 0; }
  /** Aynı etiketli art arda değişiklikler tek geri alma adımıdır (kaydırıcılar). */
  commit(doc: Doc, tag = '', sel?: Partial<Sel>) {
    if (doc !== this.doc) {
      if (!tag || tag !== this.tag) { this.undoS.push({ doc: this.doc, sel: this.sel }); if (this.undoS.length > 200) this.undoS.shift(); }
      this.tag = tag; this.redoS = []; this.doc = doc;
    }
    if (sel) this.sel = { ...this.sel, ...sel };
    this.fix(); this.emit();
  }
  seal() { this.tag = ''; }
  select(s: Partial<Sel>) { this.tag = ''; this.sel = { ...this.sel, ...s }; this.fix(); this.emit(); }
  private swap(a: Snap[], b: Snap[]) { const s = a.pop(); if (!s) return; b.push({ doc: this.doc, sel: this.sel }); this.doc = s.doc; this.sel = s.sel; this.tag = ''; this.fix(); this.emit(); }
  undo() { this.swap(this.undoS, this.redoS); }
  redo() { this.swap(this.redoS, this.undoS); }
  /** Yaşayan tüm belgeler: doku temizliği bunlara bakar. */
  *alive() { yield this.doc; for (const s of this.undoS) yield s.doc; for (const s of this.redoS) yield s.doc; }
  dropOldest(n: number) { this.undoS.splice(0, n); this.onTrim(); }
  get depth() { return this.undoS.length; }
  private fix() {
    const d = this.doc, s = { ...this.sel };
    if (!d.materials.some(m => m.id === s.mat)) s.mat = d.materials[0]?.id ?? '';
    if (!d.objects.some(o => o.id === s.obj)) s.obj = d.objects[0]?.id ?? '';
    const o = d.objects.find(x => x.id === s.obj);
    if (!o?.layers.some(l => l.id === s.layer)) s.layer = o?.layers.at(-1)?.id ?? '';
    if (!o?.model?.shapes.some(x => x.id === s.shape)) s.shape = '';
    if (!d.scene.lights.some(l => l.id === s.light)) s.light = '';
    this.sel = s;
  }
  setMat(id: string, f: (m: Material) => Material, tag = '') { this.commit({ ...this.doc, materials: this.doc.materials.map(m => m.id === id ? f(m) : m) }, tag); }
  setObj(id: string, f: (o: Obj) => Obj, tag = '', sel?: Partial<Sel>) { this.commit({ ...this.doc, objects: this.doc.objects.map(o => o.id === id ? f(o) : o) }, tag, sel); }
  setScene(p: Partial<Doc['scene']>, tag = '') { this.commit({ ...this.doc, scene: { ...this.doc.scene, ...p } }, tag); }
}
