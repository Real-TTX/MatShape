/* The sketch editor used by hand (sketcher-dom.mjs): what clicks, drags, keys and typed sizes make of a sketch. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { fire, nextFrame, sketcher } from './sketcher-dom.mjs';

const near = (a, b, tolerance = 1e-4) => assert.ok(Math.abs(a - b) < tolerance, `${a} is not ${b}`);
const nearP = (p, q, tolerance) => p.forEach((v, i) => near(v, q[i], tolerance));
const len = l => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
const line = (id, a, b, more) => ({ id, t: 'line', a, b, ...more });
const clean = h => { assert.deepEqual(h.sk.conflicts, []); return h; };

// ---- drawing ---------------------------------------------------------------------------------------------------------------------------------

const DRAWN = {
  line: [[[1, 1], [11, 4]], 'line', 4], midline: [[[1, 1], [11, 4]], 'line', 4], rect: [[[1, 1], [11, 6]], 'line line line line', 4], crect: [[[1, 1], [6, 4]], 'line line line line line~ point~', 4],
  rect3: [[[1, 1], [11, 4], [8, 12]], 'line line line line', 5], circle: [[[1, 1], [6, 4]], 'circle', 3], circle3: [[[1, 1], [6, 4], [2, 9]], 'circle', 3], ellipse: [[[1, 1], [11, 4], [2, 5]], 'ellipse', 5],
  arc: [[[1, 1], [11, 3], [5, 7]], 'arc', 5], carc: [[[1, 1], [8, 1.8], [3, 9]], 'arc', 5], polygon: [[[1, 1], [7, 3]], 'circle~ line line line line line line', 4], polygon2: [[[1, 1], [7, 3]], 'circle~ line line line line line line', 4],
  slot: [[[1, 1], [11, 4], [4, 6]], 'line arc line arc line~', 5], arcslot: [[[1, 1], [11, 1.7], [3, 12], [4, 15]], 'arc arc arc arc arc~', 6], point: [[[3, 4]], 'point', 2], spline: [[[1, 1], [5, 6], [9, 2], [9, 2]], 'spline', 6],
};
for (const [tool, [places, made, dof]] of Object.entries(DRAWN)) {
  test(`${tool}: drawn with clicks`, async () => {
    const h = await sketcher();
    h.tool(tool);
    places.forEach((p, i) => { h.click(p); if (i + 1 < places.length) { h.move([p[0] + 2.3, p[1] + 1.7]); assert.ok(h.vp.overlay.preview.length, 'something is shown on the way'); } });
    assert.equal(clean(h).sk.entities.map(e => e.t + (e.cons ? '~' : '')).join(' '), made);
    assert.equal(h.sk.analysis.dof, dof);
    assert.equal(h.changes, 1);
    h.sk.undo();
    assert.equal(h.sk.entities.length, 0);
    h.sk.redo();
    assert.equal(h.sk.entities.map(e => e.t).join(' '), made.replaceAll('~', ''));
  });
}

test('a line, then a tangent arc from its end, then a line that leaves the arc', async () => {
  const h = await sketcher([line('a', [0, 0], [20, 0])], []);
  h.tool('tarc');
  h.click([5, 20]);
  assert.equal(h.sk.tool.points.length, 0);
  assert.equal(h.said.at(-1), 'Sketch.Hint.tarcStart', 'it has to begin at the end of a curve');
  h.click([20, 0]);
  h.move([30, 5]);
  assert.equal(h.vp.overlay.preview.at(-1).t, 'arc');
  h.click([30, 10]);
  const [a] = h.of('arc');
  nearP(a.c, [20, 10]);
  assert.equal(clean(h).con('tangent').length, 1);
  h.tool('line');
  h.click([30, 10]);
  h.click([30.2, 25]);
  assert.equal(clean(h).con('vertical').length + h.con('tangent').length >= 2, true);
});

test('pressing, dragging and letting go draws too, and a line drawn so is no chain', async () => {
  const h = await sketcher();
  h.tool('rect');
  h.drag([1, 1], [11, 6]);
  assert.equal(h.of('line').length, 4);
  h.tool('line');
  h.drag([20, 1], [30, 5]);
  assert.equal(h.of('line').length, 5);
  h.click([-20, -20]);
  assert.equal(h.of('line').length, 5);
});

test('a chain of lines snaps, joins, is level and square, and closes on its start', async () => {
  const h = await sketcher();
  h.tool('line');
  h.click([5, 5]);
  h.click([25, 5.2]);          // nearly level
  h.click([25.3, 20]);         // nearly upright
  h.click([5.3, 5.4]);         // near the start
  assert.equal(h.of('line').length, 3);
  assert.deepEqual([h.con('horizontal').length, h.con('vertical').length, h.con('coincident').length], [1, 1, 3]);
  near(h.of('line')[0].b[1], 5);
  assert.equal(h.sk.tool.points.length, 0, 'the chain has ended');
  const [region] = h.vp.overlay.loops;
  assert.ok(region, 'a closed region is filled');
});

test('the last line of an outline is level or upright too when it ends on the start', async () => {
  const h = await sketcher();
  h.tool('line');
  for (const p of [[0, 0], [30, 0], [30, 10], [10, 10], [10, 25], [0, 25], [0, 0]]) h.click(p);
  assert.deepEqual([h.con('horizontal').length, h.con('vertical').length], [3, 3]);
  assert.equal(h.sk.analysis.dof, 4);
  h.tool('select');
  h.tool('line');
  h.click([10, 25]);
  h.click([30, 10]);           // from corner to corner: neither
  assert.deepEqual([h.con('horizontal').length, h.con('vertical').length], [3, 3]);
});

test('a chain goes on through the centre of an arc: a slice in one go', async () => {
  const h = await sketcher([{ id: 'a', t: 'arc', c: [0, 0], r: 10, a0: 0, a1: Math.PI / 2 }], []);
  h.tool('line');
  h.click([10, 0]);
  h.click([0, 0]);
  h.click([0, 10]);
  assert.equal(clean(h).of('line').length, 2);
  assert.equal(h.sk.tool.points.length, 0);
  assert.equal(h.vp.overlay.loops.length, 1);
});

test('sizes typed while a shape is drawn become its dimensions', async () => {
  const h = await sketcher();
  h.tool('line');
  h.click([0, 0]);
  h.move([10, 3]);
  assert.equal(document.activeElement.tagName, 'BODY');
  h.type('25', 'Tab');
  assert.equal(document.activeElement.getAttribute('data-size'), 'angle');
  h.type('30');
  const [l] = h.of('line');
  near(len(l), 25);
  near(l.b[0], 25 * Math.cos(Math.PI / 6));
  assert.deepEqual([h.con('length')[0].value, h.con('angle')[0].value], ['25', '30']);
  assert.equal(clean(h).sk.stateOf(h.con('angle')[0].id), 'ok');
  // the next one goes on from there: its angle is the one between the two lines
  h.move([40, 20]);
  h.type('10', 'Tab');
  h.type('90');
  const [a, b] = h.of('line').filter(x => !x.cons);
  near(len(b), 10);
  near((a.b[0] - a.a[0]) * (b.b[0] - b.a[0]) + (a.b[1] - a.a[1]) * (b.b[1] - b.a[1]), 0);
  assert.equal(clean(h).con('angle').length, 2);
});

test('width and height of a rectangle, diameter of a circle, width of a slot can be typed', async () => {
  const h = await sketcher();
  h.tool('rect');
  h.click([0, 0]);
  h.move([5, -4]);
  h.type('40', 'Tab');
  h.type('20');
  const xs = h.of('line').flatMap(l => [l.a[0], l.b[0]]), ys = h.of('line').flatMap(l => [l.a[1], l.b[1]]);
  nearP([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], [0, 40, -20, 0]);
  assert.equal(clean(h).sk.analysis.dof, 0, 'on the origin with both sizes: fully defined');
  h.tool('circle');
  h.click([20, -10]);
  h.move([24, -10]);
  h.type('12');
  near(h.of('circle')[0].r, 6);
  h.tool('slot');
  h.click([0, 20]);
  h.move([3, 20]);
  h.type('30');
  h.move([4, 23]);
  h.type('8');
  h.of('arc').forEach(a => near(a.r, 4));
  assert.equal(clean(h).con('distance').at(-1).value, '8');
});

test('an angle of 0 degrees is a level line, and a level row of copies', async () => {
  const h = await sketcher();
  h.tool('line');
  h.click([1, 1]);
  h.move([20, 6]);
  h.type('30', 'Tab');
  h.type('0');
  assert.deepEqual(h.of('line').map(l => [l.a, l.b.map(v => Math.round(v * 1e6) / 1e6)]), [[[1, 1], [31, 1]]]);
  assert.equal(clean(h).con('horizontal').length, 1);
  h.key('Escape');
  h.tool('select');
  h.click([15, 1]);
  h.tool('lpattern');
  h.click([1, 1]);
  h.move([4, 12]);
  h.type('10', 'Tab');
  h.type('0');
  assert.deepEqual([...new Set(h.of('line').map(l => Math.round(l.a[1] * 1e6) / 1e6))], [1]);
  assert.ok(h.of('line').length > 2);
  clean(h);
});

test('Enter with one size typed keeps the direction of the pointer; a wrong text is marked and sets nothing', async () => {
  const h = await sketcher();
  h.tool('line');
  h.click([0, 0]);
  h.move([10, 10.0]);
  h.type('1x');
  assert.equal(h.of('line').length, 0);
  assert.equal(document.activeElement.getAttribute('aria-invalid'), 'true');
  h.type('10');
  nearP(h.of('line')[0].b, [7.0711, 7.0711], 1e-3);
});

test('Esc gives up the typed sizes, then the shape, then the tool', async () => {
  const h = await sketcher();
  h.tool('rect');
  h.click([0, 0]);
  h.move([5, 4]);
  h.type('40', null);
  h.key('Escape');
  assert.equal(h.sk.fields.typed.size, 0);
  assert.equal(h.sk.tool.points.length, 1);
  h.sk.escape();
  assert.equal(h.sk.tool.points.length, 0);
  assert.equal(h.sk.tool.name, 'rect');
  h.sk.escape();
  assert.equal(h.sk.tool.name, 'select');
});

test('in a document in inches sizes are read and written in inches', async () => {
  const h = await sketcher([], [], { units: 'in' });
  h.tool('circle');
  h.click([0, 0]);
  h.move([10, 0]);
  h.type('2');
  near(h.of('circle')[0].r, 25.4);
  h.tool('offset');
  h.click([25.4, 0]);
  h.move([25.4 + 12.7, 0]);
  h.key('Enter');
  near(h.of('circle')[1].r, 38.1);
  assert.equal(h.con('offset')[0].value, '0.5');
});

test('Shift: nothing snaps', async () => {
  const h = await sketcher([line('a', [0, 0], [10, 0])]);
  h.tool('line');
  h.click([10.3, 0.4], { shift: true });
  h.click([20, 9], { shift: true });
  nearP(h.of('line')[1].a, [10.3, 0.4]);
});

test('a line that ends on a circle where it touches it is tangent', async () => {
  const h = await sketcher([{ id: 'c', t: 'circle', c: [0, 0], r: 10 }], []);
  h.tool('line');
  h.click([-10, 20]);
  const a = Math.atan2(20, -10) - Math.acos(10 / Math.hypot(10, 20));
  h.click([10 * Math.cos(a) + 0.4, 10 * Math.sin(a) + 0.3]);
  assert.equal(h.con('tangent').length, 1);
  assert.equal(clean(h).con('onCurve').length, 1);
});

test('drawing moves the pointer once per picture, however many events come', async () => {
  const h = await sketcher();
  h.tool('line');
  h.click([0, 0]);
  let n = 0;
  const set = h.vp.setSketchOverlay;
  h.vp.setSketchOverlay = function (o) { n++; set.call(this, o); };
  for (let i = 0; i < 50; i++) h.vp.emit('hover', { clientX: i, clientY: 0, ndc: { x: i, y: 0 } });
  nextFrame();
  assert.equal(n, 1);
});

test('a finger: the point that was tapped is shown until the next one, then the shape is there', async () => {
  const h = await sketcher();
  h.tool('rect');
  h.click([2, 2], { touch: true });
  assert.deepEqual(h.vp.overlay.preview.map(e => [e.t, ...e.p]), [['point', 2, 2]]);
  h.click([12, 9], { touch: true });
  assert.equal(h.of('line').length, 4);
});

test('labels: nothing is computed while only the pointer moves, and no symbol covers another label', async () => {
  const lines = [line('a', [0, 0], [20, 0]), line('b', [0, 0], [0, 12])], cons = [{ id: 'l', type: 'length', refs: [{ e: 'a' }], value: '20', off: [0, 0] }, { id: 'h', type: 'horizontal', refs: [{ e: 'a' }] }, { id: 'e', type: 'fix', refs: [{ e: 'a', k: 'a' }] }, { id: 'p', type: 'perpendicular', refs: [{ e: 'a' }, { e: 'b' }] }];
  const h = await sketcher(lines, cons), { labels } = h.sk;
  h.tool('line');
  h.click([30, 30]);
  h.move([32, 33]);
  let n = 0;
  const entry = labels.entry;
  labels.entry = function (...a) { n++; return entry.apply(this, a); };
  for (let i = 0; i < 20; i++) h.move([33 + i, 40 + i]);
  assert.equal(n, 0);
  const at = labels.node.querySelectorAll('button').map(b => /translate\((-?\d+)px, (-?\d+)px\)/.exec(b.style.transform).slice(1).map(Number)), wide = labels.node.querySelectorAll('button').map(b => (b.classList.contains('ms-dim') ? 14 : 8));
  assert.equal(at.length, 4);
  for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) assert.ok(Math.abs(at[i][0] - at[j][0]) >= wide[i] + wide[j] - 1 || Math.abs(at[i][1] - at[j][1]) >= 15, `${at[i]} covers ${at[j]}`);
});

test('symbols on curves that are small in the view stay away until one looks at them', async () => {
  const h = await sketcher([line('a', [0, 0], [20, 0]), line('b', [0, 10], [3, 10])], [{ id: 'x', type: 'horizontal', refs: [{ e: 'a' }] }, { id: 'y', type: 'horizontal', refs: [{ e: 'b' }] }]);
  const shown = () => h.sk.labels.node.querySelectorAll('.ms-glyph').map(b => b.getAttribute('data-id')).sort().join();
  h.move([10, 30]);
  assert.equal(shown(), 'x');
  h.move([1.5, 10]);
  assert.equal(shown(), 'x,y');
});

// ---- selecting and dragging -------------------------------------------------------------------------------------------------------------------------

test('a click adds, a second takes out, an empty one clears; boxes take what is inside or what they touch', async () => {
  const h = await sketcher([line('a', [0, 5], [10, 5]), line('b', [0, 10], [30, 10])], []);
  h.click([5, 5]);
  h.click([15, 10]);
  assert.deepEqual([...h.sk.selection], ['e:a', 'e:b']);
  h.click([5, 5]);
  assert.deepEqual([...h.sk.selection], ['e:b']);
  h.click([5, 30]);
  assert.equal(h.sk.selection.size, 0);
  h.drag([-2, 3], [12, 12]);
  assert.deepEqual([...h.sk.selection], ['e:a']);
  h.click([5, 30]);
  h.drag([12, 12], [-2, 3]);
  assert.deepEqual([...h.sk.selection], ['e:a', 'e:b']);
});

test('dragging: a line, a circle by its edge, a spline, several things; one step to undo', async () => {
  const h = await sketcher([line('a', [0, 5], [10, 5]), { id: 'c', t: 'circle', c: [30, 0], r: 5 }, { id: 's', t: 'spline', pts: [[0, -5], [5, -10], [10, -5]] }], []);
  h.drag([5, 5], [6, 8]);
  nearP([...h.sk.entityOf('a').a, ...h.sk.entityOf('a').b], [1, 8, 11, 8]);
  h.drag([35, 0], [38, 0]);
  near(h.sk.entityOf('c').r, 8);
  h.drag([5, -10], [5, -14]);
  nearP(h.sk.entityOf('s').pts[1], [5, -14]);
  const p = h.sk.entityOf('s').pts;
  assert.equal(p.length, 3);
  assert.equal(h.sk.history.length, 3);
  h.sk.undo(); h.sk.undo(); h.sk.undo();
  nearP([...h.sk.entityOf('a').a, h.sk.entityOf('c').r], [0, 5, 5]);
  assert.deepEqual([h.sk.canUndo, h.sk.canRedo], [false, true]);
  h.click([5, 5]);
  h.click([30, 5]);
  h.drag([5, 5], [6, 6]);
  nearP([...h.sk.entityOf('a').a, ...h.sk.entityOf('c').c], [1, 6, 31, 1]);
});

test('a spline is dragged by its curve as a whole', async () => {
  const h = await sketcher([{ id: 's', t: 'spline', pts: [[0, 0], [10, 10], [20, 0]] }], []);
  const { splinePoints } = await import('../../src/MatShape/wwwroot/js/cad/geom.js'), [x, y] = splinePoints(h.sk.entities[0].pts)[5];
  h.drag([x, y], [x + 3, y + 4]);
  h.sk.entityOf('s').pts.forEach((p, i) => nearP(p, [[3, 4], [13, 14], [23, 4]][i]));
});

test('a second finger puts back what was dragged', async () => {
  const h = await sketcher([line('a', [0, 5], [10, 5])], []);
  h.vp.emit('down', { clientX: 550, clientY: 350, ndc: { x: 550, y: 350 } });
  h.vp.emit('drag', { clientX: 580, clientY: 300, ndc: { x: 580, y: 300 } });
  nextFrame();
  assert.notEqual(h.sk.entityOf('a').a[1], 5);
  h.vp.emit('cancel', {});
  near(h.sk.entityOf('a').a[1], 5);
  assert.equal(h.sk.history.length, 0);
});

// ---- constraints ---------------------------------------------------------------------------------------------------------------------------------------------

test('a constraint is set for the whole selection, the first is the measure', async () => {
  const lines = [0, 1, 2, 3].map(i => line('l' + i, [0, i * 10], [20 + i * 3, i * 10 + 4 + i])), h = await sketcher(lines, []);
  for (const l of lines) h.sk.selection.add('e:' + l.id);
  h.sk.constrain('parallel');
  assert.equal(h.con('parallel').length, 3);
  const slope = l => Math.atan2(l.b[1] - l.a[1], l.b[0] - l.a[0]);
  h.of('line').forEach(l => near(slope(l), slope(h.of('line')[0])));
  for (const l of lines) h.sk.selection.add('e:' + l.id);
  h.sk.constrain('equal');
  h.of('line').forEach(l => near(len(l), len(h.of('line')[0])));
  for (const l of lines) h.sk.selection.add('e:' + l.id);
  h.sk.constrain('horizontal');
  assert.equal(h.con('horizontal').length, 4);
  assert.equal(h.sk.history.length, 3);
  // once more: nothing is added twice
  for (const l of lines) h.sk.selection.add('e:' + l.id);
  h.sk.constrain('equal');
  assert.equal(h.con('equal').length, 3);
});

test('Fix holds a spline and an ellipse as they are', async () => {
  const pts = [[0, 0], [10, 10], [20, 0], [30, 5]], h = await sketcher([{ id: 's', t: 'spline', pts }, { id: 'e', t: 'ellipse', c: [0, 30], rx: 10, ry: 4, rot: 0.3 }], []);
  h.sk.selection = new Set(['e:s', 'e:e']);
  h.sk.constrain('fix');
  assert.deepEqual(h.sk.entityOf('s').pts, pts);
  assert.deepEqual([h.sk.entityOf('e').rx, h.sk.entityOf('e').ry, h.sk.entityOf('e').rot], [10, 4, 0.3]);
  assert.equal(clean(h).sk.analysis.dof, 0);
  assert.equal(h.sk.analysis.entity.get('s'), 'defined');
});

test('a constraint that does not fit is not set', async () => {
  const h = await sketcher([{ id: 's', t: 'spline', pts: [[0, 0], [10, 10], [20, 0]] }, { id: 'c', t: 'circle', c: [50, 0], r: 5 }], []);
  h.tool('constraint:parallel');
  h.click([10, 10]);
  h.click([55, 0]);
  assert.equal(h.sk.cons.length, 0);
  assert.match(h.said.at(-1), /NoFit/);
});

test('conflicts are explained, and one click ends them', async () => {
  const h = await sketcher([line('a', [0, 0], [10, 0])], [{ id: 'k1', type: 'length', refs: [{ e: 'a' }], value: '10' }]);
  h.sk.change(() => { h.sk.cons = [...h.sk.cons, { id: 'k2', type: 'hdistance', refs: [{ e: 'a', k: 'a' }, { e: 'a', k: 'b' }], value: '25' }]; });
  assert.equal(h.sk.conflicts.length, 1);
  assert.equal(h.summary.textContent, 'Sketch.State.Conflict');
  const ways = h.panel.querySelectorAll('.ms-conflict__ways button');
  assert.ok(ways.length >= 2);
  ways[0].click();
  assert.deepEqual(h.sk.conflicts, []);
  assert.equal(h.sk.cons.filter(c => c.driven).length, 1);
  near(len(h.of('line')[0]), 10);
});

test('a sketch with a constraint of a kind that does not exist can be opened and worked on', async () => {
  const h = await sketcher([line('a', [0, 0], [10, 0])], [{ id: 'k1', type: 'collinear', refs: [{ e: 'a' }] }, { id: 'k2', type: 'length', refs: [{ e: 'a' }], value: '10' }, { id: 'k3', type: 'length' }]);
  assert.deepEqual(h.sk.cons.map(c => c.id), ['k2', 'k3']);
  assert.deepEqual(h.sk.conflicts, ['k3']);
  h.sk.openConstraint('k2');
  h.type('25');
  near(len(h.of('line')[0]), 25);
});

test('of many constraints of a selection the ones that matter are listed, the rest is folded up', async () => {
  const h = await sketcher();
  h.tool('polygon');
  h.click([0, 0]);
  h.move([9, 2]);
  h.type('20');
  h.tool('select');
  h.sk.selectAll();
  h.sk.renderPanel();
  const [list] = h.panel.querySelectorAll('ul'), rows = list.querySelectorAll('li');
  assert.ok(rows.length < 8 && h.sk.cons.length > 12);
  assert.match(rows[0].textContent, /diameter/i);
  const rest = h.panel.querySelector('details');
  rest.setAttribute('open', '');
  fire(rest, 'toggle');
  assert.equal(rest.querySelectorAll('li').length, h.sk.cons.length - rows.length);
});

test('pointing at a row lights up its things, pointing at a thing marks its rows', async () => {
  const h = await sketcher([line('a', [0, 5], [10, 5]), line('b', [0, 10], [30, 10])], [{ id: 'k', type: 'parallel', refs: [{ e: 'a' }, { e: 'b' }] }, { id: 'h', type: 'horizontal', refs: [{ e: 'a' }] }]);
  const list = h.panel.querySelector('details');
  list.setAttribute('open', '');
  fire(list, 'toggle');
  const rows = h.panel.querySelectorAll('li');
  assert.equal(rows.length, 2);
  fire(rows[0], 'pointerenter');
  assert.deepEqual([...h.vp.overlay.selected], ['e:a', 'e:b']);
  fire(rows[0], 'pointerleave');
  assert.equal(h.vp.overlay.selected.size, 0);
  h.move([15, 10]);
  assert.deepEqual(rows.map(r => r.classList.contains('is-linked')), [true, false]);
});

// ---- dimensions -------------------------------------------------------------------------------------------------------------------------------------------------

test('the arrow of a radius points at the arc', async () => {
  const { dimensionShape } = await import('../../src/MatShape/wwwroot/js/cad/sketch-measure.js');
  for (const at of [0, 90, 180, 270]) {
    const a = { id: 'a', t: 'arc', c: [5, 5], r: 6, a0: at * Math.PI / 180, a1: (at + 90) * Math.PI / 180 }, { segs: [[, tip]] } = dimensionShape([a], { type: 'radius', refs: [{ e: 'a' }], value: '6' }, 0.1);
    near((Math.atan2(tip[1] - 5, tip[0] - 5) * 180 / Math.PI + 360) % 360, at + 45);
  }
});

test('dimension of a line: placed with the pointer, then the value is typed', async () => {
  const h = await sketcher([line('a', [0, 0], [20, 10])], []);
  h.tool('dimension');
  h.click([10, 5]);
  h.click([10, 30]);                     // above it, beside its span: across
  assert.equal(h.sk.cons[0].type, 'hdistance');
  h.sk.editor.querySelector('input').value = '40';
  h.sk.applyEditor();
  near(Math.abs(h.of('line')[0].b[0] - h.of('line')[0].a[0]), 40);
  assert.equal(h.sk.editor, null);
});

test('two selected things and D: the dimension follows the pointer at once', async () => {
  const h = await sketcher([line('a', [0, 0], [20, 0]), line('b', [0, 10], [20, 10])], []);
  h.sk.selection = new Set(['e:a', 'e:b']);
  h.tool('dimension');
  h.move([30, 5]);
  assert.ok(h.vp.overlay.annotations.some(a => a.state === 'preview'));
  h.click([30, 5]);
  assert.equal(h.sk.cons[0].type, 'distance');
  assert.equal(h.sk.cons[0].value, '10');
});

test('a dimension that says what is known already becomes driven', async () => {
  const h = await sketcher([line('a', [0, 0], [20, 0])], [{ id: 'k', type: 'length', refs: [{ e: 'a' }], value: '20' }, { id: 'h', type: 'horizontal', refs: [{ e: 'a' }] }]);
  h.sk.selection = new Set(['p:a.a', 'p:a.b']);
  h.tool('dimension');
  h.click([10, 10]);
  const dim = h.sk.cons.at(-1);
  assert.equal(dim.type, 'hdistance');
  assert.equal(dim.driven, true);
  assert.deepEqual(h.sk.conflicts, []);
});

test('a negative distance puts the second thing on the other side', async () => {
  const cases = [
    [[line('a', [0, 0], [20, 0]), line('b', [0, 10], [20, 10])], { type: 'distance', refs: [{ e: 'a' }, { e: 'b' }] }, h => h.sk.entityOf('b').a[1], [line('a', [0, 0], [20, 0])]],
    [[line('a', [0, 0], [20, 0]), { id: 'p', t: 'point', p: [5, 10] }], { type: 'distance', refs: [{ e: 'p', k: 'p' }, { e: 'a' }] }, h => h.sk.entityOf('p').p[1]],
    [[line('a', [0, 0], [20, 0]), { id: 'p', t: 'point', p: [20, 10] }], { type: 'vdistance', refs: [{ e: 'a', k: 'b' }, { e: 'p', k: 'p' }] }, h => h.sk.entityOf('p').p[1]],
    [[line('a', [0, 0], [20, 0]), { id: 'p', t: 'point', p: [20, 10] }], { type: 'distance', refs: [{ e: 'a', k: 'b' }, { e: 'p', k: 'p' }] }, h => h.sk.entityOf('p').p[1]],
  ];
  for (const [entities, dim, height] of cases) {
    const h = await sketcher(entities, [{ id: 'f', type: 'fix', refs: [{ e: 'a' }], at: [0, 0, 20, 0] }, { id: 'd', value: '10', ...dim }]);
    h.sk.openConstraint('d');
    h.sk.editor.querySelector('input').value = '-12';
    h.sk.applyEditor();
    near(height(h), -12);
    assert.equal(h.con(dim.type)[0].value, '12');
    clean(h);
    // and it stays there
    h.sk.solve();
    near(height(h), -12);
  }
});

test('a double click on a value opens it, a click selects it, and only a tool that draws clicks through the labels', async () => {
  const h = await sketcher([line('a', [0, 0], [20, 0])], [{ id: 'k', type: 'length', refs: [{ e: 'a' }], value: '20' }]), { node } = h.sk.labels;
  for (let i = 0; i < 3; i++) { h.move([5 + i, 0]); assert.equal(node.classList.contains('is-busy'), false); }
  const label = node.querySelector('.ms-dim'), press = () => { fire(label, 'pointerdown', { clientX: 600, clientY: 400, button: 0 }); fire(window, 'pointerup', { clientX: 600, clientY: 400, button: 0 }); };
  press();
  assert.deepEqual([...h.sk.selection], ['c:k']);
  press();
  assert.ok(h.sk.editor);
  h.sk.closeEditor();
  h.tool('line');
  assert.equal(node.classList.contains('is-busy'), true);
});

test('Tab goes on to the next dimension', async () => {
  const h = await sketcher([line('a', [0, 0], [20, 0]), line('b', [0, 10], [30, 10])], [{ id: 'k1', type: 'length', refs: [{ e: 'a' }], value: '20' }, { id: 'k2', type: 'length', refs: [{ e: 'b' }], value: '30' }]);
  h.sk.openConstraint('k1');
  document.activeElement.value = '25';
  h.key('Tab');
  near(len(h.sk.entityOf('a')), 25);
  assert.equal(document.activeElement.value, '30');
});

// ---- tools that change curves -----------------------------------------------------------------------------------------------------------------------------

const cross = () => [line('a', [0, 0], [30, 0]), line('b', [10, -10], [10, 10]), line('c', [20, -10], [20, 10])];

test('trim shows the piece that goes, a stroke is one step to undo', async () => {
  const h = await sketcher(cross(), []);
  h.tool('trim');
  h.move([15, 0]);
  const [ghost] = h.vp.overlay.preview;
  nearP([...ghost.a, ...ghost.b], [10, 0, 20, 0]);
  h.move([3, 0]);
  nearP([...h.vp.overlay.preview[0].a, ...h.vp.overlay.preview[0].b], [0, 0, 10, 0]);
  h.click([15, 0]);
  assert.equal(h.of('line').length, 4);
  h.sk.undo();
  h.tool('trim');
  h.drag([5, 5], [25, 6], undefined, 40);
  assert.equal(h.sk.history.length, 1);
  assert.deepEqual([h.sk.entityOf('b').b[1], h.sk.entityOf('c').b[1]].map(y => Math.round(y * 1e6) / 1e6 + 0), [0, 0]);
});

test('trim of a circle shows the arc that goes', async () => {
  const h = await sketcher([{ id: 'c', t: 'circle', c: [0, 0], r: 10 }, line('a', [-20, 0], [20, 0])], []);
  h.tool('trim');
  h.move([0, 10]);
  const [ghost] = h.vp.overlay.preview;
  near(Math.sin((ghost.a0 + ghost.a1) / 2), 1);
  near(Math.abs(ghost.a1 - ghost.a0), Math.PI);
});

test('extend and split show what they do and do it', async () => {
  const h = await sketcher([line('a', [0, 0], [10, 0]), line('b', [20, -10], [20, 10])], []);
  h.tool('extend');
  h.move([9, 0.2]);
  nearP(h.vp.overlay.preview[0].b, [20, 0]);
  h.click([9, 0.2]);
  nearP(h.sk.entityOf('a').b, [20, 0]);
  h.tool('split');
  h.move([5, 0]);
  nearP(h.vp.overlay.preview[0].p, [5, 0]);
  h.click([5, 0]);
  assert.equal(h.of('line').length, 3);
  clean(h);
});

test('offset follows the pointer to its side, a typed distance is its dimension', async () => {
  const h = await sketcher([line('a', [0, 0], [30, 0]), line('b', [30, 0], [30, 20])], [{ id: 'k', type: 'coincident', refs: [{ e: 'a', k: 'b' }, { e: 'b', k: 'a' }] }]);
  h.tool('offset');
  h.click([15, 0]);
  h.move([15, 4]);
  assert.equal(h.vp.overlay.preview.length, 2);
  near(h.vp.overlay.preview[0].a[1], 4);
  h.type('6');
  assert.equal(h.of('line').length, 4);
  near(h.of('line')[2].a[1], 6);
  assert.equal(h.con('offset')[0].value, '6');
  clean(h);
});

test('fillet and chamfer: shown with the size of last time, typed or taken with the next corner', async () => {
  const h = await sketcher();
  h.tool('rect');
  h.click([0, 0]);
  h.click([40, 30]);
  h.tool('sfillet');
  h.click([40, 30]);
  assert.equal(h.vp.overlay.preview[0].t, 'arc');
  h.type('5');
  near(h.of('arc')[0].r, 5);
  h.click([40, 0]);
  near(h.vp.overlay.preview[0].r, 5);
  h.click([0, 30]);
  assert.equal(h.of('arc').length, 2);
  h.key('Enter');
  assert.equal(clean(h).of('arc').length, 3);
  h.tool('schamfer');
  h.click([0, 0]);
  h.type('4');
  assert.equal(clean(h).of('line').length, 5);
  assert.ok(h.sk.cons.some(c => c.value === '4'));
});

test('mirror: what was selected, or one after the other; seen before', async () => {
  const h = await sketcher([line('m', [0, -20], [0, 20], { cons: true }), { id: 'c', t: 'circle', c: [10, 5], r: 3 }, line('a', [5, -5], [12, -9])], []);
  h.sk.selection = new Set(['e:c']);
  h.tool('mirror');
  h.move([0, 15]);
  nearP(h.vp.overlay.preview[0].c, [-10, 5]);
  h.click([0, 15]);
  assert.equal(h.of('circle').length, 2);
  h.click([8, -6.7]);
  assert.equal(clean(h).of('line').length, 3);
});

test('move, copy, turn, scale', async () => {
  const start = () => sketcher([line('a', [0, 0], [10, 0]), line('b', [10, 0], [10, 5])], [{ id: 'k', type: 'coincident', refs: [{ e: 'a', k: 'b' }, { e: 'b', k: 'a' }] }, { id: 'l', type: 'length', refs: [{ e: 'a' }], value: '10' }]);
  let h = await start();
  h.sk.selectAll();
  h.tool('move');
  h.click([0, 0]);
  h.move([5, 20]);
  assert.equal(h.vp.overlay.preview.length, 3, 'a guide and both lines');
  h.click([5, 20]);
  nearP([...h.sk.entityOf('a').a, ...h.sk.entityOf('b').b], [5, 20, 15, 25]);
  h = await start();
  // nothing selected: that comes first
  h.tool('copy');
  h.click([5, 0]);
  h.key('Enter');
  h.click([0, 0]);
  h.click([0, 12]);
  assert.equal(clean(h).of('line').length, 3);
  assert.equal(h.con('length').length, 2);
  h = await start();
  h.sk.selectAll();
  h.tool('rotate');
  h.click([0, 0]);
  h.move([20, 3]);
  h.type('90');
  nearP([...h.sk.entityOf('a').b, ...h.sk.entityOf('b').b], [0, 10, -5, 10]);
  h = await start();
  h.sk.selectAll();
  h.tool('scale');
  h.click([0, 0]);
  h.move([20, 3]);
  h.type('2.5');
  nearP([...h.sk.entityOf('a').b, ...h.sk.entityOf('b').b], [25, 0, 25, 12.5]);
  assert.equal(h.con('length')[0].value, '25');
  clean(h);
});

test('patterns: their number can be changed afterwards', async () => {
  const h = await sketcher([{ id: 'c', t: 'circle', c: [10, 0], r: 2 }], []);
  h.sk.selection = new Set(['e:c']);
  h.tool('cpattern');
  h.click([0, 0]);
  h.move([0, 5]);
  h.type('6', 'Enter');
  assert.equal(clean(h).of('circle').length, 6);
  const [p] = h.con('cpattern');
  assert.equal(p.value, '360/6');
  h.sk.openConstraint(p.id);
  const [, n] = h.sk.editor.querySelectorAll('input');
  n.value = '8';
  h.sk.applyEditor();
  assert.equal(clean(h).of('circle').length, 8);
  assert.equal(h.con('cpattern')[0].value, '360/8');
  h.sk.undo(); h.sk.undo();
  h.sk.selection = new Set(['e:c']);
  h.tool('lpattern');
  h.click([10, 0]);
  h.move([20, 0]);
  h.type('7', 'Tab');
  h.key('Tab');
  h.type('4');
  assert.deepEqual(h.of('circle').map(c => Math.round(c.c[0])), [10, 17, 24, 31]);
  h.sk.openConstraint(h.con('lpattern')[0].id);
  h.sk.editor.querySelector('input').value = '2';
  h.sk.applyEditor();
  assert.equal(clean(h).of('circle').length, 2);
});

test('more copies of an edge of the model are curves of their own: they do not go back to that edge', async () => {
  const from = { part: 'p1', faces: ['?0', '?1'], at: [10, 0, 0] }, h = await sketcher([{ id: 'u', t: 'circle', c: [10, 0], r: 2, use: true, from }], []);
  h.sk.selection = new Set(['e:u']);
  h.tool('cpattern');
  h.click([0, 0]);
  h.move([0, 5]);
  h.type('3', 'Enter');
  h.sk.openConstraint(h.con('cpattern')[0].id);
  h.sk.editor.querySelectorAll('input')[1].value = '5';
  h.sk.applyEditor();
  assert.deepEqual(clean(h).of('circle').map(c => [!!c.use, !!c.from]), [[true, true], ...Array(4).fill([false, false])]);
});

// ---- keys, menus, toolbar -------------------------------------------------------------------------------------------------------------------------------------

test('keys choose tools and constraints; what is typed into a field is no key', async () => {
  const h = await sketcher([line('a', [0, 0], [10, 3]), line('b', [0, 10], [10, 14])], []);
  for (const [key, name, more] of [['l', 'line'], ['g', 'rect'], ['r', 'crect'], ['x', 'extend'], ['F', 'sfillet', { shiftKey: true }], ['d', 'dimension'], ['o', 'offset']]) { h.key(key, more); assert.equal(h.sk.tool.name, name); }
  h.tool('select');
  h.sk.selectAll();
  const e = h.key('b');
  assert.equal(e.defaultPrevented, true);
  assert.equal(h.con('parallel').length, 1);
  h.key('g', { ctrlKey: true });
  assert.equal(h.sk.tool.name, 'select');
});

test('the toolbar: a button shows the last tool of its group', async () => {
  const h = await sketcher(), press = id => h.bar.querySelectorAll('button').find(b => b.getAttribute('data-sketch-tool') === id);
  assert.ok(press('line'));
  assert.ok(!press('midline'));
  h.tool('midline');
  assert.ok(press('midline'));
  assert.equal(press('midline').getAttribute('aria-pressed'), 'true');
  h.tool('select');
  assert.equal(press('midline').getAttribute('aria-pressed'), 'false');
});

test('the menu offers what fits the selection', async () => {
  const h = await sketcher([line('a', [0, 5], [10, 6]), line('b', [0, 10], [30, 11])], []), names = () => h.sk.menu.node.querySelectorAll('button').map(b => b.getAttribute('data-sketch-constraint')).filter(Boolean);
  h.sk.selection = new Set(['e:a', 'e:b']);
  h.sk.menu.open(null);
  for (const k of ['parallel', 'perpendicular', 'equal', 'horizontal', 'vertical', 'fix']) assert.ok(names().includes(k), k);
  assert.ok(!names().includes('tangent') && !names().includes('concentric'));
  h.sk.menu.node.querySelectorAll('button').find(b => b.getAttribute('data-sketch-constraint') === 'equal').click();
  assert.equal(h.con('equal').length, 1);
});

test('a finger that stays opens the menu and moves nothing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await sketcher([line('a', [0, 5], [10, 5])], []);
  let opened = 0;
  h.sk.menu.open = () => { opened++; };
  const e = { clientX: 550, clientY: 350, ndc: { x: 550, y: 350 }, touch: true };
  h.vp.emit('down', e);
  t.mock.timers.tick(600);
  assert.equal(opened, 1);
  h.vp.emit('drag', { ...e, clientX: 600, ndc: { x: 600, y: 350 } });
  nextFrame();
  h.vp.emit('dragend', e);
  near(h.sk.entityOf('a').a[0], 0);
  assert.equal(h.sk.history.length, 0);
});

// ---- texts, files, the model ------------------------------------------------------------------------------------------------------------------------------------

const word = [{ id: 't', t: 'point', p: [0, 0], cons: true, text: { value: 'I', height: 10, font: 'sans', turn: 0, at: [0, 0] } }, line('t1', [1, 0], [3, 0], { use: true, of: 't' }), line('t2', [3, 0], [3, 10], { use: true, of: 't' })];

test('a text is one thing: selected, dragged, dimensioned, deleted as a whole', async () => {
  const h = await sketcher(word, []);
  h.click([3, 5]);
  assert.deepEqual([...h.sk.selection], ['p:t.p']);
  assert.ok(h.vp.overlay.selected.has('e:t1') && h.vp.overlay.selected.has('e:t2'));
  h.drag([3, 5], [8, 7]);
  nearP([...h.sk.entityOf('t1').a, ...h.sk.entityOf('t').p], [6, 2, 5, 2]);
  h.sk.change(() => { h.sk.cons = [{ id: 'd', type: 'hdistance', refs: [{ e: 'origin', k: 'p' }, { e: 't', k: 'p' }], value: '20' }]; });
  nearP(h.sk.entityOf('t2').b, [23, 12]);
  h.sk.selectAll();
  assert.equal(h.sk.selection.size, 1);
  h.sk.deleteSelected();
  assert.equal(h.sk.entities.length, 0);
});

test('a moved, turned and copied text stays a text', async () => {
  const h = await sketcher(word, []);
  h.sk.selectAll();
  h.tool('rotate');
  h.click([0, 0]);
  h.move([5, 1]);
  h.type('90');
  const [t] = h.sk.entities;
  assert.equal(t.text.turn, 90);
  nearP(h.sk.entityOf('t2').b, [-10, 3]);
  h.sk.selectAll();
  h.tool('copy');
  h.click([0, 0]);
  h.click([20, 0]);
  const copy = h.sk.entities.find(e => e.text && e.id !== 't');
  assert.equal(h.sk.entities.filter(e => e.of === copy.id).length, 2);
  nearP(copy.text.at, [20, 0]);
});

test('a drawing from a file comes in joined, near the origin and selected', async () => {
  const h = await sketcher(), pairs = (x, y) => ['0', 'LINE', '8', '0', '10', x[0], '20', x[1], '11', y[0], '21', y[1]].join('\n');
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', pairs([90000, 90000], [90010, 90000]), pairs([90010.004, 90000], [90010, 90020]), '0', 'ENDSEC', '0', 'EOF'].join('\n');
  await h.sk.importFile({ name: 'plan.dxf', size: dxf.length, text: async () => dxf });
  assert.equal(h.of('line').length, 2);
  nearP(h.of('line')[0].a, [0, 0], 0.02);
  assert.ok(h.con('coincident').length >= 1);
  assert.equal(h.sk.selection.size, 2);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="20mm" viewBox="0 0 20 20"><circle cx="10" cy="10" r="5"/></svg>';
  await h.sk.importFile({ name: 'x.svg', size: svg.length, text: async () => svg });
  near(h.of('circle')[0].r, 5);
  await h.sk.importFile({ name: 'x.dxf', size: 5, text: async () => 'hello' });
  assert.equal(h.toasts.at(-1)[1], 'danger');
});

/** A box of 20 mm above the sketch: one mesh with its 12 edges and the names of its faces. */
function model() {
  const c = [0, 1, 2, 3, 4, 5, 6, 7].map(i => [i & 1 ? 20 : 0, i & 2 ? 20 : 0, i & 4 ? 20 : 0]), pairs = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [3, 7], [2, 6]];
  const faces = [[0, 1], [0, 2], [0, 3], [0, 4], [5, 1], [5, 2], [5, 3], [5, 4], [4, 1], [1, 2], [2, 3], [3, 4]];
  const mesh = { positions: new Float32Array(9), indices: new Uint32Array(3), faceIds: new Uint32Array(1), edges: { count: 12, verts: Uint32Array.from(pairs.flat()), pos: Float32Array.from(pairs.flatMap(([a, b]) => [...c[a], ...c[b]])), faces: Uint32Array.from(faces.flat()) } };
  return { parts: [{ id: 'p1', mesh }], sketches: [], planes: [], faceKeys: [] };
}
const edgeHit = (index, at) => ({ kind: 'edge', visible: true, partId: 'p1', index, local: at, point: at });

test('Use keeps where an edge comes from; the same edge is taken once; detaching makes it an own curve', async () => {
  const input = model(), h = await sketcher([], [], { input });
  h.tool('use');
  h.vp.hits = [edgeHit(0, [10, 0, 0])];
  h.click([10, 0]);
  const [e] = h.sk.entities;
  assert.equal(e.use, true);
  assert.deepEqual(e.from, { part: 'p1', faces: ['?0', '?1'], at: [10, 0, 0] });
  nearP([...e.a, ...e.b].sort((a, b) => a - b), [0, 0, 0, 20]);
  h.click([10, 0]);
  assert.equal(h.sk.entities.length, 1);
  h.tool('select');
  h.sk.selection = new Set(['e:' + e.id]);
  h.sk.detach([e.id]);
  assert.equal(h.sk.entities[0].from, undefined);
  assert.equal(h.sk.entities[0].use, undefined);
});

test('a curve that was taken before curves remembered their edge learns it with a click', async () => {
  const h = await sketcher([line('u', [20, 0], [0, 0], { use: true })], [], { input: model() });
  h.tool('use');
  h.vp.hits = [edgeHit(0, [10, 0, 0])];
  h.click([10, 0]);
  assert.equal(h.sk.entities.length, 1);
  assert.deepEqual([h.sk.entities[0].id, h.sk.entities[0].from.faces], ['u', ['?0', '?1']]);
});

test('Use on a face takes all of its edges', async () => {
  const input = model(), h = await sketcher([], [], { input });
  h.tool('use');
  h.vp.hits = [{ kind: 'face', visible: true, partId: 'p1', faceId: 0, local: [10, 10, 0], point: [10, 10, 0] }];
  h.click([10, 10]);
  assert.equal(h.of('line').length, 4);
  assert.equal(new Set(h.sk.entities.map(e => e.from.faces.join())).size, 4);
  assert.equal(h.vp.overlay.loops.length, 1);
});

test('opened again, used curves lie where the model has them now', async () => {
  const from = { part: 'p1', faces: ['?0', '?1'], at: [10, 0, 0] }, h = await sketcher([line('u', [0, 0], [20, 0], { use: true, from })], [], { now: [line('u', [0, 5], [30, 5], { use: true, from })] });
  nearP([...h.sk.entityOf('u').a, ...h.sk.entityOf('u').b], [0, 5, 30, 5]);
});

test('a used curve that is trimmed is one of its own', async () => {
  const from = { part: 'p1', faces: ['?0', '?1'], at: [10, 0, 0] }, h = await sketcher([line('u', [0, 0], [30, 0], { use: true, from }), line('b', [10, -5], [10, 5])], []);
  h.tool('trim');
  h.click([20, 0]);
  const u = h.sk.entityOf('u');
  nearP(u.b, [10, 0]);
  assert.equal(u.from, undefined);
});

test('a cut that is out of date says so and is brought up to date without losing its dimensions', async () => {
  let now = [line(undefined, [0, 0], [20, 0]), line(undefined, [20, 0], [20, 10])];
  const h = await sketcher([], [], { input: {}, take: async () => now });
  await h.sk.useCut('slice');
  assert.equal(h.sk.entities.filter(e => e.cut === 'slice').length, 2);
  assert.match(h.toasts[0][0], /SliceAdded/);
  const { entities } = h.sk, id = entities[0].id, cons = [{ id: 'k', type: 'distance', refs: [{ e: 'origin', k: 'p' }, { e: id, k: 'b' }], value: '20', driven: true }];
  now = [line(undefined, [0, 0], [25, 0]), line(undefined, [25, 0], [25, 10]), line(undefined, [25, 10], [0, 0])];
  const g = await sketcher(entities, cons, { input: {}, take: async () => now });
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual([...g.sk.stale], ['slice']);
  assert.ok(g.panel.querySelector('.ms-stale'));
  await g.sk.updateCut('slice');
  assert.equal(g.sk.entities.length, 3);
  near(g.sk.entityOf(id).b[0], 25);
  assert.equal(g.sk.cons.length, 1);
  assert.equal(g.sk.stale.size, 0);
});
