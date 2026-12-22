/* MatShape – bodies with walls over a spline. The spline of a sketch turns smoothly from one of its points to the next, but its bend jumps there. The kernel cannot offset such a wall as
   one face: a shell fails after many seconds, a layer on it is measured wrongly. For these operations the wall is taken apart: a face of its own between every two points of the spline,
   the same shape and the same names. */

import { v3 } from '../geom.js';
import { A } from './bodies.js';
import { sameFaces } from './threads.js';

const HASH = 2 ** 31 - 1;

/** The parameters inside of an edge where the bend of its curve may jump (cubics, as all curves of sketches are). */
function joints(k, edge) {
  if (k.curveType(edge) !== 'bspline') return [];
  const d = k.getNurbsCurveData(edge), { first, last } = k.curveParameters(edge);
  return d.degree === 3 && !d.rational ? Array.from(d.knots).filter((u, i) => d.multiplicities[i] >= 2 && u > first + 1e-9 && u < last - 1e-9) : [];
}

/** The one cubic through at(0 … 1): four of its points say all of it. (As a B-spline: walls over a Bézier curve that something was cut out of cannot be measured by the kernel.) */
function cubic(k, at) {
  const p = [0, 1 / 3, 2 / 3, 1].map(t => A(at(t))), pole = (...w) => [0, 1, 2].map(i => w.reduce((s, x, j) => s + x * p[j][i], 0) / 6);
  return k.makeBSplineEdge([p[0], pole(-5, 18, -9, 2), pole(2, -9, 18, -5), p[3]].flat(), [1, 1, 1, 1], [0, 1], [4, 4], 3, false);
}

/** The body with its walls over splines taken apart: { body, from: the face of the old body each of its faces comes from }. The body itself when it has none or when it does not come out right. */
export function apart(B, body) {
  return walls(B, body) || { body, from: body.names.map((_, i) => i) };
}

function walls(B, body) {
  const { k } = B, t = B.topo(body), cuts = t.edges.map(e => joints(k, e)), lines = [];
  if (!cuts.some(l => l.length)) return null;
  t.faces.forEach((f, i) => {
    if (k.surfaceType(f) !== 'extrusion') return;
    const uv = k.uvBounds(f), seen = new Set();
    cuts.forEach((list, e) => {
      if (!t.sides[e].includes(i)) return;
      for (const s of list) {
        const { u } = k.uvFromPoint(f, k.curvePointAtParam(t.edges[e], s)), key = u.toFixed(5);
        if (seen.has(key)) continue;
        seen.add(key);
        lines.push(k.makeLineEdge(k.pointOnSurface(f, u, uv.vMin), k.pointOnSurface(f, u, uv.vMax)));
      }
    });
  });
  if (!lines.length) return null;
  try { return remade(B, body, k.split(body.shape, lines)); } catch { return null; }
}

/** After the split every face still lies on the surface of the whole wall, every edge on the whole curve: here they get surfaces and curves that end where they do. */
function remade(B, body, split) {
  const { k } = B, solids = k.getSubShapes(split, 'solid');
  if (solids.length !== 1) return null;
  const old = k.getSubShapes(solids[0], 'face'), known = new Map();
  const own = edge => {
    const h = k.hashCode(edge, HASH), list = known.get(h) || [], found = list.find(x => k.isSame(x.edge, edge));
    if (found) return found.now || edge;
    const d = k.curveType(edge) === 'bspline' ? k.getNurbsCurveData(edge) : null, { first, last } = k.curveParameters(edge);
    const now = d && d.degree === 3 && !d.rational && !d.knots.some(u => u > first + 1e-9 && u < last - 1e-9) ? cubic(k, s => k.curvePointAtParam(edge, first + (last - first) * s)) : null;
    known.set(h, [...list, { edge, now }]);
    return now || edge;
  };
  const faces = old.map(f => {
    const kind = k.surfaceType(f);
    if (kind !== 'extrusion' && kind !== 'plane') return f;
    const wires = k.getSubShapes(f, 'wire').map(w => k.getSubShapes(w, 'edge')), made = wires.map(l => l.map(own));
    if (made.every((l, i) => l.every((e, j) => e === wires[i][j]))) return f;
    if (kind === 'extrusion') {
      const uv = k.uvBounds(f), at = (s, v) => k.pointOnSurface(f, uv.uMin + (uv.uMax - uv.uMin) * s, v);
      const on = k.extrude(cubic(k, s => at(s, uv.vMin)), ...v3.sub(A(at(0, uv.vMax)), A(at(0, uv.vMin))));
      if (wires.length === 1 && wires[0].length === 4) return on;
      const [part, more] = k.getSubShapes(k.booleanOp(2, [on], [f]).result, 'face');
      if (more !== undefined) throw new Error('wall');
      return part;
    }
    const outer = k.outerWire(f), first = k.getSubShapes(f, 'wire').findIndex(w => k.isSame(w, outer)), rings = made.map(l => k.makeWire(l));
    const face = k.makeFaceOnSurface(f, rings[first]), holes = rings.filter((_, i) => i !== first);
    return holes.length ? k.addHolesInFace(face, holes) : face;
  });
  const shape = k.sewAndSolidify(faces, 1e-5), volume = k.getVolume(body.shape);
  if (!k.isSolid(shape) || k.subShapeCount(shape, 'face') !== faces.length || !k.isValid(shape) || Math.abs(Math.abs(k.getVolume(shape)) - volume) > 1e-6 * volume) return null;
  // the names of the faces are their numbers for a moment
  const numbers = B.carryByPlace(split, [{ ...body, names: body.names.map((_, i) => [i]) }]), at = k.subShapesIndexed(split, solids[0], 'face'), order = sameFaces(k, faces, k.getSubShapes(shape, 'face'));
  if (!order) return null;
  const from = order.map(j => numbers[at[j]][0]);
  return { body: B.body(k.getVolume(shape) < 0 ? k.reverseShape(shape) : shape, from.map(i => [...body.names[i]])), from };
}
