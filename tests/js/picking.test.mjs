/* What lies under the pointer and in a box (picking.js). Run: node --test tests/js/picking.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ballMesh, boxMesh, dice } from './view-shapes.mjs';

const { area, inOrder, inside, meshIndex, raySegment, regions } = await import('../../src/MatShape/wwwroot/js/cad/picking.js');

const near = (a, b, tolerance = 1e-5) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= tolerance), `${a} is not ${b}`);
const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
/** Four planes about a rectangle in x and y (one looks along z). */
const window4 = (x0, y0, x1, y1) => [[1, 0, 0, -x0], [-1, 0, 0, x1], [0, 1, 0, -y0], [0, -1, 0, y1]];

/** Every triangle against the ray, the slow way. */
function slow(mesh, o, d, from) {
  const p = mesh.positions;
  let best = Infinity;
  for (let i = 0; i < p.length; i += 9) {
    const e = [0, 1, 2].map(k => p[i + 3 + k] - p[i + k]), f = [0, 1, 2].map(k => p[i + 6 + k] - p[i + k]), h = [d[1] * f[2] - d[2] * f[1], d[2] * f[0] - d[0] * f[2], d[0] * f[1] - d[1] * f[0]], a = e[0] * h[0] + e[1] * h[1] + e[2] * h[2];
    if (Math.abs(a) < 1e-14) continue;
    const s = [0, 1, 2].map(k => o[k] - p[i + k]), u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / a, q = [s[1] * e[2] - s[2] * e[1], s[2] * e[0] - s[0] * e[2], s[0] * e[1] - s[1] * e[0]], v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / a, t = (f[0] * q[0] + f[1] * q[1] + f[2] * q[2]) / a;
    if (u >= 0 && v >= 0 && u + v <= 1 && t >= from && t < best) best = t;
  }
  return best;
}

test('a ray meets the nearest triangle, like the slow search over all of them', () => {
  const mesh = ballMesh(24, 10, [3, -2, 5]), index = meshIndex(mesh), next = dice(7);
  let met = 0;
  for (let i = 0; i < 400; i++) {
    const o = [next(), next(), next()].map(v => (v - 0.5) * 60), d = unit([3, -2, 5].map((v, k) => v + (next() - 0.5) * 26 - o[k])), hit = index.ray(o, d, { from: 0 }), want = slow(mesh, o, d, 0);
    if (want === Infinity) assert.equal(hit, null); else { met++; assert.ok(Math.abs(hit.t - want) < 1e-4, `${hit?.t} is not ${want}`); }
  }
  assert.ok(met > 150);
});

test('a ray along an axis, on a face and beside the box', () => {
  const index = meshIndex(boxMesh([0, 0, 0], [10, 20, 30]));
  assert.equal(index.ray([5, 5, 100], [0, 0, -1]).t, 70);
  assert.equal(index.mesh.faceIds[index.ray([5, 5, 100], [0, 0, -1]).triangle], 6);
  assert.equal(index.ray([15, 5, 100], [0, 0, -1]), null);
  assert.equal(index.ray([5, 5, 15], [0, 0, -1], { from: 0 }).t, 15);
  near(index.normal(index.ray([-50, 5, 5], [1, 0, 0]).triangle), [-1, 0, 0]);
});

test('what was cut away is stepped over, and every surface behind is told', () => {
  const index = meshIndex(boxMesh([0, 0, 0], [10, 10, 10]));
  // the upper half is cut away: the ray comes through the open cut and meets the floor
  const hit = index.ray([5, 5, 50], [0, 0, -1], { accept: t => 50 - t <= 5 });
  assert.equal(hit.t, 50);
  assert.equal(index.mesh.faceIds[hit.triangle], 5);
  const all = [];
  index.ray([5, 5, 50], [0, 0, -1], { every: (t, tri) => all.push([t, index.mesh.faceIds[tri]]) });
  assert.deepEqual([...new Set(all.map(String))].sort(), ['40,6', '50,5']);
});

test('edges are put together, corners are where they meet, faces know whether they are flat', () => {
  const index = meshIndex(boxMesh([0, 0, 0], [1, 2, 3]));
  assert.equal(index.edges.list.size, 12);
  assert.equal(index.corners.list.length, 8);
  assert.ok(index.corners.list.every(c => c.faces.length === 3));
  assert.deepEqual(index.flat(6), [0, 0, 1]);
  assert.equal(meshIndex(ballMesh(8)).flat(1), null);
  assert.equal(index.flat(99), null);
});

test('edges near a ray, with a reach that grows with the distance', () => {
  const index = meshIndex(boxMesh([0, 0, 0], [10, 10, 10])), found = r => { const s = new Set(); index.near([5, 0.4, 50], [0, 0, -1], r, i => s.add(i)); return s.size; };
  assert.equal(found(() => 0.5), 2);      // the front edge above and the one below it
  assert.equal(found(() => 0.3), 0);
  assert.equal(found(t => t * 0.009), 1); // 0.36 above, 0.45 below
  const c = raySegment([0, 0, 0], [0, 0, 1], [1, 0, 5], [1, 0, 9]);
  assert.equal(c.distance, 1);
  assert.ok(c.t >= 5 && c.t <= 9);
});

test('a box holds a part as a window (all of it) or crossing (a piece of it)', () => {
  const index = meshIndex(boxMesh([0, 0, 0], [10, 10, 10]));
  assert.equal(index.held(window4(-1, -1, 11, 11)), true);
  assert.equal(index.held(window4(-1, -1, 5, 11)), false);
  assert.equal(index.held(window4(-1, -1, 5, 11), [], true), true);
  assert.equal(index.held(window4(4, 4, 5, 5), [], true), true);       // in the middle of a face, no corner of a triangle inside
  assert.equal(index.held(window4(20, 0, 30, 10), [], true), false);
  // the section view keeps x <= 5: the rest does not count
  assert.equal(index.held(window4(-1, -1, 6, 11), [[-1, 0, 0, 5]]), true);
  assert.equal(index.held(window4(6, -1, 12, 11), [[-1, 0, 0, 5]], true), false);
});

test('a box holds faces and edges', () => {
  const index = meshIndex(boxMesh([0, 0, 0], [10, 10, 10])), keys = m => [...m].sort((a, b) => a - b);
  assert.deepEqual(keys(index.facesHeld(window4(-1, -1, 5, 11))), [1]);
  assert.deepEqual(keys(index.facesHeld(window4(-1, -1, 5, 11), [], true)), [1, 3, 4, 5, 6]);
  assert.equal(index.edgesHeld(window4(-1, -1, 5, 11)).length, 4);
  assert.equal(index.edgesHeld(window4(-1, -1, 5, 11), [], true).length, 8);
  const asked = [], seen = p => { asked.push(p); return true; };
  index.facesHeld(window4(-1, -1, 5, 11), [], true, { seen });
  index.edgesHeld(window4(-1, -1, 5, 11), [], true, { seen });
  assert.ok(asked.length && asked.every(p => inside(p, window4(-1, -1, 5, 11), 1e-9)));
});

test('a box finds the faces and edges that are seen only in part', () => {
  const all = window4(-99, -99, 99, 99);
  // one round face: from every side a half of it looks here, wherever its triangles stand in the list
  const ball = meshIndex(ballMesh(24, 10, [0, 0, 0]));
  for (let k = 0; k < 24; k++) { const d = unit([Math.cos(k), Math.sin(k), Math.sin(k * 7)]), facing = t => ball.normal(t).reduce((s, v, i) => s + v * d[i], 0) < 0; assert.equal(ball.facesHeld(all, [], false, { facing, seen: p => p.reduce((s, v, i) => s + v * d[i], 0) < 0 }).length, 1); }
  // two large triangles, two long edges: something stands before their middles
  const box = meshIndex(boxMesh([0, 0, 0], [60, 60, 1])), seen = p => Math.hypot(p[0] - 30, p[1] - 30) > 36 && p[2] === 1;
  assert.deepEqual(box.facesHeld(all, [], false, { seen }), [6]);
  assert.equal(box.edgesHeld(all, [], false, { seen }).length, 4);
  assert.deepEqual(box.facesHeld(all, [], false, { seen: () => false }), []);
});

test('the cut of a plane closes, also through corners and in a face', () => {
  const index = meshIndex(boxMesh([0, 0, 0], [10, 20, 30])), cut = z => index.cut({ o: [0, 0, z], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] });
  for (const z of [15, 0.001, 30]) { const l = cut(z); assert.equal(l.length, 1, 'z = ' + z); assert.equal(l[0].length, 4); assert.ok(Math.abs(Math.abs(area(l[0])) - 200) < 1e-3); }
  assert.equal(cut(31).length, 0);
  // a diagonal through four corners
  const s = Math.SQRT1_2, l = meshIndex(boxMesh([0, 0, 0], [10, 10, 10])).cut({ o: [0, 0, 0], x: [s, s, 0], y: [0, 0, 1], n: [s, -s, 0] });
  assert.equal(l.length, 1);
  assert.ok(Math.abs(Math.abs(area(l[0])) - 100 * Math.SQRT2) < 1e-3);
  const ball = meshIndex(ballMesh(40)).cut({ o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] });
  assert.equal(ball.length, 1);
  assert.ok(Math.abs(Math.abs(area(ball[0])) - Math.PI * 100) < 1);
});

test('outlines become areas with holes, and islands in the holes', () => {
  const square = r => [[-r, -r], [r, -r], [r, r], [-r, r]], list = regions([square(1), square(5), square(10), square(3).map(([x, y]) => [x + 40, y])]);
  assert.equal(list.length, 3);
  assert.equal(list.find(r => Math.abs(area(r.outer)) === 400).holes.length, 1);
  assert.equal(list.find(r => Math.abs(area(r.outer)) === 4).holes.length, 0);
});

test('the order: small things by how near they are, then areas, then what is hidden from front to back', () => {
  const h = (kind, px, depth, visible = true) => ({ kind, px, depth, visible, id: `${kind}${depth}` }), ids = (...list) => inOrder(list).map(x => x.id).join(' ');
  assert.equal(ids(h('face', 0, 1), h('edge', 3, 2), h('vertex', 6, 3)), 'vertex3 edge2 face1');
  assert.equal(ids(h('vertex', 7.9, 3), h('edge', 0, 2)), 'edge2 vertex3');
  assert.equal(ids(h('plane', 0, 0), h('face', 0, 9)), 'face9 plane0');
  assert.equal(ids(h('face', 0, 9, false), h('edge', 0, 5, false), h('face', 0, 1)), 'face1 edge5 face9');
  assert.equal(ids(h('cap', 0, 4), h('face', 0, 2)), 'face2 cap4');
});

test('half a million triangles are prepared and searched while nobody notices', () => {
  const mesh = ballMesh(354), index = meshIndex(mesh);
  assert.ok(mesh.triangles > 490000);
  const start = performance.now();
  index.warm();
  const made = performance.now() - start, next = dice(3), then = performance.now();
  for (let i = 0; i < 5000; i++) index.ray([(next() - 0.5) * 20, (next() - 0.5) * 20, 50], [0, 0, -1]);
  const each = (performance.now() - then) / 5000;
  // generous: the machine may be busy
  assert.ok(made < 1500, `${made} ms`);
  assert.ok(each < 0.5, `${each} ms`);
});
