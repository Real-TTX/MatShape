/* The 3D view without a screen: camera, normals, cut faces, handles (view-*.js). Run: node --test tests/js/view.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ballMesh, boxMesh } from './view-shapes.mjs';

const js = '../../src/MatShape/wwwroot/js/cad/';
const { Camera, VIEWS, turnOf } = await import(js + 'view-camera.js');
const { aboutAxis, onAxis, onPlane, roundStep, snapped, toLine } = await import(js + 'view-drag.js');
const { boxOf, linesOf, smoothNormals } = await import(js + 'view-mesh.js');
const { capOf, frameInside } = await import(js + 'view-section.js');
const { curvePositions, pointsOf } = await import(js + 'view-sketch.js');

const near = (a, b, tolerance = 1e-6) => assert.ok(a.length === b.length && Array.from(a).every((v, i) => Math.abs(v - b[i]) <= tolerance), `${Array.from(a)} is not ${b}`);
function camera(perspective = false, view = 'iso') {
  const c = new Camera(() => {});
  Object.assign(c, { width: 1200, pixels: 800, perspective, height: 100 });
  c.go({ q: turnOf(...VIEWS[view]), target: [5, 6, 7] }, false);
  return c;
}
/** A point on a ray. */
const at = (r, t) => r.o.map((v, i) => v + r.d[i] * t);
const height = (p, f) => p[0] * f[0] + p[1] * f[1] + p[2] * f[2] + f[3];

test('the named views look where they say, z up', () => {
  near(camera(false, 'front').ray({ x: 0, y: 0 }).d, [0, 1, 0]);
  near(camera(false, 'top').ray({ x: 0, y: 0 }).d, [0, 0, -1]);
  near(camera(false, 'right').axis(0, 1, 0).toArray(), [0, 0, 1]);
  near(camera(false, 'top').axis(0, 1, 0).toArray(), [0, 1, 0]);
});

for (const perspective of [false, true]) {
  const name = perspective ? 'perspective' : 'parallel';

  test(`${name}: the plane through the target has the same size in both projections`, () => {
    const c = camera(perspective, 'front'), top = c.ray({ x: 0, y: 1 }), t = (6 - top.o[1]) / top.d[1];
    near(at(top, t), [5, 6, 57], 1e-4);
    assert.ok(Math.abs(c.perPixel(c.distance) - 0.125) < 1e-9 || !perspective);
  });

  test(`${name}: zooming keeps what is under the pointer, turning keeps the point it turns about`, () => {
    const c = camera(perspective), ndc = { x: 0.6, y: -0.4 }, p = c.onView(ndc);
    c.zoomAt(0.3, ndc);
    const s = p.clone().project(c.active);
    near([s.x, s.y], [0.6, -0.4], 1e-9);
    c.orbit(0.5, 0.2, p);
    const s2 = p.clone().project(c.active);
    near([s2.x, s2.y], [0.6, -0.4], 1e-9);
  });

  test(`${name}: points that were asked for fill the view`, () => {
    const c = camera(perspective), points = [[0, 0, 0], [40, 0, 0], [40, 30, 0], [0, 30, 60], [-20, 10, 5]];
    c.go(c.around(points), false);
    const s = points.map(p => c.target.clone().fromArray(p).project(c.active)), far = Math.max(...s.flatMap(p => [Math.abs(p.x), Math.abs(p.y)]));
    assert.ok(far < 1 && far > 0.55, String(far));
  });

  test(`${name}: a form over the view: the points go into what is left free of it`, () => {
    const c = camera(perspective), points = [[0, 0, 0], [40, 0, 0], [40, 30, 0], [0, 30, 20]];
    c.free = () => ({ x: 0.5, y: 0.8, w: 1, h: 0.4 });
    c.go(c.around(points), false);
    const s = points.map(p => c.target.clone().fromArray(p).project(c.active).y);
    assert.ok(Math.max(...s) < -0.2 && Math.min(...s) > -1 && Math.max(...s) - Math.min(...s) > 0.4, String(s));
  });

  test(`${name}: the volume of a rectangle holds exactly what is drawn in it`, () => {
    const c = camera(perspective), v = c.volume({ x: 0.5, y: 0.5 }, { x: -0.25, y: -0.5 });
    for (const [x, y, held] of [[0, 0, true], [0.49, 0.49, true], [0.51, 0, false], [-0.26, 0, false], [0, -0.51, false], [-0.24, -0.49, true]]) for (const t of [20, 180, 260]) assert.equal(v.every(f => height(at(c.ray({ x, y }), t), f) >= 0), held, `${x} ${y} ${t}`);
  });

  test(`${name}: a view is data and comes back`, () => {
    const c = camera(perspective), was = JSON.parse(JSON.stringify(c.save()));
    c.orbit(1, 0.3); c.pan(30, 40); c.zoomAt(2, { x: 0.1, y: 0.1 });
    c.go(was, false);
    assert.deepEqual(JSON.parse(JSON.stringify(c.save())), was);
  });
}

test('normals: smooth over a ball, sharp at the edges of a box', () => {
  const ball = ballMesh(40), n = smoothNormals(ball.positions);
  for (let i = 0; i < n.length; i += 999 * 3) near(n.slice(i, i + 3), Array.from(ball.positions.slice(i, i + 3)).map(v => v / 10), 0.03);
  const box = boxMesh([0, 0, 0], [5, 5, 5]), m = smoothNormals(box.positions);
  for (let i = 0; i < m.length; i += 3) assert.equal(Math.abs(m[i]) + Math.abs(m[i + 1]) + Math.abs(m[i + 2]), 1);
  assert.deepEqual(boxOf(box.positions), [0, 0, 0, 5, 5, 5]);
  assert.equal(boxOf(new Float32Array(0)), null);
});

test('lines: edges where a face only runs on are told apart, and an array is not copied for nothing', () => {
  const mesh = boxMesh([0, 0, 0], [5, 5, 5]);
  assert.equal(linesOf(mesh).sharp, mesh.edges.pos);
  mesh.edges.angle[4] = 0.01;
  const { sharp, smooth } = linesOf(mesh);
  assert.equal(sharp.length, 66);
  near(smooth, Array.from(mesh.edges.pos.slice(24, 30)));
});

test('the cut face of a part, also of one that stands somewhere else', () => {
  const mesh = boxMesh([0, 0, 0], [10, 10, 10]), frame = { o: [0, 25, 0], x: [1, 0, 0], y: [0, 0, 1], n: [0, -1, 0] };
  assert.equal(capOf(mesh, frame, null), null);
  // the part turned by 90° about z and moved to y = 20 … 30: its inverse
  const inverse = [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -20, 40, 0, 1], cap = capOf(mesh, frame, inverse);
  near(frameInside(frame, inverse).o, [5, 40, 0]);
  assert.equal(cap.regions.length, 1);
  for (let i = 0; i < cap.positions.length; i += 3) assert.ok(Math.abs(cap.positions[i + 1] - 25) < 1e-6 && cap.positions[i] >= 30 - 1e-5 && cap.positions[i] <= 40 + 1e-5);
  assert.equal(cap.outline.length, 24);
  assert.equal(cap.uv.length / 2, cap.positions.length / 3);
});

test('dragging: along an axis, in a plane, about an axis over more than a turn', () => {
  const ray = (o, d) => ({ o, d });
  assert.equal(onAxis(ray([7, -50, 3], [0, 1, 0]), [0, 0, 0], [1, 0, 0]), 7);
  assert.equal(onAxis(ray([7, -50, 3], [0, 1, 0]), [0, 0, 0], [0, 1, 0]), null);
  near(onPlane(ray([1, 2, 50], [0, 0, -1]), [0, 0, 4], [0, 0, 1]), [1, 2, 4]);
  assert.equal(onPlane(ray([1, 2, 50], [1, 0, 0]), [0, 0, 4], [0, 0, 1]), null);
  let a = 0;
  for (let i = 1; i <= 50; i++) a = aboutAxis(ray([Math.cos(i / 5) * 8, Math.sin(i / 5) * 8, 50], [0, 0, -1]), [0, 0, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0], a);
  assert.ok(Math.abs(a - 10) < 1e-9, String(a));
});

test('dragging: round steps and limits', () => {
  assert.deepEqual([0.03, 0.6, 1, 1.2, 3, 7, 40].map(roundStep), [0.05, 1, 1, 2, 5, 10, 50]);
  assert.equal(snapped(12.34, 0.1), 12.3);
  assert.equal(snapped(-3, 5, 0), 0);
  assert.equal(snapped(1.23456, 0), 1.23456);
  assert.equal(toLine([5, 3], [[0, 0], [10, 0], [10, 10]]), 3);
});

test('sketches: the points and curves that can be picked', () => {
  const frame = { o: [0, 0, 5], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };
  assert.deepEqual(pointsOf({ id: 'a', t: 'line', a: [0, 0], b: [3, 4] }), [['a', [0, 0]], ['b', [3, 4]]]);
  assert.deepEqual(pointsOf({ id: 's', t: 'spline', pts: [[0, 0], [1, 1], [2, 0]] }).map(p => p[0]), ['a', 'p1', 'b']);
  const c = curvePositions(frame, { id: 'c', t: 'circle', c: [10, 0], r: 2 });
  for (let i = 0; i < c.length; i += 3) assert.ok(Math.abs(Math.hypot(c[i] - 10, c[i + 1]) - 2) < 1e-5 && c[i + 2] === 5);
});
