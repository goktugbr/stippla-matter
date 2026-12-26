// Son dosyalar ve kendi şablonların: yalnız bu bilgisayarda, WebView verisinde durur.
export const PREFIX = 'stippla-matter-';
/** Kayıtlı ayar. Bu ada henüz yazılmamışsa önceki sürümlerin başka önekle bıraktığı kayda bakar. */
export const kept = (k: string) => localStorage.getItem(PREFIX + k) ?? localStorage.getItem(Object.keys(localStorage).find(x => /^stippla-[a-z]+-/.test(x) && x.endsWith('-' + k)) ?? '');
export interface Recent { path: string; name: string; time: number; pin: boolean; thumb: string }
const get = <T>(k: string, d: T): T => { try { return JSON.parse(kept(k) ?? '') as T; } catch { return d; } };
export const recents = {
  list: () => get<Recent[]>('recent', []).sort((a, b) => +b.pin - +a.pin || b.time - a.time),
  set: (l: Recent[]) => localStorage.setItem(PREFIX + 'recent', JSON.stringify(l)),
  add(path: string, name: string, thumb: string) { const l = this.list(), o = l.find(r => r.path === path); this.set([{ path, name, time: Date.now(), pin: !!o?.pin, thumb: thumb || o?.thumb || '' }, ...l.filter(r => r !== o)].slice(0, 24)); },
  drop(path: string) { this.set(this.list().filter(r => r.path !== path)); },
  pin(path: string) { this.set(this.list().map(r => r.path === path ? { ...r, pin: !r.pin } : r)); },
};
