/* What one looks at and with what, without a screen: named views and the trail behind them (views.js, viewing.js), the planes of a section (section.js), the groups of a toolbar (toolbar.js),
   the situations of the tools at the pointer (quickbar.js), the short tips (tips.js). Run: node --test tests/js/views.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Element, page } from './sketcher-dom.mjs';

const js = '../../src/MatShape/wwwroot/js/cad/';
const { cleanView, heightFor, nextName } = await import(js + 'views.js');
const { sameView, Trail, createViewing } = await import(js + 'viewing.js');
const { cleanPlanes } = await import(js + 'section.js');
const { grouped, GROUPS } = await import(js + 'toolbar.js');
const { situation } = await import(js + 'quickbar.js');
const { firstSentence } = await import(js + 'tips.js');

const camera = (more = {}) => ({ q: [0, 0, 0, 1], target: [0, 0, 0], height: 100, perspective: false, ...more });
const view = (more = {}) => ({ id: 'v1', name: 'Front', camera: camera(), ...more });

test('a stored view comes back as it was', () => {
  const v = view({ camera: camera({ aspect: 1.5 }), section: [{ plane: 'std:front', offset: 4, flip: true }], hidden: ['e1'], display: 'shaded', home: true });
  assert.deepEqual(cleanView(v), v);
});

test('odd values in a model do no harm: what cannot be shown is left out', () => {
  for (const bad of [null, 3, 'x', {}, view({ id: 7 }), view({ camera: null }), view({ camera: camera({ q: [0, 0, 0, 0] }) }), view({ camera: camera({ q: [0, 0, 1] }) }), view({ camera: camera({ target: [0, null, 0] }) }), view({ camera: camera({ height: 0 }) })]) assert.equal(cleanView(bad), null);
  const v = cleanView(view({ name: '  ', section: 'x', hidden: ['e1', 4, null], display: 'nonsense', home: 'yes', camera: camera({ aspect: -1, perspective: 1 }) }));
  assert.deepEqual(v, { id: 'v1', name: '–', camera: camera(), hidden: ['e1'] });
  assert.equal(cleanView(view({ name: 'x'.repeat(500) })).name.length, 120);
});

test('a view made on a wide screen shows the whole model on a narrow one', () => {
  const c = camera({ aspect: 2 }), square = [[-50, 0, 0], [50, 0, 0]], small = [[-5, 0, 0], [5, 0, 0]];
  assert.equal(heightFor(c, 2, square), 100);
  assert.equal(heightFor(c, 3, square), 100, 'wider: nothing changes');
  assert.equal(heightFor(c, 0.5, square), 210, 'as high as it takes to see all of it');
  assert.equal(heightFor(c, 0.5, small), 100, 'small enough already');
  assert.equal(heightFor(c, 0.5, [[-500, 0, 0], [500, 0, 0]]), 400, 'a view of a detail stays one: never more than was to be seen from left to right');
  assert.equal(heightFor(camera(), 0.5, square), 100, 'made before the shape of the screen was kept');
  // looking along X from the right, Y goes to the right
  const side = camera({ aspect: 2, q: [0.5, 0.5, 0.5, 0.5] });
  assert.ok(Math.abs(heightFor(side, 0.5, [[0, -50, 0], [0, 50, 0]]) - 210) < 1e-6);
  assert.equal(heightFor(side, 0.5, square), 100, 'what lies along the line of sight takes no room');
});

test('a new view gets the next free name', () => {
  assert.equal(nextName([], 'View {0}'), 'View 1');
  assert.equal(nextName([{ name: 'View 1' }, { name: 'View 3' }], 'View {0}'), 'View 2');
});

test('two views are the same for the eye', () => {
  assert.ok(sameView(camera(), camera({ q: [0, 0, 0, -1] })), 'q and -q are one turn');
  assert.ok(sameView(camera(), camera({ height: 100.01, target: [0.01, 0, 0] })));
  assert.ok(!sameView(camera(), camera({ perspective: true })));
  assert.ok(!sameView(camera(), camera({ height: 101 })));
  assert.ok(!sameView(camera(), camera({ target: [1, 0, 0] })));
  assert.ok(!sameView(camera(), camera({ q: [Math.sin(0.01), 0, 0, Math.cos(0.01)] })));
  assert.ok(!sameView(null, camera()));
});

test('back and forward through the views, like the pages of a browser', () => {
  const trail = new Trail(4), at = n => camera({ height: 10 * n });
  assert.equal(trail.back(), null);
  for (const n of [1, 2, 2, 3]) trail.put(at(n));
  assert.equal(trail.list.length, 3, 'the same view twice is one');
  assert.equal(trail.back().height, 20);
  assert.equal(trail.back().height, 10);
  assert.equal(trail.back(), null);
  assert.equal(trail.forward().height, 20);
  trail.put(at(5));
  assert.equal(trail.forward(), null, 'a new way: the old one ahead is gone');
  assert.equal(trail.back().height, 20);
  trail.forward();
  for (const n of [6, 7, 8]) trail.put(at(n));
  assert.deepEqual(trail.list.map(v => v.height), [50, 60, 70, 80], 'not endless');
});

test('the way back: from a view still turning, through views that were left quickly, over a drag', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  page();
  const at = height => ({ q: { toArray: () => [0, 0, 0, 1] }, target: { toArray: () => [0, 0, 0] }, height }), on = {}, came = [];
  const viewport = { perspective: false, view: { goal: at(100), run: null }, on: (name, f) => { on[name] = f; }, fit() {}, saveView: () => camera({ height: viewport.view.goal.height }), restoreView: v => { came.push(v.height); viewport.view.goal = at(v.height); } };
  const app = { state: { mode: 'idle', kind: 'part', studio: { id: 1 } }, viewport, root: { querySelector: () => new Element('div') } }, { history } = createViewing(app);
  on.parts();
  history.back();                       // the first view is known from here on
  viewport.view.goal = at(50); viewport.view.run = {};
  history.back();
  assert.deepEqual(came, [100]);
  history.forward();
  assert.deepEqual(came, [100, 50]);
  // left again before it stood long enough to be looked at: a view all the same
  came.length = 0;
  for (const height of [30, 40]) { viewport.view.run = null; on.render(); viewport.view.goal = at(height); viewport.view.run = {}; on.render(); }
  viewport.view.run = null; on.render();
  history.back(); history.back(); history.back();
  assert.deepEqual(came, [30, 50, 100]);
  history.forward(); history.forward(); history.forward();
  // the pictures of a drag are one step
  came.length = 0;
  for (const height of [41, 42, 43]) { viewport.view.goal = at(height); on.render(); }
  history.back();
  assert.deepEqual(came, [40]);
  // a drawing has no part in it
  came.length = 0;
  app.state.kind = 'drawing'; viewport.view.goal = at(7);
  history.back(); history.forward();
  assert.deepEqual(came, [30, 40]);
});

test('the planes of a section: known ones, three at most, with numbers', () => {
  const frame = { o: [0, 0, 5], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };
  assert.deepEqual(cleanPlanes([{ plane: 'std:top', offset: 'x', flip: 1 }, { plane: 'std:nowhere' }, null, { plane: 'face' }, { plane: 'plane:p1', offset: 2, flip: true }]), [{ plane: 'std:top', offset: 0, flip: false }, { plane: 'plane:p1', offset: 2, flip: true }]);
  assert.deepEqual(cleanPlanes([{ plane: 'face', frame, ref: { part: 'e1', face: 'e1:end' }, offset: 1 }, { plane: 'face', frame, ref: {} }]), [{ plane: 'face', frame, ref: { part: 'e1', face: 'e1:end' }, offset: 1, flip: false }, { plane: 'face', frame, offset: 0, flip: false }]);
  assert.equal(cleanPlanes(Array(5).fill({ plane: 'std:front' })).length, 3);
  assert.deepEqual(cleanPlanes('x'), []);
});

test('the tools of a page find their groups; one nobody knows goes with the one before it', () => {
  const groups = [['a'], '|', ['b', 'c'], '|', ['d'], '|', ['e']];
  assert.deepEqual(grouped(['a', 'b', 'c', 'd', 'e'], groups), [['a'], '|', ['b', 'c'], '|', ['d'], '|', ['e']]);
  assert.deepEqual(grouped(['a', 'c', 'b', 'new', 'e'], groups), [['a'], '|', ['b', 'c', 'new'], '|', ['e']], 'an empty group takes its line along');
  assert.deepEqual(grouped(['d'], groups), [['d']]);
  assert.deepEqual(grouped([], groups), []);
  for (const [bar, g] of Object.entries(GROUPS)) { const names = g.flatMap(x => (x === '|' ? [] : x)); assert.equal(new Set(names).size, names.length, bar); }
});

test('what is chosen decides which tools stand at the pointer', () => {
  const at = (hits, more = {}) => situation({ kind: 'studio', mode: 'idle', hits, ...more }), face = { kind: 'face', flat: true }, round = { kind: 'face', flat: false }, edge = { kind: 'edge' };
  assert.deepEqual([at([]), at([face]), at([round]), at([face, round]), at([edge]), at([edge, edge]), at([face, edge])], ['none', 'flat', 'round', 'faces', 'edge', 'edge', 'faces']);
  assert.deepEqual([at([{ kind: 'part' }]), at([{ kind: 'region' }]), at([{ kind: 'plane' }]), at([{ kind: 'vertex' }])], ['part', 'profile', 'plane', 'vertex']);
  // what the features Axis, Helix, Curve and Point made lies in the layer of the sketches, but is no profile
  const made = kind => ({ kind: kind === 'point' ? 'point' : 'curve', t: kind === 'axis' ? 'axis' : 'space', ref: { kind, id: 'a' } });
  assert.deepEqual([at([made('axis')]), at([made('curve')]), at([made('point')]), at([made('axis'), { kind: 'region' }]), at([{ kind: 'point', ref: { sketch: 's', entity: 'c' } }])], ['axis', 'space', 'vertex', 'profile', 'profile']);
  assert.deepEqual([at([], { mode: 'sketch' }), at([], { mode: 'sketch', picked: 2 }), at([], { kind: 'assembly' }), at([], { kind: 'assembly', picked: 1 }), at([], { kind: 'drawing' }), at([face], { mode: 'dialog' })], ['sketch', 'curves', 'assembly', 'instance', 'drawing', 'dialog']);
});

test('a tip says one short sentence', () => {
  assert.equal(firstSentence('Rounds edges. Choose them in the view.'), 'Rounds edges.');
  assert.equal(firstSentence('Takes 0.5 mm off. More.'), 'Takes 0.5 mm off.');
  assert.equal(firstSentence(''), '');
  assert.equal(firstSentence('Drills a hole at every point and every circle centre of a sketch: simple, with a counterbore or a countersink, through or to a depth.'), 'Drills a hole at every point and every circle centre of a sketch.');
});
