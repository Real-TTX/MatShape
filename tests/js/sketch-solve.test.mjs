/* The constraint solver: it holds what it is told, says rightly what cannot hold, keeps the shape on big changes, drags without sticking and is fast. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SketchDrag, dragRefs, explainConflicts, fits, isMet, measure, pointOfRef, solveSketch, valuesOf } from '../../src/MatShape/wwwroot/js/cad/sketchsolve.js';
import { sweepOf } from '../../src/MatShape/wwwroot/js/cad/sketchcurves.js';
import { filletCorner } from '../../src/MatShape/wwwroot/js/cad/sketchtools.js';
import { C, D, K, O, P, arc, areas, box, circle, clean, get, line, near, point, rect, solve, value } from './sketch-helpers.mjs';

const types = (res, cons, list = 'conflicts') => res.analysis[list].map(i => cons.find(c => c.id === i).type);
const DEG = Math.PI / 180;

/** A rectangle w x h with round corners r, all of it by constraints (corner arcs tangent to the sides), dimensioned from side to side. */
function rounded(w, h, r) {
  const s = [line('b', [r, 0], [w - r, 0]), line('r', [w, r], [w, h - r]), line('t', [w - r, h], [r, h]), line('l', [0, h - r], [0, r])];
  const a = [arc('a0', [w - r, r], r, -90, 0), arc('a1', [w - r, h - r], r, 0, 90), arc('a2', [r, h - r], r, 90, 180), arc('a3', [r, r], r, 180, 270)];
  const cons = [K('horizontal', [C('b')]), K('horizontal', [C('t')]), K('vertical', [C('r')]), K('vertical', [C('l')]), K('horizontal', [O, P('b', 'a')]), K('vertical', [O, P('l', 'a')])];
  s.forEach((l, i) => cons.push(K('coincident', [P(l.id, 'b'), P('a' + i, 's')]), K('coincident', [P('a' + i, 'e'), P(s[(i + 1) % 4].id, 'a')]), K('tangent', [C(l.id), C('a' + i)]), K('tangent', [C('a' + i), C(s[(i + 1) % 4].id)])));
  cons.push(D('radius', [C('a0')], r), ...[1, 2, 3].map(i => K('equal', [C('a0'), C('a' + i)])));
  const width = D('distance', [C('l'), C('r')], w), height = D('distance', [C('b'), C('t')], h);
  cons.push(width, height);
  return { entities: [...s, ...a], cons, width, height };
}

test('big changes of a dimension keep the shape (SKE-4)', () => {
  let n = 0;
  for (const w of [20, 40, 80, 100, 150]) for (const h of [15, 40, 60, 100]) for (const r of [1, 3, 6, 10]) for (const k of [0.5, 1.5, 2, 3, 5, 8, 12, 30]) {
    if (h <= 2 * r || w <= 2 * r || w * k <= 2 * r + 1) continue;
    const s = rounded(w, h, r);
    s.width.value = String(w * k);
    const res = solve(s.entities, s.cons), what = `${w} x ${h} R${r} -> ${w * k}`;
    n++;
    clean(res, s.cons, what);
    assert.equal(res.analysis.dof, 0, what);
    near(box(res.entities), [0, 0, w * k, h], 1e-4, what);
    near(areas(res.entities)[0], w * k * h - (4 - Math.PI) * r * r, w * k * h * 2e-3, what);
  }
  assert.equal(n, 569);
});

test('both sizes at once, and back again to the same numbers', () => {
  const s = rounded(100, 60, 10);
  s.width.value = '1500'; s.height.value = '25';
  const res = solve(s.entities, s.cons);
  clean(res, s.cons);
  near(box(res.entities), [0, 0, 1500, 25], 1e-5);
  s.width.value = '100'; s.height.value = '60';
  const again = solve(res.entities, s.cons);
  clean(again, s.cons);
  again.entities.forEach((e, i) => near(valuesOf(e).map((v, q) => (e.t === 'arc' && q > 2 ? Math.cos(v) : v)), valuesOf(s.entities[i]).map((v, q) => (e.t === 'arc' && q > 2 ? Math.cos(v) : v)), 1e-6));
});

test('valid constraints are not conflicts, though a part of them says what is known (SKE-5)', () => {
  const cases = {
    'two ends level with the origin, joined': [[line('l', [-10, 8], [3, 0]), line('m', [5, 0], [20, 8])], [K('horizontal', [O, P('l', 'b')]), K('horizontal', [O, P('m', 'a')]), K('coincident', [P('l', 'b'), P('m', 'a')])], 5],
    'level line with its middle in the origin': [[line('l', [-10, 0], [14, 0])], [K('horizontal', [C('l')]), K('horizontal', [O, P('l', 'a')]), K('midpoint', [O, C('l')])], 1],
    'concentric with level centres': [[circle('a', [10, 0], 5), circle('b', [14, 0], 3)], [K('horizontal', [O, P('a', 'c')]), K('horizontal', [O, P('b', 'c')]), K('concentric', [C('a'), C('b')])], 3],
    'parallel lines made perpendicular': [[line('l', [0, 0], [10, 0]), line('m', [0, 5], [10, 5])], [K('fix', [C('l')], { at: [0, 0, 10, 0] }), D('length', [C('m')], 10), K('perpendicular', [C('l'), C('m')])], 2],
    'perpendicular lines made parallel': [[line('l', [0, 0], [10, 0]), line('m', [0, 5], [0, 15])], [K('fix', [C('l')], { at: [0, 0, 10, 0] }), D('length', [C('m')], 10), K('parallel', [C('l'), C('m')])], 2],
    'a point on a line gets a distance to it': [[line('l', [0, 0], [30, 0]), point('p', [10, 0])], [K('fix', [C('l')], { at: [0, 0, 30, 0] }), D('distance', [P('p', 'p'), C('l')], 10)], 1],
    'two points above each other get a level distance': [[point('p', [5, 0]), point('q', [5, 20])], [K('fix', [P('p', 'p')], { at: [5, 0] }), D('hdistance', [P('p', 'p'), P('q', 'p')], 12)], 1],
    'two points in one place get a distance': [[point('p', [5, 0]), point('q', [5, 0])], [K('fix', [P('p', 'p')], { at: [5, 0] }), D('distance', [P('p', 'p'), P('q', 'p')], 12)], 1],
    'a mirrored arc': [[line('x', [0, -20], [0, 20]), arc('a', [15, 3], 6, 20, 110), arc('b', [-15, 3], 6, 70, 160)], [K('symmetric', [P('a', 'c'), P('b', 'c'), C('x')]), K('symmetric', [C('a'), C('b'), C('x')], { ends: true }), K('symmetric', [P('a', 's'), P('b', 'e'), C('x')]), K('fix', [C('x')], { at: [0, -20, 0, 20] })], 5],
    'a level line made upright': [[line('l', [0, 0], [10, 0])], [K('coincident', [P('l', 'a'), O]), K('vertical', [C('l')])], 1],
    'a point in the centre of a circle put on it': [[circle('c', [0, 0], 5), point('p', [0, 0])], [K('fix', [C('c')], { at: [0, 0, 5] }), K('onCurve', [P('p', 'p'), C('c')])], 1],
  };
  for (const [what, [entities, cons, dof]] of Object.entries(cases)) {
    const res = solve(entities, cons);
    clean(res, cons, what);
    assert.equal(res.analysis.dof, dof, what);
    for (const c of cons) assert.ok(isMet(res.entities, c, Number(c.value) || 0), what + ': ' + c.type);
  }
  // the line that was turned kept its length: it turned, it did not shrink
  const up = solve(...cases['a level line made upright'].slice(0, 2)).entities[0];
  near(Math.hypot(up.b[0] - up.a[0], up.b[1] - up.a[1]), 10, 1e-6);
});

test('what others say already is redundant and not a conflict; a contradiction is one', () => {
  const r = rect(0, 0, 40, 20, 'r'), par = K('parallel', [C('r_0'), C('r_2')]), w = D('length', [C('r_0')], 40), same = D('length', [C('r_2')], 40), other = D('length', [C('r_2')], 45);
  const fine = solve(r.entities, [...r.cons, w, par, same]);
  assert.deepEqual(fine.analysis.conflicts, []);
  assert.deepEqual(fine.analysis.redundant, [par.id, same.id]);
  assert.equal(fine.analysis.constraint.get(par.id), 'ok');
  const bad = solve(r.entities, [...r.cons, w, par, other]);
  assert.deepEqual(bad.analysis.conflicts, [other.id]);
  assert.equal(bad.analysis.entity.get('r_2'), 'conflict');
  near(get(bad.entities, 'r_0').b, [40, 0]);
});

test('one impossible dimension leaves the others in force', () => {
  const t = [line('t1', [50, 0], [60, 0]), line('t2', [60, 0], [55, 8]), line('t3', [55, 8], [50, 0])];
  const long = D('length', [C('t3')], 30), cons = [K('coincident', [P('t1', 'b'), P('t2', 'a')]), K('coincident', [P('t2', 'b'), P('t3', 'a')]), K('coincident', [P('t3', 'b'), P('t1', 'a')]), K('horizontal', [C('t1')]),
    D('vdistance', [O, P('t1', 'a')], 5), D('hdistance', [O, P('t1', 'a')], 50), D('length', [C('t1')], 10), D('length', [C('t2')], 9), long];
  const res = solve(t, cons);
  assert.deepEqual(res.analysis.conflicts, [long.id]);
  near(res.entities[0].a, [50, 5]); near(res.entities[0].b, [60, 5]);
  near(measure(res.entities, cons[7]), 9);
  long.value = '9';
  const again = solve(res.entities, cons);
  clean(again, cons);
  assert.equal(again.analysis.dof, 0);
});

test('explainConflicts names the smallest set that fights', () => {
  const r = rect(0, 0, 40, 20, 'r'), corner = K('coincident', [P('r_0', 'a'), O]), w = D('length', [C('r_0')], 40), h = D('length', [C('r_1')], 20), top = D('hdistance', [P('r_2', 'b'), P('r_2', 'a')], 45), broken = D('length', [C('r_3')], '2*'), gone = K('parallel', [C('r_0'), C('nothing')]);
  const cons = [...r.cons, corner, w, h, top, broken, gone], why = explainConflicts(r.entities, cons, value), byId = Object.fromEntries(why.map(x => [x.id, x]));
  assert.deepEqual(why.map(x => [x.id, x.reason]).sort(), [[broken.id, 'value'], [gone.id, 'gone'], [top.id, 'conflict']].sort());
  const set = byId[top.id].set;
  assert.equal(set[0], top.id);
  assert.ok(set.includes(w.id), 'the width is part of it');
  assert.ok(!set.includes(h.id) && !set.includes(corner.id), 'the height and the corner are not');
  // smallest: without any of the others the rest holds
  for (const i of set.slice(1)) assert.deepEqual(solve(r.entities, cons.filter(c => set.includes(c.id) && c.id !== i)).analysis.conflicts, [], 'without ' + i);
  assert.deepEqual(byId[top.id].dimensions.map(d => [d.id, Math.round(d.now)]), [[top.id, 40], [w.id, 40]]);
});

test('only what is concerned is touched: the rest are the same objects', () => {
  const a = rect(0, 0, 40, 20, 'a'), b = rect(100, 0, 140, 20, 'b'), w = D('length', [C('b_0')], 60), entities = [...a.entities, ...b.entities], cons = [...a.cons, ...b.cons, w], res = solve(entities, cons);
  a.entities.forEach((e, i) => assert.equal(res.entities[i], e));
  near(get(res.entities, 'b_0').b[0] - get(res.entities, 'b_0').a[0], 60);
  const looked = solve(entities, cons, { iterations: -1 });
  assert.deepEqual(looked.analysis.conflicts, [w.id], 'looking only: it does not hold as it stands');
  looked.entities.forEach((e, i) => assert.equal(e, entities[i]));
});

test('dragging goes all the way, however far the pointer is ahead (SKE-10)', () => {
  const cons = [K('coincident', [P('l', 'a'), O]), D('length', [C('l')], 50)];
  for (const far of [1, 1.5, 3]) for (const deg of [10, 30, 45, 90, 120, 170]) {
    const to = [50 * far * Math.cos(deg * DEG), 50 * far * Math.sin(deg * DEG)], [l] = solve([line('l', [0, 0], [50, 0])], cons, { drag: [{ ref: P('l', 'b'), to }], analyse: false }).entities;
    near(Math.atan2(l.b[1], l.b[0]) / DEG, deg, 0.05, `${far} x ${deg}`);
    near(Math.hypot(...l.b), 50, 1e-6);
  }
});

test('dragging stops where a side is used up: no round corner turns over', () => {
  const pts = [[0, 0], [40, 0], [40, 18], [20, 18], [20, 40], [0, 40]];
  let made = 0, entities = pts.map((p, i) => line('l' + i, p, pts[(i + 1) % 6])), cons = [...pts.flatMap((_, i) => [K('coincident', [P('l' + i, 'b'), P('l' + (i + 1) % 6, 'a')]), K(i % 2 ? 'vertical' : 'horizontal', [C('l' + i)])]), K('coincident', [P('l0', 'a'), O])];
  pts.forEach((_, i) => { ({ entities, cons } = filletCorner(entities, cons, P('l' + i, 'a'), 2, p => p + 'h' + (++made))); });
  entities = solve(entities, cons).entities;
  for (const [ref, way] of [[P('l2', 'b'), [6, 1]], [P('l3', 'b'), [1, -6]], [P('l1', 'b'), [-5, 4]], [C('l3'), [6, 1]], [C('l2'), [1, -5]]]) {
    const id = ref.e, refs = ref.k ? [ref] : dragRefs(get(entities, id)), from = refs.map(q => pointOfRef(entities, q)), drag = new SketchDrag(entities, cons, value, refs);
    let now;
    for (let i = 1; i <= 15; i++) {
      now = drag.to(from.map(p => [p[0] + way[0] * i, p[1] + way[1] * i]));
      now.filter(e => e.t === 'arc').forEach(e => near(sweepOf(e), Math.PI / 2, 1e-5, id + ', move ' + i));
    }
    assert.deepEqual(solve(now, cons, { iterations: -1 }).analysis.conflicts, []);
    assert.equal(areas(now).length, 1);
  }
});

test('a drag session goes on from move to move and holds everything', () => {
  const s = rounded(100, 60, 10), cons = s.cons.filter(c => c !== s.width && c !== s.height), drag = new SketchDrag(s.entities, cons, value, [P('r', 'b')]);
  let now;
  for (let i = 1; i <= 30; i++) now = drag.to([[100 + 10 * i, 50 + 3 * i]]);
  near(box(now), [0, 0, 400, 150], 1e-4);
  assert.deepEqual(solve(now, cons, { iterations: -1 }).analysis.conflicts, []);
});

test('a curve is grasped as a whole; a defined one stays', () => {
  const s = { id: 's', t: 'spline', pts: [[0, 0], [10, 8], [20, 3], [30, 9]] }, refs = dragRefs(s);
  assert.deepEqual(refs.map(r => r.k), ['a', 'p1', 'p2', 'b']);
  const moved = solve([s], [], { drag: refs.map((ref, i) => ({ ref, to: [s.pts[i][0] + 5, s.pts[i][1] - 2] })), analyse: false }).entities[0];
  s.pts.forEach((p, i) => near(moved.pts[i], [p[0] + 5, p[1] - 2]));
  const c = solve([circle('c', [0, 0], 5)], [], { drag: [{ ref: C('c'), to: [9, 0] }], analyse: false }).entities[0];
  near([...c.c, c.r], [0, 0, 9], 1e-6);
  const held = [K('coincident', [P('c', 'c'), O]), D('radius', [C('c')], 5)], still = [circle('c', [0, 0], 5)];
  assert.equal(solve(still, held, { drag: [{ ref: C('c'), to: [9, 0] }], analyse: false }).entities[0], still[0]);
});

test('a constraint that could only be met by a line or a circle without a size is a conflict', () => {
  const both = solve([line('a', [0, 0], [40, 0])], [K('horizontal', [C('a')]), K('vertical', [C('a')])]);
  assert.equal(both.analysis.conflicts.length, 1);
  assert.deepEqual([get(both.entities, 'a').a, get(both.entities, 'a').b], [[0, 0], [40, 0]]);
  const round = solve([line('a', [0, 0], [40, 0]), circle('c', [20, 0], 5)], [K('fix', [C('a')]), K('fix', [P('c', 'c')]), K('tangent', [C('a'), C('c')])]);
  assert.equal(round.analysis.conflicts.length, 1);
  assert.equal(get(round.entities, 'c').r, 5);
});

test('fix keeps splines, ellipses and arcs where they are (SKE-12)', () => {
  const list = [{ id: 's', t: 'spline', pts: [[1, 2], [10, 8], [20, 3]] }, { id: 'e', t: 'ellipse', c: [40, 5], rx: 9, ry: 4, rot: 0.3 }, arc('a', [70, 0], 8, 10, 100)];
  const old = list.map(e => K('fix', [C(e.id)], { at: [] })), res = solve(list, old);
  res.entities.forEach((e, i) => assert.equal(e, list[i]));
  assert.equal(res.analysis.dof, 0);
  const cons = list.map(e => K('fix', [C(e.id)], { at: valuesOf(e) })), pulled = solve(list, cons, { drag: [{ ref: P('s', 'p1'), to: [50, 50] }] });
  pulled.entities.forEach((e, i) => assert.equal(e, list[i]));
  assert.equal(pulled.analysis.point.get('s.p1'), 'defined');
});

test('points on ellipses and splines; tangents at their ends', () => {
  const list = [{ id: 'e', t: 'ellipse', c: [0, 0], rx: 20, ry: 10, rot: 0 }, point('p', [25, 9]), { id: 's', t: 'spline', pts: [[30, 0], [40, 10], [55, 4]] }, line('l', [10, -20], [28, -2])];
  const cons = [K('fix', [C('e')], { at: [0, 0, 20, 10, 0] }), K('onCurve', [P('p', 'p'), C('e')]), K('coincident', [P('l', 'b'), P('s', 'a')]), K('tangent', [C('l'), C('s')])], res = solve(list, cons);
  clean(res, cons);
  const [x, y] = get(res.entities, 'p').p;
  near((x / 20) ** 2 + (y / 10) ** 2, 1, 1e-9);
  const s = get(res.entities, 's').pts, l = get(res.entities, 'l');
  near(l.b, s[0]);
  near((l.b[0] - l.a[0]) * (s[1][1] - s[0][1]) - (l.b[1] - l.a[1]) * (s[1][0] - s[0][0]), 0, 1e-5);
  assert.ok((l.b[0] - l.a[0]) * (s[1][0] - s[0][0]) + (l.b[1] - l.a[1]) * (s[1][1] - s[0][1]) > 0, 'the spline goes on, it does not turn back');
});

test('normal: a line at a right angle to a circle goes through its centre', () => {
  const list = [circle('c', [0, 0], 10), line('l', [10, 1], [25, 9])], cons = [K('fix', [C('c')], { at: [0, 0, 10] }), K('onCurve', [P('l', 'a'), C('c')]), K('normal', [C('l'), C('c')])], res = solve(list, cons), l = get(res.entities, 'l');
  clean(res, cons);
  near(l.a[0] * l.b[1] - l.a[1] * l.b[0], 0, 1e-6);
  near(Math.hypot(...l.a), 10, 1e-6);
});

test('a constraint on a virtual corner', () => {
  const list = [line('l', [0, 0], [30, 0]), line('m', [40, 10], [40, 30]), point('p', [35, 5])], corner = { e: 'l', e2: 'm', k: 'x' };
  const cons = [K('horizontal', [C('l')]), K('vertical', [C('m')]), K('coincident', [P('l', 'a'), O]), K('coincident', [corner, P('p', 'p')]), D('distance', [P('l', 'a'), corner], 50)], res = solve(list, cons);
  clean(res, cons);
  near(get(res.entities, 'p').p, [50, 0]);
  near(pointOfRef(res.entities, corner), [50, 0]);
  near(measure(res.entities, cons[4]), 50);
});

test('the other side of a line (flip)', () => {
  const list = [line('l', [0, 0], [30, 0]), point('p', [10, 5])], d = D('distance', [P('p', 'p'), C('l')], 5), cons = [K('fix', [C('l')], { at: [0, 0, 30, 0] }), d];
  near(get(solve(list, cons, { flip: [d.id] }).entities, 'p').p, [10, -5], 1e-5);
  const h = D('hdistance', [P('l', 'a'), P('p', 'p')], 10);
  near(get(solve(list, [cons[0], h], { flip: [h.id] }).entities, 'p').p, [-10, 5], 1e-5);
});

test('what does not fit is an error, not a crash', () => {
  const list = [line('l', [0, 0], [30, 0]), circle('c', [0, 0], 5), { id: 'e', t: 'ellipse', c: [0, 0], rx: 3, ry: 2, rot: 0 }];
  assert.ok(!fits(list, K('parallel', [C('l'), C('c')])));
  assert.ok(!fits(list, K('radius', [C('e')])));
  assert.ok(!fits(list, K('nonsense', [C('e')])));
  assert.ok(fits(list, K('concentric', [C('c'), C('e')])));
  const cons = [K('parallel', [C('l'), C('c')]), D('length', [C('l')], 0), D('length', [C('l')], -3), D('angle', [C('l'), C('e')], 200), K('nonsense', [C('l')]), { id: 'x', type: 'coincident' }];
  assert.deepEqual(solve(list, cons).analysis.errors.map(e => e.reason), ['kind', 'value', 'value', 'value', 'kind', 'kind']);
});

// ---- speed ----

/** A comb of n lines in one closed chain, joined by coincidences, level and upright lines in turn: one group of constraints with free lengths. */
function comb(n) {
  const at = [];
  for (let i = 0; i < n / 4; i++) at.push([i * 20, 0], [i * 20, 30 + (i % 5) * 4], [i * 20 + 10, 30 + (i % 5) * 4], [i * 20 + 10, 0]);
  const entities = at.map((p, i) => line('c' + i, p, at[(i + 1) % n])), cons = entities.map((e, i) => K('coincident', [P(e.id, 'b'), P('c' + (i + 1) % n, 'a')]));
  for (let i = 0; i < n / 2; i++) cons.push(K(i % 2 ? 'horizontal' : 'vertical', [C('c' + i)]));
  return { entities, cons };
}
const median = list => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
const timed = (n, fn) => median(Array.from({ length: n }, (_, i) => { const t = performance.now(); fn(i); return performance.now() - t; }));

test('200 lines with 300 constraints: a move of a drag stays below 16 ms (SKE-6, PER-9)', t => {
  const { entities, cons } = comb(200);
  assert.equal(cons.length, 300);
  let now = solve(entities, cons).entities;
  const single = timed(15, i => { now = solve(now, cons, { drag: [{ ref: P('c41', 'b'), to: [210 + i * 3, 40 + i * 2] }], analyse: false, iterations: 20 }).entities; });
  const drag = new SketchDrag(now, cons, value, [P('c41', 'b')]), session = timed(15, i => { now = drag.to([[255 + i * 3, 70 + i * 2]]); });
  assert.deepEqual(solve(now, cons, { iterations: -1 }).analysis.conflicts, []);
  near(get(now, 'c41').b, [297, 98], 1e-3);
  const whole = timed(5, () => solve(now, cons)), change = timed(5, i => solve(now, [...cons, D('length', [C('c0')], 31 + i)]));
  t.diagnostic(`one move by solveSketch ${single.toFixed(1)} ms, by a session ${session.toFixed(1)} ms, analysis ${whole.toFixed(1)} ms, a changed dimension ${change.toFixed(1)} ms`);
  assert.ok(single < 16, `solveSketch ${single} ms`);
  assert.ok(session < 16, `session ${session} ms`);
  assert.ok(change < 120, `change ${change} ms`);
});

test('300 lines with 900 constraints in rectangles solve in a moment', t => {
  const entities = [], cons = [];
  for (let i = 0; i < 75; i++) { const x = (i % 10) * 30 + 5, y = Math.floor(i / 10) * 30 + 5, r = rect(x, y, x + 20, y + 15); entities.push(...r.entities); cons.push(...r.cons, D('length', [C(r.entities[0].id)], 20), D('length', [C(r.entities[1].id)], 15), D('hdistance', [O, P(r.entities[0].id, 'a')], x), D('vdistance', [O, P(r.entities[0].id, 'a')], y)); }
  const k = cons.find(c => c.type === 'length'), ms = timed(5, i => { k.value = String(25 + i); clean(solve(entities, cons), cons); });
  t.diagnostic(`${ms.toFixed(1)} ms`);
  assert.ok(ms < 60);
});

test('the moves of one drag go on from each other, and a change in between is seen', () => {
  const r = rect(0, 0, 40, 20, 'g'), width = D('length', [C('g_0')], 40), cons = [...r.cons, K('coincident', [P('g_0', 'a'), O]), width], ref = P('g_2', 'a');
  const pull = (es, to) => solve(es, cons, { drag: [{ ref, to }], analyse: false }).entities, corner = es => get(es, 'g_2').a;
  let es = pull(r.entities, [50, 30]);
  near(corner(es), [40, 30], 1e-4);
  es = pull(es, [50, 35]);
  near(corner(es), [40, 35], 1e-4);
  // a value typed, a dimension made driven, an entity changed by hand: the next move knows
  width.value = '60';
  es = pull(solve(es, cons).entities, [50, 36]);
  near(corner(es), [60, 36], 1e-4);
  width.driven = true;
  es = pull(es, [50, 37]);
  near(corner(es), [50, 37], 1e-4);
  es.forEach(e => { e.a = [e.a[0], e.a[1] / 2]; e.b = [e.b[0], e.b[1] / 2]; });
  es = pull(es, [50, 18.5]);
  near(corner(es), [50, 18.5], 1e-4);
  near(get(es, 'g_0').b, [50, 0], 1e-4);
});

test('a size there is no room for is left out alone: no arc runs the long way round, no corner comes apart', () => {
  for (const steps of [1, 5, 25]) {
    const w = Array.from({ length: steps }, (_, i) => 15 + i % 7), h = w.map(v => v + 3), pts = [[0, 0]];
    let x = w.reduce((a, b) => a + b, 0), y = 0, made = 0;
    pts.push([x, 0]);
    w.forEach((v, i) => { y += h[i]; pts.push([x, y]); x -= v; pts.push([x, y]); });
    const N = pts.length, sizes = [...h.map((v, i) => D('length', [C('l' + (1 + 2 * i))], v)), ...w.map((v, i) => D('length', [C('l' + (2 + 2 * i))], v))], width = sizes[steps].id;
    let entities = pts.map((p, i) => line('l' + i, p, pts[(i + 1) % N])), cons = [...pts.flatMap((_, i) => [K('coincident', [P('l' + i, 'b'), P('l' + (i + 1) % N, 'a')]), K(i % 2 ? 'vertical' : 'horizontal', [C('l' + i)])]), K('coincident', [P('l0', 'a'), O]), ...sizes];
    pts.forEach((_, i) => { ({ entities, cons } = filletCorner(entities, cons, P('l' + i, 'a'), 2, p => p + 'f' + (++made))); });
    entities = solve(entities, cons).entities;
    const none = cons.map(c => (c.id === width ? { ...c, value: '3' } : c)), res = solve(entities, none);      // two corners of 2 do not fit into 3
    assert.deepEqual(res.analysis.conflicts, [width], steps + ' steps');
    res.entities.forEach((e, i) => assert.equal(e, entities[i]));
    // why: what is around that side, not the whole outline
    const [why] = explainConflicts(res.entities, none, value, res.analysis);
    assert.ok(why.set.length < 25 && why.dimensions.some(d => none.find(c => c.id === d.id).type === 'radius'), `${steps} steps: ${why.set.map(i => types({ analysis: { conflicts: [i] } }, none))}`);
    const fits = none.map(c => (c.id === width ? { ...c, value: '4.5' } : c)), small = solve(entities, fits);
    clean(small, fits);
    small.entities.filter(e => e.t === 'arc').forEach(e => near(sweepOf(e), Math.PI / 2));
  }
});

test('a side with a free size gives way before the side next to it is used up', () => {
  // four steps of 16, the first three widths are free: 20 more for the last one would leave less than nothing of its neighbour
  const pts = [[0, 0], [64, 0], ...[0, 1, 2, 3].flatMap(i => [[64 - 16 * i, 20 * (i + 1)], [48 - 16 * i, 20 * (i + 1)]])], N = pts.length, width = D('length', [C('l8')], 16);
  let made = 0, entities = pts.map((p, i) => line('l' + i, p, pts[(i + 1) % N]));
  let cons = [...pts.flatMap((_, i) => [K('coincident', [P('l' + i, 'b'), P('l' + (i + 1) % N, 'a')]), K(i % 2 ? 'vertical' : 'horizontal', [C('l' + i)])]), K('coincident', [P('l0', 'a'), O]), ...[1, 3, 5, 7].map(i => D('length', [C('l' + i)], 20)), width];
  pts.forEach((_, i) => { ({ entities, cons } = filletCorner(entities, cons, P('l' + i, 'a'), 2, p => p + 'g' + (++made))); });
  const more = cons.map(c => (c.id === width.id ? { ...c, value: '40' } : c)), res = solve(solve(entities, cons).entities, more);
  clean(res, more);
  assert.ok(isMet(res.entities, more.find(c => c.id === width.id), 40));
  res.entities.forEach(e => (e.t === 'arc' ? near(sweepOf(e), Math.PI / 2) : assert.ok(Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) > 0.1, e.id + ' is still there')));
});

test('what is dimensioned to a curve of the model stays on its side when the model changes', () => {
  const used = (w, h) => [line('u', [w, 0], [w, h], { use: true }), line('v', [w, h], [0, h], { use: true }), circle('r', [w - 20, h - 20], 6, { use: true })], hole = circle('c', [35, 25], 2), slot = line('s', [20 + 6, 0], [20 + 6, 9]);
  const before = [...used(40, 30), hole, slot], cons = [D('distance', [P('c', 'c'), C('u')], 5), D('distance', [P('c', 'c'), C('v')], 5), D('radius', [C('c')], 2), K('tangent', [C('s'), C('r')]), K('vertical', [C('s')])];
  clean(solve(before, cons), cons);
  for (const [w, h] of [[60, 30], [36, 30], [30, 20], [30, 60], [5, 400]]) {
    const now = [...used(w, h), hole, slot], res = solve(now, cons, { before });
    clean(res, cons, `${w} x ${h}`);
    near(get(res.entities, 'c').c, [w - 5, h - 5], 1e-5, `${w} x ${h}: the hole`);
    near(get(res.entities, 's').a[0], w - 20 + 6, 1e-5, `${w} x ${h}: the right side of the ring`);
    now.slice(0, 3).forEach((e, i) => assert.equal(res.entities[i], e, 'the curves of the model are where the model has them'));
  }
  // an edge that comes the other way round is the same edge
  const turned = [line('u', [30, 30], [30, 0], { use: true }), ...used(30, 30).slice(1), hole, slot];
  near(get(solve(turned, cons, { before }).entities, 'c').c, [25, 25], 1e-5);
});
