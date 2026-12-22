/* MatShape – the features that make no bodies but something to build on: axes, points, helices and curves in space; and what a reference to a point, a circle, a round face or a path
   means (model.js asks here for its planes, sweeps and patterns too). The geometry is in feature-datum.js and feature-curves.js; what needs the faces and edges of parts goes through
   the exact kernel (ops, kernel/features.js). No DOM (tested in Node). */

import { curveAt, curvesOf, pathFrom, pointsOf } from './curves.js';
import { axisFrom, pointFrom } from './feature-datum.js';
import { helixFrom, helixPiece, helixPoints } from './feature-curves.js';
import { ends, toLocal, toWorld, v3 } from './geom.js';

/** The path of a Sweep or of a pattern as references: `curves`, or all curves of the sketch `path` (the only way before). */
export const pathRefs = p => (p.curves?.length ? p.curves : p.path ? [{ sketch: p.path }] : []);

/**
 * ctx: the state of the run (model.js); h: { FeatureError, len, ang, num, plane, axis, ops() -> the exact kernel's functions or null, warn }.
 * Gives { resolve (for planeFrom, axisFrom, pointFrom, helixFrom), run (the features), path(refs, near, turn) (exact), line(refs, near) (points, without the exact kernel) }.
 */
export function spaceFeatures(ctx, h) {
  const { FeatureError, len, ang, num, plane, axis, ops, warn } = h, fail = (key, ...args) => new FeatureError(key, ...args);
  const need = ref => { if (!ops()) throw fail('Feature.NeedsExact'); return ref; };
  const place = ref => {
    if (!ref) throw fail('Feature.PlaneReference');
    const at = ops()?.placeOf(ref);
    if (!at) throw fail(ops() ? 'Feature.ReferenceGone' : 'Feature.NeedsExact');
    return at;
  };
  /** What a reference to a sketch means now: { s: the sketch, e: the entity }. */
  const drawn = ref => {
    const s = ctx.sketches.get(ref.sketch), e = s?.entities.find(x => x.id === ref.entity);
    if (!e) throw fail('Feature.ReferenceGone');
    return { s, e };
  };

  const point = ref => {
    if (ref?.origin) return [0, 0, 0];
    if (ref?.kind === 'point') { const p = ctx.points.get(ref.id); if (!p) throw fail('Feature.ReferenceGone'); return p.o; }
    if (ref?.sketch) {
      const { s, e } = drawn(ref), q = ref.k === 's' || ref.k === 'e' ? ends(e)?.[ref.k === 's' ? 0 : 1] : e[ref.k || (e.p ? 'p' : 'c')];
      if (!q) throw fail('Feature.ReferenceGone');
      return toWorld(s.frame, ...q);
    }
    return place(ref).o;
  };
  const circle = ref => {
    if (!ref) throw fail('Feature.NoCircle');
    if (ref.sketch) { const { s, e } = drawn(ref); if (!e.c || !(e.r > 0)) throw fail('Feature.NoCircle'); return { o: toWorld(s.frame, ...e.c), d: s.frame.n, x: s.frame.x, r: e.r }; }
    const at = place(ref);
    if (at.type !== 'edge' || at.kind !== 'circle') throw fail('Feature.NoCircle');
    return { o: at.o, d: at.n, x: at.x, r: at.r };
  };
  const centre = ref => {
    if (ref?.sketch) { const { s, e } = drawn(ref); if (!e.c) throw fail('Feature.NoCentre'); return toWorld(s.frame, ...e.c); }
    const at = place(ref);
    if (at.type === 'edge' && at.kind !== 'circle') throw fail('Feature.NoCentre');
    return at.o;
  };

  const resolve = {
    plane, axis, len, ang, num, fail, point, circle, centre,
    /** The axis and radius of a cylinder (planes.js). */
    round: ref => { const at = place(ref); if (at.type !== 'face' || at.kind !== 'cylinder') throw fail('Feature.NotRound'); return { o: at.o, d: at.n, r: at.r }; },
    curve: (ref, at) => {
      if (ref?.sketch && !ref.k) { const { s, e } = drawn(ref), c = curvesOf(e)[0]; if (!c) throw fail('Feature.ReferenceGone'); const { p, t } = curveAt(c, at), o = toWorld(s.frame, ...p); return { p: o, t: v3.sub(toWorld(s.frame, p[0] + t[0], p[1] + t[1]), o) }; }
      if (ref?.kind === 'curve') { const way = path([ref]), q = way.at(way.length * at); return { p: q.p, t: q.t }; }
      place(ref);
      return ops().curveAt(ref, at);
    },
  };

  /** The path through references as the exact kernel knows it (kernel/paths.js). */
  const path = (refs, near = null, turn = false) => {
    if (!refs?.length) throw fail('Feature.NoPath');
    return need(ops()).path(refs, { sketch: id => { ctx.used.add(id); return ctx.sketches.get(id) || null; }, curve: id => { ctx.used.add(id); return ctx.curves.get(id) || null; }, fail, warn }, near, turn);
  };

  /** The same as points, for the mesh kernel: curves of one sketch, or the curve of a feature: { points, closed } or null. */
  const line = (refs, near) => {
    if (!refs?.length) return null;
    const [first] = refs;
    if (first.kind === 'curve' && refs.length === 1) {
      const c = ctx.curves.get(first.id);
      ctx.used.add(first.id);
      if (!c) throw fail('Feature.ReferenceGone');
      const pts = c.points.slice();
      if (!c.closed && v3.dist(pts[pts.length - 1], near) < v3.dist(pts[0], near)) pts.reverse();
      if (c.closed) pts.pop();
      return { points: pts, closed: c.closed };
    }
    if (!first.sketch || refs.some(r => r.sketch !== first.sketch)) throw fail('Feature.NeedsExact');
    const s = ctx.sketches.get(first.sketch);
    if (!s) throw fail('Feature.MissingSketch');
    ctx.used.add(first.sketch);
    const some = refs.every(r => r.entity) ? s.entities.filter(e => refs.some(r => r.entity === e.id)).map(e => ({ ...e, cons: false })) : s.entities;
    const way = pathFrom(some, toLocal(s.frame, near));
    if (!way) return null;
    if (way.rest) warn('Feature.PathRest', way.rest);
    const pts = [];
    for (const c of way.curves) for (const q of pointsOf(c)) if (!pts.length || Math.hypot(pts[pts.length - 1][0] - q[0], pts[pts.length - 1][1] - q[1]) > 1e-6) pts.push(q);
    if (way.closed) pts.pop();
    return pts.length >= 2 ? { points: pts.map(q => toWorld(s.frame, q[0], q[1])), closed: way.closed } : null;
  };

  const run = {
    axis(f) { ctx.axes.set(f.id, axisFrom(f.params, resolve)); },
    point(f) { ctx.points.set(f.id, { o: pointFrom(f.params, resolve) }); },
    helix(f) {
      const round = ref => { if (!ref) throw fail('Feature.NoFaces'); const at = need(ops()).roundOf(ref); if (!at) throw fail(ops().faceOf(ref) ? 'Feature.NotRound' : 'Feature.ReferenceGone'); return at; };
      const s = helixFrom(f.params, { ...resolve, round });
      ctx.curves.set(f.id, { pieces: [helixPiece(s)], closed: false, points: helixPoints(s), axis: { o: s.o, d: s.d }, helix: { pitch: s.pitch, turns: s.turns, height: s.height, r: s.r, left: s.left } });
    },
    curve(f) {
      const p = f.params, kind = p.kind || 'points';
      if (kind === 'path') { ctx.curves.set(f.id, path(p.curves).data()); return; }
      if (kind === 'projected') {
        const s = ctx.sketches.get(p.sketch);
        if (!s) throw fail(p.sketch ? 'Feature.MissingSketch' : 'Feature.NoSketch');
        if (!p.faces?.length) throw fail('Feature.NoFaces');
        ctx.used.add(p.sketch);
        ctx.curves.set(f.id, need(ops()).projectedCurve(s, p.faces).data());
        return;
      }
      const refs = (p.points || []).filter(Boolean);
      if (refs.length < 2) throw fail('Feature.CurvePoints');
      const at = refs.map(point);
      if (at.some((q, i) => i && v3.dist(q, at[i - 1]) < 1e-6)) throw fail('Feature.AxisPointsSame');
      ctx.curves.set(f.id, need(ops()).throughPoints(at, !!p.closed && at.length > 2).data());
    },
  };

  return { resolve, run, path, line };
}
