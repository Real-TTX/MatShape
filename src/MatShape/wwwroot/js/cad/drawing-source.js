/* MatShape – where a drawing comes from: the parts of a Part Studio, or an assembly with its instances. Asks the kernel for the views (the plain ones first, then the sections, whose cut
   lines may hold on to places of the model), and gathers what the notes need: names of faces, threads, numbers of the parts list. No DOM. */

import { faceKey } from './model.js';
import { evalLength } from './expr.js';
import { HOLE_SIZES, holeFor } from './holesizes.js';
import { AssemblyModel, upgraded } from './assembly-model.js';
import { kindOf } from './content.js';
import { lookOf } from './part-look.js';
import { dot } from './topo.js';
import { Geometry, ViewModel, holeAt } from './drawing-model.js';
import { cutRequest, explodeRequest, heldTo, plainRequest, sectionsOf } from './drawing-setup.js';

const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 };
/** Depth of a metric thread in parts of its pitch: cut into a hole, cut into a shaft (ISO 68). */
const INNER = 0.5413, OUTER = 0.6134;

export class DrawingSource {
  /** host: { kernel() -> KernelClient, studios() -> [{ id, name, content }], units(), partName(part), materialName(material)? } */
  constructor(host) {
    this.host = host;
    this.number = 0;
    this.assembly = new AssemblyModel({ kernel: host.kernel, studios: host.studios, units: host.units, partName: host.partName });
  }

  /** What a drawing can be made of: Part Studios and assemblies. */
  sources() { return this.host.studios().filter(s => !s.content?.drawing).map(s => ({ id: s.id, name: s.name, kind: kindOf(s.content), configurations: s.content?.configurations || [] })); }

  /** Everything the views depend on, as a text: the same text gives the same views. d: a sheet (complete()). */
  key(d) {
    const deep = (id, seen) => {
      const s = this.host.studios().find(x => x.id === id);
      if (!s || seen.has(id)) return null;
      seen.add(id);
      return [s.content, ...(s.content?.assembly?.instances || []).map(i => deep(i.studio, seen)), ...(s.content?.features || []).filter(f => f.type === 'derived').map(f => deep(f.params?.source, seen))];
    };
    // no configuration: the one that is shown there; null: Default
    return JSON.stringify([d.source, d.configuration === undefined ? 0 : d.configuration, d.parts || null, deep(d.source, new Set()), this.host.units(), d.base, d.views, d.section, d.sections, d.hidden, d.tangent, d.views.explode ? d.share : 0]);
  }

  /** The book of a sheet: { views, sections, threads, items, list, rows, parts, missing (the tab is gone), gone (the configuration is, the shown one takes its place) }; null when a newer question came meanwhile. */
  async load(d) {
    const number = ++this.number, tab = this.host.studios().find(s => s.id === d.source), kernel = this.host.kernel();
    if (!tab || !kernel) return { ...emptyBook(), missing: !tab };
    if (kindOf(tab.content) === 'assembly') {
      const layout = await this.assembly.load(upgraded(tab.content.assembly)), items = layout.items();
      if (number !== this.number) return null;
      const nameOf = id => layout.leaves.get(id).nameOf, studios = new Map([...layout.studios].map(([id, made]) => [id, made]));
      const owners = items.map(x => ({ part: x.part.id, inst: x.id, matrix: x.matrix, name: nameOf(x.id), studio: x.studio }));
      const moved = d.views.explode ? layout.exploded(d.share, items) : new Map(), away = items.map(x => { const v = moved.get(x.unit) || [0, 0, 0]; return x.matrix.map((m, i) => (i > 11 && i < 15 ? m + v[i - 12] : m)); });
      const book = await this.book(d, items, owners, d.views.explode ? items.map((x, i) => ({ ...x, matrix: away[i] })) : null);
      if (number !== this.number) return null;
      for (const [id, made] of studios) this.threads(book, made.content, made.result, n => owners[n].studio === id);
      Object.assign(book, this.bill(items.map(x => ({ key: `${x.studio}/${x.part.id}`, part: x.part, look: x.look, configuration: x.configuration }))), { assembly: true });
      return book;
    }
    if (kindOf(tab.content) !== 'studio') return emptyBook();
    const { content, configuration, gone } = this.assembly.variant(d.source, d.configuration), result = await kernel.regenerate(content, this.host.units());
    try {
      if (number !== this.number || !result) return null;
      const parts = d.parts ? result.parts.filter(p => d.parts.includes(p.id)) : result.parts, book = await this.ofParts(d, parts, result, content, configuration);
      return number === this.number ? { ...book, gone, all: result.parts.map(p => ({ id: p.id, name: this.host.partName(p) })) } : null;
    } finally { kernel.release(result); }
  }

  /** The book of parts of one result (the dialog has them already). content: of their Part Studio, for the threads. */
  async ofParts(d, parts, result, content = null, configuration = null) {
    const owners = parts.map(p => ({ part: p.id, name: n => faceKey(result, n) })), book = await this.book(d, parts, owners);
    if (content) this.threads(book, content, result, () => true);
    return Object.assign(book, this.bill(parts.map(p => ({ key: p.id, part: p, look: content ? lookOf(content, p.id) : p, configuration }))));
  }

  /** The views themselves. list: parts of a result, or items of an assembly. */
  async book(d, list, owners, exploded = null) {
    const kernel = this.host.kernel(), book = { ...emptyBook(), parts: list.length };
    if (!list.length) return book;
    const plain = plainRequest(d), first = await kernel.views(list, plain), geometry = new Geometry(first.geometry, owners), view = (v, spec, g, more = {}) => new ViewModel({ ...v, ...more }, spec, g);
    book.geometry = geometry;
    const named = new Map(plain.views.map(v => [v.key, v.view]));
    book.views = first.views.map(v => view(v, named.get(v.key), geometry, { iso: v.key === 'iso' }));
    // the cut lines go through what they hold on to
    book.sections = sectionsOf(d).map(s => { const host = book.views.find(v => v.key === s.host); return s.refs?.some(Boolean) && host ? heldTo(s, ref => host.point(ref)?.p || null, named.get(s.host)) : s; });
    if (book.sections.length) {
      const cuts = await kernel.views(list, cutRequest(d, book.sections));
      cuts.views.forEach((v, i) => { if (v.curves.length) book.views.push(view(v, book.sections[i].view, new Geometry(v.geometry, owners), { cut: true })); });
    }
    if (exploded || d.views.explode) {
      const away = exploded || list, e = await kernel.views(away, explodeRequest(d));
      book.views.push(view(e.views[0], explodeRequest(d).views[0].view, new Geometry(e.geometry, away === list ? owners : owners.map((o, i) => ({ ...o, matrix: away[i].matrix }))), { iso: true }));
    }
    return book;
  }

  /** The threads of a Part Studio: which wall has one and what it is called. mine(n): is this part of the drawing from there? */
  threads(book, content, result, mine) {
    const g = book.geometry, unit = UNITS[this.host.units()] || 1, value = (text, other = null) => { try { return text === undefined || text === null || text === '' ? other : evalLength(text, result.variables, unit, content.format || 1); } catch { return other; } };
    if (!g) return;
    const add = (i, p, size) => {
      const f = g.faces[i], pitch = value(p.pitch);
      if (f.k !== 'cylinder' || !(pitch > 0)) return;
      const inside = f.out === false, major = inside ? f.r + INNER * pitch : f.r, length = value(p.length), face = f.names[0], one = { n: f.n, face, r2: inside ? major : f.r - OUTER * pitch, name: nameOf(2 * major, pitch, size) + (p.left ? ' LH' : ''), shown: !!p.cosmetic };
      if (length > 0 && length < f.hi - f.lo) {
        // from the mouth of a hole (or the free end of a shaft); turned round: from the other one
        const rim = g.edges.findIndex(e => e.k === 'circle' && e.s.includes(i)), hole = rim >= 0 && holeAt(g, rim), top = hole ? dot(hole.a, f.a) < 0 : true;
        Object.assign(one, { depth: length, end: top === !p.flip ? 'hi' : 'lo' });
      }
      book.every.push(one);
    };
    for (const f of content.features || []) {
      if (f.suppressed) continue;
      const p = f.params || {};
      if (f.type === 'hole' && p.thread) {
        const r = value(p.diameter, 0) / 2;
        g.faces.forEach((x, i) => { if (mine(x.n) && Math.abs(x.r - r) < 1e-3 && x.names.some(name => name.startsWith(f.id + ':'))) add(i, p, p.size); });
      }
      if (f.type === 'thread') for (const ref of p.faces || []) if (ref.face) g.faces.forEach((x, i) => { if (mine(x.n) && x.names.includes(ref.face) && (!ref.part || g.owners[x.n].part === ref.part)) add(i, p, p.size); });
    }
    book.threads = book.every.filter(x => x.shown);
  }

  /** Numbers and rows of the parts list: the same part of the same Part Studio is one item. */
  bill(list) {
    const rows = new Map(), items = new Map();
    list.forEach(({ key, part, look, configuration }, n) => {
      // two configurations of a part are two rows: each says which one it is
      const name = this.host.partName(part) + (configuration?.name ? ` (${configuration.name})` : '');
      if (!rows.has(key)) rows.set(key, { item: rows.size + 1, count: 0, name, material: this.host.materialName?.(look.material) ?? (look.material?.name || look.material || ''), mass: look.density ? part.volume / 1000 * look.density : null, volume: part.volume });
      const row = rows.get(key);
      row.count++;
      items.set(n, row.item);
    });
    const all = [...rows.values()];
    return { items, rows: all, mass: all.length && all.every(r => r.mass !== null) ? all.reduce((s, r) => s + r.mass * r.count, 0) : null, material: [...new Set(all.map(r => r.material).filter(Boolean))].join(', ') };
  }

  close() { this.number++; this.assembly.rest(); }
}

const emptyBook = () => ({ views: [], sections: [], threads: [], every: [], items: new Map(), rows: [], list: null, mass: null, material: '', parts: 0 });

/** What a metric thread of this diameter is called: M8, or with its pitch when it is not the coarse one. */
export function nameOf(major, pitch, size) {
  if (size) return size;
  const near = HOLE_SIZES.map(s => [s, Number(s.slice(1))]).reduce((a, b) => (Math.abs(b[1] - major) < Math.abs(a[1] - major) ? b : a)), round = v => String(Math.round(v * 100) / 100);
  if (Math.abs(near[1] - major) > 0.35 * pitch + 0.05) return `M${round(major)}×${round(pitch)}`;
  return Math.abs(parseFloat(holeFor(near[0], 'tap').pitch) - pitch) < 1e-3 ? near[0] : `${near[0]}×${round(pitch)}`;
}
