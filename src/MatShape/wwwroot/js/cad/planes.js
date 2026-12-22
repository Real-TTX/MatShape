/* MatShape – the ways to make a plane (the Plane feature), as plain geometry: no kernel, no DOM (tested in Node). A frame is { o, x, y, n }. */

import { offsetFrame, v3 } from './geom.js';

/** A frame on a point with a normal; x: the direction its x axis should have as far as it can. */
export function frameOn(o, normal, x = null) {
  const n = v3.norm(normal);
  let u = x ? v3.sub(x, v3.scale(n, v3.dot(x, n))) : [0, 0, 0];
  // like the standard planes: x runs level
  if (v3.len(u) < 1e-6) u = Math.abs(n[2]) < 0.9 ? v3.cross([0, 0, 1], n) : v3.sub([1, 0, 0], v3.scale(n, n[0]));
  u = v3.norm(u);
  return { o, x: u, y: v3.cross(n, u), n };
}

/** A frame moved along its normal into the plane through o with normal n, turned as little as possible (a sketch follows the face it was drawn on). */
export function intoPlane(f, o, n) {
  const m = v3.dot(n, f.n) < -0.5 ? v3.scale(n, -1) : n, at = v3.sub(f.o, v3.scale(m, v3.dot(v3.sub(f.o, o), m)));
  const flat = v3.sub(f.x, v3.scale(m, v3.dot(f.x, m)));
  return frameOn(at, m, v3.len(flat) > 1e-6 ? flat : v3.cross(f.y, m));
}

const turned = (v, axis, degrees) => {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return v3.add(v3.add(v3.scale(v, c), v3.scale(v3.cross(axis, v), s)), v3.scale(axis, v3.dot(axis, v) * (1 - c)));
};

/**
 * The frame of a Plane feature. p: its params; h: { plane(ref), axis(ref) -> { o, d }, point(ref) -> [x, y, z], round(ref) -> { o, d, r }, curve(ref, at) -> { p, t }, len, ang, num, fail(key) }.
 *   offset    (or no kind) base, offset
 *   mid       half way between base and base2; when they are not parallel the plane that halves the angle between them
 *   angle     through axis, turned from base by angle
 *   points    through points[0..2]
 *   parallel  through point, parallel to base
 *   tangent   touches the round face, on the side base looks to (turned by angle about the axis)
 *   normal    across a curve at a place of it (at: 0 its start … 1 its end)
 * flip turns the normal round (offset: the direction, as it always did).
 */
export function planeFrom(p, h) {
  const flip = f => (p.flip ? { o: f.o, x: f.x, y: v3.scale(f.y, -1), n: v3.scale(f.n, -1) } : f);
  switch (p.kind || 'offset') {
    case 'offset': return offsetFrame(h.plane(p.base), h.len(p.offset), !!p.flip);
    case 'mid': {
      const a = h.plane(p.base), b = h.plane(p.base2), c = v3.dot(a.n, b.n);
      if (Math.abs(c) > 1 - 1e-9) return flip({ ...a, o: v3.add(a.o, v3.scale(a.n, v3.dot(v3.sub(b.o, a.o), a.n) / 2)) });
      // the line both planes share; the point of it next to the middle of a
      const d = v3.norm(v3.cross(a.n, b.n)), across = v3.norm(v3.sub(b.n, v3.scale(a.n, c))), o = v3.add(a.o, v3.scale(v3.cross(d, a.n), v3.dot(v3.sub(b.o, a.o), b.n) / v3.dot(v3.cross(d, a.n), b.n)));
      return flip(frameOn(o, c < 0 ? v3.sub(a.n, b.n) : v3.add(a.n, b.n), v3.len(across) ? d : null));
    }
    case 'angle': {
      const base = h.plane(p.base), { o, d } = h.axis(p.axis), a = h.ang(p.angle);
      // it goes through the axis: a base beside it is moved there first
      const start = Math.abs(v3.dot(d, base.n)) < 1e-6 ? v3.add(base.o, v3.scale(base.n, v3.dot(v3.sub(o, base.o), base.n))) : base.o, at = v3.add(o, turned(v3.sub(start, o), d, a));
      return flip({ o: at, x: turned(base.x, d, a), y: turned(base.y, d, a), n: turned(base.n, d, a) });
    }
    case 'points': {
      const refs = (p.points || []).filter(Boolean);
      if (refs.length < 3) throw h.fail('Feature.PlanePoints');
      const [a, b, c] = refs.slice(0, 3).map(h.point), n = v3.cross(v3.sub(b, a), v3.sub(c, a));
      if (v3.len(n) < 1e-9 * (1 + v3.dist(a, b) * v3.dist(a, c))) throw h.fail('Feature.PlanePointsLine');
      return flip(frameOn(a, n, v3.sub(b, a)));
    }
    case 'parallel': return flip({ ...h.plane(p.base), o: h.point(p.point) });
    case 'tangent': {
      const c = h.round(p.face), base = h.plane(p.base);
      let out = v3.sub(base.n, v3.scale(c.d, v3.dot(base.n, c.d)));
      if (v3.len(out) < 1e-6) out = v3.sub(base.x, v3.scale(c.d, v3.dot(base.x, c.d)));
      out = turned(v3.norm(out), c.d, h.ang(p.angle || '0'));
      return flip(frameOn(v3.add(c.o, v3.scale(out, c.r)), out, c.d));
    }
    case 'normal': {
      const { p: o, t } = h.curve(p.curve, Math.max(0, Math.min(1, h.num(p.at || '0'))));
      return flip(frameOn(o, t));
    }
    default: throw h.fail('Feature.NoPlane');
  }
}
