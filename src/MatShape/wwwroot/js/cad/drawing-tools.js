/* MatShape – the tools of the drawing tab: each is a small object with click(p), preview(p) and the hint that is shown; p: a point of the paper. They ask the editor (drawingeditor.js) what is
   under the pointer (pick) and give it what they made (add, addSection, addBreak). A note is previewed exactly as it will be drawn: the preview is the note. */

import { dist2, nearestOn, pointAt, unit2 } from './drawing-geom.js';
import { angleOf, gripOf } from './drawing-notes.js';
import { nextLetter } from './drawing-setup.js';
import { USUAL } from './drawing-text.js';
import { cross, norm, sub } from './topo.js';
import { t, uid } from './util.js';

/** Which tool makes a note of a kind (to pick its places again). */
export const TOOL_OF = { h: 'dim', v: 'dim', a: 'dim', d: 'dim', dia: 'dia', rad: 'rad', angle: 'angle', mark: 'centre', axis: 'centre' };

const parallel = (a, b) => Math.hypot(...cross(norm(sub(a.B, a.A)), norm(sub(b.B, b.A)))) < 1e-4;
const sameRef = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What a dimension can start from at p: a corner or centre, a circle, a straight line, or the other points. */
function grab(ed, p, view) {
  const h = ed.pick(p);
  if (!h || (view && h.key !== view)) return null;
  const point = s => ({ type: 'point', key: h.key, h, p: s.p, ref: s.ref() });
  if (h.snap && !['middle', 'rim'].includes(h.snap.type)) return point(h.snap);
  if (h.curve) {
    const ref = h.curve.ref(), c = ref && h.v.circle(ref), l = ref && !c && h.v.line(ref);
    if (c?.whole) return { type: 'circle', key: h.key, h, ref, c: c.c, r: c.r, full: h.curve.edge.closed };
    if (l) return { type: 'line', key: h.key, h, ref, l, edge: h.curve.edge ? h.curve.c.e : null };
  }
  return h.snap ? point(h.snap) : null;
}
/** Marks for what was picked. */
const markOf = (ed, x) => {
  const at = ed.sheet.view(x.key);
  if (!at) return {};
  return x.type === 'point' ? { points: [at.p.P(x.p)] } : x.type === 'line' ? { lines: [[at.p.P(x.l.a), at.p.P(x.l.b)]] } : { curves: [{ t: 'arc', c: at.p.P(x.c), r: x.r * at.p.k, a0: 0, a1: Math.PI * 2 }] };
};
const joined = list => ({ points: list.flatMap(m => m.points || []), lines: list.flatMap(m => m.lines || []), curves: list.flatMap(m => m.curves || []) });

/** Across, upright or along: by the side of the two points the pointer is on. */
function linearBy(A, B, p) {
  const inX = p[0] > Math.min(A[0], B[0]) && p[0] < Math.max(A[0], B[0]), inY = p[1] > Math.min(A[1], B[1]) && p[1] < Math.max(A[1], B[1]);
  if (Math.abs(A[1] - B[1]) < 1e-6) return 'h';
  if (Math.abs(A[0] - B[0]) < 1e-6) return 'v';
  return inX && !inY ? 'h' : inY && !inX ? 'v' : 'a';
}
const beside = (A, B, u, p) => { const n = [-u[1], u[0]]; return Math.round(((p[0] - (A[0] + B[0]) / 2) * n[0] + (p[1] - (A[1] + B[1]) / 2) * n[1]) * 100) / 100; };

function pointNote(ed, a, b, p) {
  const { v, p: placed } = ed.sheet.view(a.key), A = placed.P(a.p), B = placed.P(b.p), kind = v.iso ? 'a' : linearBy(A, B, p), u = kind === 'h' ? [1, 0] : kind === 'v' ? [0, 1] : unit2([B[0] - A[0], B[1] - A[1]]);
  return { kind, view: a.key, a: a.p, b: b.p, ra: a.ref, rb: b.ref, off: beside(A, B, u, p) };
}
/** Between a line and a point or a parallel line. */
function lineNote(ed, a, b, p) {
  const { p: placed } = ed.sheet.view(a.key), q = placed.back(p), l = b.type === 'line' ? b.l : null;
  const Q = l ? (dist2(l.a, q) < dist2(l.b, q) ? l.a : l.b) : b.p, w = unit2([a.l.b[0] - a.l.a[0], a.l.b[1] - a.l.a[1]]), s = (Q[0] - a.l.a[0]) * w[0] + (Q[1] - a.l.a[1]) * w[1], F = [a.l.a[0] + w[0] * s, a.l.a[1] + w[1] * s], A = placed.P(F), B = placed.P(Q);
  if (dist2(A, B) < 1e-6) return null;
  const note = { kind: 'd', view: a.key, la: a.ref, a: F, b: Q, off: beside(A, B, unit2([B[0] - A[0], B[1] - A[1]]), p) };
  if (!l) return { ...note, rb: b.ref };
  const O = Q === l.a ? l.b : l.a, x = Q[0] - O[0], y = Q[1] - O[1];
  return { ...note, lb: b.ref, end: Math.abs(x) > 1e-6 ? Math.sign(x) : Math.sign(y) };
}
function angleNote(ed, a, b, p) {
  const { v, p: placed } = ed.sheet.view(a.key), m = angleOf({ la: a.ref, lb: b.ref }, v);
  if (!m) return null;
  const V = placed.P(m.V);
  return { kind: 'angle', view: a.key, la: a.ref, lb: b.ref, c: m.V, at: [p[0] - V[0], p[1] - V[1]] };
}
function roundNote(ed, x, p, kind) {
  const { p: placed } = ed.sheet.view(x.key), C = placed.P(x.c), l = Math.max(0.1, dist2(p, C)), R = x.r * placed.k;
  return { kind, view: x.key, ref: x.ref, c: x.c, r: x.r, angle: Math.atan2(p[1] - C[1], p[0] - C[0]), out: Math.max(l - R, kind === 'rad' ? -R * 0.8 : 1) };
}

/** The dimension: points, lines and circles in any combination, then where it stands. */
class Dimension {
  constructor(ed) { this.ed = ed; this.a = this.b = null; }
  get hint() { return !this.a ? 'dim' : !this.b ? (this.a.type === 'point' ? 'dim2' : 'dim2line') : 'dim3'; }

  /** The second thing: what goes with the first one. */
  second(p) {
    const x = grab(this.ed, p, this.a.key), { a } = this;
    if (!x || sameRef(x.ref, a.ref)) return null;
    if (a.type === 'line' && x.type === 'point' && [a.l.a, a.l.b].some(q => dist2(q, x.p) < 1e-6)) return null;
    return x;
  }
  /** a (with b) as a note that stands at p. */
  note(p, a = this.a, b = this.b) {
    const mid = x => (x.type === 'circle' ? { ...x, type: 'point', p: x.c, ref: { ...x.ref, w: 'c' } } : x);
    if (!b) {
      if (a.type === 'circle') return roundNote(this.ed, a, p, a.full ? 'dia' : 'rad');
      if (a.type !== 'line') return null;
      // the outline of a cylinder: its diameter, between both outlines
      if (a.edge === null) { const other = { ...a.ref, side: -a.ref.side }, l = a.h.v.line(other); return l && lineNote(this.ed, a, { ...a, ref: other, l }, p); }
      const [ra, rb] = a.h.v.endsOf(a.edge);
      return pointNote(this.ed, { ...a, p: a.l.a, ref: ra }, { ...a, p: a.l.b, ref: rb }, p);
    }
    a = mid(a); b = mid(b);
    if (a.type === 'point' && b.type === 'point') return pointNote(this.ed, a, b, p);
    if (a.type === 'line' && b.type === 'line' && !parallel(a.l, b.l)) return angleNote(this.ed, a, b, p);
    return a.type === 'line' ? lineNote(this.ed, a, b, p) : lineNote(this.ed, b, a, p);
  }
  click(p) {
    if (!this.a) { this.a = grab(this.ed, p); return; }
    if (!this.b) {
      const x = this.second(p);
      if (x) { this.b = x; return; }
      if (this.a.type === 'point') return;
    }
    const n = this.note(p);
    this.a = this.b = null;
    if (n) this.ed.add(n);
  }
  preview(p) {
    if (!this.a) { const x = grab(this.ed, p); return x ? markOf(this.ed, x) : {}; }
    const over = this.b ? null : this.second(p), marks = joined([this.a, this.b, over].filter(Boolean).map(x => markOf(this.ed, x))), from = this.a.type === 'point' && !this.b && !over ? [[this.ed.sheet.view(this.a.key).p.P(this.a.p), p]] : [];
    return { ...marks, dashed: from, note: over ? this.note(p, this.a, over) : this.b || this.a.type !== 'point' ? this.note(p) : null };
  }
}

/** Several points of one view, then a free place: a chain, all from the first one, or ordinates. */
class Row {
  constructor(ed, kind) { this.ed = ed; this.kind = kind; this.list = []; }
  get hint() { return this.list.length < 2 ? 'row' : 'row2'; }
  at(p) { const h = this.ed.pick(p, { curves: false }); return h?.snap && !h.v.iso && (!this.list.length || h.key === this.list[0].key) ? { type: 'point', key: h.key, p: h.snap.p, ref: h.snap.ref(), h } : null; }
  note(p, list = this.list) {
    const { p: placed } = this.ed.sheet.view(list[0].key), P = list.map(x => placed.P(x.p)), lo = [0, 1].map(i => Math.min(...P.map(q => q[i]))), hi = [0, 1].map(i => Math.max(...P.map(q => q[i])));
    const flat = hi[1] - lo[1] < 1e-6, dir = flat || (p[0] > lo[0] && p[0] < hi[0] && !(hi[0] - lo[0] < 1e-6)) || (p[1] < lo[1] || p[1] > hi[1]) && hi[0] - lo[0] > 1e-6 ? 'h' : 'v';
    return { kind: this.kind, view: list[0].key, dir, refs: list.map(x => x.ref), pts: list.map(x => x.p), off: dir === 'h' ? p[1] - P[0][1] : P[0][0] - p[0] };
  }
  click(p) {
    const x = this.at(p);
    if (x) { const i = this.list.findIndex(o => dist2(o.p, x.p) < 1e-6); if (i < 0) this.list.push(x); else if (i === this.list.length - 1) this.list.pop(); return; }
    if (this.list.length < 2) return;
    const n = this.note(p);
    this.list = [];
    this.ed.add(n);
  }
  preview(p) { const x = this.at(p), list = x && !this.list.some(o => dist2(o.p, x.p) < 1e-6) ? [...this.list, x] : this.list; return { ...joined(list.map(o => markOf(this.ed, o))), note: list.length > 1 ? this.note(p, list) : null }; }
}

/** A circle, then where its note stands: diameter, radius. */
class Round {
  constructor(ed, kind) { this.ed = ed; this.kind = kind; }
  get hint() { return this.x ? 'place' : 'circle'; }
  at(p) { const h = this.ed.pick(p, { points: false, want: (c, v) => c.e !== undefined && v.round(v.geometry.edges[c.e]) }), ref = h?.curve?.ref(), c = ref && h.v.circle(ref); return c?.whole ? { type: 'circle', key: h.key, h, ref, c: c.c, r: c.r } : null; }
  click(p) {
    if (!this.x) { this.x = this.at(p); if (!this.x) this.ed.say('diaNone'); return; }
    const n = roundNote(this.ed, this.x, p, this.kind);
    this.x = null;
    this.ed.add(n);
  }
  preview(p) { const x = this.x || this.at(p); return x ? { ...markOf(this.ed, x), note: this.x && roundNote(this.ed, x, p, this.kind) } : {}; }
}

/** Two lines and the place of the angle between them. */
class Angle {
  constructor(ed) { this.ed = ed; }
  get hint() { return !this.a ? 'angle' : !this.b ? 'angle2' : 'place'; }
  at(p) { const h = this.ed.pick(p, { points: false }), ref = h?.curve?.ref(), l = ref && h.v.line(ref); return l && (!this.a || (h.key === this.a.key && !parallel(l, this.a.l))) ? { type: 'line', key: h.key, h, ref, l } : null; }
  click(p) {
    if (!this.a) { this.a = this.at(p); return; }
    if (!this.b) { this.b = this.at(p); return; }
    const n = angleNote(this.ed, this.a, this.b, p);
    this.a = this.b = null;
    if (n) this.ed.add(n);
  }
  preview(p) { const over = this.b ? null : this.at(p), b = this.b || over; return { ...joined([this.a, b].filter(Boolean).map(x => markOf(this.ed, x))), note: this.a && b ? angleNote(this.ed, this.a, b, p) : null }; }
}

/** Something a leader points at, then the place of the note. only: 'round' (a hole). */
class Lead {
  constructor(ed, kind, more = () => ({}), { free = false, round = false } = {}) { Object.assign(this, { ed, kind, more, free, round }); }
  get hint() { return this.g ? 'place' : this.round ? 'circle' : 'lead'; }
  at(p) {
    const h = this.ed.pick(p, this.round ? { points: false, want: (c, v) => c.e !== undefined && v.round(v.geometry.edges[c.e]) } : {});
    if (!h) return null;
    const pick = this.round ? h.curve : h.snap && !['middle', 'rim', 'centre'].includes(h.snap.type) ? h.snap : h.curve;
    if (!pick && !this.free) return null;
    return { key: h.key, h, pick, ...gripOf(h.v, pick, h.q) };
  }
  marks(g) { const { p } = this.ed.sheet.view(g.key), c = g.pick?.c; return c ? { curves: p.pieces(c) } : { points: [p.P(g.c)] }; }
  note(p, g = this.g) {
    const { v, p: placed } = this.ed.sheet.view(g.key), base = { kind: this.kind, view: g.key, ref: g.ref, c: g.c, ...(g.s !== undefined ? { s: g.s } : {}), ...this.more(this.ed) };
    // from the rim of a circle the leader starts on the side of the note
    const C = placed.P(g.c), c = g.ref && v.circle(g.ref), R = c?.whole && !g.ref.w ? c.r * placed.k : 0, d = [p[0] - C[0], p[1] - C[1]], l = Math.hypot(...d) || 1, to = [d[0] - d[0] / l * R, d[1] - d[1] / l * R];
    return { ...base, to: Math.hypot(...to) < 3 ? (this.kind === 'finish' ? [0, 0] : [d[0] / l * 3, d[1] / l * 3]) : to.map(x => Math.round(x * 100) / 100) };
  }
  click(p) {
    if (!this.g) { this.g = this.at(p); if (!this.g && this.round) this.ed.say('diaNone'); return; }
    const n = this.note(p);
    this.g = null;
    this.ed.add(n);
  }
  preview(p) { const g = this.g || this.at(p); return g ? { ...this.marks(g), note: this.g && this.note(p) } : {}; }
}

/** A centre mark on a circle; a centre line on the axis of a round face or between two lines. */
class Centre {
  constructor(ed) { this.ed = ed; }
  get hint() { return this.a ? 'centre2' : 'centre'; }
  at(p) {
    const h = this.ed.pick(p, { points: false }), ref = h?.curve?.ref();
    if (!ref || (this.a && h.key !== this.a.key)) return null;
    const c = h.v.circle(ref), l = !c?.whole && h.v.line(ref);
    if (c?.whole) return this.a ? null : { type: 'circle', key: h.key, h, ref, c: c.c, r: c.r };
    return l ? { type: 'line', key: h.key, h, ref, l } : null;
  }
  note(x) {
    if (x.type === 'circle') return { kind: 'mark', view: x.key, ref: x.ref, c: x.c, r: x.r };
    if (x.ref.on === 'outline') { const { side, ...ref } = x.ref; return { kind: 'axis', view: x.key, ref: { ...ref, on: 'axis' }, a: x.l.a, b: x.l.b }; }
    return this.a ? { kind: 'axis', view: x.key, la: this.a.ref, lb: x.ref, a: this.a.l.a, b: this.a.l.b } : null;
  }
  click(p) {
    const x = this.at(p);
    if (!x) return;
    const n = this.note(x);
    if (!n) { this.a = x; return; }
    this.a = null;
    this.ed.add(n);
  }
  preview(p) { const x = this.at(p); return { ...joined([this.a, x].filter(Boolean).map(o => markOf(this.ed, o))), note: x && this.note(x) }; }
}

/** A detail: its middle, its size, where the enlarged view goes. */
class Detail {
  constructor(ed) { this.ed = ed; this.factor = 2; }
  get hint() { return !this.c ? 'detail' : !this.r ? 'detail2' : 'detail3'; }
  get options() { return { factor: this.factor, set: v => { this.factor = v; } }; }
  size(p) { const { p: placed } = this.ed.sheet.view(this.key); return dist2(p, placed.P(this.c)) / placed.k; }
  click(p) {
    if (!this.c) {
      const h = this.ed.pick(p, { curves: false });
      if (!h || h.v.iso || this.ed.sheet.placed.find(x => x.key === h.key)?.detail) return;
      this.key = h.key; this.c = h.snap?.p || h.q;
      return;
    }
    if (!this.r) { const r = this.size(p); if (r > 1e-6) this.r = r; return; }
    // it holds on to the nearest corner within its circle
    const { v } = this.ed.sheet.view(this.key), near = v.snap(this.c, this.r), { c, r, key, factor } = this;
    this.c = this.r = null;
    this.ed.add({ kind: 'detail', view: key, c, r, factor, at: p, letter: nextLetter(this.ed.d, 'ZYXWVUTSRQPNMLKJHGFEDCB'), ...(near ? { ref: near.ref(), by: [c[0] - near.p[0], c[1] - near.p[1]] } : {}) });
  }
  preview(p) {
    if (!this.c) { const h = this.ed.pick(p, { curves: false }); return h?.snap ? { points: [this.ed.sheet.view(h.key).p.P(h.snap.p)] } : {}; }
    const { p: placed } = this.ed.sheet.view(this.key), C = placed.P(this.c), R = (this.r || this.size(p)) * placed.k, ring = (c, r) => ({ t: 'arc', c, r, a0: 0, a1: Math.PI * 2 });
    return { curves: [ring(C, R), ...(this.r ? [ring(p, R * this.factor)] : [])] };
  }
}

/** A section: straight through one point, half (a corner and the quarter that is taken away), or with steps through several points. */
class Section {
  constructor(ed) { this.ed = ed; this.mode = 'straight'; this.list = []; }
  get hint() { return !this.list.length ? 'section' : { straight: 'section2', half: 'sectionHalf', offset: 'sectionOffset' }[this.mode]; }
  get options() { return { mode: this.mode, set: v => { this.mode = v; this.list = []; }, ready: this.mode === 'offset' && this.list.length > 0, done: () => this.done() }; }
  at(p) {
    const h = this.ed.pick(p, { curves: false }), own = this.key && this.mode !== 'offset' && !this.ed.viewAt(p) && this.ed.sheet.view(this.key);
    // the direction (or the quarter) may be shown beside the view
    if (own) return { key: this.key, v: own.v, p: own.p.back(p), ref: null };
    if (!h || h.v.iso || h.v.cut || this.ed.sheet.placed.find(x => x.key === h.key)?.detail || (this.key && h.key !== this.key)) return null;
    return { key: h.key, v: h.v, p: h.snap?.p || h.q, ref: h.snap ? h.snap.ref() : null };
  }
  /** Level or upright when the direction is nearly so. */
  way(a, q) { const d = [q[0] - a[0], q[1] - a[1]], x = Math.abs(d[0]), y = Math.abs(d[1]); return y < x * 0.14 ? [Math.sign(d[0]) || 1, 0] : x < y * 0.14 ? [0, Math.sign(d[1]) || 1] : unit2(d); }
  line(list, q) {
    const { v } = this.ed.sheet.view(this.key || list[0].key), size = v.size, a = list[0], step = (p, u, s) => [p[0] + u[0] * s, p[1] + u[1] * s];
    if (this.mode === 'half') {
      const s = [Math.sign(q.p[0] - a.p[0]) || 1, Math.sign(q.p[1] - a.p[1]) || 1];
      return { pts: [step(a.p, [s[0], 0], size * 2), a.p, step(a.p, [0, s[1]], size)], refs: [null, a.ref, null], flip: s[1] > 0 };
    }
    if (this.mode === 'straight') {
      const snapped = q.ref && dist2(q.p, a.p) > 1e-6, u = snapped ? unit2([q.p[0] - a.p[0], q.p[1] - a.p[1]]) : dist2(q.p, a.p) > 1e-6 ? this.way(a.p, q.p) : [1, 0];
      return { pts: [a.p, snapped ? q.p : step(a.p, u, size / 2)], refs: [a.ref, snapped ? q.ref : null], flip: false };
    }
    const all = q && dist2(q.p, list[list.length - 1].p) > size * 1e-3 ? [...list, q] : list;
    if (all.length < 2) return { pts: [a.p, step(a.p, [1, 0], size / 2)], refs: [a.ref, null], flip: false };
    // steps halfway between the points, in the direction the points go
    const first = all[0].p, last = all[all.length - 1].p, i = Math.abs(last[0] - first[0]) >= Math.abs(last[1] - first[1]) ? 0 : 1, j = 1 - i, pts = [], refs = [], put = (along, across, ref = null) => { const p = []; p[i] = along; p[j] = across; pts.push(p); refs.push(ref); }, sorted = [...all].sort((x, y) => x.p[i] - y.p[i]);
    put(sorted[0].p[i] - size * 0.05, sorted[0].p[j]);
    sorted.forEach((x, k) => {
      put(x.p[i], x.p[j], x.ref);
      const n = sorted[k + 1];
      if (n && Math.abs(n.p[j] - x.p[j]) > size * 1e-4) { const m = (x.p[i] + n.p[i]) / 2; put(m, x.p[j]); put(m, n.p[j]); }
    });
    put(sorted[sorted.length - 1].p[i] + size * 0.05, sorted[sorted.length - 1].p[j]);
    return { pts, refs, flip: false };
  }
  finish(line, host) { this.list = []; this.key = null; this.ed.addSection({ id: uid('s'), letter: nextLetter(this.ed.d), host, ...line }); }
  done() { if (this.mode === 'offset' && this.list.length) this.finish(this.line(this.list, this.list[this.list.length - 1]), this.key); }
  click(p) {
    const x = this.at(p);
    if (!x) return;
    if (!this.list.length) { this.key = x.key; this.list.push(x); return; }
    if (this.mode !== 'offset') { if (dist2(x.p, this.list[0].p) > x.v.size * 0.01) this.finish(this.line(this.list, x), this.key); return; }
    // a second click on the last point ends it
    if (dist2(x.p, this.list[this.list.length - 1].p) < x.v.size * 0.01) this.done(); else this.list.push(x);
  }
  preview(p) {
    const x = this.at(p), at = this.ed.sheet.view(this.key || x?.key), P = at?.p.P;
    if (!at) return {};
    if (!this.list.length) return x?.ref ? { points: [P(x.p)] } : {};
    const { pts } = this.line(this.list, x || this.list[this.list.length - 1]), long = this.ed.reach(pts, at).map(P);
    return { points: [...this.list, ...(x?.ref ? [x] : [])].map(o => P(o.p)), lines: long.slice(1).map((b, i) => [long[i], b]) };
  }
}

/** A long view is broken between two places. */
class Break {
  constructor(ed) { this.ed = ed; }
  get hint() { return this.a ? 'break2' : 'break'; }
  at(p) { const h = this.ed.pick(p, { points: false, curves: false }); return h && !h.v.iso && !this.ed.sheet.placed.find(x => x.key === h.key)?.detail && (!this.a || h.key === this.a.key) ? { key: h.key, q: h.q, v: h.v } : null; }
  range(x) { const d = [x.q[0] - this.a.q[0], x.q[1] - this.a.q[1]], i = Math.abs(d[0]) >= Math.abs(d[1]) ? 0 : 1; return { axis: i ? 'y' : 'x', from: Math.min(x.q[i], this.a.q[i]), to: Math.max(x.q[i], this.a.q[i]) }; }
  click(p) {
    const x = this.at(p);
    if (!x) return;
    if (!this.a) { this.a = x; return; }
    const r = this.range(x), key = this.a.key;
    this.a = null;
    if (r.to - r.from > x.v.size * 0.01) this.ed.addBreak({ id: uid('b'), view: key, ...r });
  }
  preview(p) {
    const x = this.at(p), at = x && this.ed.sheet.view(x.key);
    if (!x) return {};
    const across = (axis, v) => { const q = at.p.P(axis === 'x' ? [v, 0] : [0, v]); return axis === 'x' ? [[q[0], at.p.y0 - 3], [q[0], at.p.y1 + 3]] : [[at.p.x0 - 3, q[1]], [at.p.x1 + 3, q[1]]]; };
    if (!this.a) return { lines: [at.p.w >= at.p.h ? across('x', x.q[0]) : across('y', x.q[1])] };
    const r = this.range(x);
    return { lines: [across(r.axis, r.from), across(r.axis, r.to)] };
  }
}

/** Free text. */
class Text {
  constructor(ed) { this.ed = ed; }
  hint = 'text';
  click(p) { this.ed.add({ kind: 'text', at: p, text: t('Drawing.Text.New'), size: 3.5 }); }
  preview(p) { return { note: { kind: 'text', at: p, text: t('Drawing.Text.New'), size: 3.5 } }; }
}

const datumLetter = ed => { const used = new Set(ed.d.notes.filter(n => n.kind === 'datum').map(n => n.letter)); return [...'ABCDEFGHJKLMNPRSTUVWXYZ'].find(l => !used.has(l)) || 'A'; };

/** All tools: name -> [icon, function that makes one], in the groups of the toolbar. */
export const TOOLS = [
  { dim: ['dimension', ed => new Dimension(ed)], chain: ['dim-chain', ed => new Row(ed, 'chain')], base: ['dim-base', ed => new Row(ed, 'base')], ord: ['dim-ordinate', ed => new Row(ed, 'ord')], dia: ['dim-diameter', ed => new Round(ed, 'dia')], rad: ['dim-radius', ed => new Round(ed, 'rad')], angle: ['dim-angle', ed => new Angle(ed)], hole: ['hole-callout', ed => new Lead(ed, 'hole', undefined, { round: true })] },
  { centre: ['centre-mark', ed => new Centre(ed)], text: ['text', ed => new Text(ed)], leader: ['leader', ed => new Lead(ed, 'leader', () => ({ text: t('Drawing.Text.New') }), { free: true })], finish: ['surface-finish', ed => new Lead(ed, 'finish', () => ({ rough: 'Ra 3.2', way: 'cut' }))], gtol: ['tolerance-frame', ed => new Lead(ed, 'gtol', ed => ({ sign: 'position', zone: USUAL[ed.sheet.num.unit], unit: ed.sheet.num.unit, datums: [] }))], datum: ['datum', ed => new Lead(ed, 'datum', ed => ({ letter: datumLetter(ed) }))], balloon: ['balloon', ed => new Lead(ed, 'balloon')] },
  { detail: ['view-detail', ed => new Detail(ed)], section: ['section', ed => new Section(ed)], break: ['view-break', ed => new Break(ed)] },
];
export const makeTool = (name, ed) => { for (const g of TOOLS) if (g[name]) return g[name][1](ed); return null; };

/** A balloon for every item of the parts list that has none in this view yet, spread around the view. */
export function balloonsFor(ed, key) {
  const at = ed.sheet.view(key), { book } = ed;
  if (!at) return [];
  const { v, p } = at, has = new Set(ed.d.notes.filter(n => n.kind === 'balloon' && n.view === key && n.ref).map(n => book.items.get(v.geometry.find(n.ref)?.n))), best = new Map();
  for (const c of v.curves) {
    if (c.e === undefined || c.s !== 'v') continue;
    const item = book.items.get(v.geometry.edges[c.e].n), l = c.t === 'line' ? dist2(c.a, c.b) : c.t === 'bez' ? dist2(c.p[0], c.p[c.p.length - 1]) : (c.r || c.rx) * (c.a1 - c.a0);
    if (item && !has.has(item) && !(best.get(item)?.l > l)) best.set(item, { c, l });
  }
  const m = [p.cx, p.cy], list = [...best].map(([item, { c }]) => { const g = gripOf(v, { c, edge: v.geometry.edges[c.e], ref: () => v.geometry.edge(c.e) }, pointAt(c, nearestOn(c, p.back(m)).s)), q = p.P(g.c); return { item, g, q, a: Math.atan2(q[1] - m[1], q[0] - m[0]) }; }).sort((x, y) => x.a - y.a);
  const free = placesAround(ed.sheet, p);
  return list.flatMap(({ g, q }) => {
    if (!free.length) return [];
    const to = free.reduce((a, b) => (dist2(b, q) < dist2(a, q) ? b : a));
    for (let i = free.length - 1; i >= 0; i--) if (dist2(free[i], to) < 13) free.splice(i, 1);
    return [{ id: uid('n'), kind: 'balloon', view: key, ref: g.ref, c: g.c, ...(g.s !== undefined ? { s: g.s } : {}), to: [to[0] - q[0], to[1] - q[1]].map(x => Math.round(x * 100) / 100) }];
  });
}

/** Places for balloons around a view: inside the frame, not on the title block, the parts list or another view; a second row further out when there are many. */
function placesAround(sheet, p) {
  const out = [], { inner } = sheet, taken = [sheet.block, ...sheet.tables.map(x => x.rect), ...sheet.placed.filter(x => x !== p)], R = 7;
  for (const by of [13, 27]) {
    const x0 = p.x0 - by, x1 = p.x1 + by, y0 = p.y0 - by, y1 = p.y1 + by, nx = Math.ceil((x1 - x0) / 3), ny = Math.ceil((y1 - y0) / 3);
    const ring = [...Array.from({ length: nx + 1 }, (_, i) => x0 + (x1 - x0) * i / nx).flatMap(x => [[x, y0], [x, y1]]), ...Array.from({ length: ny + 1 }, (_, i) => y0 + (y1 - y0) * i / ny).flatMap(y => [[x0, y], [x1, y]])];
    out.push(...ring.filter(([x, y]) => x > inner.x0 + R && x < inner.x1 - R && y > inner.y0 + R && y < inner.y1 - R && !taken.some(t => x > t.x0 - R && x < t.x1 + R && y > t.y0 - R && y < t.y1 + R)));
  }
  return out;
}
