/* MatShape – what stands over the view while a sketch is edited: the values of the dimensions, the symbols of the constraints (H, V, ∥, ⊥, =, ◎, T, M, ⚓) and the sign of what the pointer snaps to.
   A drawing of a dimension is computed again only when its constraint, the curves it is about or the zoom are new; when the camera moves, the labels only move. */

import { CONSTRAINTS, measure } from './sketchsolve.js';
import { isPlain } from './sketchties.js';
import { anchorOf, dimensionShape, partsOf } from './sketch-measure.js';
import { isDot } from './sketch-constraints.js';
import { toWorld } from './geom.js';
import { el, fmt, t } from './util.js';

const PREFIX = { diameter: 'Ø ', radius: 'R ', arclength: '⌒ ', offset: '⇥ ' };
// (the last character asks for the plain sign: some fonts have an anchor in colour)
export const glyphOf = type => (CONSTRAINTS[type]?.glyph || '↔') + '\uFE0E';

export class SketchLabels {
  constructor(sk) {
    this.sk = sk;
    this.host = sk.vp.canvas.parentElement;
    this.glyph = el('span', { class: 'ms-snapglyph', 'aria-hidden': 'true', hidden: true });
    this.node = el('div', { class: 'ms-dims', 'aria-label': t('Sketch.Dimensions') }, this.glyph);
    this.host.append(this.node);
    this.entries = new Map();             // id of the constraint -> { c, parts, mm, shape, at, text, node, look }
  }

  clear() { this.of = null; for (const x of this.entries.values()) x.node?.remove(); this.entries.clear(); this.glyph.hidden = true; }

  /** What is computed of a constraint, new only when something it hangs on is. */
  entry(c, mm) {
    const { sk } = this, dimension = !!CONSTRAINTS[c.type].dimension, parts = partsOf(sk.entities, c), old = this.entries.get(c.id);
    if (old && old.c === c && (!dimension || old.mm === mm) && old.unit === sk.unit && parts.length === old.parts.length && parts.every((p, i) => p === old.parts[i])) return old;
    const x = { ...old, c, parts, mm, unit: sk.unit, dimension }, shape = dimension ? dimensionShape(sk.entities, c, mm) : null;
    x.segs = shape?.segs || null;
    x.at = dimension ? shape?.label : anchorOf(sk.entities, c);
    x.world = x.at && toWorld(sk.frame, x.at[0], x.at[1]);
    x.text = dimension ? this.textOf(c) : glyphOf(c.type);
    this.entries.set(c.id, x);
    return x;
  }

  textOf(c) {
    const { sk } = this, value = measure(sk.entities, c), kind = CONSTRAINTS[c.type], shown = value === null ? '' : kind.angle ? fmt(value, 2) + '°' : fmt(value / sk.unit, 3);
    const text = c.value === undefined || c.driven || isPlain(c.value) ? shown : `${c.value} = ${shown}`;
    return (PREFIX[c.type] || '') + text + (c.n ? ' ×' + c.n[0] : '');
  }

  /** Brings the labels up to date with the sketch; returns the drawings of the dimensions for the view: [{ segs, state }]. */
  update() {
    const { sk } = this, mm = sk.vp.mmPerPixel, notes = [], seen = new Set(), placing = sk.placing, look = sk.lookedAt();
    // while a curve is drawn, only the pointer moves: nothing here is new then
    const of = [sk.entities, sk.cons, sk.analysis, mm, placing, sk.unit, sk.pointed, sk.options.symbols, sk.tool.draws, [...look, '|', ...sk.selection].join()];
    if (this.of?.every((v, i) => v === of[i])) return this.notes;
    this.of = of;
    this.notes = notes;
    for (const c of placing ? [...sk.cons, { ...placing, id: PLACING }] : sk.cons) {
      if (!CONSTRAINTS[c.type]) continue;
      const state = sk.stateOf(c.id), bad = state === 'conflict' || state === 'error', selected = sk.selection.has('c:' + c.id) || sk.pointed === c.id, dot = isDot(c);
      // the dots of joined points only where one looks or when they are wrong, else the sketch is full of dots; the same for symbols on curves that are small in the view, and for all when they are off
      const quiet = !bad && !selected && (dot || (!CONSTRAINTS[c.type].dimension && (!sk.options.symbols || partsOf(sk.entities, c).every(e => sizeOf(e) < SMALL * mm)))) && !(look.size && c.refs?.some(r => r && look.has(r.e)));
      if (quiet) { this.hide(c.id); seen.add(c.id); continue; }
      const x = this.entry(c, mm);
      seen.add(c.id);
      if (x.segs) notes.push({ segs: x.segs, state: c.id === PLACING ? 'preview' : selected ? 'selected' : state === 'driven' ? 'driven' : bad ? 'conflict' : 'ok' });
      if (!x.at) { this.hide(c.id); continue; }
      this.dress(x, { state, bad, selected, dot });
    }
    for (const [id, x] of this.entries) if (!seen.has(id)) { x.node?.remove(); this.entries.delete(id); }
    // while something is placed or drawn, a click on a label means the sketch under it
    this.node.classList.toggle('is-busy', !!(placing || sk.tool.draws));
    this.place();
    return notes;
  }

  hide(id) { const x = this.entries.get(id); if (x?.node) { x.node.remove(); x.node = null; x.look = x.moved = ''; } }

  /** The element of a label with its text and state; only what is new is written. */
  dress(x, { state, bad, selected, dot }) {
    const { c, dimension } = x, look = [x.text, state, selected].join('|');
    if (!x.node) {
      x.node = el('button', { type: 'button', class: dimension ? 'ms-dim' : 'ms-glyph', dataset: { id: c.id } });
      x.dot = dot;
      x.node.addEventListener('pointerdown', e => this.down(e, c.id));
      x.node.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });
      x.node.addEventListener('pointerenter', () => this.sk.point(c.id));
      x.node.addEventListener('pointerleave', () => this.sk.point(null));
      x.look = '';
      this.node.append(x.node);
    }
    if (x.look === look) return;
    x.look = look;
    x.node.textContent = x.text;
    x.node.title = t('Sketch.Constraint.' + c.type) + (state === 'driven' ? ' – ' + t('Sketch.DrivenTitle') : bad ? ' – ' + t('Sketch.ConflictTitle') : '');
    for (const [name, on] of [['is-driven', dimension && !!c.driven], ['is-conflict', bad], ['is-selected', selected], ['is-dot', dot], ['is-preview', c.id === PLACING]]) x.node.classList.toggle(name, on);
  }

  /** Puts the labels where their things are in the view now. */
  place() {
    const { vp } = this.sk, taken = new Taken(), shown = [...this.entries.values()].filter(x => x.node);
    // the values stand where they belong, the symbols beside their curve where nothing stands yet
    for (const x of shown) if (x.dimension) { const s = vp.project(x.world); taken.add(s.x, s.y, x.text.length * 3.6 + 7, 11); this.putAt(x, s.x, s.y); }
    for (const x of shown) {
      if (x.dimension) continue;
      const s = vp.project(x.world);
      if (x.dot) { this.putAt(x, s.x, s.y); continue; }
      const [dx, dy] = SPOTS.find(([dx, dy]) => taken.free(s.x + dx, s.y + dy, 8, 8)) || SPOTS[0];
      taken.add(s.x + dx, s.y + dy, 8, 8);
      this.putAt(x, s.x + dx, s.y + dy);
    }
  }

  putAt(x, left, top) {
    const at = `translate(${Math.round(left)}px, ${Math.round(top)}px) translate(-50%, -50%)`;
    if (x.moved !== at) x.node.style.transform = x.moved = at;
  }

  /** Where the label of a constraint stands in the view, or null. */
  placeOf(c) { const x = this.entry(c, this.sk.vp.mmPerPixel); return x.world && this.sk.vp.project(x.world); }

  /** The sign of what the pointer snaps to, beside it. */
  sign(type, at) {
    const symbol = type && at && CONSTRAINTS[type]?.glyph;
    this.glyph.hidden = !symbol;
    if (!symbol) return;
    this.glyph.textContent = symbol;
    this.glyph.classList.toggle('is-dot', type === 'coincident' || type === 'onCurve');
    this.glyph.style.transform = `translate(${Math.round(at.x + 14)}px, ${Math.round(at.y + 12)}px)`;
  }

  /** A label: a click selects the constraint, a double click (or the right button) opens its value, a drag moves a dimension to another place (its lines follow). */
  down(e, id) {
    e.stopPropagation();
    e.preventDefault();
    const { sk } = this, first = sk.cons.find(c => c.id === id), start = { x: e.clientX, y: e.clientY }, before = sk.snapshot(), touch = e.pointerType === 'touch';
    if (!first) return;
    let moved = false, held = 0;
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < (touch ? 9 : 4)) return;
      clearTimeout(held);
      if (!CONSTRAINTS[first.type].dimension) return;
      moved = true;
      this.next = ev;
      this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.drag(id, this.next); });
    };
    const stop = () => { clearTimeout(held); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', stop); };
    const open = ev => { sk.selection = new Set(['c:' + id]); sk.renderPanel(); sk.draw(); sk.openConstraint(id, sk.placeOf(ev)); };
    const up = ev => {
      stop();
      if (moved) { sk.remember(before); sk.changed(); return; }
      const again = this.last?.id === id && performance.now() - this.last.at < 450;
      this.last = { id, at: performance.now() };
      if (again) { open(ev); return; }
      if (ev.button === 2) { sk.menu.open(ev, { constraint: id }); return; }
      if (sk.selection.has('c:' + id)) sk.selection.delete('c:' + id); else sk.selection.add('c:' + id);
      sk.renderPanel();
      sk.draw();
    };
    // a finger has no right button: it stays on the label
    if (touch) held = setTimeout(() => { stop(); sk.menu.open(e, { constraint: id }); }, 550);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
  }

  drag(id, e) {
    const { sk } = this, c = sk.cons.find(x => x.id === id), p = c && sk.local({ ndc: sk.vp.ndc(e.clientX, e.clientY) }), mm = sk.vp.mmPerPixel, shape = p && dimensionShape(sk.entities, c, mm);
    if (!shape) return;
    const next = { ...c, off: [p[0] - shape.anchor[0], p[1] - shape.anchor[1]] };
    if (c.type === 'angle' && (c.driven || isPlain(c.value))) {
      const flip = !!dimensionShape(sk.entities, next, mm)?.flip;
      if (flip !== !!c.flip) {
        // the other quadrant: the angle there is 180° minus this one, the geometry stays
        if (!c.driven) next.value = sk.textOf('angle', 180 - Number(String(c.value).replace(',', '.')));
        if (flip) next.flip = true; else delete next.flip;
      }
    }
    sk.replace(c, next);
    if (next.flip !== c.flip) sk.solve();
    sk.draw();
  }
}

const PLACING = '~placing';
const SMALL = 48;                          // pixels: on a shorter curve the symbols would hide more than they say
const sizeOf = e => (e.t === 'line' ? Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) : e.t === 'point' || e.t === 'spline' ? Infinity : 2 * (e.r ?? e.rx));

/** Where a symbol can stand beside its curve, in pixels; the first free one is taken. */
const SPOTS = [[14, -14], [32, -14], [14, 14], [-14, -14], [-14, 14], [50, -14], [32, 14], [68, -14], [50, 14], [86, -14]];

/** The places in the view that have a label already (half width, half height), in cells of 128 pixels so that few are compared. */
class Taken {
  constructor() { this.cells = new Map(); }
  *near(x, y, w, h) { for (let i = Math.floor((x - w) / 128); i <= Math.floor((x + w) / 128); i++) for (let j = Math.floor((y - h) / 128); j <= Math.floor((y + h) / 128); j++) yield i * 65536 + j; }
  add(x, y, w, h) { for (const k of this.near(x, y, w, h)) { const list = this.cells.get(k); if (list) list.push([x, y, w, h]); else this.cells.set(k, [[x, y, w, h]]); } }
  free(x, y, w, h) { for (const k of this.near(x, y, w, h)) if (this.cells.get(k)?.some(b => Math.abs(b[0] - x) < b[2] + w && Math.abs(b[1] - y) < b[3] + h)) return false; return true; }
}
