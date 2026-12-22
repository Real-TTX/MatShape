/* MatShape – axes and points of reference (the features Axis and Point) as plain geometry: no kernel, no DOM (tested in Node). Planes: planes.js. An axis is { o, d }, a point { o }. */

import { upwards, v3 } from './geom.js';

const mid = (a, b, at = 0.5) => v3.add(a, v3.scale(v3.sub(b, a), at));

/**
 * The axis of an Axis feature. p: its params; h: { plane(ref), axis(ref) -> { o, d }, point(ref) -> [x, y, z], fail(key) }.
 *   line    (or no kind) along an edge, a line of a sketch, the axis of a round face or a round edge: ref
 *   points  through points[0..1]
 *   planes  where base and base2 meet
 *   normal  through point, across base
 * flip turns the direction round.
 */
export function axisFrom(p, h) {
  const flip = a => (p.flip ? { o: a.o, d: v3.scale(a.d, -1) } : a);
  switch (p.kind || 'line') {
    case 'line': {
      if (!p.ref) throw h.fail('Feature.AxisReference');
      const a = h.axis(p.ref);
      // which way an edge or a face looks inside the kernel means nothing to anybody: up, else back, else to the right
      return flip(p.ref.part ? { o: a.o, d: upwards(a.d) } : a);
    }
    case 'points': {
      const refs = (p.points || []).filter(Boolean);
      if (refs.length < 2) throw h.fail('Feature.AxisPoints');
      const [a, b] = refs.slice(0, 2).map(h.point);
      if (v3.dist(a, b) < 1e-7) throw h.fail('Feature.AxisPointsSame');
      return flip({ o: mid(a, b), d: v3.norm(v3.sub(b, a)) });
    }
    case 'planes': {
      const a = h.plane(p.base), b = h.plane(p.base2), d = v3.cross(a.n, b.n), dd = v3.dot(d, d);
      if (dd < 1e-12) throw h.fail('Feature.AxisParallel');
      // the point of the common line next to the origin of the first plane
      const s = v3.dot(v3.sub(b.o, a.o), b.n), along = v3.cross(d, a.n), o = v3.add(a.o, v3.scale(along, s / v3.dot(along, b.n)));
      return flip({ o, d: v3.norm(d) });
    }
    case 'normal': return flip({ o: h.point(p.point), d: h.plane(p.base).n });
    default: throw h.fail('Feature.NoAxis');
  }
}

/**
 * The point of a Point feature; h as above and centre(ref) -> [x, y, z], curve(ref, at) -> { p, t }.
 *   point   (or no kind) at point, moved by dx, dy, dz along the axes of the world (with the origin: coordinates)
 *   centre  the centre of a circle, an arc, a ball, or the middle of a face: ref
 *   between between points[0] and points[1], at (0 the first … 1 the second)
 *   curve   on a curve at a part of its way (at: 0 its start … 1 its end)
 *   cross   where axis goes through base
 */
export function pointFrom(p, h) {
  const at = () => Math.max(0, Math.min(1, h.num(p.at || '0.5')));
  switch (p.kind || 'point') {
    case 'point': return v3.add(h.point(p.point), [p.dx, p.dy, p.dz].map(x => h.len(x || '0')));
    case 'centre': if (!p.ref) throw h.fail('Feature.PointReference'); return h.centre(p.ref);
    case 'between': {
      const refs = (p.points || []).filter(Boolean);
      if (refs.length < 2) throw h.fail('Feature.PointTwo');
      return mid(...refs.slice(0, 2).map(h.point), at());
    }
    case 'curve': if (!p.curve) throw h.fail('Feature.PointReference'); return h.curve(p.curve, at()).p;
    case 'cross': {
      const a = h.axis(p.axis), b = h.plane(p.base), s = v3.dot(a.d, b.n);
      if (Math.abs(s) < 1e-9) throw h.fail('Feature.PointParallel');
      return v3.add(a.o, v3.scale(a.d, v3.dot(v3.sub(b.o, a.o), b.n) / s));
    }
    default: throw h.fail('Feature.PointReference');
  }
}
