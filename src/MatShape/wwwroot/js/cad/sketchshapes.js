/* MatShape – new shapes of the sketch that are more than one curve or need more than a centre and a radius: a circle through three points, a rectangle at an angle, a line
   from its middle, regular polygons, a slot along an arc. Each returns { entities, cons, clicks }: the curves, the constraints that keep the shape what it is, and for every
   clicked point the reference that lies there (null: none), so that the sketcher can tie it to what was clicked. null when the points give no such shape. No DOM. */

import { TAU, add, cross, dist, dot, mul, norm, sub, unit } from './sketchcurves.js';

const C = e => ({ e: e.id });
const P = (e, k) => ({ e: e.id, k });
const angleOf = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
const maker = newId => ({ line: (a, b, extra) => ({ id: newId(), t: 'line', a: [...a], b: [...b], ...extra }), tie: (type, ...refs) => ({ id: newId(), type, refs }) });

/** A circle through three points. */
export function circle3(a, b, c, newId) {
  const u = sub(b, a), v = sub(c, a), d = 2 * cross(u, v);
  if (Math.abs(d) < 1e-9 * dist(a, b) * dist(a, c) || dist(a, b) < 1e-9) return null;
  const x = (dot(u, u) * v[1] - dot(v, v) * u[1]) / d, y = (dot(v, v) * u[0] - dot(u, u) * v[0]) / d;
  const circle = { id: newId(), t: 'circle', c: add(a, [x, y]), r: Math.hypot(x, y) };
  return { entities: [circle], cons: [], clicks: [C(circle), C(circle), C(circle)] };
}

/** A rectangle at any angle: two points give a side, the third one how wide it is. */
export function rect3(a, b, c, newId) {
  const u = unit(sub(b, a)), n = [-u[1], u[0]], h = dot(sub(c, a), n);
  if (dist(a, b) < 1e-9 || Math.abs(h) < 1e-9) return null;
  const { line, tie } = maker(newId), at = [a, b, add(b, mul(n, h)), add(a, mul(n, h))], L = at.map((p, i) => line(p, at[(i + 1) % 4]));
  return {
    entities: L,
    cons: [...L.map((l, i) => tie('coincident', P(l, 'b'), P(L[(i + 1) % 4], 'a'))), tie('perpendicular', C(L[0]), C(L[1])), tie('parallel', C(L[0]), C(L[2])), tie('parallel', C(L[1]), C(L[3]))],
    clicks: [P(L[0], 'a'), P(L[0], 'b'), C(L[2])],
  };
}

/** A line from its middle to one end. */
export function midLine(middle, end, newId) {
  if (dist(middle, end) < 1e-9) return null;
  const l = maker(newId).line(sub(mul(middle, 2), end), end);
  return { entities: [l], cons: [], clicks: [P(l, 'm'), P(l, 'b')] };
}

/**
 * A regular polygon with n sides round a centre, on a construction circle: its corners on the circle through p (one of them there), or with around: its sides touch the
 * circle through p (the middle of one there).
 */
export function polygon(centre, p, n, newId, { around = false } = {}) {
  const r = dist(centre, p), sides = Math.max(3, Math.round(n));
  if (!(r > 1e-9)) return null;
  const { line, tie } = maker(newId), circle = { id: newId(), t: 'circle', c: [...centre], r, cons: true };
  const a0 = angleOf(centre, p) - (around ? Math.PI / sides : 0), reach = around ? r / Math.cos(Math.PI / sides) : r;
  const at = Array.from({ length: sides }, (_, i) => add(centre, [reach * Math.cos(a0 + TAU * i / sides), reach * Math.sin(a0 + TAU * i / sides)])), L = at.map((q, i) => line(q, at[(i + 1) % sides]));
  const cons = L.map((l, i) => tie('coincident', P(l, 'b'), P(L[(i + 1) % sides], 'a')));
  if (around) {
    cons.push(...L.map(l => tie('tangent', C(l), C(circle))));
    // sides that touch a circle may still be of different lengths (a rhombus): the corners are all as far from the centre
    cons.push(...L.slice(1).map(l => tie('equal', P(circle, 'c'), P(L[0], 'a'), P(circle, 'c'), P(l, 'a'))));
  } else cons.push(...L.map(l => tie('onCurve', P(l, 'a'), C(circle))), ...L.slice(1).map(l => tie('equal', C(L[0]), C(l))));
  return { entities: [circle, ...L], cons, clicks: [P(circle, 'c'), around ? P(L[0], 'm') : P(L[0], 'a')] };
}

/** A slot along an arc: the centre of the arc, the centre of its first end, the direction of the second one (counter-clockwise from the first unless cw), half its width. */
export function arcSlot(centre, p1, p2, w, newId, { cw = false } = {}) {
  const R = dist(centre, p1);
  if (!(w > 1e-9) || !(R > w + 1e-9) || dist(centre, p2) < 1e-9) return null;
  const [a0, a1] = cw ? [angleOf(centre, p2), angleOf(centre, p1)] : [angleOf(centre, p1), angleOf(centre, p2)], sweep = norm(a1 - a0);
  if (sweep < 1e-9) return null;
  const { tie } = maker(newId), arc = (c, r, from, turn, extra) => ({ id: newId(), t: 'arc', c: [...c], r, a0: from, a1: from + turn, ...extra }), on = a => add(centre, [R * Math.cos(a), R * Math.sin(a)]);
  const outer = arc(centre, R + w, a0, sweep), inner = arc(centre, R - w, a0, sweep), axis = arc(centre, R, a0, sweep, { cons: true });
  const last = arc(on(a0 + sweep), w, a0 + sweep, Math.PI), first = arc(on(a0), w, a0 + Math.PI, Math.PI);
  return {
    entities: [outer, last, inner, first, axis],
    cons: [
      tie('coincident', P(outer, 'e'), P(last, 's')), tie('coincident', P(last, 'e'), P(inner, 'e')), tie('coincident', P(inner, 's'), P(first, 's')), tie('coincident', P(first, 'e'), P(outer, 's')),
      tie('concentric', C(outer), C(axis)), tie('concentric', C(inner), C(axis)), tie('coincident', P(axis, 's'), P(first, 'c')), tie('coincident', P(axis, 'e'), P(last, 'c')),
      tie('tangent', C(outer), C(last)), tie('tangent', C(inner), C(last)), tie('tangent', C(outer), C(first)), tie('tangent', C(inner), C(first)),
    ],
    clicks: [P(axis, 'c'), P(axis, cw ? 'e' : 's'), null],
  };
}
