/* MatShape – the tools that set points: drawing a shape (sketch-draw.js says which there are), and moving, copying, turning, scaling and repeating what is chosen. Clicking point by point and
   pressing – dragging – letting go both work, points snap and tie themselves to what they snap to, and beside the pointer stand the sizes, which can be typed (they become dimensions). */

import { SHAPES, goingOn, polar, stepOf, wind } from './sketch-draw.js';
import { circularPattern, linearPattern, moved, own, transform } from './sketchtools.js';
import { loose, tiesOf } from './sketch-snap.js';
import { entityOf } from './sketch-measure.js';
import { dist, sub } from './sketchcurves.js';
import { pointOfRef } from './sketchsolve.js';
import { settleTexts, followTexts } from './sketch-text.js';
import { Tool } from './sketch-tool.js';

const RAD = Math.PI / 180, angleTo = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
let ghost = 0;
const ghostId = () => '~' + ++ghost;           // the ids of what is only shown

/** Setting points one after the other; what they make is up to the kind of tool. */
class PlaceTool extends Tool {
  constructor(sk, name) { super(sk, name); this.draws = this.drags = true; this.reset(); }

  /** Everything of the shape that was begun is given up. */
  reset() { this.points = []; this.at = null; this.pressed = null; this.turn = 0; this.kept = {}; this.sk.fields.clear(); }

  /** The step the pointer is in: what can be typed and where it snaps. */
  get step() { return this.points.length ? stepOf(this.spec, this.points.length) : null; }
  get places() { return this.points.map(p => p.p); }
  /** Every size typed for this shape: { size: text }. */
  get texts() { return { ...this.kept, ...Object.fromEntries(this.sk.fields.typed) }; }

  /** Where the pointer means: snapped, and then as far as the typed sizes say. */
  aim(e) {
    const { sk, step } = this, p = e && sk.local(e);
    if (!p) return null;
    const typed = sk.fields.values(), o = this.options(), from = step?.from !== undefined && typed.angle === undefined ? this.points[step.from].p : null;
    const at = sk.locate(e, { from, prev: from && o.prev, touch: this.spec.touches && this.points.length === 1 });
    if (this.spec.winds && this.points.length === 2 && this.at) this.turn = wind(this.turn, this.points[0].p, this.points[1].p, this.at.p, at.p);
    if (!step?.aim || !Object.keys(typed).length) return at;
    const q = step.aim(this.places, at.p, typed, o);
    return dist(q, at.p) > 1e-9 ? loose(at, q) : at;
  }

  move(e) {
    this.last = e;
    this.at = this.aim(e);
    this.sk.lightAt(this.at?.target);
  }

  typed() { this.count(); this.at = this.aim(this.last || this.beside()) || this.at; }

  /** After a tap there is no pointer: typed sizes go up to the right. */
  beside() { const p = this.points[this.points.length - 1]?.p, { vp } = this.sk; return p && { at: [p[0] + vp.viewHeight / 5, p[1] + vp.viewHeight / 9] }; }

  down(e) {
    // press – drag – let go draws as well as click – click: pressing sets the first point
    if (this.points.length || this.spec.clicks < 2 || this.spec.clicks === Infinity || this.choosing) return;
    this.move(e);
    if (this.at && this.put()) this.pressed = e;
  }

  drag(e) { if (!this.choosing) this.move(e); }

  up(e) {
    const { pressed } = this;
    this.pressed = null;
    // let go where it was pressed: the first point stays, a click sets the next one. A press that set nothing draws nothing
    if (!this.points.length || (pressed && Math.hypot(e.clientX - pressed.clientX, e.clientY - pressed.clientY) < 6)) return;
    this.move(e);
    this.put(!!pressed);
    this.sk.draw();
  }

  click(e) {
    if (this.pressed) { this.pressed = null; this.at = null; if (e.touch) this.last = null; this.sk.draw(); return; }
    this.move(e);
    this.put();
    if (e.touch) { this.last = null; this.at = null; }
    this.sk.draw();
  }

  cancel() { if (this.pressed) { this.pressed = null; this.points.pop(); this.sk.draw(); } }

  /** Sets a point where the pointer means; true when it was taken. */
  put(dragged = false) {
    const { at, spec } = this;
    if (!at || !this.fits(at)) return false;
    Object.assign(this.kept, Object.fromEntries(this.sk.fields.typed));
    this.sk.fields.clear();
    this.points.push(at);
    this.at = null;
    if (this.points.length >= spec.clicks || this.ends()) this.finish(dragged);
    return true;
  }

  /** The points that are set, while there is no pointer that shows more (a finger was lifted). */
  dots() { return this.places.map(p => ({ id: ghostId(), t: 'point', p })); }

  get begun() { return this.points.length > 0; }
  fits() { return true; }
  ends() { return false; }
  count() {}

  /** Enter: the typed sizes set the point; without any it ends what was begun. */
  enter() {
    if (!this.points.length) return false;
    if (this.sk.fields.typed.size) { this.typed(); this.put(); } else if (!this.close()) this.reset();
    this.sk.draw();
    return true;
  }

  close() { return false; }
  escape() { if (!this.points.length) return false; if (!this.close()) this.reset(); return true; }

  sizes() {
    const { step } = this;
    if (!step?.fields.length) return null;
    return { keys: step.fields, values: this.at && step.read ? step.read(this.places, this.at.p, this.options()) : {}, at: this.at?.p };
  }
}

// ---- drawing --------------------------------------------------------------------------------------------------------------------------------------

export class DrawTool extends PlaceTool {
  get spec() { return SHAPES[this.name]; }

  /** What a shape has to know besides its points: the curve it goes on from, the way round, the number of sides. */
  options() {
    const { sk } = this, ref = this.points[0]?.ref, before = this.spec.chain && ref && entityOf(sk.entities, ref.e), dir = before && goingOn(sk.entities, ref);
    return { sides: sk.options.sides, turn: this.turn, dir, before: dir ? before.id : null, joint: ref?.k, prev: dir && before.t === 'line' ? dir : null };
  }

  count() { const n = this.sk.fields.values().count; if (n) this.sk.options.sides = n; }

  fits(at) {
    if (this.spec.needsEnd && !this.points.length && !goingOn(this.sk.entities, at.ref)) { this.sk.say('Sketch.Hint.tarcStart'); return false; }
    return true;
  }

  /** The last point clicked again (a double click) ends a spline. */
  ends() {
    if (this.spec.clicks !== Infinity || this.points.length < 2) return false;
    const [a, b] = this.places.slice(-2);
    if (dist(a, b) > 4 * this.sk.vp.mmPerPixel) return false;
    this.points.pop();
    return true;
  }

  finish(dragged = false) {
    const { sk, spec, points } = this, o = this.options(), made = spec.make(this.places, sk.newId, o);
    if (!made) { points.pop(); return; }
    const entities = [...made.entities], cons = [...made.cons], dims = [], last = points[points.length - 1];
    made.clicks.forEach((ref, i) => { if (ref && points[i]) cons.push(...tiesOf(ref, points[i])); });
    // the direction it was drawn in
    const way = points.find((p, i) => spec.steps[i]?.from !== undefined);
    if (made.axis && way) {
      if (way.h || way.v) cons.push({ type: way.h ? 'horizontal' : 'vertical', refs: made.axis });
      if (way.perp && o.prev) cons.push({ type: 'perpendicular', refs: [{ e: o.before }, ...made.axis] });
      if (way.touches) cons.push({ type: 'tangent', refs: [...made.axis, { e: way.curves[0] }] });
    }
    for (const [key, value] of Object.entries(this.texts)) {
      const size = made.sizes?.[key], more = typeof size === 'function' ? size(value.replace(/^-\s*/, ''), o) : size ? { cons: [{ ...size, value }] } : {};
      entities.push(...more.entities || []);
      for (const c of more.cons || []) (c.value === undefined ? cons : dims).push(c);
    }
    sk.add(entities, cons, dims);
    this.reset();
    // a chain goes on from its end, until it meets the end of a curve that was there (a centre or a point is only passed); a line drawn by dragging is one line
    if (spec.chain && !'abse'.includes(last.ref?.k || '-') && !dragged) this.points = [{ p: pointOfRef(sk.entities, made.end.ref), ref: made.end.ref, guides: [] }];
  }

  close() { if (this.spec.clicks !== Infinity || this.points.length < 2) return false; this.finish(); this.reset(); return true; }

  preview() {
    const { spec, step, places, at } = this;
    if (!at) return this.dots();
    if (!places.length) return [];
    const o = this.options(), made = places.length + 1 === spec.clicks ? spec.make([...places, at.p], ghostId, o) : null;
    return made ? made.entities : step?.guide?.(places, at.p, o) || [];
  }

  panel() { return this.name.startsWith('polygon') ? this.sk.panel.counts([['sides', 'Sketch.Sides', 3]]) : null; }
}

// ---- moving, copying, turning, repeating --------------------------------------------------------------------------------------------------------------

const lengthwise = (key, more) => { const p = polar(key); return { ...p, fields: [key, ...more], read: (ps, c, o) => ({ ...p.read(ps, c, o), count: o.count, count2: o.count2 }) }; };
/** The amount that goes with the pointer: the angle or the proportion between the second point and the third. */
const amount = (key, of, set) => ({ fields: [key], aim: (ps, c, v) => (v[key] === undefined || ps.length < 2 ? c : set(ps, v[key])), read: (ps, c) => (ps.length < 2 ? {} : { [key]: of(ps, c) }) });
const turnOf = (ps, p) => { const a = (angleTo(ps[0], p) - angleTo(ps[0], ps[1])) / RAD; return a - 360 * Math.round(a / 360); };
const turning = amount('turn', turnOf, ([c, p], v) => moved({ p }, { turn: v * RAD, about: c }).p), scaling = amount('factor', (ps, p) => dist(ps[0], p) / (dist(ps[0], ps[1]) || 1), ([c, p], v) => moved({ p }, { scale: v, about: c }).p);

/**
 * What can be done with the chosen: clicks and steps as for a shape. how(ps, sizes, o): how every copy lies ([{ move, turn, scale, about }]) or null while the points do not say it yet;
 * apply(sk, ids, ps, how, o, points): the new sketch.
 */
const CHANGES = {
  move: { clicks: 2, steps: { 1: polar('distance') }, how: ps => (ps.length > 1 ? [{ move: sub(ps[1], ps[0]) }] : null) },
  copy: { copy: true, clicks: 2, steps: { 1: polar('distance') }, how: ps => (ps.length > 1 ? [{ move: sub(ps[1], ps[0]) }] : null) },
  // a typed angle or factor needs no more points than the centre
  rotate: { clicks: 3, steps: { 1: turning, 2: turning }, enough: 'turn', how: (ps, v) => (v.turn !== undefined || ps.length > 2 ? [{ turn: (v.turn ?? turnOf(ps, ps[2])) * RAD, about: ps[0] }] : null) },
  scale: { clicks: 3, steps: { 1: scaling, 2: scaling }, enough: 'factor', how: (ps, v) => { const k = v.factor ?? (ps.length > 2 ? dist(ps[0], ps[2]) / (dist(ps[0], ps[1]) || 1) : 0); return k > 1e-6 ? [{ scale: k, about: ps[0] }] : null; } },
  lpattern: {
    clicks: 2,
    steps: { 1: lengthwise('distance', ['angle', 'count']), 2: lengthwise('distance2', ['count2']) },
    how(ps, v, o) {
      if (ps.length < 2) return null;
      const u = sub(ps[1], ps[0]), w = ps.length > 2 && o.count2 > 1 ? sub(ps[2], ps[0]) : null, out = [];
      for (let j = 0; j < (w ? o.count2 : 1); j++) for (let i = 0; i < o.count; i++) if (i || j) out.push({ move: [u[0] * i + (w ? w[0] * j : 0), u[1] * i + (w ? w[1] * j : 0)] });
      return out;
    },
    apply(sk, ids, ps, how, o, points, texts) {
      const way = (i, count, value) => ({ count, step: sub(ps[i], ps[0]), ...(value ? { value } : {}) });
      return linearPattern(sk.entities, sk.cons, ids, [way(1, o.count, texts.distance), ...(ps.length > 2 && o.count2 > 1 ? [way(2, o.count2, texts.distance2)] : [])], sk.newId, { length: sk.length });
    },
  },
  cpattern: {
    clicks: 2, steps: { 1: { fields: ['count', 'turn'], read: (ps, c, o) => ({ count: o.count, turn: 360 / o.count }) } }, enough: true,
    how(ps, v, o) { const a = (v.turn ?? 360 / o.count) * RAD; return a ? Array.from({ length: o.count - 1 }, (_, i) => ({ turn: a * (i + 1), about: ps[0] })) : null; },
    apply(sk, ids, ps, how, o, points, texts) { return circularPattern(sk.entities, sk.cons, ids, points[0].ref || ps[0], { count: o.count, ...(texts.turn ? { angle: how[0].turn / RAD, value: texts.turn } : {}) }, sk.newId); },
  },
};
export const isChange = name => name in CHANGES;

export class ChangeTool extends PlaceTool {
  constructor(sk, name) {
    super(sk, name);
    // without a selection it is made first: clicks choose, Enter goes on
    this.choosing = !sk.chosen().length;
    this.drags = this.draws = !this.choosing;
  }

  get spec() {
    const spec = CHANGES[this.name];
    // a second direction only when it is asked for
    return this.name === 'lpattern' && this.sk.options.count2 > 1 ? { ...spec, clicks: 3 } : spec;
  }

  options() { const { count, count2 } = this.sk.options; return { count, count2 }; }
  count() { const v = this.sk.fields.values(); if (v.count) this.sk.options.count = v.count; if (v.count2) this.sk.options.count2 = v.count2; }

  hint() { return this.choosing ? 'Sketch.Hint.choose' : 'Sketch.Hint.' + this.name; }

  move(e) { if (this.choosing) this.sk.lightUp(this.sk.hitAt(e)); else super.move(e); }

  click(e) {
    if (!this.choosing) { super.click(e); return; }
    const { sk } = this, hit = sk.hitAt(e), key = hit && sk.keyOfHit(hit);
    if (key) { if (sk.selection.has(key)) sk.selection.delete(key); else sk.selection.add(key); }
    sk.renderPanel();
    sk.draw();
  }

  /** The things are chosen: now where to. */
  go() {
    if (!this.sk.chosen().length) return;
    this.choosing = false;
    this.drags = this.draws = true;
    this.sk.setMode();
  }

  /** The sizes typed so far as numbers. */
  numbers() { const out = this.sk.fields.values(); for (const [key, text] of Object.entries(this.kept)) if (!(key in out)) out[key] = this.sk.read(key, text); return out; }

  enter() {
    if (this.choosing) { this.go(); return !!this.sk.chosen().length; }
    const { spec } = this;
    if (this.points.length && (spec.enough === true || this.sk.fields.typed.has(spec.enough))) { this.finish(); this.sk.draw(); return true; }
    return super.enter();
  }

  finish() {
    const { sk, spec, name, points } = this, ids = sk.chosen(), o = this.options(), numbers = this.numbers(), ps = this.places, how = spec.how(ps, numbers, o), before = sk.entities.filter(e => ids.includes(e.id));
    let made = null;
    if (how && !(how[0].move && dist(how[0].move, [0, 0]) < 1e-9)) made = spec.apply ? spec.apply(sk, ids, ps, how, o, points, this.texts) : transform(sk.entities, sk.cons, ids, how[0], sk.newId, { copy: spec.copy, length: sk.length });
    if (!made) { this.reset(); sk.say('Sketch.ChangeFailed'); return; }
    const known = new Set(sk.entities.map(e => e.id)), names = made.ids && new Map(before.map((e, i) => [e.id, made.ids[i]])), placed = new Set(made.ids);
    // moved texts stay texts; what else came from the model and is moved now, or is a copy, is a curve of its own
    let entities = names ? followTexts(made.entities, names, how[0]) : made.entities;
    entities = settleTexts(entities).map(e => (placed.has(e.id) || !known.has(e.id) ? own(e, !!names) : e));
    sk.change(() => { sk.entities = entities; sk.cons = made.cons; });
    sk.selection = new Set(sk.entities.filter(e => (made.ids ? placed.has(e.id) : !known.has(e.id) || ids.includes(e.id)) && !e.of).map(e => sk.keyOfEntity(e)));
    this.reset();
    const lost = made.dropped?.length;
    sk.setTool('select');
    if (lost) sk.say('Sketch.ChangeDropped', lost);
  }

  preview() {
    if (this.choosing || !this.points.length) return [];
    if (!this.at && this.spec.enough !== true) return this.dots();
    const { sk } = this, how = this.spec.how(this.at ? [...this.places, this.at.p] : this.places, this.numbers(), this.options()) || [], chosen = sk.chosen().map(id => entityOf(sk.entities, id)).filter(e => e && !(e.t === 'point' && e.cons));
    const guide = (this.at && this.step?.guide?.(this.places, this.at.p)) || [];
    // so many copies are only shown in part: they are there when the pattern is made
    return [...guide, ...how.slice(0, Math.max(1, Math.floor(1500 / (chosen.length || 1)))).flatMap(h => chosen.map(e => ({ ...moved(e, h), id: ghostId(), use: false })))];
  }

  marks() { return this.sk.chosen().map(id => 'e:' + id); }

  panel() {
    const { sk } = this;
    if (this.choosing) return sk.panel.goOn(() => this.go());
    if (this.name === 'lpattern') return sk.panel.counts([['count', 'Sketch.Count', 2], ['count2', 'Sketch.Count2', 1]]);
    return this.name === 'cpattern' ? sk.panel.counts([['count', 'Sketch.Count', 2]]) : null;
  }
}

/** The place where a text begins: a point like any other, then the words. */
export class TextTool extends PlaceTool {
  get spec() { return { clicks: 1, steps: {} }; }
  options() { return {}; }
  finish() { const at = this.points[0]; this.reset(); this.sk.editText(null, at); }
  hint() { return 'Sketch.Hint.text'; }
}
