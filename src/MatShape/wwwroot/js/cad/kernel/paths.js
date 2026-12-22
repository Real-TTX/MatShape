/* MatShape – curves in space for the exact kernel: the path of a sweep, of a pattern along a curve or of a Curve feature, put together from edges of parts, curves of sketches and the
   curves of features (feature-curves.js). A path knows its points, directions and turning frames by the length of the way, so whatever goes along it stands evenly. */

import { v3 } from '../geom.js';
import { curvesOf } from '../curves.js';
import { A, V, world } from './bodies.js';

/** Ends nearer than this (mm) are one point: a sketch that was drawn over an edge meets it only within the digits of its solver. */
const JOIN = 1e-4;

/** An edge of the kernel from a piece of a curve (feature-curves.js). */
export function edgeOf(k, c) {
  switch (c.t) {
    case 'line': return k.makeLineEdge(V(c.a), V(c.b));
    case 'arc': return k.makeArcEdge(V(c.a), V(c.m), V(c.b));
    case 'circle': return k.makeCircleEdge(V(c.o), V(c.n), c.r);
    case 'spline': return k.makeBSplineEdge(c.poles, c.weights || new Array(c.poles.length / 3).fill(1), c.knots, c.mults, c.degree, false);
    default: throw new Error('curve ' + c.t);
  }
}

/** What an edge is as a piece of plain data. */
function pieceOf(k, edge) {
  const { first, last } = k.curveParameters(edge), at = s => A(k.curvePointAtParam(edge, first + (last - first) * s)), kind = k.curveType(edge);
  if (kind === 'line') return { t: 'line', a: at(0), b: at(1) };
  if (kind === 'circle') {
    if (!k.curveIsClosed(edge)) return { t: 'arc', a: at(0), m: at(0.5), b: at(1) };
    const c = k.curveData(edge);
    return { t: 'circle', o: A(c.center), n: A(c.axis), r: c.radius };
  }
  if (kind !== 'bspline' && kind !== 'bezier') return asSpline(k, edge, first, last);
  const n = k.getNurbsCurveData(edge);
  return { t: 'spline', degree: n.degree, poles: Array.from(n.poles), weights: n.rational ? Array.from(n.weights) : null, knots: Array.from(n.knots), mults: Array.from(n.multiplicities) };
}

/** Any other curve (an ellipse, an offset curve) as a cubic spline through many of its points with the right direction and speed at each: off by less than a millionth of its size. */
function asSpline(k, edge, first, last) {
  const n = 64, h = (last - first) / n, at = u => A(k.curvePointAtParam(edge, u)), d = h * 1e-3, poles = [];
  for (let i = 0; i <= n; i++) {
    const u = first + h * i, p = at(u), speed = i === 0 ? v3.dist(at(u + d), p) / d : v3.dist(p, at(u - d)) / d, t = v3.scale(v3.norm(A(k.curveTangent(edge, u))), speed * h / 3);
    if (i > 0) poles.push(v3.sub(p, t));
    if (i === 0 || i === n) poles.push(p);
    if (i < n) poles.push(v3.add(p, t));
  }
  return { t: 'spline', degree: 3, poles: poles.flat(), weights: null, knots: Array.from({ length: n + 1 }, (_, i) => first + h * i), mults: Array.from({ length: n + 1 }, (_, i) => (i % n ? 2 : 4)) };
}

/** One edge of a path; turned: it is walked from its end to its start. */
class Leg {
  constructor(k, edge) {
    const { first, last } = k.curveParameters(edge);
    Object.assign(this, { k, edge, first, last, turned: false, kind: k.curveType(edge), length: k.curveLength(edge) });
    this.closed = k.curveIsClosed(edge);
  }
  point(u) { return A(this.k.curvePointAtParam(this.edge, u)); }
  get start() { return this.point(this.turned ? this.last : this.first); }
  get end() { return this.point(this.turned ? this.first : this.last); }

  /** The parameter after a length of the way: straight on lines and circles, by a table on every other curve. */
  param(s) {
    const x = Math.max(0, Math.min(1, s / (this.length || 1))), way = this.turned ? 1 - x : x;
    if (this.kind === 'line' || this.kind === 'circle') return this.first + (this.last - this.first) * way;
    if (!this.table) {
      const n = Math.min(4000, Math.max(200, Math.ceil(this.length * 2))), sums = new Float64Array(n + 1);
      let p = this.point(this.first);
      for (let i = 1; i <= n; i++) { const q = this.point(this.first + (this.last - this.first) * i / n); sums[i] = sums[i - 1] + v3.dist(p, q); p = q; }
      this.table = sums;
    }
    const t = this.table, n = t.length - 1, want = way * t[n];
    let lo = 0, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= want) lo = m; else hi = m; }
    return this.first + (this.last - this.first) * (lo + (t[hi] > t[lo] ? (want - t[lo]) / (t[hi] - t[lo]) : 0)) / n;
  }
  at(s) {
    const u = this.param(s), t = v3.norm(A(this.k.curveTangent(this.edge, u)));
    return { p: this.point(u), t: this.turned ? v3.scale(t, -1) : t };
  }

  /** Points so close that the way turns by less than step (radians) between them. */
  points(step) {
    if (this.kind === 'line') return [this.start, this.end];
    if (this.kind === 'circle') { const n = Math.max(2, Math.ceil(Math.abs(this.last - this.first) / step)); return Array.from({ length: n + 1 }, (_, i) => this.at(this.length * i / n).p); }
    const out = [], list = Array.from({ length: 9 }, (_, i) => this.at(this.length * i / 8)).map((x, i) => ({ ...x, s: this.length * i / 8 }));
    const between = (a, b, depth) => {
      if (depth < 9 && (v3.dot(a.t, b.t) < Math.cos(step) || depth < 1)) { const s = (a.s + b.s) / 2, m = { ...this.at(s), s }; between(a, m, depth + 1); between(m, b, depth + 1); } else out.push(b.p);
    };
    out.push(list[0].p);
    for (let i = 1; i < list.length; i++) between(list[i - 1], list[i], 0);
    return out;
  }
}

/** A path: legs that join end to end. axis: { o, d } of a helix, whose frames turn about it. */
export class Path {
  constructor(k, legs, closed, axis = null) {
    Object.assign(this, { k, legs, closed, axis });
    this.length = legs.reduce((s, l) => s + l.length, 0);
  }

  wire() { return this.k.makeWire(this.legs.map(l => l.edge)); }

  /** The point after a length of the way and the direction there. */
  at(s) {
    let rest = this.closed ? ((s % this.length) + this.length) % this.length : s;
    for (const [i, l] of this.legs.entries()) { if (rest <= l.length + 1e-9 || i === this.legs.length - 1) return l.at(rest); rest -= l.length; }
    return null;
  }

  points(step = 0.12) {
    const out = [];
    for (const l of this.legs) l.points(step).forEach((p, i) => { if (i || !out.length) out.push(p); });
    return out;
  }

  /** Do the legs run into each other without a corner? */
  get smooth() {
    const meet = (a, b) => v3.dot(a.at(a.length).t, b.at(0).t) > Math.cos(1e-3);
    return this.legs.every((l, i) => (i ? meet(this.legs[i - 1], l) : !this.closed || meet(this.legs[this.legs.length - 1], l)));
  }

  /** The plane all of it lies in, as a normal; null: none (a line lies in many). */
  get normal() {
    const pts = this.points(0.3), a = pts[0];
    let n = [0, 0, 0], far = 0;
    for (let i = 1; i < pts.length; i++) for (const j of [Math.floor(pts.length / 2), pts.length - 1]) { const c = v3.cross(v3.sub(pts[i], a), v3.sub(pts[j], a)), l = v3.len(c); if (l > far) { far = l; n = v3.scale(c, 1 / l); } }
    if (far < 1e-9 * this.length ** 2) return null;
    return pts.every(p => Math.abs(v3.dot(v3.sub(p, a), n)) < 1e-6 * this.length + 1e-6) ? n : null;
  }

  /**
   * Frames { p, t, u, w } at lengths of the way (rising) that turn as little as possible from one to the next (rotation minimizing, double reflection; on a helix they turn with it).
   */
  frames(list) {
    if (this.axis) {
      return list.map(s => { const { p, t } = this.at(s), r = v3.sub(p, this.axis.o), out = v3.norm(v3.sub(r, v3.scale(this.axis.d, v3.dot(r, this.axis.d)))), u = v3.norm(v3.sub(out, v3.scale(t, v3.dot(out, t)))); return { p, t, u, w: v3.cross(t, u) }; });
    }
    const flat = this.normal, first = this.at(list[0] || 0);
    let u = flat ? v3.cross(flat, first.t) : v3.norm(v3.cross(Math.abs(first.t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], first.t)), last = first, from = list[0] || 0;
    const step = Math.max(this.length / 2000, Math.min(this.length / 60, 2));
    const walk = to => {
      while (from < to - 1e-9) {
        from = Math.min(to, from + step);
        const next = this.at(from), v = v3.sub(next.p, last.p), c = v3.dot(v, v);
        if (c > 1e-18) {
          const uL = v3.sub(u, v3.scale(v, 2 * v3.dot(v, u) / c)), tL = v3.sub(last.t, v3.scale(v, 2 * v3.dot(v, last.t) / c)), z = v3.sub(next.t, tL), e = v3.dot(z, z);
          u = e > 1e-18 ? v3.sub(uL, v3.scale(z, 2 * v3.dot(z, uL) / e)) : uL;
        }
        u = v3.norm(v3.sub(u, v3.scale(next.t, v3.dot(u, next.t))));
        last = next;
      }
    };
    return list.map(s => { walk(s); return { p: last.p, t: last.t, u, w: v3.cross(last.t, u) }; });
  }

  /** As plain data for the content of a feature: pieces and the line that is drawn. */
  data() { return { pieces: this.legs.map(l => (l.turned ? turned(pieceOf(this.k, l.edge)) : pieceOf(this.k, l.edge))), closed: this.closed, points: this.points(), ...(this.axis ? { axis: this.axis } : {}) }; }
}

const turned = c => (c.t === 'line' ? { ...c, a: c.b, b: c.a } : c.t === 'arc' ? { ...c, a: c.b, b: c.a } : c.t === 'spline'
  ? { ...c, poles: Array.from({ length: c.poles.length / 3 }, (_, i) => c.poles.slice(c.poles.length - 3 * i - 3, c.poles.length - 3 * i)).flat(), weights: c.weights?.slice().reverse() || null, knots: c.knots.map(x => c.knots[0] + c.knots[c.knots.length - 1] - x).reverse(), mults: c.mults.slice().reverse() } : c);

/** Puts edges in an order in which they join: [{ legs, closed }], the longest chains first. */
function chains(k, edges) {
  const rest = edges.map(e => new Leg(k, e)).filter(l => l.length > 1e-7), out = [];
  while (rest.length) {
    const legs = [rest.shift()];
    if (legs[0].closed) { out.push({ legs, closed: true }); continue; }
    for (let grown = true; grown;) {
      grown = false;
      const head = legs[0].start, tail = legs[legs.length - 1].end;
      if (legs.length > 1 && v3.dist(head, tail) < JOIN) break;
      for (const [i, l] of rest.entries()) {
        if (l.closed) continue;
        const s = l.start, e = l.end;
        if (v3.dist(s, tail) < JOIN) legs.push(l);
        else if (v3.dist(e, tail) < JOIN) { l.turned = !l.turned; legs.push(l); }
        else if (v3.dist(e, head) < JOIN) legs.unshift(l);
        else if (v3.dist(s, head) < JOIN) { l.turned = !l.turned; legs.unshift(l); }
        else continue;
        rest.splice(i, 1);
        grown = true;
        break;
      }
    }
    out.push({ legs, closed: legs.length > 1 && v3.dist(legs[0].start, legs[legs.length - 1].end) < JOIN });
  }
  return out.sort((a, b) => b.legs.length - a.legs.length);
}

/**
 * The path through edges and curves. refs: [{ part, faces, at } an edge | { sketch, entity } a curve of a sketch | { sketch } all its curves | { kind: 'curve', id } the curve of a feature];
 * near: a point; an open path begins at the end next to it (turn: at the other one).
 * h: { edge(ref) -> an edge of the kernel or null, sketch(id) -> { frame, entities } or null, curve(id) -> { pieces, axis } or null, fail(key, …args), warn(key, …args) }
 */
export function pathThrough(B, refs, h, near = null, turn = false) {
  const { k } = B, edges = [];
  let axis = null;
  for (const ref of refs) {
    if (ref.kind === 'curve') {
      const c = h.curve(ref.id);
      if (!c) throw h.fail('Feature.ReferenceGone');
      edges.push(...c.pieces.map(x => edgeOf(k, x)));
      if (refs.length === 1) axis = c.axis || null;
    } else if (ref.sketch) {
      const s = h.sketch(ref.sketch), list = (s?.entities || []).filter(e => e.t !== 'point' && (ref.entity ? e.id === ref.entity : !e.cons));
      if (!list.length) throw h.fail('Feature.ReferenceGone');
      const W = world(s.frame);
      edges.push(...list.flatMap(curvesOf).map(c => sketchEdge(B, c, W)));
    } else {
      const e = h.edge(ref);
      if (!e) throw h.fail('Feature.ReferenceGone');
      edges.push(e);
    }
  }
  const list = chains(k, edges);
  if (!list.length) throw h.fail('Feature.NoPath');
  const [{ legs, closed }] = list;
  if (list.length > 1) h.warn('Feature.PathRest', list.slice(1).reduce((n, c) => n + c.legs.length, 0));
  if (near) {
    if (!closed && (v3.dist(legs[legs.length - 1].end, near) < v3.dist(legs[0].start, near) - 1e-9) !== turn) { legs.reverse(); legs.forEach(l => { l.turned = !l.turned; }); }
    // around a closed way it begins at the joint next to the point
    if (closed && legs.length > 1) { const at = legs.reduce((b, l, i) => (v3.dist(l.start, near) < v3.dist(legs[b].start, near) - 1e-9 ? i : b), 0); legs.push(...legs.splice(0, at)); }
    if (closed && turn) { legs.reverse(); legs.forEach(l => { l.turned = !l.turned; }); }
  }
  return new Path(k, legs, closed, axis);
}

/** The path of the edges that hang together with one of them (the first); the others are left out. */
export function pathOver(k, edges) {
  const { legs, closed } = chains(k, edges).find(c => c.legs.some(l => l.edge === edges[0]));
  return new Path(k, legs, closed);
}

/** An edge from a whole curve of an entity (curves.js) in the world of its sketch. */
function sketchEdge(B, c, W) {
  if (c.t !== 'arc') return B.edge(c, W);
  if (c.sweep > 2 * Math.PI - 1e-9) return B.k.makeCircleEdge(V(W.at(c.c)), V(W.n), c.r);
  const at = a => V(W.at([c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)]));
  return B.k.makeArcEdge(at(c.a0), at(c.a0 + c.sweep / 2), at(c.a0 + c.sweep));
}
