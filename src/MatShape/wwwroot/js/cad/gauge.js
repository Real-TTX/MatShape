/* MatShape – how far things are apart, without DOM (tested in Node): the nearest and the farthest places of two shapes made of triangles, lines and points, and the units a length can be
   read in. The kernel knows the exact shortest distance, but not where it is, and nothing about parts of an assembly that stand somewhere else: that comes from the meshes.
   A shape is { points: [[x, y, z] …], items: [[1, 2 or 3 numbers of points] …], corners: Set of those points that are real corners (all others may lie on something round) }. */

import { bezier, curvesOf, dist } from './curves.js';
import { v3 } from './geom.js';
import { exactFaces } from './kernel/profiles.js';
import { Bvh, meshIndex } from './picking.js';

/** mm per unit. Feet are only for reading: no model is made in them. */
export const SCALES = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

/** The shape of a face, an edge (segments of the mesh) or a whole part; place: a matrix (16 numbers, by columns) it is put with. */
export function shapeOf(mesh, { face, segments } = {}, place = null) {
  const points = [], items = [], corners = new Set(), index = meshIndex(mesh), put = p => (place ? moved(place, p) : p), known = new Map(), near = p => p.map(x => Math.round(x * 1e3)).join();
  const add = p => { const key = p.join(); let i = known.get(key); if (i === undefined) { known.set(key, i = points.length); points.push(put(p)); } return i; };
  if (segments) { const { pos } = mesh.edges; for (const s of segments) items.push([0, 3].map(k => add([pos[s * 6 + k], pos[s * 6 + k + 1], pos[s * 6 + k + 2]]))); } else {
    const list = face === undefined ? Array.from({ length: mesh.positions.length / 9 }, (_, i) => i) : index.faces.get(face) || [];
    for (const t of list) items.push(index.triangle(t).map(add));
  }
  const real = new Set(index.corners.list.map(c => near(c.point)));
  for (const [key, i] of known) if (real.has(near(key.split(',').map(Number)))) corners.add(points[i]);
  return { points, items, corners };
}

export const shapeOfPoint = p => ({ points: [p], items: [[0]], corners: new Set([p]) });
export const shapeOfLine = points => ({ points, items: points.slice(1).map((_, i) => [i, i + 1]), corners: new Set([points[0], points[points.length - 1]]) });

export const moved = (m, p) => [0, 1, 2].map(i => m[i] * p[0] + m[i + 4] * p[1] + m[i + 8] * p[2] + m[i + 12]);
export const turned = (m, d) => [0, 1, 2].map(i => m[i] * d[0] + m[i + 4] * d[1] + m[i + 8] * d[2]);

/** The nearest places of two shapes: { d, from (on a), to (on b) }. They touch or go through each other: d = 0. */
export function nearest(a, b) {
  if (a.items.length > b.items.length) { const r = nearest(b, a); return r && { d: r.d, from: r.to, to: r.from }; }
  if (!a.items.length) return null;
  const tree = new Bvh(boxes(b)), best = { d: Infinity, from: null, to: null };
  const take = (p, q) => { const d = v3.dist(p, q); if (d < best.d) Object.assign(best, { d, from: p, to: q }); };
  // a first guess, so that most of the tree is never entered
  const some = (list, n) => { const step = Math.max(1, Math.floor(list.length / n)); return list.filter((_, i) => i % step === 0); };
  for (const p of some(a.points, 24)) for (const q of some(b.points, 24)) take(p, q);
  const box = new Float64Array(6);
  for (const item of a.items) {
    const p = item.map(i => a.points[i]);
    boxInto(box, 0, p);
    tree.walk((n, i) => gap(n, i, box) < best.d - 1e-9, i => { apart(p, b.items[i].map(j => b.points[j]), take); return best.d === 0; });
    if (best.d === 0) break;
  }
  return best;
}

/** The farthest places of two shapes, always points of theirs; exact: both are real corners. */
export function farthest(a, b) {
  if (!a.points.length || !b.points.length) return null;
  if (a.points.length > b.points.length) { const r = farthest(b, a); return { ...r, from: r.to, to: r.from }; }
  const flat = new Float64Array(b.points.length * 6), best = { d: -1, from: null, to: null };
  b.points.forEach((p, i) => boxInto(flat, i * 6, [p]));
  const tree = new Bvh(flat);
  for (const p of a.points) {
    const reach = (n, i) => Math.hypot(...[0, 1, 2].map(k => Math.max(Math.abs(p[k] - n[i + k]), Math.abs(p[k] - n[i + k + 3]))));
    tree.walk((n, i) => reach(n, i) > best.d + 1e-9, i => { const d = v3.dist(p, b.points[i]); if (d > best.d) Object.assign(best, { d, from: p, to: b.points[i] }); });
  }
  best.exact = a.corners.has(best.from) && b.corners.has(best.to);
  return best;
}

/** The nearest place of a shape to an endless plane { o, n }: { d, from, to (on the plane) }. */
export function toPlane(shape, { o, n }) {
  let best = null, below = null, above = null;
  for (const p of shape.points) {
    const d = v3.dot(v3.sub(p, o), n);
    if (!best || Math.abs(d) < Math.abs(best.d)) best = { d, p };
    if (d <= 0 && (!below || d > below.d)) below = { d, p };
    if (d >= 0 && (!above || d < above.d)) above = { d, p };
  }
  if (!best) return null;
  // on both sides: it goes through the plane
  if (shape.items.some(i => i.length > 1) && below && above) { const s = below.d === above.d ? 0 : below.d / (below.d - above.d), p = v3.add(below.p, v3.scale(v3.sub(above.p, below.p), s)); return { d: 0, from: p, to: p }; }
  return { d: Math.abs(best.d), from: best.p, to: v3.sub(best.p, v3.scale(n, best.d)) };
}

/**
 * How far two things are apart square on, as if they had no ends: two parallel faces or edges, an edge along a face, a point and a face or an edge. { d, from, to } or null (they are not parallel).
 * A thing: { kind: 'plane' | 'line' | 'point', o: a place on it, dir: its normal or its direction }.
 */
export function squareOn(a, b) {
  const rank = ['point', 'line', 'plane'], [x, y] = rank.indexOf(a.kind) <= rank.indexOf(b.kind) ? [a, b] : [b, a];
  if (!rank.includes(x.kind) || y.kind === 'point' || !rank.includes(y.kind)) return null;
  const lean = x.dir ? Math.abs(v3.dot(x.dir, y.dir)) : 0, way = v3.sub(x.o, y.o), along = v3.scale(y.dir, v3.dot(way, y.dir));
  // a line along a plane stands square to its normal; two of a kind have the same direction
  if (x.kind !== 'point' && (x.kind === y.kind ? lean < 1 - 1e-9 : lean > 1e-6)) return null;
  const to = y.kind === 'plane' ? v3.sub(x.o, along) : v3.add(y.o, along);
  return { d: v3.dist(x.o, to), from: x.o, to };
}

// ---- sketches: from their curves, not from the polylines that are drawn for them ----------------------------------------------

/** Gauss-Legendre with 3 points: exact up to degree 5, what x · dy of a cubic is. */
const GAUSS = [[0.5 - Math.sqrt(0.15), 5 / 18], [0.5, 4 / 9], [0.5 + Math.sqrt(0.15), 5 / 18]];
const bezierSpeed = (p, t) => { const s = 1 - t; return [0, 1].map(k => 3 * (s * s * (p[1][k] - p[0][k]) + 2 * s * t * (p[2][k] - p[1][k]) + t * t * (p[3][k] - p[2][k]))); };
const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];

/** Twice what a piece of a border adds to the area it goes round (the integral of x dy - y dx). */
function swept(c) {
  switch (c.t) {
    case 'line': return cross2(c.a, c.b);
    case 'circle': return 2 * Math.PI * c.r ** 2;
    case 'ellipse': return 2 * Math.PI * c.rx * c.ry;
    case 'arc': return c.r ** 2 * c.sweep + cross2(c.c, [c.b[0] - c.a[0], c.b[1] - c.a[1]]);
    case 'earc': return c.rx * c.ry * c.sweep + cross2(c.c, [c.b[0] - c.a[0], c.b[1] - c.a[1]]);
    default: return c.spans.reduce((sum, { p }) => sum + GAUSS.reduce((s, [t, w]) => s + w * cross2(bezier(p, t), bezierSpeed(p, t)), 0), 0);
  }
}

/** The area of a region of a sketch (regions.js) without its holes. */
export function regionArea(entities, loop) {
  const ring = curves => Math.abs(curves.reduce((s, c) => s + swept(c), 0)) / 2;
  return exactFaces(entities, [loop], true).reduce((sum, f) => sum + ring(f.outer) - f.holes.reduce((s, h) => s + ring(h), 0), 0);
}

/** The length of an entity of a sketch: a line, an arc, all sides of a rectangle, … */
export const entityLength = e => curvesOf(e).reduce((sum, c) => sum + curveLength(c), 0);
function curveLength(c) {
  if (c.t === 'line') return dist(c.a, c.b);
  if (c.t === 'circle' || c.t === 'arc') return c.r * (c.sweep ?? 2 * Math.PI);
  // ellipses and splines: no formula, but steps this small are right to more places than are shown
  const along = (from, to, speed) => { let sum = 0; const n = 64, h = (to - from) / n; for (let i = 0; i < n; i++) for (const [t, w] of GAUSS) sum += w * h * speed(from + (i + t) * h); return sum; };
  return c.t === 'ellipse' ? along(0, 2 * Math.PI, a => Math.hypot(c.rx * Math.sin(a), c.ry * Math.cos(a))) : c.spans.reduce((sum, { p }) => sum + along(0, 1, t => Math.hypot(...bezierSpeed(p, t))), 0);
}

// ---- triangles, lines and points -------------------------------------------------------------------------------------------

function boxInto(out, at, points) { for (let k = 0; k < 3; k++) { out[at + k] = Math.min(...points.map(p => p[k])); out[at + k + 3] = Math.max(...points.map(p => p[k])); } }
function boxes(shape) { const out = new Float64Array(shape.items.length * 6); shape.items.forEach((item, i) => boxInto(out, i * 6, item.map(j => shape.points[j]))); return out; }
const gap = (a, i, b) => { let s = 0; for (let k = 0; k < 3; k++) { const d = Math.max(0, a[i + k] - b[k + 3], b[k] - a[i + k + 3]); s += d * d; } return Math.sqrt(s); };

/** Two items (1 to 3 points each): every pair of places that may be the nearest goes to take(p, q). */
function apart(p, q, take) {
  if (p.length === 3) for (const x of q) take(onTriangle(x, p), x);
  if (q.length === 3) for (const x of p) take(x, onTriangle(x, q));
  const sides = s => (s.length === 3 ? [[0, 1], [1, 2], [2, 0]] : s.length === 2 ? [[0, 1]] : [[0, 0]]);
  for (const [i, j] of sides(p)) for (const [k, l] of sides(q)) { const [x, y] = onLines(p[i], p[j], q[k], q[l]); take(x, y); }
  // a side of one goes through the other
  if (q.length === 3 && p.length > 1) for (const [i, j] of sides(p)) { const x = through(p[i], p[j], q); if (x) take(x, x); }
  if (p.length === 3 && q.length > 1) for (const [i, j] of sides(q)) { const x = through(q[i], q[j], p); if (x) take(x, x); }
}

/** The place of a triangle that is nearest to a point. */
function onTriangle(p, [a, b, c]) {
  const ab = v3.sub(b, a), ac = v3.sub(c, a), ap = v3.sub(p, a), d1 = v3.dot(ab, ap), d2 = v3.dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = v3.sub(p, b), d3 = v3.dot(ab, bp), d4 = v3.dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return v3.add(a, v3.scale(ab, d1 / (d1 - d3)));
  const cp = v3.sub(p, c), d5 = v3.dot(ab, cp), d6 = v3.dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return v3.add(a, v3.scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return v3.add(b, v3.scale(v3.sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6)));
  const s = 1 / (va + vb + vc);
  return v3.add(a, v3.add(v3.scale(ab, vb * s), v3.scale(ac, vc * s)));
}

/** The nearest places of two lines a–b and c–d. */
function onLines(a, b, c, d) {
  const u = v3.sub(b, a), v = v3.sub(d, c), w = v3.sub(a, c), uu = v3.dot(u, u), vv = v3.dot(v, v), vw = v3.dot(v, w), one = x => Math.min(1, Math.max(0, x));
  let s = 0, t = 0;
  if (uu < 1e-18) t = vv < 1e-18 ? 0 : one(vw / vv);
  else {
    const uw = v3.dot(u, w);
    if (vv < 1e-18) s = one(-uw / uu);
    else {
      const uv = v3.dot(u, v), det = uu * vv - uv * uv;
      s = det > 1e-12 * uu * vv ? one((uv * vw - uw * vv) / det) : 0;
      t = (uv * s + vw) / vv;
      if (t < 0) { t = 0; s = one(-uw / uu); } else if (t > 1) { t = 1; s = one((uv - uw) / uu); }
    }
  }
  return [v3.add(a, v3.scale(u, s)), v3.add(c, v3.scale(v, t))];
}

/** Where a line goes through a triangle, or null. */
function through(p, q, [a, b, c]) {
  const n = v3.cross(v3.sub(b, a), v3.sub(c, a)), d = v3.sub(q, p), k = v3.dot(n, d);
  if (Math.abs(k) < 1e-15) return null;
  const s = v3.dot(n, v3.sub(a, p)) / k;
  if (s < 0 || s > 1) return null;
  const x = v3.add(p, v3.scale(d, s)), side = (u, w) => v3.dot(v3.cross(v3.sub(w, u), v3.sub(x, u)), n);
  return side(a, b) >= 0 && side(b, c) >= 0 && side(c, a) >= 0 ? x : null;
}
