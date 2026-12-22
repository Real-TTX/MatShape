/* MatShape – the tools that change curves which are there: trim, extend, split, offset, round and cut corners, mirror (sketchtools.js does the geometry). Each shows beforehand what a click will do. */

import { chainOf, chamferCorner, extend, filletCorner, mirror, offset, own, split, trim } from './sketchtools.js';
import { ORIGIN, valuesOf } from './sketchsolve.js';
import { curveNear, pointsOf } from './sketch-snap.js';
import { entityOf } from './sketch-measure.js';
import { distToEntity } from './geom.js';
import { TAU, dist, endOf, endsOf, isClosed, paramOf, pieceOf } from './sketchcurves.js';
import { Tool } from './sketch-tool.js';

/** Curves of the model that were changed are no longer the ones of the model. */
function settled(before, after) {
  const was = new Map(before.map(e => [e.id, e]));
  return after.map(e => { const old = was.get(e.id); return old === e || (old && valuesOf(old).every((v, i) => v === valuesOf(e)[i])) ? e : own(e); });
}

/** The piece of a curve that is missing when these pieces are left of it. */
function gone(c, pieces) {
  if (!pieces.length) return c;
  const spans = pieces.map(x => endsOf(x).map(q => paramOf(c, q)));
  if (isClosed(c)) { const [[after, before]] = spans; return pieceOf(c, before, after > before ? after : after + TAU); }
  let from = 0, to = endOf(c);
  pieces.forEach((x, i) => { if (dist(endsOf(x)[0], endsOf(c)[0]) < 1e-6) from = spans[i][1]; else to = spans[i][0]; });
  return pieceOf(c, from, to);
}

/** Trim, extend, split: one click on a curve changes it. */
export class CutTool extends Tool {
  constructor(sk, name) { super(sk, name); this.drags = name === 'trim'; }

  curve(e) { const { sk } = this, p = sk.local(e), c = p && curveNear(sk.entities, p, sk.reach(e).curve); return c && { c, p }; }

  /** The new sketch after a click there, or null. */
  result({ c, p }, e) {
    const { sk } = this, args = [sk.entities, sk.cons, c.id, p, sk.newId];
    return this.name === 'trim' ? trim(...args) : this.name === 'extend' ? extend(...args) : split(...args, { near: sk.reach(e).point });
  }

  move(e) {
    const hit = this.curve(e);
    this.sk.lightAt(hit ? 'e:' + hit.c.id : null);
    this.shown = hit ? this.show(hit, e) : [];
  }

  /** What a click would take away, add, or where it would cut. */
  show(hit, e) {
    const { c } = hit, res = this.result(hit, e);
    if (!res) return [];
    const now = res.entities.find(x => x.id === c.id), was = new Set(this.sk.entities), made = res.entities.filter(x => !was.has(x) && (x.id === c.id || !entityOf(this.sk.entities, x.id)));
    if (this.name === 'extend') return now && now !== c ? [{ ...now, id: '~x', use: false }] : [];
    if (this.name === 'split') return made.flatMap(x => endsOf(x) || []).filter((q, i, l) => l.findIndex(z => dist(z, q) < 1e-6) !== i).slice(0, 2).map((q, i) => ({ id: '~s' + i, t: 'point', p: q }));
    return [{ ...gone(c, made), id: '~t', use: false, cons: false }];
  }

  click(e) { this.stroke = null; this.cut(e); }

  cut(e) {
    const { sk } = this, hit = this.curve(e), res = hit && this.result(hit, e);
    if (!hit) return;
    if (!res) { sk.say({ trim: 'Sketch.TrimNothing', extend: 'Sketch.ExtendNothing', split: 'Sketch.SplitNothing' }[this.name]); return; }
    // everything one stroke of the trim tool takes away is one step to undo
    const first = !this.stroke?.size;
    this.stroke?.add(hit.c.id);
    sk.change(() => { sk.entities = settled(sk.entities, res.entities); sk.cons = res.cons; sk.selection.clear(); this.shown = []; }, { remember: first });
  }

  down() { if (this.name === 'trim') this.stroke = new Set(); }
  drag(e) { if (this.stroke) { const hit = this.curve(e); if (hit && !this.stroke.has(hit.c.id)) this.cut(e); } }
  up() { this.stroke = null; }
  cancel() { this.stroke = null; }
  preview() { return this.shown || []; }
}

/** Offset (O): a click takes a curve with its chain, the copy follows the pointer to its side and distance; a click or Enter sets it. */
export class OffsetTool extends Tool {
  move(e) {
    const { sk } = this, p = sk.local(e);
    if (!this.id) { const c = p && curveNear(sk.entities, p, sk.reach(e).curve); sk.lightAt(c ? 'e:' + c.id : null); return; }
    this.side = p || this.side;
  }

  /** The curve of the chain the pointer is next to (that says which side is meant) and how far away it is. */
  where() {
    const { sk, side } = this, chain = chainOf(sk.entities, this.id)?.items.map(x => x.e) || [];
    let best = null, d = Infinity;
    for (const c of chain) { const x = distToEntity(side, c); if (x < d) { d = x; best = c; } }
    return best && { id: best.id, d: sk.fields.values().distance ?? d };
  }

  get begun() { return !!this.id; }

  copy() { const { sk } = this, w = this.id && this.where(); return w && w.d > 1e-9 ? offset(sk.entities, w.id, w.d, this.side, sk.newId, { length: sk.length }) : null; }

  click(e) {
    const { sk } = this, p = sk.local(e), c = p && curveNear(sk.entities, p, sk.reach(e).curve);
    if (!this.id) { if (c) { this.id = c.id; this.side = p; this.fresh = e.touch; sk.say('Sketch.Hint.offset2'); sk.draw(); } return; }
    this.side = p || this.side;
    this.set();
  }

  set() {
    const { sk } = this, text = sk.fields.typed.get('distance'), res = this.copy();
    if (!res) { sk.say('Sketch.OffsetFailed'); return; }
    this.escape();
    sk.add(res.entities, res.cons.map(c => (c.id === res.dimension && text ? { ...c, value: text } : c)), []);
    sk.say('Sketch.Hint.offset');
  }

  enter() { if (!this.id) return false; this.set(); return true; }
  escape() { const had = !!this.id; this.id = null; this.sk.fields.clear(); return had; }
  preview() { return this.copy()?.entities || []; }
  marks() { return this.id ? (chainOf(this.sk.entities, this.id)?.items || []).map(x => 'e:' + x.e.id) : []; }
  sizes() { return this.id ? { keys: ['distance'], values: { distance: this.where()?.d }, at: this.side } : null; }
}

/** Round (sfillet) and cut (schamfer) corners: a click on a corner shows it with the size of last time, which can be typed; Enter or the next corner sets it. */
export class CornerTool extends Tool {
  get key() { return this.name === 'sfillet' ? 'radius' : 'distance'; }

  /** The corner next to the pointer (the origin may lie on it). */
  corner(e) {
    const { sk } = this, p = sk.local(e), near = p ? pointsOf(sk.entities).filter(q => q.ref.e !== ORIGIN && dist(q.p, p) < sk.reach(e).point).sort((a, b) => dist(a.p, p) - dist(b.p, p)) : [];
    return near.find(q => this.make(q.ref, 1e-4 * sk.vp.viewHeight)) || null;
  }

  move(e) { const q = this.corner(e); this.sk.lightUp(q && { kind: 'point', ref: q.ref }); }

  make(ref, size) {
    const { sk } = this, options = { length: sk.length };
    return this.name === 'sfillet' ? filletCorner(sk.entities, sk.cons, ref, size, sk.newId, options) : chamferCorner(sk.entities, sk.cons, ref, size, sk.newId, options);
  }

  click(e) {
    const { sk } = this, hit = this.corner(e);
    if (this.ref) this.set();
    if (!hit) { if (!this.ref) sk.say('Sketch.FilletNoCorner'); sk.draw(); return; }
    if (this.ref) return;                         // the last one did not fit: first another size
    this.ref = hit.ref;
    this.at = hit.p;
    // the size of last time, smaller when there is no room for it
    let size = sk.options[this.key] ?? sk.nice(sk.vp.viewHeight / 25);
    for (let i = 0; i < 12 && !this.make(hit.ref, size); i++) size = sk.nice(size / 2);
    this.size = size;
    sk.say(this.name === 'sfillet' ? 'Sketch.Hint.sfillet2' : 'Sketch.Hint.schamfer2');
    sk.draw();
    sk.fields.focus();
  }

  get begun() { return !!this.ref; }
  get now() { return this.sk.fields.values()[this.key] ?? this.size; }

  set() {
    const { sk } = this, text = sk.fields.typed.get(this.key), size = this.now, res = this.make(this.ref, size);
    if (!res) { sk.say('Sketch.FilletTooBig'); return; }
    sk.options[this.key] = size;
    const dims = new Set(res.dimensions || [res.radiusId]);
    this.escape();
    sk.change(() => { sk.entities = settled(sk.entities, res.entities); sk.cons = text ? res.cons.map(c => (dims.has(c.id) ? { ...c, value: text } : c)) : res.cons; });
    sk.say('Sketch.Hint.' + this.name);
  }

  enter() { if (!this.ref) return false; this.set(); return true; }
  escape() { const had = !!this.ref; this.ref = null; this.sk.fields.clear(); return had; }
  // the new curve is the last one
  preview() { const res = this.ref && this.make(this.ref, this.now); return res ? [{ ...res.entities[res.entities.length - 1], id: '~c' }] : []; }
  sizes() { return this.ref ? { keys: [this.key], values: { [this.key]: this.size }, at: this.at } : null; }
}

/** Mirror: the line to mirror about, then what is mirrored (or what was selected before). The copies are held symmetric. */
export class MirrorTool extends Tool {
  constructor(sk, name) { super(sk, name); this.chosen = sk.chosen(); }

  curve(e) { const { sk } = this, p = sk.local(e); return p && curveNear(sk.entities, p, sk.reach(e).curve, c => (this.line ? c.id !== this.line : c.t === 'line')); }

  move(e) {
    const c = this.curve(e), line = this.line || c?.id, ids = this.line ? (c ? this.whole(c) : []) : c ? this.chosen.filter(id => id !== c.id) : [];
    this.sk.lightAt(c ? 'e:' + c.id : null);
    this.shown = line && ids.length ? mirror(this.sk.entities, ids, line, () => '~m')?.entities.map(x => ({ ...x, use: false })) : [];
  }

  /** The outlines of a text go together. */
  whole(c) { return c.of ? this.sk.entities.filter(e => e.of === c.of).map(e => e.id) : [c.id]; }

  click(e) {
    const { sk } = this, c = this.curve(e);
    if (!c) { sk.say('Sketch.Hint.' + (this.line ? 'mirror2' : 'mirror')); return; }
    if (this.line) { this.copy(this.whole(c)); return; }
    this.line = c.id;
    const ids = this.chosen.filter(id => id !== c.id);
    this.chosen = [];
    if (ids.length) { sk.selection.clear(); this.copy(ids); }
    sk.say('Sketch.Hint.mirror2');
    sk.draw();
  }

  copy(ids) {
    const { sk } = this, res = mirror(sk.entities, ids, this.line, sk.newId);
    this.shown = [];
    if (res) sk.add(res.entities.map(x => own(x)), res.cons, []);
  }

  escape() { const had = !!this.line; this.line = null; this.shown = []; return had; }
  preview() { return this.shown || []; }
  marks() { return this.line ? ['e:' + this.line] : this.chosen.map(id => 'e:' + id); }
}
