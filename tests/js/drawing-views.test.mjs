/* The views of a drawing: every line once, circles as circles, hidden lines right for thin parts, points to snap to only where the part has corners, sections, borders of faces.
   Run: node --test tests/js/drawing-views.test.mjs */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { client, draw, sketch, feature, rect, circle, point, onFace } from './drawing-kit.mjs';

const CAD = '../../src/MatShape/wwwroot/js/cad/';
const { VIEWS, heldTo } = await import(CAD + 'drawing-setup.js');
const { faceDxf } = await import(CAD + 'drawing-page.js');
const { faceKey } = await import(CAD + 'model.js');

const box = (w, h, depth) => [sketch('s', 'top', [rect('r', [0, 0], [w, h])]), feature('e', 'extrude', { sketch: 's', depth: String(depth) })];
const disc = [sketch('s', 'top', [circle('c', [0, 0], 20)]), feature('e', 'extrude', { sketch: 's', depth: '8' })];
const shaft = [...disc, sketch('s2', 'top', [circle('c', [0, 0], 10)]), feature('e2', 'extrude', { sketch: 's2', depth: '25', op: 'add' })];
const bored = [...box(60, 40, 15), sketch('h', onFace(15), [point('a', [20, 20])]), feature('ho', 'hole', { sketch: 'h', kind: 'cbore', diameter: '6', cbDiameter: '11', cbDepth: '5', end: 'through' })];

async function views(features, keys, exact, more = {}) {
  const c = client(exact), r = await c.regenerate({ format: 2, features, parts: {} }, 'mm');
  const out = await c.views(r.parts, { views: keys.map(key => ({ key, view: VIEWS[key], hidden: true, tangent: true, ...more })) });
  return Object.fromEntries(out.views.map(v => [v.key, v]));
}
const round = (v, n = 1e3) => Math.round(v * n) / n;
const both = async run => { for (const exact of [true, false]) await run(exact, exact ? 'exact' : 'mesh'); };

test('DRA-10: discs, stepped shafts and counterbores have each circle once, as a circle', () => both(async (exact, name) => {
  for (const [what, features, radii] of [['disc', disc, [20]], ['shaft', shaft, [10, 20]], ['counterbore', bored, [3, 5.5]]]) {
    const { top } = await views(features, ['top'], exact), rounds = top.curves.filter(c => c.t !== 'line');
    assert.deepEqual(rounds.map(c => c.t), radii.map(() => 'arc'), `${name} ${what}`);
    assert.deepEqual(rounds.map(c => round(c.r, 1e2)).sort((a, b) => a - b), radii, `${name} ${what}`);
    assert.ok(rounds.every(c => c.a1 - c.a0 > Math.PI * 2 - 1e-6 && c.s === 'v'), `${name} ${what}: whole and visible`);
  }
}));

test('DRA-10: no line lies on another one', () => both(async (exact, name) => {
  const { top, front, left } = await views(bored, ['top', 'front', 'left'], exact);
  assert.equal(top.curves.filter(c => c.t === 'line').length, 4, name);
  for (const [key, v] of Object.entries({ front, left })) {
    const lines = v.curves.filter(c => c.t === 'line').map(c => [c.a, c.b]);
    for (const [i, [a, b]] of lines.entries()) for (const [p, q] of lines.slice(i + 1)) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], off = x => Math.abs((x[0] - a[0]) * u[1] - (x[1] - a[1]) * u[0]), along = x => (x[0] - a[0]) * u[0] + (x[1] - a[1]) * u[1];
      if (off(p) > 1e-3 || off(q) > 1e-3) continue;
      const over = Math.min(l, Math.max(along(p), along(q))) - Math.max(0, Math.min(along(p), along(q)));
      assert.ok(over < 1e-3, `${name} ${key}: ${JSON.stringify([a, b, p, q])}`);
    }
  }
}));

test('DRA-9: a pocket from below is hidden from above, however thin the sheet is', () => both(async (exact, name) => {
  for (const [w, h, t, deep] of [[1000, 600, 2, 1], [1000, 600, 3, 1], [500, 300, 1, 0.5], [2000, 1000, 5, 1]]) {
    const pocket = [...box(w, h, t), sketch('p', 'top', [rect('q', [w * 0.3, h * 0.3], [w * 0.5, h * 0.6])]), feature('x', 'extrude', { sketch: 'p', depth: String(deep), op: 'remove' })];
    const { top, bottom } = await views(pocket, ['top', 'bottom'], exact), count = (v, s) => v.curves.filter(c => c.s === s).length;
    assert.deepEqual([count(top, 'v'), count(top, 'h'), count(bottom, 'v'), count(bottom, 'h')], [4, 4, 8, 0], `${name} ${w} × ${h} × ${t}`);
  }
}));

test('DRA-5: points to snap to are corners, ends of edges and centres, nothing beside them', () => both(async (exact, name) => {
  const plate = [sketch('s', 'top', [rect('r', [0, 0], [100, 60]), circle('c', [20, 30], 5)]), feature('e', 'extrude', { sketch: 's', depth: '20' })];
  const { book } = await draw(plate, { views: { front: true } }, { exact }), points = book.views[0].points, real = [0, 15, 20, 25, 50, 100];
  for (const { p, type } of points) {
    assert.ok(real.some(x => Math.abs(p[0] - x) < 1e-3), `${name}: ${type} at ${p}`);
    assert.ok([0, 10, 20].some(y => Math.abs(p[1] - y) < 1e-3), `${name}: ${type} at ${p}`);
  }
  // clicked a little inside both corners of the hidden edge
  const [a, b] = [[15.3, 0.4], [15.3, 19.6]].map(q => book.views[0].snap(q, 1));
  assert.deepEqual([a.p, b.p].map(p => p.map(v => round(v))), [[15, 0], [15, 20]], name);
}));

test('a plate with 100 holes: every circle once, in a few seconds', async () => {
  const holes = Array.from({ length: 100 }, (_, i) => circle('c' + i, [10 + (i % 10) * 20, 10 + Math.floor(i / 10) * 20], 5)), t = performance.now();
  const { top, front } = await views([sketch('s', 'top', [rect('r', [0, 0], [200, 200]), ...holes]), feature('e', 'extrude', { sketch: 's', depth: '10' })], ['top', 'front', 'left', 'iso'], true);
  assert.equal(top.curves.length, 104);
  // one row of holes stands for all of them behind it
  assert.equal(front.curves.length, 4 + 20);
  assert.ok(performance.now() - t < 20000);
});

test('a section with steps is drawn in one plane; a half one ends at an axis', () => both(async (exact, name) => {
  const plate = [sketch('s', 'top', [rect('r', [0, 0], [100, 60]), circle('c', [20, 15], 5), circle('d', [70, 45], 8)]), feature('e', 'extrude', { sketch: 's', depth: '20' })];
  const cut = async pts => { const { book } = await draw(plate, { views: { top: true }, sections: [{ id: 'x', letter: 'A', host: 'top', pts }] }, { exact }); return book.views.find(v => v.key === 'x'); };
  const x = v => [...new Set(v.curves.filter(c => c.t === 'line' && Math.abs(c.a[0] - c.b[0]) < 1e-3).map(c => round(c.a[0], 1e2)))].sort((a, b) => a - b), area = v => v.areas.length;
  const steps = await cut([[0, 15], [45, 15], [45, 45], [100, 45]]);
  assert.deepEqual(x(steps), [0, 15, 25, 62, 78, 100], name);
  assert.equal(area(steps), 1);
  const half = await cut([[100, 45], [70, 45], [70, 0]]);
  assert.deepEqual(x(half), [0, 78, 100], `${name}: no edge where the cut ends`);
}));

test('a cut through the axis of a hole shows its wall in one piece, with the axis', () => both(async (exact, name) => {
  const { book } = await draw(bored, { views: { front: true }, sections: [{ id: 'x', letter: 'A', host: 'front', pts: [[20, 0], [20, 15]] }] }, { exact }), v = book.views.find(o => o.key === 'x');
  // the outline of the halves: none of the lines along the hole runs down its middle, and the axis is known
  const upright = v.curves.filter(c => c.t === 'line' && Math.abs(c.a[0] - c.b[0]) < 1e-3).map(c => round(Math.abs(c.a[0]), 1e2));
  assert.deepEqual([...new Set(upright)].sort((a, b) => a - b), [0, 14.5, 17, 23, 25.5, 40], name);
  assert.ok(v.axes.length > 0 && v.axes.every(a => Math.abs(Math.abs(a.a[0]) - 20) < 1e-3), name);
}));

test('the border of a flat face at 1:1 with true circles, for a laser cutter', () => both(async (exact, name) => {
  const L = (id, a, b) => ({ id, t: 'line', a, b }), outline = [L('l1', [0, 0], [100, 0]), L('l2', [100, 0], [100, 54]), { id: 'a', t: 'arc', c: [94, 54], r: 6, a0: 0, a1: Math.PI / 2 }, L('l3', [94, 60], [0, 60]), L('l4', [0, 60], [0, 0])];
  const plate = [sketch('s', 'top', [...outline, circle('c', [20, 30], 5), circle('d', [70, 30], 8)]), feature('e', 'extrude', { sketch: 's', depth: '4' })];
  const c = client(exact), r = await c.regenerate({ format: 2, features: plate, parts: {} }, 'mm'), part = r.parts[0];
  const face = part.mesh.faceIds.find(n => faceKey(r, n) === 'e:end'), { border } = await c.views([part], { border: { part: 0, face: exact ? 'e:end' : face, at: [50, 5, 4] } });
  const circles = border.filter(x => x.t === 'arc' && x.a1 - x.a0 > 6.28).map(x => round(x.r, 1e2)).sort((a, b) => a - b);
  assert.deepEqual(circles, [5, 8], name);
  assert.deepEqual(border.filter(x => x.t === 'arc' && x.a1 - x.a0 < 6.28).map(x => [round(x.r, 1e2), round(x.a1 - x.a0, 1e2)]), [[6, 1.57]], `${name}: the rounded corner`);
  const dxf = await faceDxf(c, part, face, [50, 5, 4]), count = type => dxf.split('\r\n').filter((l, i, all) => l === type && all[i - 1] === '0').length;
  assert.equal(count('CIRCLE'), 2, name);
  assert.equal(count('LINE') + count('ARC'), border.length - 2, name);
  // holes are cut before the outline
  assert.ok(dxf.lastIndexOf('CIRCLE') < dxf.indexOf('LINE'), name);
  assert.equal(await faceDxf(c, part, part.mesh.faceIds.find(n => faceKey(r, n) === 'e:c')), null, `${name}: a round face has no contour`);
}));

test('a stepped cut goes through its holes after they moved apart, with the steps halfway and the ends behind them', async () => {
  const at = { a: [12, 12], b: [60, 40], c: [108, 12] }, refs = [null, 'a', null, null, 'b', null, null, 'c', null], line = { pts: [[6, 12], [12, 12], [36, 12], [36, 40], [60, 40], [84, 40], [84, 12], [108, 12], [114, 12]], refs };
  assert.deepEqual(heldTo(line, r => at[r]).pts, line.pts, 'nothing moved');
  Object.assign(at, { b: [75, 45], c: [138, 12] });
  const now = heldTo(line, r => at[r]);
  assert.deepEqual(now.pts, [[6, 12], [12, 12], [43.5, 12], [43.5, 45], [75, 45], [106.5, 45], [106.5, 12], [138, 12], [144, 12]]);
  assert.equal(now.gone, false);
  // two that change places would fold the line back on itself: that is no cut any more
  at.b = [150, 45];
  assert.deepEqual([heldTo(line, r => at[r]).gone, heldTo(line, r => at[r]).pts], [true, line.pts]);
  // a straight one and a half one go along with their point
  assert.deepEqual(heldTo({ pts: [[60, 40], [120, 40]], refs: ['a', null] }, () => [75, 42]).pts, [[75, 42], [135, 42]]);
  assert.deepEqual(heldTo({ pts: [[260, 40], [60, 40], [60, 140]], refs: [null, 'a', null] }, () => [75, 42]).pts, [[275, 42], [75, 42], [75, 142]]);
  // the section itself: as much is cut as by hand
  const part = x => [sketch('s', 'top', [rect('r', [0, 0], [x + 12, 80]), circle('c', [x / 2, 40], 10), circle('d', [x, 12], 4)]), feature('e', 'extrude', { sketch: 's', depth: '30' })];
  const cut = pts => [{ id: 'b', letter: 'B', host: 'top', pts }], lines = async (x, sections) => (await draw(part(x), { views: { top: true }, sections })).book.views.find(v => v.key === 'b').areas[0].lines.length;
  const before = await draw(part(108), { views: { top: true } }), top = before.book.views[0], ref = q => top.snap(q, 0.5).ref();
  const held = [{ id: 'b', letter: 'B', host: 'top', pts: [[50, 40], [54, 40], [81, 40], [81, 12], [108, 12], [113, 12]], refs: [null, ref([54, 40]), null, null, ref([108, 12]), null] }];
  assert.equal(await lines(138, held), await lines(138, cut([[65, 40], [69, 40], [103.5, 40], [103.5, 12], [138, 12], [143, 12]])));
});

test('a straight cut through two holes is looked at squarely after one of them moved', () => both(async (exact, name) => {
  const part = y => [sketch('s', 'top', [rect('r', [0, 0], [100, 60]), circle('c', [20, 10], 5), circle('d', [80, y], 5)]), feature('e', 'extrude', { sketch: 's', depth: '10' })];
  const top = (await draw(part(10), { views: { top: true } }, { exact })).book.views[0], ref = q => top.snap(q, 0.5).ref(), refs = [ref([20, 10]), ref([80, 10])];
  const cut = async y => { const { book } = await draw(part(y), { views: { top: true }, sections: [{ id: 'b', letter: 'B', host: 'top', pts: [[20, 10], [80, 10]], refs }] }, { exact }); return book.views.find(v => v.key === 'b'); };
  // between the walls of the two holes: 60 - 10 at first; the holes are 75 apart when one is 45 higher
  const solid = v => { const xs = v.areas[0].lines.filter(([a, b]) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) > 5).map(([a]) => a[0]).sort((a, b) => a - b); return round(xs[3] - xs[2], 10); };
  assert.deepEqual([solid(await cut(10)), solid(await cut(55))], [50, 65], name);
}));
