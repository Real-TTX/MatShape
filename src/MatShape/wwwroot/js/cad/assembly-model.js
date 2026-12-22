/* MatShape – an assembly put together: from the content of the tab and the Part Studios it uses to parts with places. No DOM (tested in Node with the real kernel); the editor
   (assembly.js) shows it and changes it, a drawing or an export can use it the same way.

   Content: { format: 2, instances, mates, relations, groups, patterns, explode: { steps }, positions }
     instance  { id, studio (tab), part (null: the tab is an assembly), name, fixed, transform, sig + of (how the part is found again), flexible?, inner? (places in a flexible one),
                 configuration? (of the Part Studio, configure.js: its id, null for Default; without it the one that is shown there) }
     mate      { id, type, a: connector, b: connector, flip, dx, dy, offset, angle, limits?: { angle | offset | …: [min, max] }, suppressed? }   connector: assembly-connect.js
     relation  { id, type, a: mate, b: mate, ratio, phase, suppressed? }          group { id, items: [instances] }
     pattern   { id, type: linear | circular, seeds: [instances], axis: connector or null (the world), along: x | y | z, count, step (null: once around), skip: [numbers] }
     step      { id, items: [instances], move: [x, y, z] }                         position { id, name, places: { instance: matrix }, values: { mate: turn } }
   Ids: a copy of a pattern is "<pattern>.<number>.<instance>", a part inside a sub-assembly "<instance>/<part there>".
   Assemblies of before (no format) are read with `upgraded`; they are written in the new form with the first change. */

import { FACE_BASE, faceKey } from './model.js';
import { AsmSystem, MATES, VALUES, placeAsTree, todaysValues } from './asmsolve.js';
import { adopted, facing, partOf, placeOnMesh, placed, signatureOf } from './assembly-connect.js';
import { I4, add, apply, clean, cross, dot, invert, move, moved, mul, scale, sub, turn } from './assembly-math.js';
import { configurationOf, configured } from './configure.js';
import { copy, equal, kindOf } from './content.js';
import { lookOf } from './part-look.js';

const LISTS = ['instances', 'mates', 'relations', 'groups', 'patterns', 'positions'];
const DEG = Math.PI / 180;
/** Part Studios that are kept ready though no assembly shows them. */
const KEPT = 8;

/** A matrix as it is stored: short numbers. */
export const stored = m => m.map((v, i) => Number(v.toFixed(i > 11 ? 7 : 10)) + 0);

/** A copy of the content of an assembly in the form of today. */
export function upgraded(source) {
  const asm = copy(source || {});
  for (const key of LISTS) if (!Array.isArray(asm[key])) asm[key] = [];
  if (!Array.isArray(asm.explode?.steps)) asm.explode = { steps: [] };
  if ((asm.format || 1) < 2) {
    asm.mates = asm.mates.filter(m => m.a?.frame && m.b?.frame && MATES[m.type]);
    for (const m of asm.mates) Object.assign(m, todaysValues(m), { flip: m.flip !== false });
    const places = placeAsTree(asm.instances, asm.mates);
    for (const i of asm.instances) i.transform = stored(clean(places.get(i.id)));
    asm.format = 2;
  }
  for (const i of asm.instances) i.transform ||= I4();
  if (asm.instances.length && !asm.instances.some(i => i.fixed)) asm.instances[0].fixed = true;
  return asm;
}

/** Everything that names a mate or an instance that is gone goes too. */
export function tidy(a) {
  const own = new Set(a.instances.map(i => i.id)), patterns = new Set(a.patterns.map(p => p.id));
  // a copy is "<pattern>.<number>.<instance>", copies of copies nest
  const there = id => own.has(id) || (patterns.has(id.split('.')[0]) && there(id.split('.').slice(2).join('.')));
  a.mates = a.mates.filter(m => there(m.a.inst) && there(m.b.inst));
  const mates = new Set(a.mates.map(m => m.id));
  a.relations = a.relations.filter(r => mates.has(r.a) && mates.has(r.b));
  a.groups = a.groups.map(g => ({ ...g, items: g.items.filter(there) })).filter(g => g.items.length > 1);
  a.explode.steps = a.explode.steps.map(s => ({ ...s, items: s.items.filter(there) })).filter(s => s.items.length);
}

/** The middle of the box of a part. */
export const middleOf = ({ box }) => [0, 1, 2].map(i => (box.min[i] + box.max[i]) / 2);

/** The box of parts with places: { min, max } or null. items: [{ part, matrix }]. */
export function boxOf(items, matrix = x => x.matrix) {
  let b = null;
  for (const x of items) {
    const { min, max } = x.part.box, m = matrix(x);
    for (let k = 0; k < 8; k++) {
      const p = apply(m, [k & 1 ? max[0] : min[0], k & 2 ? max[1] : min[1], k & 4 ? max[2] : min[2]]);
      b ||= { min: [...p], max: [...p] };
      for (let i = 0; i < 3; i++) { b.min[i] = Math.min(b.min[i], p[i]); b.max[i] = Math.max(b.max[i], p[i]); }
    }
  }
  return b;
}

export class AssemblyModel {
  /** host: { kernel() -> KernelClient, studios() -> [{ id, name, content }], units(), partName(part) } */
  constructor(host) {
    this.host = host;
    this.cache = new Map();              // Part Studio in a configuration (variant().key) -> { content, from (see taken), units, result, places: Map(reference -> where it is), used }
    this.variants = new WeakMap();       // content of a Part Studio -> Map(configuration -> the content with it)
    this.clock = 0;
  }

  studio(id) { return this.host.studios().find(s => s.id === id) || null; }

  // ---- the Part Studios -------------------------------------------------------------------------------------------------------------------------

  /**
   * A Part Studio in a configuration (wanted: its id, null: Default, undefined: the one that is shown there): { key (one for every configuration), content (as the kernel gets it),
   * configuration: { id (null: Default), name } or null when it has none, gone (the wanted one is not there any more, the shown one takes its place) }; null when the tab is no Part Studio.
   */
  variant(id, wanted) {
    const s = this.studio(id);
    if (!s || kindOf(s.content) !== 'studio') return null;
    if (!s.content.configurations?.length) return { key: id, content: s.content, configuration: null, gone: !!wanted };
    const c = wanted === null ? null : configurationOf(s.content, wanted) || configurationOf(s.content);
    if (!this.variants.has(s.content)) this.variants.set(s.content, new Map());
    const known = this.variants.get(s.content), own = c?.id ?? null;
    if (!known.has(own)) { const { configurations, configuration, ...rest } = configured(s.content, own); known.set(own, rest); }
    return { key: c ? `${id}@${c.id}` : id, content: known.get(own), configuration: { id: own, name: c?.name || '' }, gone: !!wanted && own !== wanted };
  }

  /** The Part Studios the Derived features of a content take parts from, also through others: Map(tab -> its content or null). */
  taken(content, out = new Map()) {
    for (const f of content.features || []) {
      const id = f.type === 'derived' && !f.suppressed && f.params?.source;
      if (!id || out.has(id)) continue;
      const found = this.studio(id)?.content || null;
      out.set(id, found);
      if (found) this.taken(found, out);
    }
    return out;
  }

  /** Was something ({ content, from }) made of what is there now? */
  same(made, content) { return equal(content, made.content) && [...made.from].every(([id, was]) => equal(this.studio(id)?.content || null, was)); }

  /** The parts of a Part Studio (in a configuration) as it is now, or null when they are not made yet. */
  made(id, wanted) {
    const v = this.variant(id, wanted), c = v && this.cache.get(v.key);
    if (!c || c.units !== this.host.units() || !this.same(c, v.content)) return null;
    c.used = ++this.clock;
    return c;
  }

  /** Makes the parts of a Part Studio (in a configuration); questions for the same state share one answer. */
  async fetch(id, wanted) {
    const v = this.variant(id, wanted);
    if (!v) return null;
    const ready = this.made(id, wanted);
    if (ready) return ready;
    this.pending ||= new Map();
    const { key } = v, waiting = this.pending.get(key), content = copy(v.content), from = this.taken(content), units = this.host.units();
    if (waiting && waiting.units === units && this.same(waiting, content)) return waiting.answer;
    const kernel = this.host.kernel(), answer = kernel.regenerate(content, units).then(result => {
      if (this.pending.get(key)?.answer === answer) this.pending.delete(key);
      const c = { content, from, units, result, places: new Map(), used: ++this.clock };
      kernel.release(this.cache.get(key)?.result);
      this.cache.set(key, c);
      return c;
    });
    this.pending.set(key, { content, from, units, answer });
    return answer;
  }

  /** Gives back the Part Studios nobody asked for lately. */
  trim(keep = KEPT) {
    const old = [...this.cache].filter(([key]) => !this.now?.studios.has(key)).sort((a, b) => b[1].used - a[1].used).slice(keep);
    for (const [key, c] of old) { this.host.kernel()?.release(c.result); this.cache.delete(key); }
  }

  /** The assembly is not shown any more: what it used stays ready for a while (one goes back and forth between the tabs). */
  rest() { this.now = null; this.trim(); }

  // ---- putting together --------------------------------------------------------------------------------------------------------------------------

  /** Everything an assembly needs is made, then it is put together: a Layout. asm: see upgraded(); it is brought up to date (parts found again, places of the connectors). */
  async load(asm, main = true) {
    for (let round = 0; round < 12; round++) {
      const layout = this.make(asm, main);
      if (layout) return layout;
      const { studios, places } = this.wanted;
      await Promise.all([...studios.values()].map(x => this.fetch(x.id, x.wanted)));
      if (!places.length) continue;
      const found = await this.host.kernel().resolve(places.map(w => ({ result: w.cache.result, ref: w.ref })));
      places.forEach((w, i) => w.cache.places.set(w.key, found[i] || (w.part.exact ? null : placeOnMesh(w.part, w.ref, w.nameOf))));
    }
    throw new Error('assembly');
  }

  /** The same at once, when everything is there already; else null (this.wanted says what is missing). main: this is the assembly on the screen, its parts are kept. */
  make(asm, main = true) {
    this.wanted = { studios: new Map(), places: [] };
    this.nested = new Map();
    const layout = new Layout(this, asm, new Set());
    if (this.wanted.studios.size || this.wanted.places.length) return null;
    if (main) { this.now = layout; this.trim(); }
    return layout;
  }

  /** Where a reference of a part is: undefined when the kernel has to be asked first. */
  place(leaf, ref) {
    const now = { ...ref, part: leaf.part.id }, key = JSON.stringify(now), cache = leaf.cache;
    if (!cache.places.has(key)) { this.wanted?.places.push({ cache, key, ref: now, part: leaf.part, nameOf: leaf.nameOf }); return undefined; }
    const p = cache.places.get(key);
    return p && (p.part === undefined || p.part === leaf.part.id) ? { ...p, part: leaf.part.id } : null;
  }

  /** The exact place of a connector that was picked on the mesh: the connector as it is stored, or null. */
  async settle(connector, leaf) {
    const refs = [connector.ref, connector.dir].filter(Boolean);
    this.wanted = { studios: new Map(), places: [] };
    refs.forEach(r => this.place(leaf, r));
    const { places } = this.wanted;
    const found = await this.host.kernel().resolve(places.map(w => ({ result: w.cache.result, ref: w.ref })));
    places.forEach((w, i) => w.cache.places.set(w.key, found[i] || (leaf.part.exact ? null : placeOnMesh(w.part, w.ref, w.nameOf))));
    const place = this.place(leaf, connector.ref), dir = connector.dir ? this.place(leaf, connector.dir) : null;
    const { edge, ...rest } = facing(connector, place, dir), exact = placed(rest, place, dir);
    // what was picked is what counts: an answer from somewhere else is a wrong one
    if (!exact || Math.hypot(...sub(exact.frame.o, connector.frame.o)) > 0.05 * Math.max(1, ...[0, 1, 2].map(i => leaf.part.box.max[i] - leaf.part.box.min[i]))) return null;
    // the place that is stored is asked for with the next layout
    for (const [r, p] of [[exact.ref, place], [exact.dir, dir]]) if (r) leaf.cache.places.set(JSON.stringify({ ...r, part: leaf.part.id }), p);
    return exact;
  }

  /** Would the assembly `outer` hold itself when it takes in the assembly `inner`? */
  cycles(outer, inner, seen = new Set()) {
    if (outer === inner) return true;
    if (seen.has(inner)) return false;
    seen.add(inner);
    return (this.studio(inner)?.content?.assembly?.instances || []).some(i => (i.part === null || i.part === undefined) && this.cycles(outer, i.studio, seen));
  }
}

/** The faces of a part by the names of their numbers. */
const namer = result => n => (n >= FACE_BASE ? faceKey(result, n) : `?${n}`);

export class Layout {
  /** above: the tabs this assembly is used in (a loop ends there). */
  constructor(model, asm, above) {
    this.model = model;
    this.asm = asm;
    this.above = above;
    this.studios = new Map();            // the Part Studios it is made of, each configuration for itself (variant().key) -> as they were (see AssemblyModel.made)
    this.asked = new Map();              // what was asked for: Part Studio and configuration -> { id, wanted, made, name (of the configuration) }
    this.tabs = new Map();               // the assemblies in it -> their content then
    this.units = new Map();              // instance or copy -> { id, inst, name, kind: 'part' | 'assembly' | 'missing', bodies: [ids], leaves: [ids], configuration?, gone?, of?, pattern?, number?, inner? }
    this.leaves = new Map();             // part in the view -> { id, unit, body, local, part, cache, nameOf, name, studio, source (key in studios), configuration, look }
    this.broken = new Map();             // mate (or pattern) -> 'gone' (the place on the part is gone) | 'missing' (the part is gone)
    this.spec = { bodies: [], mates: [], relations: [], groups: [], copies: [] };
    for (const inst of asm.instances) this.instance(inst);
    for (const p of asm.patterns) this.pattern(p);
    for (const g of asm.groups) { const bodies = (g.items || []).flatMap(id => this.units.get(id)?.bodies.slice(0, 1) || []); if (bodies.length > 1) this.spec.groups.push(bodies); }
    for (const m of asm.mates) this.mate(m);
    for (const r of asm.relations) if (!r.suppressed) this.spec.relations.push(r);
    if (model.wanted.studios.size || model.wanted.places.length) return;
    this.sys = new AsmSystem(this.spec);
    this.solved = this.sys.solve();
  }

  instance(inst) {
    const { model } = this, tab = model.studio(inst.studio), nested = inst.part === null || inst.part === undefined;
    const unit = { id: inst.id, inst, name: inst.name || '', kind: 'missing', bodies: [inst.id], leaves: [], studio: inst.studio };
    this.units.set(inst.id, unit);
    const body = { id: inst.id, matrix: inst.transform, fixed: !!inst.fixed, centre: [0, 0, 0] };
    this.spec.bodies.push(body);
    if (!tab || nested !== (kindOf(tab.content) === 'assembly')) return;
    if (nested) { this.nestedInstance(inst, unit, body); return; }
    const wanted = inst.configuration, cache = model.made(inst.studio, wanted), variant = model.variant(inst.studio, wanted), source = variant.key, { configuration, gone } = variant;
    if (!cache) { model.wanted.studios.set(source, { id: inst.studio, wanted }); return; }
    this.studios.set(source, cache);
    this.asked.set(JSON.stringify([inst.studio, wanted]), { id: inst.studio, wanted, made: cache, name: configuration?.name });
    Object.assign(unit, { configuration, gone });
    const nameOf = namer(cache.result), found = partOf(inst, cache.result.parts, nameOf, model.host.partName);
    if (!found) return;
    const { part } = found;
    Object.assign(inst, { part: part.id, sig: signatureOf(part, nameOf), of: model.host.partName(part) });
    unit.kind = 'part';
    unit.name ||= model.host.partName(part);
    body.centre = middleOf(part);
    this.leaf({ id: inst.id, unit: inst.id, body: inst.id, local: I4(), part, cache, nameOf, name: unit.name, studio: inst.studio, source, configuration, look: lookOf(cache.content, part.id) });
  }

  /** An instance of another assembly: one rigid body, or (flexible) bodies of their own with the mates of that assembly. */
  nestedInstance(inst, unit, body) {
    const { model } = this, chain = new Set([...this.above, inst.studio]);
    if (this.above.has(inst.studio)) return;
    let inner = model.nested.get(inst.studio);
    if (!inner) {
      const content = copy(model.studio(inst.studio).content.assembly);
      model.nested.set(inst.studio, inner = new Layout(model, upgraded(content), chain));
      inner.content = content;
    }
    this.tabs.set(inst.studio, inner.content);
    inner.studios.forEach((made, key) => this.studios.set(key, made));
    inner.asked.forEach((x, key) => this.asked.set(key, x));
    inner.tabs.forEach((content, id) => this.tabs.set(id, content));
    if (!inner.sys) return;
    unit.kind = 'assembly';
    unit.inner = inner;
    unit.name ||= model.studio(inst.studio).name;
    const name = l => `${unit.name} / ${l.name}`;
    if (!inst.flexible) {
      const list = [...inner.leaves.values()];
      for (const l of list) this.leaf({ ...l, id: `${inst.id}/${l.id}`, unit: inst.id, body: inst.id, local: inner.matrix(l), name: name(l) });
      if (list.length) body.centre = scale(list.reduce((s, l) => add(s, apply(inner.matrix(l), middleOf(l.part))), [0, 0, 0]), 1 / list.length);
      return;
    }
    const pre = id => `${inst.id}/${id}`, { spec } = inner, T = inst.transform;
    for (const b of spec.bodies) {
      this.spec.bodies.push({ ...b, id: pre(b.id), fixed: false, matrix: mul(T, inst.inner?.[b.id] || inner.sys.matrix(b.id)) });
      unit.bodies.push(pre(b.id));
    }
    // what is fixed there hangs on the frame of the instance
    this.spec.groups.push([inst.id, ...spec.bodies.filter(b => b.fixed).map(b => pre(b.id))], ...spec.groups.map(g => g.map(pre)));
    for (const c of spec.copies) { this.spec.copies.push({ ...c, id: pre(c.id), of: pre(c.of), about: c.about === null ? inst.id : pre(c.about) }); unit.bodies.push(pre(c.id)); }
    for (const m of spec.mates) this.spec.mates.push({ ...m, id: pre(m.id), a: { ...m.a, body: pre(m.a.body) }, b: { ...m.b, body: pre(m.b.body) } });
    for (const r of spec.relations) this.spec.relations.push({ ...r, id: pre(r.id), a: pre(r.a), b: pre(r.b) });
    for (const l of inner.leaves.values()) this.leaf({ ...l, id: pre(l.id), unit: inst.id, body: pre(l.body), name: name(l) });
  }

  leaf(l) { this.leaves.set(l.id, l); this.units.get(l.unit).leaves.push(l.id); }

  /** Copies of instances along or about an axis; they follow their originals. */
  pattern(p) {
    const at = p.axis ? this.locate(p.axis) : null;
    if (p.axis) {
      if (!at) { this.broken.set(p.id, 'missing'); return; }
      p.axis = at.c;
      if (at.state === 'gone') this.broken.set(p.id, 'gone');
    }
    const f = at ? at.frame : { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] }, axis = p.along === 'x' ? f.x : p.along === 'y' ? f.y : f.n;
    const count = Math.max(1, Math.min(500, Math.round(p.count || 1))), step = p.step ?? 360 / count, about = at ? at.leaf.body : null, skip = new Set(p.skip || []);
    for (let k = 1; k < count; k++) {
      if (skip.has(k)) continue;
      const motion = p.type === 'circular' ? turn(axis, step * k * DEG, f.o) : move(...scale(axis, step * k)), pre = id => `${p.id}.${k}.${id}`;
      for (const seed of p.seeds || []) {
        const unit = this.units.get(seed);
        if (!unit || unit.pattern === p.id || unit.kind === 'missing') continue;
        for (const b of unit.bodies) this.spec.copies.push({ id: pre(b), of: b, about, motion });
        this.units.set(pre(seed), { ...unit, id: pre(seed), name: `${unit.name} (${k + 1})`, bodies: unit.bodies.map(pre), leaves: [], of: seed, pattern: p.id, number: k });
        for (const id of unit.leaves) { const l = this.leaves.get(id); this.leaf({ ...l, id: pre(id), unit: pre(seed), body: pre(l.body), name: `${l.name} (${k + 1})` }); }
      }
    }
  }

  /** Where a connector is now: { c (up to date), leaf, frame (in the coordinates of the body), state: ok | gone | frozen (an old one without a reference), was }; null without its part. */
  locate(c) {
    const { model } = this, leaf = this.leaves.get(c.path ? `${c.inst}/${c.path}` : c.inst);
    if (!leaf) return null;
    let now = c, state = c.ref ? 'gone' : 'frozen', was = null;
    const own = c.ref ? c : adopted(c, leaf.part, leaf.nameOf);
    if (own) {
      const place = model.place(leaf, own.ref), dir = own.dir ? model.place(leaf, own.dir) : null;
      const next = place && dir !== undefined ? placed(c.ref ? own : facing(own, place, dir), place, dir) : null;
      if (next) { if (!c.ref) was = c.frame; now = next; state = 'ok'; }
    }
    return { c: now, leaf, frame: moved(leaf.local, now.frame), state, was };
  }

  mate(m) {
    if (!MATES[m.type] || !m.a?.frame || !m.b?.frame) return;
    const a = this.locate(m.a), b = this.locate(m.b);
    if (!a || !b) { this.broken.set(m.id, 'missing'); return; }
    if (a.state === 'gone' || b.state === 'gone') this.broken.set(m.id, 'gone');
    // a connector of before that was found on its face may count its turns from another direction there
    const apart = s => (s.was ? Math.atan2(dot(cross(s.was.x, s.c.frame.x), s.c.frame.n), dot(s.was.x, s.c.frame.x)) : 0), da = apart(a), db = apart(b);
    if (da || db) {
      const c = Math.cos(da), s = Math.sin(da), { dx = 0, dy = 0 } = m;
      Object.assign(m, { dx: c * dx + s * dy, dy: c * dy - s * dx, angle: (m.angle || 0) + ((m.flip === false ? -da : da) + db) / DEG });
    }
    m.a = a.c;
    m.b = b.c;
    if (m.suppressed) return;
    this.spec.mates.push(this.raw(m, a, b));
  }

  /** A mate as the solver takes it. */
  raw(m, a = this.locate(m.a), b = this.locate(m.b)) {
    const side = s => ({ body: s.leaf.body, frame: s.frame, kind: s.c.kind, r: s.c.r, out: s.c.out });
    return { id: m.id, type: m.type, a: side(a), b: side(b), flip: m.flip, limits: m.limits, ...Object.fromEntries(VALUES.map(k => [k, m[k] || 0])) };
  }

  /** Is everything it was made from still the same? */
  fresh() { return [...this.asked.values()].every(x => this.model.made(x.id, x.wanted) === x.made && this.model.variant(x.id, x.wanted)?.configuration?.name === x.name) && [...this.tabs].every(([id, content]) => equal(this.model.studio(id)?.content?.assembly, content)); }

  // ---- questions --------------------------------------------------------------------------------------------------------------------------------

  /** The place of a part in the world. */
  matrix(leaf) { return mul(this.sys.matrix(leaf.body), leaf.local); }

  /** Which mates cannot be met. */
  get failed() { return this.sys.failed; }

  /** The degrees of freedom, worked out when somebody looks: { total, of: Map(body -> number) }. */
  get freedom() { return this.free ||= this.sys.freedom(); }

  /** The parts in the world: [{ id, unit, name, part, studio (the Part Studio in its configuration: the key in `studios`), configuration ({ id, name } or null), look, matrix }] – without the exploded view. */
  items() { return [...this.leaves.values()].map(l => ({ id: l.id, unit: l.unit, name: l.name, part: l.part, studio: l.source, configuration: l.configuration, look: l.look, matrix: this.matrix(l) })); }

  /** How far every instance is moved in the exploded view: Map(unit -> [x, y, z]). share: 0 … 1; the steps come one after the other, without steps everything goes away from the middle. */
  exploded(share, items = this.items()) {
    const out = new Map(), { steps } = this.asm.explode;
    if (!share) return out;
    if (steps.length) {
      steps.forEach((s, i) => {
        const part = Math.min(1, Math.max(0, share * steps.length - i));
        if (part) for (const id of s.items) if (this.units.has(id)) out.set(id, add(out.get(id) || [0, 0, 0], scale(s.move, part)));
      });
      return out;
    }
    const middles = new Map();
    for (const x of items) { const m = middles.get(x.unit) || { sum: [0, 0, 0], n: 0 }; m.sum = add(m.sum, apply(x.matrix, middleOf(x.part))); m.n++; middles.set(x.unit, m); }
    const list = [...middles].map(([id, m]) => [id, scale(m.sum, 1 / m.n)]), centre = scale(list.reduce((s, [, c]) => add(s, c), [0, 0, 0]), 1 / (list.length || 1));
    for (const [id, c] of list) out.set(id, scale(sub(c, centre), share * 1.2));
    return out;
  }

  /**
   * The parts list: [{ kind, name, studio, configuration ({ id, name } or null), part, count, volume (of one, mm³), mass (of one, g; null: no density), material }], in the order of the instances.
   * The same part in two configurations is two parts.
   * whole: sub-assemblies are one line each instead of their parts.
   */
  bill(whole = false) {
    const rows = new Map();
    const put = (key, make) => { if (!rows.has(key)) rows.set(key, { count: 0, ...make() }); rows.get(key).count++; };
    for (const unit of this.units.values()) {
      if (unit.kind === 'missing') { put('missing/' + unit.id, () => ({ kind: 'missing', name: unit.name, studio: '', configuration: unit.configuration || null, part: null, volume: 0, mass: null, material: null })); continue; }
      if (whole && unit.kind === 'assembly') {
        put('a' + unit.studio, () => {
          const parts = unit.leaves.map(id => massOf(this.leaves.get(id))), studio = this.model.studio(unit.studio)?.name || '';
          return { kind: 'assembly', name: studio, studio, configuration: null, part: null, volume: parts.reduce((s, p) => s + p.volume, 0), mass: parts.every(p => p.mass !== null) ? parts.reduce((s, p) => s + p.mass, 0) : null, material: null };
        });
        continue;
      }
      for (const id of unit.leaves) {
        const l = this.leaves.get(id);
        put(`${l.source}/${l.part.id}`, () => ({ kind: 'part', name: this.model.host.partName(l.part), studio: this.model.studio(l.studio)?.name || '', configuration: l.configuration, part: l.part, material: l.look.material, ...massOf(l) }));
      }
    }
    return [...rows.values()];
  }

  /** Which parts overlap where they really are: [{ a, b (ids in the view), volume }]. */
  async interference() {
    const list = this.items();
    if (list.length < 2) return [];
    return (await this.model.host.kernel().interference(list.map(x => ({ part: x.part, matrix: x.matrix })))).map(x => ({ a: list[x.a].id, b: list[x.b].id, volume: x.volume }));
  }

  // ---- keeping ----------------------------------------------------------------------------------------------------------------------------------

  /** Writes where everything is now into the content: the places, the free values of the mates. The next solve starts from here. */
  keep() {
    const { asm, sys } = this;
    for (const inst of asm.instances) {
      const T = sys.matrix(inst.id), unit = this.units.get(inst.id);
      inst.transform = stored(T);
      if (inst.flexible && unit.inner) inst.inner = Object.fromEntries(unit.inner.spec.bodies.map(b => [b.id, stored(mul(invert(T), sys.matrix(`${inst.id}/${b.id}`)))]));
      else delete inst.inner;
    }
    for (const m of asm.mates) {
      const now = !m.suppressed && !this.broken.has(m.id) && !sys.failed.has(m.id) && sys.measure(m.id);
      for (const key of now ? MATES[m.type].free : []) m[key] = Number(now[key].toFixed(7)) + 0;
    }
    return asm;
  }

  /** The value a slider of a mate can take: [from, to] in mm or degrees; without limits a way that suits the size of the assembly. */
  range(m, key) {
    const [lo, hi] = m.limits?.[key] || [], own = this.sys.measure(m.id)?.[key] ?? m[key] ?? 0;
    if (key === 'angle') { const turnOf = Math.floor((own + 180) / 360) * 360; return [Number.isFinite(lo) ? lo : turnOf - 180, Number.isFinite(hi) ? hi : turnOf + 180]; }
    const b = boxOf(this.items()), size = b ? Math.max(...[0, 1, 2].map(i => b.max[i] - b.min[i])) : 100, reach = Math.max(10, Math.ceil(size / 10) * 10);
    return [Number.isFinite(lo) ? lo : Math.min(-reach, Math.floor(own)), Number.isFinite(hi) ? hi : Math.max(reach, Math.ceil(own))];
  }

  /** Can this mate take part in a relation of such values (key: angle | offset)? */
  canRelate(m, key) { return !!m && !m.suppressed && MATES[m.type].free.includes(key); }
}

/** Volume (mm³) and mass (g; the density is g/cm³). */
function massOf({ part, look }) { return { volume: part.volume, mass: look.density ? part.volume / 1000 * look.density : null }; }
