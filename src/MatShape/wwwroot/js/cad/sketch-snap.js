/* MatShape – what lies under the pointer in a sketch, and where a click of a drawing tool lands: on a point, in the middle of a line, on a crossing, on a curve, touching a circle, level or
   upright, at a right angle, lined up with something. A snap says which constraint holds it (tiesOf), so what is drawn stays where it was put, like in OnShape. No DOM. */

import { distToEntity } from './geom.js';
import { ORIGIN, pointKeys } from './sketchsolve.js';
import { pointAt } from './sketcheq.js';
import { add, crossings, dist, dot, mul, nearestOn, sub, unit } from './sketchcurves.js';

/** How near (px) the pointer has to be to a point and to a curve; a finger needs more room. */
export const REACH = { mouse: { point: 12, curve: 10 }, touch: { point: 22, curve: 20 } };

/** Every point that constraints can use: the ends and centres of the curves, and the origin. The outlines of a text are held by its anchor: their many ends are no points to pick. */
export function pointsOf(entities) {
  const out = [{ ref: { e: ORIGIN, k: 'p' }, p: [0, 0] }];
  for (const e of entities) if (!e.of) for (const k of pointKeys(e)) out.push({ ref: { e: e.id, k }, p: pointAt(e, k) });
  return out;
}

const nearest = (points, p, reach) => {
  let best = null, d = reach;
  for (const q of points) { const x = dist(q.p, p); if (x < d) { d = x; best = q; } }
  return best;
};

/** The curve nearest to a place within reach (points are no curves). */
export function curveNear(entities, p, reach, wanted = () => true) {
  let best = null, d = reach;
  for (const e of entities) {
    if (e.t === 'point' || !wanted(e)) continue;
    const x = distToEntity(p, e);
    if (x < d) { d = x; best = e; }
  }
  return best;
}

/** The point or curve at a place: { kind: 'point', ref, p } or { kind: 'curve', ref: { e }, entity }, or null. reach: { point, curve } in mm. */
export function pickAt(entities, p, reach) {
  const point = nearest(pointsOf(entities), p, reach.point);
  if (point) return { kind: 'point', ref: point.ref, p: point.p };
  const e = curveNear(entities, p, reach.curve);
  return e ? { kind: 'curve', ref: { e: e.id }, entity: e } : null;
}

/** What is picked as the key of a selection: 'p:id.k' or 'e:id'. */
export const keyOf = ref => (ref.k ? `p:${ref.e}.${ref.k}` : `e:${ref.e}`);

/** Where a line from a point touches a circle or arc. */
function touches(e, from) {
  const w = sub(from, e.c), d = Math.hypot(...w);
  if (d <= e.r * (1 + 1e-9)) return [];
  const a = Math.atan2(w[1], w[0]), b = Math.acos(e.r / d);
  return [a + b, a - b].map(x => [e.c[0] + e.r * Math.cos(x), e.c[1] + e.r * Math.sin(x)]);
}

/**
 * Where a click lands. reach: mm around a point. options: from = the point it goes on from, prev = the direction of the line before (for a right angle), touch = the new curve is a
 * line that may touch a circle, still = nothing snaps (Shift). Returns { p, glyph?, target?, snap?, guides, ref | mid | curves [+ touches], h, v, perp }.
 */
export function locate(entities, p, reach, { from = null, prev = null, touch = false, still = false } = {}) {
  if (still) return { p: [...p], guides: [] };
  const points = pointsOf(entities), best = nearest(points, p, reach);
  if (best) {
    // the last line of an outline ends on its start and is still the upright one it looks like
    const same = i => !!from && Math.abs(best.p[i] - from[i]) < 1e-9;
    return { p: [...best.p], ref: best.ref, glyph: 'coincident', target: keyOf(best.ref), snap: best.p, guides: [], h: same(1) && !same(0), v: same(0) && !same(1) };
  }
  const near = entities.filter(e => e.t !== 'point' && !e.of && distToEntity(p, e) < reach * 0.8);
  for (const e of near) {
    const m = e.t === 'line' || e.t === 'arc' ? pointAt(e, 'm') : null;
    if (m && dist(m, p) < reach * 0.8) return { p: m, mid: e.id, glyph: 'midpoint', target: 'e:' + e.id, snap: m, guides: [] };
  }
  for (let i = 0; i < near.length; i++) for (let j = 0; j < i; j++) {
    const x = crossings(near[i], near[j]).map(c => c.p).sort((a, b) => dist(a, p) - dist(b, p))[0];
    if (x && dist(x, p) < reach * 0.8) return { p: x, curves: [near[j].id, near[i].id], glyph: 'onCurve', target: 'e:' + near[j].id, snap: x, guides: [] };
  }
  if (from && touch) for (const e of near) {
    const x = (e.t === 'circle' || e.t === 'arc') && touches(e, from).find(q => dist(q, p) < reach);
    if (x) return { p: x, curves: [e.id], touches: true, glyph: 'tangent', target: 'e:' + e.id, snap: x, guides: [] };
  }

  const out = { p: [...p], guides: [] };
  if (from) {
    const w = sub(p, from), l = Math.hypot(...w);
    if (Math.abs(w[1]) < reach * 0.6 && Math.abs(w[0]) > reach) { out.p[1] = from[1]; out.h = true; out.glyph = 'horizontal'; }
    else if (Math.abs(w[0]) < reach * 0.6 && Math.abs(w[1]) > reach) { out.p[0] = from[0]; out.v = true; out.glyph = 'vertical'; }
    else if (prev && l > reach) {
      const u = unit(prev), along = dot(w, u);
      if (Math.abs(along) / l < Math.sin(3 * Math.PI / 180)) { out.p = sub(p, mul(u, along)); out.perp = true; out.glyph = 'perpendicular'; }
    }
  }
  const curve = curveNear(near, p, reach * 0.7);
  if (curve) {
    // level (upright, square) and on the curve at once: where the direction crosses it
    const ray = out.glyph && crossings({ t: 'line', a: from, b: add(from, mul(sub(out.p, from), 2)) }, curve).map(c => c.p).sort((a, b) => dist(a, p) - dist(b, p))[0];
    if (ray && dist(ray, p) < reach) return { ...out, p: ray, curves: [curve.id], target: 'e:' + curve.id, snap: ray, guides: [[from, ray]] };
    if (!out.glyph) { const on = nearestOn(curve, p).p; return { p: on, curves: [curve.id], glyph: 'onCurve', target: 'e:' + curve.id, snap: on, guides: [] }; }
  }
  // lined up with another point: that coordinate snaps, a dashed guide shows to which point
  if (!out.perp) {
    const others = points.filter(q => !from || dist(q.p, from) > 1e-9), level = i => {
      let q = null, d = reach * 0.6;
      for (const x of others) { const w = Math.abs(x.p[i] - p[i]); if (w < d) { d = w; q = x; } }
      if (q) { out.p[i] = q.p[i]; out.guides.push(q.p); }
    };
    if (!out.v) level(0);
    if (!out.h) level(1);
  }
  out.guides = out.guides.map(q => [q, [...out.p]]);
  if (from && out.glyph) out.guides.push([from, [...out.p]]);
  if (out.glyph || out.guides.length) out.snap = out.p;
  return out;
}

/** The constraints that hold a new point (ref), or a new curve that should go through it, where it was snapped. */
export function tiesOf(ref, located) {
  if (!ref.k) return located.ref || located.mid ? [{ type: 'onCurve', refs: [located.ref || { e: located.mid, k: 'm' }, ref] }] : [];
  if (located.ref) return [{ type: 'coincident', refs: [ref, located.ref] }];
  if (located.mid) return [{ type: 'midpoint', refs: [ref, { e: located.mid }] }];
  return (located.curves || []).map(id => ({ type: 'onCurve', refs: [ref, { e: id }] }));
}

/** The place without what held it: for a place that was moved to a typed size. */
export const loose = (located, p) => ({ p, guides: [], h: located.h, v: located.v, perp: located.perp, glyph: ['horizontal', 'vertical', 'perpendicular'].includes(located.glyph) ? located.glyph : undefined });
