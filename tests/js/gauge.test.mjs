// what the measuring tool works out by itself: the nearest and the farthest places of two shapes (gauge.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { entityLength, farthest, moved, nearest, regionArea, shapeOf, shapeOfLine, shapeOfPoint, squareOn, toPlane } from '../../src/MatShape/wwwroot/js/cad/gauge.js';
import { sketchLoops } from '../../src/MatShape/wwwroot/js/cad/regions.js';

/** A box as a mesh of the kernel: 12 triangles, 6 faces, 12 edges. */
function box([x0, y0, z0], [x1, y1, z1]) {
  const c = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], positions = [], faceIds = [], pos = [], faces = [], verts = [], edge = [];
  quads.forEach((q, f) => { for (const t of [[0, 1, 2], [0, 2, 3]]) { t.forEach(i => positions.push(...c[q[i]])); faceIds.push(f); } });
  const sides = [[0, 1, 0, 2], [1, 2, 0, 3], [2, 3, 0, 4], [3, 0, 0, 5], [4, 5, 1, 2], [5, 6, 1, 3], [6, 7, 1, 4], [7, 4, 1, 5], [0, 4, 2, 5], [1, 5, 2, 3], [2, 6, 3, 4], [3, 7, 4, 5]];
  sides.forEach(([a, b, f, g], i) => { pos.push(...c[a], ...c[b]); faces.push(f, g); verts.push(a, b); edge.push(i); });
  return { positions: Float32Array.from(positions), faceIds: Uint32Array.from(faceIds), edges: { count: sides.length, pos: Float32Array.from(pos), faces: Uint32Array.from(faces), verts: Uint32Array.from(verts), edge: Uint32Array.from(edge) } };
}
const near = (a, b, slack = 1e-6) => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);
const unit = box([0, 0, 0], [10, 10, 10]);

test('two boxes: the gap between them, and corner to corner', () => {
  const a = shapeOf(unit), b = shapeOf(box([13, 0, 0], [20, 10, 10])), r = nearest(a, b);
  near(r.d, 3);
  near(r.from[0], 10);
  near(r.to[0], 13);
  const f = farthest(a, b);
  near(f.d, Math.hypot(20, 10, 10));
  assert.equal(f.exact, true);
});

test('apart in every direction it is corner to corner, the same from both sides', () => {
  const a = shapeOf(unit), b = shapeOf(box([12, 13, 16], [20, 20, 20]));
  near(nearest(a, b).d, Math.hypot(2, 3, 6));
  const back = nearest(b, a);
  near(back.d, 7);
  assert.deepEqual(back.from, [12, 13, 16]);
  assert.deepEqual(back.to, [10, 10, 10]);
});

test('what touches or goes through each other has no distance', () => {
  near(nearest(shapeOf(unit), shapeOf(box([10, 0, 0], [20, 10, 10]))).d, 0);
  near(nearest(shapeOf(unit), shapeOfLine([[-5, 5, 5], [15, 5, 5]])).d, 0);
  near(nearest(shapeOfLine([[0, 0, 0], [10, 0, 0]]), shapeOfLine([[5, -5, 0], [5, 5, 0]])).d, 0);
});

test('a face, an edge, a point', () => {
  const top = shapeOf(unit, { face: 1 }), edge = shapeOf(unit, { segments: [0] });
  assert.equal(top.items.length, 2);
  assert.equal(edge.points.length, 2);
  near(nearest(top, edge).d, 10);
  near(nearest(shapeOfPoint([5, 5, 25]), top).d, 15);
  near(farthest(shapeOfPoint([0, 0, 0]), edge).d, 10);
  // lines that pass each other
  const r = nearest(shapeOfLine([[-10, 0, 0], [10, 0, 0]]), shapeOfLine([[0, -10, 4], [0, 10, 4]]));
  near(r.d, 4);
  assert.deepEqual(r.from.map(Math.round), [0, 0, 0]);
});

test('parallel lines, and lines that end before they pass', () => {
  near(nearest(shapeOfLine([[0, 0, 0], [10, 0, 0]]), shapeOfLine([[20, 3, 0], [12, 3, 0]])).d, Math.hypot(2, 3));
  near(nearest(shapeOfLine([[0, 0, 0], [10, 0, 0]]), shapeOfLine([[2, 3, 0], [8, 3, 0]])).d, 3);
});

test('a part that stands somewhere else (an instance of an assembly)', () => {
  const turned = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 30, 0, 0, 1];      // a quarter turn about Z, then 30 along X
  assert.deepEqual(moved(turned, [10, 0, 0]).map(Math.round), [30, 10, 0]);
  near(nearest(shapeOf(unit), shapeOf(unit, {}, turned)).d, 10);
});

test('against an endless plane', () => {
  const plane = { o: [0, 0, 20], n: [0, 0, 1] };
  const r = toPlane(shapeOf(unit), plane);
  near(r.d, 10);
  near(r.to[2], 20);
  near(toPlane(shapeOf(unit), { o: [0, 0, 5], n: [0, 0, 1] }).d, 0);
  near(toPlane(shapeOfPoint([1, 2, 3]), plane).d, 17);
});

test('the same answer as trying every pair of triangles', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, soup = (n, far) => { const points = [], items = []; for (let i = 0; i < n; i++) { const c = [rnd() * 40 + far, rnd() * 40, rnd() * 40]; items.push([0, 1, 2].map(() => points.push(c.map(x => x + rnd() * 6)) - 1)); } return { points, items, corners: new Set() }; };
  for (let k = 0; k < 4; k++) {
    const a = soup(60, 0), b = soup(90, 44), all = Math.min(...a.items.flatMap(i => b.items.map(j => nearest({ ...a, points: i.map(x => a.points[x]), items: [[0, 1, 2]] }, { ...b, points: j.map(x => b.points[x]), items: [[0, 1, 2]] }).d)));
    near(nearest(a, b).d, all, 1e-6);
    near(farthest(a, b).d, Math.max(...a.points.flatMap(p => b.points.map(q => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])))), 1e-9);
  }
});

test('regions of a sketch: the area of the real curves, not of the lines drawn for them', () => {
  const areas = (...entities) => sketchLoops(entities).map(l => regionArea(entities, l)).sort((a, b) => a - b), circle = (id, x, y, r) => ({ id, t: 'circle', c: [x, y], r });
  near(areas(circle('a', 30, -7, 10))[0], Math.PI * 100, 1e-9);
  near(areas({ id: 'e', t: 'ellipse', c: [5, 9], rx: 10, ry: 6, rot: 0.7 })[0], Math.PI * 60, 1e-9);
  // a slot far from the origin: 40 x 10 and two half circles, one of them drawn as an arc over 0°
  near(areas({ id: 'l', t: 'line', a: [100, 200], b: [140, 200] }, { id: 'm', t: 'line', a: [140, 210], b: [100, 210] }, { id: 'r', t: 'arc', c: [140, 205], r: 5, a0: -Math.PI / 2, a1: Math.PI / 2 }, { id: 's', t: 'arc', c: [100, 205], r: 5, a0: Math.PI / 2, a1: Math.PI * 1.5 })[0], 400 + Math.PI * 25, 1e-6);
  // a plate with a hole: the hole is a region of its own and no part of the plate
  const [hole, plate] = areas({ id: 'p', t: 'rect', a: [-20, -10], b: [20, 10] }, circle('h', 3, 2, 4));
  near(hole, Math.PI * 16, 1e-9);
  near(plate, 800 - Math.PI * 16, 1e-9);
  // two circles that overlap: the lens in the middle is what a formula says
  const d = 8, r = 6, lens = 2 * r * r * Math.acos(d / 2 / r) - d / 2 * Math.sqrt(4 * r * r - d * d), [a, b, c] = areas(circle('a', 0, 0, r), circle('b', d, 0, r));
  near(a, lens, 1e-6);
  near(b + c, 2 * (Math.PI * r * r - lens), 1e-6);
});

test('the length of a curve of a sketch', () => {
  near(entityLength({ id: 'c', t: 'circle', c: [0, 0], r: 5 }), Math.PI * 10, 1e-9);
  near(entityLength({ id: 'a', t: 'arc', c: [0, 0], r: 5, a0: Math.PI * 1.75, a1: Math.PI / 4 }), Math.PI * 2.5, 1e-9);
  near(entityLength({ id: 'r', t: 'rect', a: [0, 0], b: [3, 4] }), 14, 1e-9);
  // Ramanujan's second formula is right to more than 10 places for an ellipse like this one
  const x = 10, y = 7, h = ((x - y) / (x + y)) ** 2;
  near(entityLength({ id: 'e', t: 'ellipse', c: [1, 2], rx: x, ry: y, rot: 1 }), Math.PI * (x + y) * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h))), 1e-8);
  // points on a line: a spline as long as the line
  near(entityLength({ id: 's', t: 'spline', pts: [[0, 0], [3, 4], [6, 8], [12, 16]] }), 20, 1e-9);
});

test('square on: parallel faces, edges and points as if they had no ends', () => {
  const s = Math.SQRT1_2, plane = (o, dir = [0, 0, 1]) => ({ kind: 'plane', o, dir }), line = (o, dir) => ({ kind: 'line', o, dir }), point = o => ({ kind: 'point', o });
  near(squareOn(plane([50, 0, 14]), plane([-20, 7, 48], [0, 0, -1])).d, 34);
  near(squareOn(plane([0, 0, 0], [s, 0, s]), plane([10, 3, 0], [s, 0, s])).d, 10 * s);
  near(squareOn(line([0, 0, 0], [1, 0, 0]), line([99, 3, 4], [-1, 0, 0])).d, 5);
  const along = squareOn(plane([0, 0, 2]), line([5, 5, 9], [0, 1, 0]));
  near(along.d, 7);
  assert.deepEqual([along.from, along.to], [[5, 5, 9], [5, 5, 2]]);
  near(squareOn(point([3, 4, 12]), line([0, 0, -80], [0, 0, 1])).d, 5);
  near(squareOn(plane([0, 0, 1]), point([3, 4, 12])).d, 11);
  // not parallel, nothing with a direction, or two points: no such number
  assert.equal(squareOn(plane([0, 0, 0]), plane([0, 0, 5], [s, 0, s])), null);
  assert.equal(squareOn(line([0, 0, 0], [1, 0, 0]), line([0, 0, 5], [0, 1, 0])), null);
  assert.equal(squareOn(plane([0, 0, 0]), line([0, 0, 5], [s, 0, s])), null);
  assert.equal(squareOn(point([0, 0, 0]), point([1, 0, 0])), null);
  assert.equal(squareOn(plane([0, 0, 0]), { kind: 'cylinder', o: [0, 0, 0], dir: [0, 0, 1], r: 3 }), null);
});
