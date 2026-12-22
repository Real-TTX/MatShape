/* The notes of a drawing hold on to faces, edges and corners of the model: they are measured again when it changes and say so when their place is gone. Numbers per unit.
   Run: node --test tests/js/drawing-notes.test.mjs */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draw, textOf, sketch, feature, rect, circle, point, onFace } from './drawing-kit.mjs';

const CAD = '../../src/MatShape/wwwroot/js/cad/';
const { numbers, dimensionUnit } = await import(CAD + 'drawing-text.js');
const { measure } = await import(CAD + 'drawing-notes.js');

/** A plate w × 60 × 20 with a hole at x = hole (none for null), a counterbore, a threaded hole. */
const plate = ({ w = 100, hole = 80, r = 10, more = [] } = {}) => [
  sketch('s', 'top', [rect('r', [0, 0], [w, 60]), ...(hole === null ? [] : [circle('c', [hole, 30], r)])]), feature('e', 'extrude', { sketch: 's', depth: '20' }),
  sketch('h', onFace(20), [point('a', [20, 15]), point('b', [20, 45])]), feature('ho', 'hole', { sketch: 'h', kind: 'cbore', diameter: '6.6', cbDiameter: '11', cbDepth: '6.4', end: 'through' }),
  sketch('h2', onFace(20), [point('a', [50, 50])]), feature('tap', 'hole', { sketch: 'h2', kind: 'simple', diameter: '6.8', end: 'blind', depth: '14', thread: true, cosmetic: true, pitch: '1.25' }), ...more,
];
/** Notes as the tools make them, over the views of a drawing. */
function notes(book) {
  const v = Object.fromEntries(book.views.map(x => [x.key, x]));
  const at = (view, p) => { const s = v[view].snap(p, 0.5); assert.ok(s, `a point at ${view} ${p}`); return s.ref(); }, on = (view, p, want) => { const c = v[view].curve(p, 0.6, want); assert.ok(c, `a line at ${view} ${p}`); return c.ref(); };
  const two = (id, kind, a, b, more = {}) => ({ id, kind, view: 'top', a, b, ra: at('top', a), rb: at('top', b), off: -12, ...more });
  return [
    two('width', 'h', [0, 0], [100, 0]), two('to hole', 'h', [0, 0], [80, 30]), two('slanted', 'a', [0, 0], [80, 30]), two('with ±', 'v', [0, 0], [0, 60], { tol: { k: 'sym', up: 0.1 }, before: '2× ' }),
    { id: 'dia', kind: 'dia', view: 'top', ref: on('top', [90, 30]), c: [80, 30], r: 10, angle: 0.8, tol: { k: 'fit', fit: 'H7' } },
    { id: 'radius', kind: 'rad', view: 'top', ref: on('top', [90, 30]), c: [80, 30], r: 10, angle: 0.8 },
    { id: 'mark', kind: 'mark', view: 'top', ref: on('top', [90, 30]), c: [80, 30], r: 10 },
    { id: 'chain', kind: 'chain', view: 'top', dir: 'h', refs: [at('top', [0, 0]), at('top', [80, 30]), at('top', [100, 0])], pts: [[0, 0], [80, 30], [100, 0]], off: 20 },
    { id: 'leader', kind: 'leader', view: 'top', ref: on('top', [90, 30]), c: [80, 30], to: [20, -20], text: 'polished' },
    { id: 'detail', kind: 'detail', view: 'top', ref: at('top', [80, 30]), by: [0, 0], c: [80, 30], r: 14, factor: 2, at: [330, 200], letter: 'Z' },
    { id: 'hole', kind: 'hole', view: 'top', ref: on('top', [25.5, 45]), c: [20, 45], to: [-10, -20] },
    { id: 'thread', kind: 'hole', view: 'top', ref: on('top', [53.4, 50]), c: [50, 50], to: [10, -20] },
  ];
}
const start = async (options = {}) => { const a = await draw(plate(), {}, options), made = notes(a.book); return { made, run: (features, more = {}) => draw(features, { notes: made, ...more }, options) }; };
const both = async run => { for (const exact of [true, false]) await run(exact, exact ? 'exact' : 'mesh'); };

test('DRA-2, GAP-3: dimensions, diameters, marks, details and leaders follow the part', () => both(async (exact, name) => {
  const { run } = await start({ exact }), before = await run(plate()), T = (x, id) => textOf(x.sheet, id);
  assert.deepEqual(before.sheet.broken, [], name);
  assert.deepEqual([T(before, 'width'), T(before, 'to hole'), T(before, 'slanted'), T(before, 'with ±')], ['100', '80', '85.44', '60 ±0.1'], name);
  assert.deepEqual([T(before, 'dia'), T(before, 'radius'), T(before, 'chain')], ['Ø20 H7', 'R10', '80 20'], name);
  const after = await run(plate({ w: 140, hole: 110, r: 12.5 }));
  assert.deepEqual(after.sheet.broken, [], name);
  assert.deepEqual([T(after, 'width'), T(after, 'to hole'), T(after, 'slanted')], ['140', '110', '114.02'], name);
  assert.deepEqual([T(after, 'dia'), T(after, 'radius'), T(after, 'chain')], ['Ø25 H7', 'R12.5', '110 30'], name);
  // the places they are saved with next time are the ones of now
  const by = id => after.notes.find(n => n.id === id), near = (p, q) => p.forEach((x, i) => assert.ok(Math.abs(x - q[i]) < 1e-2, `${name}: ${p} is not ${q}`));
  near(by('width').b, [140, 0]); near(by('dia').c, [110, 30]); near(by('mark').c, [110, 30]); near(by('leader').c, [110, 30]); near(by('detail').c, [110, 30]);
}));

test('DRA-2: what lost its place is broken, without a number', () => both(async (exact, name) => {
  const { run } = await start({ exact }), x = await run(plate({ hole: null })), lost = ['to hole', 'slanted', 'dia', 'radius', 'mark', 'chain', 'leader', 'detail'];
  assert.deepEqual([...x.sheet.broken].sort(), [...lost].sort(), name);
  for (const id of ['to hole', 'slanted', 'dia', 'radius']) assert.match(textOf(x.sheet, id), /^(Ø|R)?\?( H7)?$/, `${name}: ${id}`);
  for (const id of lost) assert.ok(x.sheet.prims.filter(p => p.id === id).some(p => p.col === 'broken'), `${name}: ${id} in its own colour`);
  assert.equal(textOf(x.sheet, 'width'), '100', name);
  // back again when the hole comes back, with what it was put on kept
  const again = await run(plate({ hole: 60 }));
  assert.deepEqual([again.sheet.broken.length, textOf(again.sheet, 'to hole'), textOf(again.sheet, 'dia')], [0, '60', 'Ø20 H7'], name);
}));

test('names hold when a feature is put in between', async () => {
  const { run } = await start(), groove = [sketch('g', onFace(20), [rect('q', [40, 5], [60, 15])]), feature('gr', 'extrude', { sketch: 'g', depth: '5', flip: true, op: 'remove' })], x = await run(plate({ w: 130, more: groove }));
  assert.deepEqual([x.sheet.broken, textOf(x.sheet, 'width'), textOf(x.sheet, 'dia')], [[], '130', 'Ø20 H7']);
});

test('a hole says what it is: count, counterbore, thread with its depth', async () => {
  const { run } = await start(), x = await run(plate()), said = id => x.sheet.prims.filter(p => p.id === id && p.k === 'text').map(p => p.text).join('|').replace(/\s+/g, ' ');
  assert.match(said('hole'), /2× Ø6\.6/); assert.match(said('hole'), /Ø11/); assert.match(said('hole'), /6\.4/);
  assert.match(said('thread'), /M8/); assert.match(said('thread'), /14/);
});

test('a drawing of before: its dimensions show the same and hold on from now on; what no longer fits is broken', async () => {
  const old = { format: undefined, notes: [{ id: 'h', kind: 'h', view: 'top', a: [0, 60], b: [100, 60], off: -12 }, { id: 'd', kind: 'd', view: 'top', a: [0, 0], b: [100, 60], off: 10 }, { id: 'o', kind: 'dia', view: 'top', c: [80, 30], r: 10, angle: 0.8 },
    { id: 'z', kind: 'detail', view: 'top', c: [22, 15], r: 9, factor: 2, at: [330, 200], letter: 'Z' }, { id: 'stale', kind: 'dia', view: 'top', c: [60, 30], r: 8, angle: 1 }] };
  const x = await draw(plate(), old);
  assert.deepEqual([textOf(x.sheet, 'h'), textOf(x.sheet, 'd'), textOf(x.sheet, 'o')], ['100', '116.62', 'Ø20']);
  assert.deepEqual(x.sheet.broken, ['stale']);
  const y = await draw(plate({ w: 120, hole: 90 }), { ...old, notes: x.notes });
  assert.deepEqual([textOf(y.sheet, 'h'), textOf(y.sheet, 'd'), textOf(y.sheet, 'o')], ['120', '134.16', 'Ø20']);
});

test('a dimension is what the view shows, also between edges at different depths', async () => {
  // two steps: the edges at x = 30 and x = 70 are 20 apart in height
  const steps = [sketch('s', 'top', [rect('r', [0, 0], [100, 40])]), feature('e', 'extrude', { sketch: 's', depth: '10' }), sketch('t', onFace(10), [rect('r', [30, 0], [100, 40])]), feature('e2', 'extrude', { sketch: 't', depth: '20', op: 'add' }), sketch('u', onFace(30), [rect('r', [70, 0], [100, 40])]), feature('e3', 'extrude', { sketch: 'u', depth: '20', op: 'add' })];
  const { book } = await draw(steps), top = book.views.find(v => v.key === 'top'), iso = book.views.find(v => v.key === 'iso'), la = top.curve([30, 20], 0.5).ref(), lb = top.curve([70, 20], 0.5).ref();
  assert.ok(Math.abs(measure({ kind: 'd', view: 'top', la, lb }, top).value - 40) < 1e-6);
  const ra = top.snap([30, 0], 0.5).ref(), rb = top.snap([70, 40], 0.5).ref();
  assert.ok(Math.abs(measure({ kind: 'a', view: 'top', ra, rb }, top).value - Math.hypot(40, 40)) < 1e-6);
  // at a slant the true distance
  assert.ok(Math.abs(measure({ kind: 'a', view: 'iso', ra, rb }, iso).value - Math.hypot(40, 40, 20)) < 1e-6);
});

test('DRA-8: decimals by unit, a choice, metres measured in mm', () => {
  const said = (mm, o) => numbers(o).length(mm);
  assert.equal(said(12.7, { unit: dimensionUnit(null, 'm') }), '12.7');
  assert.equal(said(1234.5, { unit: dimensionUnit(null, 'm') }), '1234.5');
  assert.equal(said(3.175, { unit: 'in' }), '0.125');
  assert.equal(said(12.7, { unit: 'm' }), '0.0127');
  assert.equal(said(20.005, { unit: 'mm' }), '20.01');
  // the choice says how many at most: zeros at the end would promise an accuracy nobody asked for
  assert.deepEqual([said(20, { unit: 'mm', places: 3 }), said(20.1254, { unit: 'mm', places: 3 }), said(20.1254, { unit: 'mm', places: 0 })], ['20', '20.125', '20']);
  assert.equal(said(20.55, { unit: 'mm', lang: 'de' }), '20,55');
  assert.equal(dimensionUnit('mm', 'in'), 'mm');
});

test('DRA-8: a model in inches is dimensioned with three places', async () => {
  const { sheet } = await draw([sketch('s', 'top', [rect('r', [0, 0], [3.175, 25.4])]), feature('e', 'extrude', { sketch: 's', depth: '1' })], { views: { top: true, front: true } }, { units: 'in' });
  const all = sheet.prims.filter(p => p.k === 'text').map(p => p.text);
  assert.ok(all.includes('0.125') && all.includes('1'), all.join());
});

test('a tolerance keeps its size when the unit of the drawing changes', async () => {
  const wide = (tol, more = {}) => ({ id: 'w', kind: 'h', view: 'top', a: [0, 0], b: [25.4, 0], off: -12, tol, ...more }), part = [sketch('s', 'top', [rect('r', [0, 0], [25.4, 20])]), feature('e', 'extrude', { sketch: 's', depth: '5' })];
  const said = async (note, unit) => textOf((await draw(part, { views: { top: true }, dims: false, notes: [note], unit })).sheet, 'w');
  const sym = wide({ k: 'sym', up: 0.1, unit: 'mm' }), limits = wide({ k: 'lim', up: 0.254, lo: -0.127, unit: 'mm' });
  assert.deepEqual([await said(sym, 'mm'), await said(sym, 'in'), await said(sym, 'cm')], ['25.4 ±0.1', '1 ±0.0039', '2.54 ±0.01']);
  assert.deepEqual([await said(limits, 'mm'), await said(limits, 'in')], ['25.654 25.273', '1.010 0.995'].map(s => s.replace('1.010', '1.01')));
  assert.equal(await said(wide({ k: 'dev', up: 0.005, lo: 0, unit: 'in' }), 'mm'), '25.4 +0.127 0');
  const frame = { id: 'w', kind: 'gtol', view: 'top', c: [0, 0], to: [-15, 10], sign: 'position', zone: 0.05, unit: 'mm', datums: ['A'] };
  assert.deepEqual([await said(frame, 'mm'), await said(frame, 'in')], ['0.05 A', '0.002 A']);
});
