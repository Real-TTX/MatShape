/* MatShape – how the dimensions of a sketch are drawn (extension lines, dimension lines with arrows, leaders, arcs), what two picked things can be dimensioned with, and where the symbol of a
   constraint stands. Everything in the coordinates of the sketch, sizes of arrows and gaps in mm per pixel. No DOM. */

import { ORIGIN, pointOfRef } from './sketchsolve.js';
import { TAU, add as plus, cross, dot, isRound, len, mul, nearestOn, norm, same, sub, sweepOf, unit } from './sketchcurves.js';

const V = { add: plus, sub, mul, dot, len, unit: a => (len(a) > 1e-12 ? unit(a) : [1, 0]) };

/** The entities of a list by their id; the lists are never changed in place, so this is made once per list. */
const indexes = new WeakMap();
export function entityOf(entities, id) {
  let index = indexes.get(entities);
  if (!index) indexes.set(entities, index = new Map(entities.map(e => [e.id, e])));
  return index.get(id);
}

const along = line => V.unit(sub(line.b, line.a));
const mid = l => mul(plus(l.a, l.b), 0.5);
const isLine = e => e?.t === 'line';
const middleOf = e => (isLine(e) ? mid(e) : e?.c || e?.p || e?.pts?.[Math.floor(e.pts.length / 2)] || null);

/** Two short strokes of an arrow head: the tip, the direction back along the line, its normal, the size. */
function arrow(tip, back, n, s) {
  return [[tip, V.add(tip, V.add(V.mul(back, s), V.mul(n, s * 0.32)))], [tip, V.add(tip, V.sub(V.mul(back, s), V.mul(n, s * 0.32)))]];
}

function footOn(p, line) {
  const u = along(line);
  return V.add(line.a, V.mul(u, V.dot(V.sub(p, line.a), u)));
}

/** The two points a linear dimension measures between (length of a line, distance of points, of a point to a line, of two parallel lines, of a curve and its offset). */
function linearEnds(entities, c) {
  const E = r => entityOf(entities, r?.e), [r1, r2] = c.refs || [];
  if (c.type === 'length') { const l = E(r1); return isLine(l) ? [l.a, l.b] : null; }
  if (c.type === 'offset') {
    // from the middle of the curve straight over to its copy
    const e = E(r1), f = E(r2);
    if (isLine(e) && isLine(f)) { const m = mid(f); return [footOn(m, e), m]; }
    if (!isRound(e) || !isRound(f)) return null;
    const a = e.t === 'arc' ? e.a0 + sweepOf(e) / 2 : Math.PI / 4, on = x => V.add(x.c, V.mul([Math.cos(a), Math.sin(a)], x.r));
    return [on(e), on(f)];
  }
  if (!['distance', 'hdistance', 'vdistance'].includes(c.type)) return null;
  const p1 = r1?.k ? pointOfRef(entities, r1) : null, p2 = r2?.k ? pointOfRef(entities, r2) : null;
  const l1 = r1?.k ? null : E(r1), l2 = r2?.k ? null : E(r2);
  if (p1 && p2) return [p1, p2];
  if (p1 && isLine(l2)) return [p1, footOn(p1, l2)];
  if (p2 && isLine(l1)) return [footOn(p2, l1), p2];
  return isLine(l1) && isLine(l2) ? [mid(l1), footOn(mid(l1), l2)] : null;
}

/**
 * How a dimension is drawn, in the coordinates of the sketch: { segs: [[p, q]], label, anchor }. c.off is where the value stands, relative to the anchor
 * (the middle of what is measured, the centre of a circle, the corner of an angle); the lines follow it. mm = millimetres per pixel (sizes of arrows, gaps).
 */
export function dimensionShape(entities, c, mm) {
  const s = 9 * mm, gap = 3 * mm, ext = 6 * mm;
  const E = r => entityOf(entities, r?.e);
  const off = c.off && V.len(c.off) > 1e-9 ? c.off : null;
  if (c.type === 'arclength') {
    // an arc beside the arc, with arrows at its ends and lines out from the ends of the arc
    const e = E(c.refs?.[0]);
    if (e?.t !== 'arc') return null;
    const sweep = sweepOf(e), half = e.a0 + sweep / 2;
    const anchor = V.add(e.c, V.mul([Math.cos(half), Math.sin(half)], e.r));
    const label = off ? V.add(anchor, off) : V.add(e.c, V.mul([Math.cos(half), Math.sin(half)], e.r + 16 * mm));
    const R = Math.max(e.r * 0.2, V.len(V.sub(label, e.c)));
    const at = k => V.add(e.c, V.mul([Math.cos(e.a0 + sweep * k), Math.sin(e.a0 + sweep * k)], R));
    const segs = [];
    for (let i = 0; i < 32; i++) segs.push([at(i / 32), at((i + 1) / 32)]);
    const tangent = k => [-Math.sin(e.a0 + sweep * k), Math.cos(e.a0 + sweep * k)];
    const radial = k => [Math.cos(e.a0 + sweep * k), Math.sin(e.a0 + sweep * k)];
    segs.push(...arrow(at(0), tangent(0), radial(0), s), ...arrow(at(1), V.mul(tangent(1), -1), radial(1), s));
    for (const k of [0, 1]) {
      const from = V.add(e.c, V.mul(radial(k), e.r)), sg = Math.sign(R - e.r) || 1;
      if (Math.abs(R - e.r) > gap) segs.push([V.add(from, V.mul(radial(k), sg * gap)), V.add(at(k), V.mul(radial(k), sg * ext))]);
    }
    return { segs, label, anchor };
  }
  if (c.type === 'radius' || c.type === 'diameter') {
    const e = E(c.refs?.[0]);
    if (!e?.c) return null;
    // the arrow of an arc points at the arc, not at where its circle would go on
    const half = e.t === 'arc' ? e.a0 + sweepOf(e) / 2 : Math.PI / 4, o = off || V.mul([Math.cos(half), Math.sin(half)], e.r + 16 * mm);
    const d = V.unit(o), n = [-d[1], d[0]];
    const A = V.add(e.c, V.mul(d, e.r));
    const B = c.type === 'diameter' ? V.sub(e.c, V.mul(d, e.r)) : e.c;
    const label = V.add(e.c, o);
    const segs = [[B, A], ...arrow(A, V.mul(d, -1), n, s)];
    if (c.type === 'diameter') segs.push(...arrow(B, d, n, s));
    if (V.len(o) > e.r) segs.push([A, label]);
    return { segs, label, anchor: e.c };
  }
  if (c.type === 'cpattern') {
    // the angle from the first of the pattern to its first copy, about the centre
    const n = c.n?.[0] || 1, m = (c.refs.length - 1) / n, O = pointOfRef(entities, c.refs[0]), seed = middleOf(E(c.refs[1])), copy = middleOf(E(c.refs[1 + m])), w = O && seed && V.sub(seed, O);
    if (!w || V.len(w) < 1e-9) return null;
    const a = Math.atan2(w[1], w[0]), R = off ? Math.max(10 * mm, V.len(off)) : V.len(w) * 0.6, x = copy && V.sub(copy, O), sweep = x ? norm(Math.atan2(x[1], x[0]) - a) : TAU / n, at = k => V.add(O, V.mul([Math.cos(a + sweep * k), Math.sin(a + sweep * k)], R)), segs = [];
    for (let i = 0; i < 24; i++) segs.push([at(i / 24), at((i + 1) / 24)]);
    const back = k => [Math.sin(a + sweep * k), -Math.cos(a + sweep * k)], out = k => [Math.cos(a + sweep * k), Math.sin(a + sweep * k)];
    segs.push(...arrow(at(1), back(1), out(1), s));
    return { segs, label: off ? V.add(O, off) : at(0.5), anchor: O };
  }
  if (c.type === 'angle') {
    const l1 = E(c.refs?.[0]), l2 = E(c.refs?.[1]);
    if (!isLine(l1) || !isLine(l2)) return null;
    const u = along(l1), v = along(l2), den = u[0] * v[1] - u[1] * v[0];
    if (Math.abs(den) < 1e-9) return null;
    const w = V.sub(l2.a, l1.a), t1 = (w[0] * v[1] - w[1] * v[0]) / den;
    const O = V.add(l1.a, V.mul(u, t1));
    const away = l => V.unit(V.sub(V.len(V.sub(l.a, O)) > V.len(V.sub(l.b, O)) ? l.a : l.b, O));
    let d1 = away(l1), d2 = away(l2);
    const within = (a, b, x) => cross(a, x) * cross(a, b) >= 0 && cross(x, b) * cross(a, b) >= 0 && V.dot(x, V.add(a, b)) > 0;
    if (off) {
      const x = V.unit(off);
      const options = [[d1, d2], [V.mul(d1, -1), d2], [d1, V.mul(d2, -1)], [V.mul(d1, -1), V.mul(d2, -1)]];
      const fit = options.find(([a, b]) => within(a, b, x));
      if (fit) [d1, d2] = fit;
    }
    const R = off ? Math.max(10 * mm, V.len(off)) : 34 * mm;
    let a1 = Math.atan2(d1[1], d1[0]), da = Math.atan2(d2[1], d2[0]) - a1;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    const segs = [];
    const at = k => V.add(O, V.mul([Math.cos(a1 + da * k), Math.sin(a1 + da * k)], R));
    for (let i = 0; i < 24; i++) segs.push([at(i / 24), at((i + 1) / 24)]);
    const tangent = k => { const a = a1 + da * k; return [-Math.sin(a) * Math.sign(da), Math.cos(a) * Math.sign(da)]; };
    const radial = k => [Math.cos(a1 + da * k), Math.sin(a1 + da * k)];
    segs.push(...arrow(at(0), tangent(0), radial(0), s), ...arrow(at(1), V.mul(tangent(1), -1), radial(1), s));
    // extension of the lines to the arc when the arc lies beyond them
    for (const [l, dir] of [[l1, d1], [l2, d2]]) {
      const reach = Math.max(V.dot(V.sub(l.a, O), dir), V.dot(V.sub(l.b, O), dir));
      if (reach < R) segs.push([V.add(O, V.mul(dir, Math.max(0, reach) + gap)), V.add(O, V.mul(dir, R + ext))]);
    }
    const label = off ? V.add(O, off) : V.add(O, V.mul(V.unit(V.add(d1, d2)), R + 12 * mm));
    // the angle shown is between d1 and d2; the constraint measures between the directions of the lines (flip: the other one)
    const flip = Math.sign(V.dot(d1, d2)) !== Math.sign(V.dot(u, v)) && Math.abs(V.dot(u, v)) > 1e-9;
    return { segs, label, anchor: O, flip };
  }
  const ends = linearEnds(entities, c);
  if (!ends) return null;
  const [P, Q] = ends;
  const u = c.type === 'hdistance' ? [1, 0] : c.type === 'vdistance' ? [0, 1] : V.unit(V.sub(Q, P));
  const n = [-u[1], u[0]];
  const M = V.mul(V.add(P, Q), 0.5);
  const o = off || V.mul(n, 18 * mm);
  const d = V.dot(o, n);
  const base = V.add(M, V.mul(n, d));
  const onLine = X => V.add(X, V.mul(n, V.dot(V.sub(base, X), n)));
  const P2 = onLine(P), Q2 = onLine(Q);
  const segs = [];
  for (const [X, X2] of [[P, P2], [Q, Q2]]) {
    const L = V.dot(V.sub(X2, X), n), sg = Math.sign(L) || 1;
    if (Math.abs(L) > gap) segs.push([V.add(X, V.mul(n, sg * gap)), V.add(X2, V.mul(n, sg * ext))]);
  }
  segs.push([P2, Q2]);
  const way = V.sub(Q2, P2), span = V.len(way);
  if (span > 1e-9) {
    const k = V.unit(way);
    segs.push(...arrow(P2, k, n, Math.min(s, span / 3)), ...arrow(Q2, V.mul(k, -1), n, Math.min(s, span / 3)));
    const label = V.add(M, o);
    const tl = V.dot(V.sub(label, P2), k);
    if (tl < 0) segs.push([V.add(P2, V.mul(k, tl)), P2]);
    if (tl > span) segs.push([Q2, V.add(P2, V.mul(k, tl))]);
  }
  return { segs, label: V.add(M, o), anchor: M };
}

/** The curves and points a constraint is about, as the entities they are now. */
export const partsOf = (entities, c) => (c.refs || []).flatMap(r => (r ? [entityOf(entities, r.e), r.e2 && entityOf(entities, r.e2)] : [])).filter(Boolean);

/** Where the symbol of a constraint stands. */
export function anchorOf(entities, c) {
  const place = r => {
    if (!r) return null;
    if (r.k) return pointOfRef(entities, r);
    const e = entityOf(entities, r.e);
    return isLine(e) ? mid(e) : e?.t === 'spline' ? e.pts[Math.floor(e.pts.length / 2)] : e?.c ? plus(e.c, [0, e.r ?? e.ry]) : e?.p || null;
  };
  const refs = (c.refs || []).filter(Boolean), [r1, r2] = refs, e1 = r1 && entityOf(entities, r1.e), e2 = r2 && entityOf(entities, r2.e);
  switch (c.type) {
    case 'coincident': case 'onCurve': case 'midpoint': return place(r1.k ? r1 : r2?.k ? r2 : r1);
    case 'concentric': return e1?.c || null;
    // two points: between them; a curve: on it
    case 'horizontal': case 'vertical': if (r2) { const a = place(r1), b = place(r2); return a && b ? mul(plus(a, b), 0.5) : null; } return place(r1);
    // where the curves meet, when they do
    case 'tangent': case 'normal': case 'perpendicular': {
      if (!e1 || !e2) return null;
      const a = isLine(e1) ? e2 : e1, b = a === e1 ? e2 : e1, q = a.c && isLine(b) ? nearestOn(b, a.c).p : a.c && b.c ? nearestOn(a, b.c).p : null, ends = isLine(a) && isLine(b) && [a.a, a.b].find(p => same(p, b.a) || same(p, b.b));
      return q || ends || place(r1);
    }
    case 'lpattern': { const e = refs[refs.length / (c.n[0] * (c.n[1] || 1))]; return place(e || r1); }
    default: return place(r1);
  }
}

// ---- which dimension two things take ---------------------------------------------------------------------------------------------------------

const P = (e, k) => ({ e, k });

/** The dimension of one or two picks ({ kind, ref, entity }); third: the arc between its two ends. at: where it was clicked. { type, refs, linear? } or null. */
export function dimensionFor(picks, at) {
  const [a, b, third] = picks;
  if (third) return third.kind === 'curve' && third.entity?.t === 'arc' && third.ref.e === a.ref.e ? { type: 'arclength', refs: [third.ref] } : null;
  if (!b || (a.kind === 'curve' && b.kind === 'curve' && a.ref.e === b.ref.e)) {
    const x = a.entity;
    // a slanted line: its length, or what it measures across or upright, depending on where the dimension is dragged
    if (isLine(x)) return { type: 'length', refs: [a.ref], ...(Math.abs(x.a[0] - x.b[0]) > 1e-9 && Math.abs(x.a[1] - x.b[1]) > 1e-9 ? { linear: { line: x.id } } : {}) };
    if (x?.t === 'circle') return { type: 'diameter', refs: [a.ref] };
    if (x?.t === 'arc') return { type: 'radius', refs: [a.ref] };
    // an ellipse: the half axis that is nearer
    if (x?.t === 'ellipse') { const w = at ? sub(at, x.c) : [1, 0], u = [Math.cos(x.rot || 0), Math.sin(x.rot || 0)]; return { type: 'distance', refs: [P(x.id, 'c'), P(x.id, Math.abs(dot(w, u)) / x.rx >= Math.abs(cross(u, w)) / x.ry ? 'x0' : 'y0')] }; }
    return null;
  }
  // a circle stands for its centre
  const [p, q] = [a, b].map(x => (x.kind === 'point' ? x.ref : x.entity?.c ? P(x.ref.e, 'c') : x.ref)), lines = [a, b].filter(x => isLine(x.entity));
  if (p.k && q.k) return { type: 'distance', refs: [p, q], linear: { points: [p, q] } };
  if (lines.length === 2) return Math.abs(cross(along(a.entity), along(b.entity))) < 0.02 ? { type: 'distance', refs: [a.ref, b.ref] } : { type: 'angle', refs: [a.ref, b.ref] };
  return lines.length === 1 && (p.k || q.k) ? { type: 'distance', refs: p.k ? [p, q] : [q, p] } : null;
}

/**
 * Two points, or a slanted line, measured the way the dimension is dragged to p (like OnShape): beside the span of the points across and outside it upright: horizontal; the other way round:
 * vertical; elsewhere (at a slant, or between them): the direct distance (the length of the line).
 */
export function linearKind(entities, c, p) {
  const refs = c.linear.line ? [P(c.linear.line, 'a'), P(c.linear.line, 'b')] : c.linear.points, [A, B] = refs.map(r => pointOfRef(entities, r));
  if (!A || !B) return c;
  const inside = i => p[i] > Math.min(A[i], B[i]) && p[i] < Math.max(A[i], B[i]), x = inside(0), y = inside(1);
  if (x !== y) return { ...c, type: x ? 'hdistance' : 'vdistance', refs };
  return c.linear.line ? { ...c, type: 'length', refs: [{ e: c.linear.line }] } : { ...c, type: 'distance', refs };
}

/** Does it measure the same thing? */
export const sameDimension = (a, b) => a.type === b.type && a.refs.length === b.refs.length && [a.refs, [...a.refs].reverse()].some(l => l.every((r, i) => r.e === b.refs[i].e && r.k === b.refs[i].k));

export const isOrigin = ref => ref?.e === ORIGIN;
