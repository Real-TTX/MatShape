/* MatShape – dimensions (D, like OnShape): click a curve (its length, diameter, radius follows the pointer) or two things (distance or angle), move the dimension to where it should stand, click to
   place it, type the value. And changing the value of one that is there, with the numbers of a pattern. */

import { CONSTRAINTS, SketchDrag, measure, pointOfRef } from './sketchsolve.js';
import { repattern, without } from './sketchtools.js';
import { dimensionFor, dimensionShape, isOrigin, linearKind, sameDimension } from './sketch-measure.js';
import { numberText } from './sketchties.js';
import { keyOf } from './sketch-snap.js';
import { Tool } from './sketch-tool.js';
import { sub } from './sketchcurves.js';
import { el, icon, t } from './util.js';

const isEnd = p => p?.kind === 'point' && ['s', 'e'].includes(p.ref.k);

export class DimensionTool extends Tool {
  constructor(sk, name) {
    super(sk, name);
    this.picks = [];
    // things that were selected before get their dimension at once
    const items = sk.items(), c = items.length && items.length < 3 && dimensionFor(items);
    if (c) { sk.selection.clear(); this.placing = { base: c, final: true }; }
  }

  hint() { return this.placing ? 'Sketch.Hint.dimensionPlace' : 'Sketch.Hint.dimension'; }

  /** The dimension that follows the pointer: { type, refs, off, flip }, or null. */
  get shown() { return this.placing?.c || null; }

  /**
   * The dimension follows the pointer until it is placed: dragged straight up or down it measures across, left or right upright, at a slant the direct distance; an angle measures the
   * quadrant it is dragged into.
   */
  follow(p) {
    const { sk } = this, { base } = this.placing, mm = sk.vp.mmPerPixel, { linear, ...c } = base.linear ? linearKind(sk.entities, base, p) : base, shape = dimensionShape(sk.entities, c, mm);
    if (shape) c.off = sub(p, shape.anchor);
    if (shape && c.type === 'angle' && dimensionShape(sk.entities, c, mm)?.flip) c.flip = true;
    this.placing.c = c;
  }

  move(e) {
    const { sk } = this, p = sk.local(e);
    if (this.placing && p) this.follow(p);
    sk.lightUp(this.placing?.final ? null : sk.hitAt(e));
  }

  click(e) {
    const { sk } = this, p = sk.local(e);
    if (!p) return;
    const hit = sk.hitAt(e);
    if (this.placing && (this.placing.final || !hit)) { this.follow(p); this.place(e); return; }
    if (!hit) { this.escape(); sk.say('Sketch.Hint.dimension'); sk.draw(); return; }
    this.picks.push(hit);
    const c = dimensionFor(this.picks, p), [a, b] = this.picks;
    // the two ends of an arc: the chord follows the pointer, a click on the arc makes it the length along the arc
    const chord = this.picks.length === 2 && isEnd(a) && isEnd(b) && a.ref.e === b.ref.e && a.ref.k !== b.ref.k, open = this.picks.length === 1 || chord;
    this.placing = c && { base: c, final: !open };
    if (!open) this.picks = [];
    sk.say(chord ? 'Sketch.Hint.dimensionArc' : open ? (c ? 'Sketch.Hint.dimensionOne' : 'Sketch.Hint.dimension2') : c ? 'Sketch.Hint.dimensionPlace' : 'Sketch.DimensionNoFit');
    if (c) this.follow(p);
    sk.draw();
  }

  /** It becomes a constraint with the measured value, and the field opens for the real one. */
  place(e) {
    const { sk } = this, { c } = this.placing, at = sk.placeOf(e), there = sk.cons.find(x => sameDimension(x, c));
    this.escape();
    sk.say('Sketch.Hint.dimension');
    if (there) { const moved = { ...there, off: c.off }; sk.change(() => sk.replace(there, moved)); editDimension(sk, moved, at); return; }
    const value = measure(sk.entities, c);
    if (value === null) { sk.say('Sketch.DimensionNoFit'); sk.draw(); return; }
    const dim = { id: sk.newId('k'), ...c, value: sk.textOf(c.type, value) };
    // a dimension that says what is known already does not fight, it only shows it (grey)
    const known = sk.change(() => { sk.cons = [...sk.cons, dim]; }, { yielding: [dim.id] });
    if (known.length) sk.say('Sketch.DimensionDriven'); else editDimension(sk, dim, at);
  }

  enter() { return false; }
  escape() { const had = !!this.placing || this.picks.length > 0; this.placing = null; this.picks = []; return had; }
  marks() { const { sk, placing } = this; return placing ? (placing.c || placing.base).refs.filter(r => r && !isOrigin(r) && sk.entityOf(r.e)).map(keyOf) : this.picks.map(p => keyOf(p.ref)); }
}

/** The second of two points (or the first, when the second cannot move) goes to the other side of the other one. */
function goThrough(sk, d, a, b) {
  const others = sk.cons.filter(c => c.id !== d.id), held = r => isOrigin(r) || sk.entityOf(r.e)?.use, [move, stay] = held(b) ? [a, b] : [b, a];
  const p = pointOfRef(sk.entities, move), q = pointOfRef(sk.entities, stay);
  sk.entities = new SketchDrag(sk.entities, others, sk.evaluate, [move]).to([[2 * q[0] - p[0], 2 * q[1] - p[1]]]);
}

/** Can a negative number put the second thing on the other side of the first? */
const FLIPS = ['distance', 'hdistance', 'vdistance', 'offset'];
const plainMinus = /^-\s*(?=[\d.,]+$)/;

/**
 * The field where the value of a dimension is typed (25, 1 in, #width / 2, 30 deg); for a pattern also how many there are. A negative distance goes to the other side. Enter applies it, Tab goes on to
 * the next dimension, Esc closes, the bin deletes.
 */
export function editDimension(sk, d, at) {
  const kind = CONSTRAINTS[d.type], measured = measure(sk.entities, d), now = measured === null ? '' : sk.textOf(d.type, measured), counts = d.n || [];
  const fields = [
    ...(kind.dimension ? [{ name: t('Sketch.DimensionValue'), value: d.driven ? now : String(d.value), disabled: !!d.driven, label: t('Sketch.Constraint.' + d.type) }] : []),
    ...counts.flatMap((n, i) => (n > 1 || i === 0 ? [{ name: t(i ? 'Sketch.Count2' : 'Sketch.Count'), value: String(n), small: true, label: i ? '×' : t('Sketch.Count') }] : [])),
  ];
  const button = (name, key, fn, pressed) => el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', 'aria-label': t(key), 'data-tip': t(key), 'aria-pressed': pressed, onclick: () => { sk.closeEditor(); fn(); } }, icon(name));
  const buttons = [
    // driven -> driving takes the value it measures now; driving -> driven keeps the geometry as it is
    ...(kind.dimension && d.type !== 'cpattern' ? [button('link', d.driven ? 'Sketch.MakeDriving' : 'Sketch.MakeDriven', () => sk.setDriven(d.id, !d.driven), String(!!d.driven))] : []),
    button('trash', kind.dimension ? 'Sketch.DimensionDelete' : 'Sketch.ConstraintDelete', () => sk.drop([d.id])),
  ];
  sk.edit({
    fields, buttons, at, driven: d.driven, for: d.id,
    next: way => {
      const list = sk.cons.filter(c => CONSTRAINTS[c.type]?.dimension && !c.driven), i = list.findIndex(c => c.id === d.id), c = list[(i + way + list.length) % list.length], place = c && sk.placeOfLabel(c);
      if (place) editDimension(sk, c, place);
    },
    apply: texts => {
      let value = d.value, flip = false;
      if (kind.dimension && !d.driven) {
        value = texts.shift();
        let v;
        try { v = sk.evaluate({ ...d, value }); } catch { return 0; }
        if (!Number.isFinite(v) || Math.abs(v) < 1e-9 || (v < 0 && !FLIPS.includes(d.type))) return 0;
        if (v < 0) { flip = true; value = plainMinus.test(value) ? value.replace(plainMinus, '') : `-(${value})`; }
      }
      const n = counts.map((c, i) => (c > 1 || i === 0 ? sk.countOf(texts.shift()) : c)), wrong = n.findIndex(x => !x);
      if (wrong >= 0) return wrong + (kind.dimension ? 1 : 0);
      const other = n.some((x, i) => x !== counts[i]);
      if (value === d.value && !flip && !other) return undefined;
      if (other) {
        // a full circle stays a full circle with another number of copies
        const round = d.type === 'cpattern' && value === d.value && Math.abs(measured * counts[0] - 360) < 1e-6, made = repattern(sk.entities, sk.cons, d.id, n, sk.newId, round ? { value: '360/' + n[0] } : {});
        if (!made) return kind.dimension ? 1 : 0;
        const next = made.gone.length ? without(made.entities, made.cons, made.gone, sk.newId) : made;
        sk.change(() => { sk.entities = next.entities; sk.cons = value === d.value ? next.cons : next.cons.map(c => (c.id === d.id ? { ...c, value } : c)); });
      } else {
        const next = { ...d, value }, [a, b] = d.refs;
        // straight between two points there are no two sides, but one can go through the other
        if (flip && d.type === 'distance' && a.k && b.k) sk.change(() => { sk.replace(d, next); goThrough(sk, d, a, b); });
        else sk.change(() => sk.replace(d, next), flip ? { flip: [d.id] } : {});
      }
      return undefined;
    },
  });
}

/** A number as the text of a dimension of this kind. */
export const dimensionText = (type, value, unit) => numberText(CONSTRAINTS[type].angle ? value : value / unit);
