/* The editing tools of the sketch: the geometry they make, and that every constraint and dimension that still holds is kept (and holds after solving). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isMet, measure, valuesOf } from '../../src/MatShape/wwwroot/js/cad/sketchsolve.js';
import { arcSlot, chamferCorner, circle3, circularPattern, extend, filletCorner, linearPattern, midLine, mirror, offset, polygon, rect3, repattern, slot, split, transform, trim, without } from '../../src/MatShape/wwwroot/js/cad/sketchtools.js';
import { C, D, K, O, P, arc, areas, box, circle, clean, get, id, line, near, point, rect, solve, value } from './sketch-helpers.mjs';

const nid = () => id('e'), DEG = Math.PI / 180, len = l => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
const ends = a => [[a.c[0] + a.r * Math.cos(a.a0), a.c[1] + a.r * Math.sin(a.a0)], [a.c[0] + a.r * Math.cos(a.a1), a.c[1] + a.r * Math.sin(a.a1)]];
const sweep = a => { let s = a.a1 - a.a0; while (s <= 0) s += 2 * Math.PI; while (s > 2 * Math.PI) s -= 2 * Math.PI; return s / DEG; };
const type = (cons, t) => cons.filter(c => c.type === t);
/** Solved: nothing in conflict, and what the tool made holds as it stands (the tool did not move anything the solver has to correct). */
function good(res, what = '') {
  assert.ok(res, what + ' gives a result');
  const now = solve(res.entities, res.cons);
  clean(now, res.cons, what);
  now.entities.forEach((e, i) => near(valuesOf(e), valuesOf(res.entities[i]), 1e-5, `${what} ${e.id} moved: ${valuesOf(e)} from ${valuesOf(res.entities[i])},`));
  return now;
}

// ---- trim ----

test('trim at tangent points: a belt round two circles (SKE-7)', () => {
  // the ends of the lines are where the solver would leave them: up to a millionth beside the circle
  let n = 0;
  for (let k = 0; k < 100; k++) {
    const r1 = 10 + k * 0.37, r2 = 25 - k * 0.11, d = 60 + k, a = Math.acos((r1 - r2) / d), gap = 10 ** -(7 + k % 6), at = (x, r, s) => [x + (r + gap) * Math.cos(s * a), (r + gap) * Math.sin(s * a)];
    const list = [circle('A', [0, 0], r1), circle('B', [d, 0], r2), line('t', at(0, r1, 1), at(d, r2, 1)), line('u', at(0, r1, -1), at(d, r2, -1))];
    const cons = [K('tangent', [C('t'), C('A')]), K('tangent', [C('t'), C('B')]), K('tangent', [C('u'), C('A')]), K('tangent', [C('u'), C('B')]), K('onCurve', [P('t', 'a'), C('A')]), K('onCurve', [P('u', 'a'), C('A')]), K('onCurve', [P('t', 'b'), C('B')]), K('onCurve', [P('u', 'b'), C('B')]), D('radius', [C('A')], r1), D('diameter', [C('B')], 2 * r2)];
    let res = trim(list, cons, 'A', [r1, 0], nid);
    assert.equal(get(res.entities, 'A')?.t, 'arc', `belt ${k}: the circle becomes an arc`);
    res = trim(res.entities, res.cons, 'B', [d - r2, 0], nid);
    const [A, B] = [get(res.entities, 'A'), get(res.entities, 'B')];
    assert.ok(A?.t === 'arc' && B?.t === 'arc', 'belt ' + k);
    near(sweep(A) + sweep(B), 360, 1e-2);
    const now = solve(res.entities, res.cons);
    clean(now, res.cons, 'belt ' + k);
    assert.equal(areas(now.entities).length, 1, 'one closed outline');
    assert.equal(type(res.cons, 'coincident').length, 4, 'the arcs end on the ends of the lines');
    assert.equal(type(res.cons, 'radius').length + type(res.cons, 'diameter').length, 2);
    n++;
  }
  assert.equal(n, 100);
});

test('trim: a spline, an ellipse, a rectangle and a polygon cut too', () => {
  const l = line('l', [-30, 0], [30, 0]);
  const cutters = {
    spline: { id: 'f', t: 'spline', pts: [[-10, -10], [-8, 4], [8, 6], [10, -10]] }, ellipse: { id: 'f', t: 'ellipse', c: [0, 0], rx: 12, ry: 5, rot: 0.3 },
    rect: { id: 'f', t: 'rect', a: [-9, -9], b: [9, 9] }, polygon: { id: 'f', t: 'polygon', c: [0, 0], r: 10, n: 6, rot: 0 },
  };
  for (const [what, f] of Object.entries(cutters)) {
    const res = trim([l, f], [], 'l', [0, 0], nid);
    assert.equal(res.entities.filter(e => e.t === 'line').length, 2, what);
    good(res, what);
    assert.ok(Math.abs(get(res.entities, 'l').b[0]) < 13, what);
  }
});

test('trim: splines and ellipses are cut themselves, their form stays', () => {
  const s = { id: 's', t: 'spline', pts: [[0, 0], [10, 12], [25, 3], [40, 15], [55, 0]] }, l = line('l', [30, -20], [30, 40]), cons = [K('coincident', [P('s', 'a'), O]), K('fix', [P('s', 'p1')], { at: [10, 12] })];
  const res = trim([s, l], cons, 's', [45, 12], nid), left = get(res.entities, 's');
  near(left.pts[0], [0, 0]); near(left.pts[left.pts.length - 1][0], 30, 1e-6);
  assert.deepEqual(res.cons.map(c => c.type).sort(), ['coincident', 'fix', 'onCurve']);
  assert.equal(res.cons.find(c => c.type === 'onCurve').refs[0].k, 'b');
  good(res);
  // the points of the old curve lie on the new one
  assert.ok(isMet([left, point('q', [10, 12])], K('onCurve', [P('q', 'p'), C('s')]), 0, 2e-3));
  const e = trim([{ id: 'e', t: 'ellipse', c: [0, 0], rx: 20, ry: 10, rot: 0 }, line('m', [-30, 0], [30, 0])], [], 'e', [0, -10], nid), half = get(e.entities, 'e');
  assert.equal(half.t, 'spline');
  near(half.pts[0], [20, 0], 1e-6); near(half.pts[half.pts.length - 1], [-20, 0], 1e-6);
  for (const [x, y] of half.pts) near((x / 20) ** 2 + (y / 10) ** 2, 1, 1e-6);
});

test('trim keeps the dimensions that still hold (SKE-8)', () => {
  // a circle stays 20 in diameter
  const c = [circle('c', [0, 0], 10), line('l', [-30, 4], [30, 4])], dia = D('diameter', [C('c')], 20);
  const res = trim(c, [dia, K('coincident', [P('c', 'c'), O]), K('fix', [C('l')], { at: [-30, 4, 30, 4] })], 'c', [0, 10], nid);
  assert.ok(res.cons.some(k => k.id === dia.id));
  assert.ok(res.cons.some(k => k.type === 'coincident'), 'the centre stays on the origin');
  near(measure(res.entities, dia), 20);
  good(res);
  assert.equal(solve(res.entities, res.cons).analysis.dof, 0);
  // the radius of an arc, the distance of a line and the distances of the end that stays
  const a = [arc('a', [0, 0], 15, 0, 180), line('l', [0, 0], [0, 30])], r = D('radius', [C('a')], 15), arcRes = trim(a, [r], 'a', [-10, 10], nid);
  assert.ok(arcRes.cons.some(k => k.id === r.id));
  near(sweep(get(arcRes.entities, 'a')), 90, 1e-6);
  const m = [line('m', [0, 20], [50, 20]), line('b', [0, 0], [50, 0]), line('x', [30, -10], [30, 30])], dist = D('distance', [C('b'), C('m')], 20), h = D('hdistance', [O, P('m', 'a')], 5), far = D('hdistance', [O, P('m', 'b')], 50), whole = D('length', [C('m')], 50);
  m[0].a[0] = 5;
  const cut = trim(m, [dist, h, far, whole, K('horizontal', [C('m')]), K('horizontal', [C('b')])], 'm', [45, 20], nid), left = cut.cons.map(k => k.id);
  assert.ok(left.includes(dist.id) && left.includes(h.id), 'they still hold');
  assert.ok(!left.includes(far.id) && !left.includes(whole.id), 'the end they measured is gone');
  good(cut);
});

test('trim and delete: what hangs on a point that goes away goes on from the point it lay on', () => {
  const start = [circle('k', [0, 0], 30), { ...line('axis', [0, 0], [40, 0]), cons: true }, circle('h', [20, 5], 2)];
  const cons = [K('coincident', [P('k', 'c'), O]), K('coincident', [P('axis', 'a'), P('k', 'c')]), K('horizontal', [C('axis')]), D('hdistance', [P('axis', 'a'), P('h', 'c')], 20), D('vdistance', [P('axis', 'a'), P('h', 'c')], 5), D('radius', [C('h')], 2)];
  const pattern = circularPattern(start, cons, ['h'], P('axis', 'a'), { count: 6 }, nid);
  for (const after of [trim(pattern.entities, pattern.cons, 'axis', [10, 0], nid), without(pattern.entities, pattern.cons, ['axis'], nid)]) {
    const wanted = ['hdistance', 'vdistance', 'cpattern'];
    assert.deepEqual(after.cons.filter(c => wanted.includes(c.type)).map(c => [c.type, c.refs[0]]), wanted.map(type => [type, P('k', 'c')]));
    const { entities, analysis } = solve(after.entities, after.cons.map(c => (c.type === 'hdistance' ? { ...c, value: '25' } : c)));
    assert.deepEqual(analysis.conflicts, []);
    entities.filter(e => e.t === 'circle' && e.id !== 'k').forEach(e => near(Math.hypot(...e.c), Math.hypot(25, 5)));
  }
});

test('trim: a notch keeps its two halves in line (SKE-8)', () => {
  const r = rect(0, 0, 60, 30, 'r'), cutters = [line('n0', [20, 15], [20, 40]), line('n1', [40, 15], [40, 40]), line('n2', [20, 15], [40, 15])];
  const w = D('length', [C('r_2')], 60), h = D('length', [C('r_1')], 30);
  let cons = [...r.cons, K('coincident', [P('r_0', 'a'), O]), w, h, K('coincident', [P('n0', 'a'), P('n2', 'a')]), K('coincident', [P('n1', 'a'), P('n2', 'b')]), K('horizontal', [C('n2')]), K('vertical', [C('n0')]), K('vertical', [C('n1')]), D('hdistance', [O, P('n0', 'a')], 20), D('length', [C('n2')], 20), D('vdistance', [O, P('n0', 'a')], 15)];
  let res = trim([...r.entities, ...cutters], cons, 'r_2', [30, 30], nid);
  res = trim(res.entities, res.cons, 'n0', [20, 38], nid); res = trim(res.entities, res.cons, 'n1', [40, 38], nid);
  good(res);
  assert.equal(solve(res.entities, res.cons).analysis.dof, 0, 'fully defined as before');
  near(areas(res.entities)[0], 60 * 30 - 20 * 15, 1e-6);
  // the width was the length of the side that is in two pieces now: it still holds the whole
  const kept = res.cons.find(c => c.id === w.id);
  assert.equal(kept.type, 'distance');
  kept.value = '80'; h.value = '40';
  const now = solve(res.entities, res.cons.map(c => (c.id === h.id ? { ...c, value: '40' } : c)));
  clean(now, res.cons);
  near(box(now.entities), [0, 0, 80, 40], 1e-6);
  near(areas(now.entities)[0], 80 * 40 - 20 * 25, 1e-5);
});

test('trim: without crossings the curve goes; what was joined through it stays joined', () => {
  const list = [line('a', [0, 0], [10, 0]), line('b', [10, 0], [20, 5]), line('c', [10, 0], [10, 20])], cons = [K('coincident', [P('a', 'b'), P('b', 'a')]), K('coincident', [P('a', 'b'), P('c', 'a')]), D('length', [C('a')], 10)];
  const res = trim(list, cons, 'a', [5, 0], nid);
  assert.deepEqual(res.entities.map(e => e.id), ['b', 'c']);
  assert.equal(res.cons.length, 1);
  assert.deepEqual(new Set(res.cons[0].refs.map(r => r.e)), new Set(['b', 'c']));
});

test('trim: a fixed curve stays fixed; tangents and middles go where they belong', () => {
  const list = [line('l', [0, 0], [50, 0]), arc('a', [50, 10], 10, -90, 90), line('x', [20, -5], [20, 5]), line('y', [30, -5], [30, 5]), point('m', [25, 0])];
  const cons = [K('coincident', [P('l', 'b'), P('a', 's')]), K('tangent', [C('l'), C('a')]), K('midpoint', [P('m', 'p'), C('l')]), K('horizontal', [C('l')])], res = trim(list, cons, 'l', [25, 0], nid), second = res.entities[1];
  near([...second.a, ...second.b], [30, 0, 50, 0]);
  assert.equal(type(res.cons, 'tangent')[0].refs[0].e, second.id, 'the arc goes on from the second piece');
  assert.deepEqual(type(res.cons, 'midpoint')[0].refs.slice(1).map(r => r.e), ['l', second.id]);
  assert.equal(type(res.cons, 'horizontal').length, 2);
  good(res);
  const fixed = trim(list.slice(0, 3), [K('fix', [C('l')], { at: [0, 0, 50, 0] })], 'l', [40, 0], nid);
  assert.deepEqual(fixed.cons.map(c => [c.type, c.at]), [['fix', [0, 0, 20, 0]]]);
});

// ---- extend and split ----

test('extend goes to the next curve', () => {
  const list = [line('l', [0, 0], [10, 0]), line('w', [30, -10], [30, 10]), circle('c', [60, 0], 10), arc('a', [0, 40], 10, 0, 90), line('v', [-20, 20], [-20, 60]), line('q', [-7, 20], [-7, 60])];
  const cons = [K('horizontal', [C('l')]), D('length', [C('l')], 10), D('radius', [C('a')], 10)];
  let res = extend(list, cons, 'l', [8, 0], nid);
  near(get(res.entities, 'l').b, [30, 0]);
  assert.deepEqual(res.cons.map(c => c.type), ['horizontal', 'radius', 'onCurve'], 'the length is another one now');
  good(res);
  res = extend(res.entities.filter(e => e.id !== 'w'), [], 'l', [29, 0], nid);
  near(get(res.entities, 'l').b, [50, 0]);
  assert.equal(extend(list, cons, 'l', [1, 0], nid), null, 'nothing that way');
  res = extend(list, cons, 'a', [0, 50], nid);
  near(ends(get(res.entities, 'a'))[1], [-7, 40 + Math.sqrt(51)]);
  good(res);
  // to the end of another line: the two ends are joined
  const corner = extend([line('l', [0, 0], [10, 0]), line('w', [30, 0], [30, 10])], [], 'l', [9, 0], nid);
  assert.deepEqual(corner.cons.map(c => [c.type, c.refs.map(r => r.k)]), [['coincident', ['b', 'a']]]);
});

test('split makes two that stay together', () => {
  const list = [line('l', [0, 0], [40, 0]), line('x', [25, -5], [25, 5])], len40 = D('length', [C('l')], 40), cons = [K('horizontal', [C('l')]), K('coincident', [P('l', 'a'), O]), len40, K('fix', [C('x')], { at: [25, -5, 25, 5] })];
  let res = split(list, cons, 'l', [10, 1], nid), [a, b] = res.entities;
  near([...a.b, ...b.a, ...b.b], [10, 0, 10, 0, 40, 0]);
  good(res);
  assert.equal(solve(res.entities, res.cons).analysis.dof, 1, 'the place of the split is free');
  len40.value = '60';
  const longer = solve(res.entities, res.cons.map(c => (c.id === len40.id ? { ...c, value: '60' } : c)));
  near(longer.entities[1].b, [60, 0]);
  len40.value = '40';
  res = split(list, cons, 'l', [24, 1], nid, { near: 3 });
  near(res.entities[0].b, [25, 0]);
  assert.equal(solve(res.entities, res.cons).analysis.dof, 0, 'held by the crossing');
  const round = split([circle('c', [0, 0], 10)], [D('radius', [C('c')], 10), K('coincident', [P('c', 'c'), O])], 'c', [0, 11], nid);
  assert.deepEqual(round.entities.map(e => [e.t, Math.round(sweep(e))]), [['arc', 180], ['arc', 180]]);
  good(round);
  assert.equal(solve(round.entities, round.cons).analysis.dof, 2);
  const s = split([{ id: 's', t: 'spline', pts: [[0, 0], [10, 12], [25, 3], [40, 15]] }], [], 's', [25, 3], nid);
  assert.deepEqual(s.entities.map(e => e.t), ['spline', 'spline']);
  good(s);
  assert.equal(split(list, cons, 'l', [0, 0], nid), null);
});

// ---- offset ----

test('offset holds its distance all round (SKE-9)', () => {
  const r = rect(0, 0, 40, 20, 'r'), w = D('length', [C('r_0')], 40), h = D('length', [C('r_1')], 20), base = [...r.cons, K('coincident', [P('r_0', 'a'), O]), w, h];
  const o = offset(r.entities, 'r_1', 3, [30, 10], nid), all = [...r.entities, ...o.entities], cons = [...base, ...o.cons];
  near(box(o.entities), [3, 3, 37, 17]);
  good({ entities: all, cons });
  assert.equal(solve(all, cons).analysis.dof, 0);
  w.value = '60'; o.cons.find(c => c.id === o.dimension).value = '5';
  const now = solve(all, cons);
  clean(now, cons);
  near(box(now.entities.slice(4)), [5, 5, 55, 15], 1e-6);
});

test('offset of circles, arcs and rounded corners; to the inside a small corner goes', () => {
  const c = circle('c', [5, 5], 10), o = offset([c], 'c', 4, [30, 0], nid), dim = o.cons.find(k => k.id === o.dimension);
  near(o.entities[0].r, 14);
  near(measure([c, ...o.entities], dim), 4);
  const cons = [D('radius', [C('c')], 10), ...o.cons];
  cons[0].value = '20';
  near(solve([c, ...o.entities], cons).entities[1].r, 24);
  // a rounded rectangle as the fillet makes it
  let s = { entities: rect(0, 0, 100, 60, 'r').entities, cons: rect(0, 0, 100, 60, 'r').cons };
  for (const k of [0, 1, 2, 3]) s = filletCorner(s.entities, s.cons, P('r_' + k, 'b'), 10, nid);
  for (const [d, side, n, size] of [[5, [50, 5], 8, [5, 5, 95, 55]], [5, [50, -5], 8, [-5, -5, 105, 65]], [12, [50, 12], 4, [12, 12, 88, 48]]]) {
    const out = offset(s.entities, 'r_0', d, side, nid), all = { entities: [...s.entities, ...out.entities], cons: [...s.cons, ...out.cons] };
    assert.equal(out.entities.length, n, `offset ${d}: ${n} curves`);
    near(box(out.entities), size);
    const now = good(all, `offset ${d}`);
    assert.equal(now.analysis.dof, solve(s.entities, s.cons).analysis.dof, 'everything of the copy is held');
    const dimension = out.cons.find(k => k.id === out.dimension);
    dimension.value = '3';
    const near3 = solve(all.entities, all.cons);
    clean(near3, all.cons, 'changed to 3');
    near(measure(near3.entities, D('distance', [C('r_0'), { e: dimension.refs[1].e }], 3)), 3, 1e-6);
  }
  assert.equal(offset(rect(0, 0, 10, 10, 'q').entities, 'q_0', 6, [5, 5], nid), null, 'no room');
  const sp = offset([{ id: 's', t: 'spline', pts: [[0, 0], [20, 10], [40, 0]] }], 's', 2, [20, 30], nid);
  for (const p of sp.entities[0].pts) assert.ok(isMet([{ id: 's', t: 'spline', pts: [[0, 0], [20, 10], [40, 0]] }, circle('q', p, 2)], K('tangent', [C('s'), C('q')]), 0, 0.02));
});

// ---- corners ----

test('a sketch fillet leaves the size of the shape alone (SKE-1)', () => {
  const r = rect(0, 0, 40, 20, 'r'), w = D('length', [C('r_0')], 40), h = D('length', [C('r_1')], 20), cons = [...r.cons, K('coincident', [P('r_0', 'a'), O]), w, h];
  let s = { entities: r.entities, cons };
  for (const k of [0, 1, 2, 3]) s = filletCorner(s.entities, s.cons, P('r_' + k, 'b'), 5, nid);
  const now = good(s);
  assert.equal(now.analysis.dof, 0, 'still fully defined');
  near(box(now.entities), [0, 0, 40, 20]);
  near(areas(now.entities)[0], 800 - (4 - Math.PI) * 25, 0.1);
  const wide = solve(s.entities, s.cons.map(c => (c.id === w.id ? { ...c, value: '70' } : c)));
  clean(wide, s.cons);
  near(box(wide.entities), [0, 0, 70, 20], 1e-5);
});

test('a fillet on a rectangle round the origin keeps the centre there (SKE-1)', () => {
  const r = rect(-20, -10, 20, 10, 'r'), diagonal = line('d', [-20, -10], [20, 10], { cons: true });
  const cons = [...r.cons, K('coincident', [P('d', 'a'), P('r_0', 'a')]), K('coincident', [P('d', 'b'), P('r_2', 'a')]), K('midpoint', [O, C('d')]), D('length', [C('r_0')], 40), D('length', [C('r_1')], 20)];
  let s = { entities: [...r.entities, diagonal], cons };
  for (const k of [0, 1, 2, 3]) s = filletCorner(s.entities, s.cons, P('r_' + k, 'b'), 3, nid);
  const now = good(s);
  assert.equal(now.analysis.dof, 0);
  near(box(now.entities.filter(e => !e.cons)), [-20, -10, 20, 10]);
});

test('a fillet keeps equal sides, middles, distances and symmetry to the corner', () => {
  const list = [line('a', [0, 0], [30, 0]), line('b', [30, 0], [30, 30]), line('m', [0, 40], [30, 40]), point('p', [15, 0]), line('x', [30, -20], [50, 0], { cons: true })];
  const cons = [K('coincident', [P('a', 'b'), P('b', 'a')]), K('horizontal', [C('a')]), K('vertical', [C('b')]), K('equal', [C('a'), C('m')]), K('midpoint', [P('p', 'p'), C('a')]), D('vdistance', [P('a', 'b'), P('m', 'b')], 40), D('length', [C('m')], 30), K('fix', [P('a', 'a')], { at: [0, 0] })];
  const s = filletCorner(list, cons, P('a', 'b'), 6, nid), now = good(s);
  for (const c of cons.slice(1)) assert.ok(s.cons.some(k => k.id === c.id), c.type + ' is still there');
  near(len(get(now.entities, 'a')), 24);
  assert.equal(s.cons.find(c => c.id === s.radiusId).value, '6');
});

test('fillets between lines and arcs, and arcs and arcs', () => {
  const list = [line('l', [0, 0], [30, 0]), arc('a', [20, 0], 10, 0, 170)];
  const cons = [K('coincident', [P('l', 'b'), P('a', 's')]), D('radius', [C('a')], 10), D('hdistance', [O, P('l', 'b')], 30), K('horizontal', [C('l')]), K('coincident', [P('l', 'a'), O])];
  const s = filletCorner(list, cons, P('l', 'b'), 2, nid), now = good(s), f = s.entities.find(e => e.t === 'arc' && e.r === 2);
  assert.ok(sweep(f) < 180);
  assert.ok(s.entities.some(e => e.t === 'point' && e.cons), 'the corner is a construction point now, a dimension refers to it');
  near(get(now.entities, 'a').c, [20, 0], 1e-5);
  const two = [arc('a', [0, 0], 10, 90, 180), arc('b', [-20, 0], 10, 270, 360)], t = filletCorner(two, [K('coincident', [P('a', 'e'), P('b', 'e')])], P('a', 'e'), 3, nid);
  assert.equal(t, null, 'two arcs that go on from each other have no corner');
  const v = [arc('a', [0, 15], 15, 180, 270), arc('b', [-15, 27], 12, 200, 270)];
  const z = filletCorner(v, [K('coincident', [P('a', 's'), P('b', 'e')])], P('a', 's'), 1, nid);
  good(z);
  assert.equal(z.entities.length, 3);
  assert.equal(filletCorner(list, cons, P('l', 'b'), 400, nid), null, 'too big');
});

test('a corner drawn over edges of the model is rounded like any other', () => {
  const r = rect(0, 0, 40, 30, 'r'), used = r.entities.map((e, i) => ({ ...e, id: 'u' + i, use: true })), cons = [...r.cons, ...r.entities.map((e, i) => K('coincident', [C(e.id), C('u' + i)]))];
  const f = filletCorner([...used, ...r.entities], cons, P('r_0', 'b'), 5, nid);
  assert.ok(f);
  used.forEach(u => assert.ok(f.entities.includes(u)));
  const res = solve(f.entities, f.cons);
  clean(res, f.cons);
  near(get(res.entities, 'r_0').b, [35, 0]);
  near(get(res.entities, 'r_1').a, [40, 5]);
});

test('a sketch chamfer with one or two distances', () => {
  const r = rect(0, 0, 40, 20, 'r'), cons = [...r.cons, K('coincident', [P('r_0', 'a'), O]), D('length', [C('r_0')], 40), D('length', [C('r_1')], 20)];
  let s = chamferCorner(r.entities, cons, P('r_0', 'b'), 5, nid);
  near(areas(good(s).entities)[0], 800 - 12.5);
  assert.equal(solve(s.entities, s.cons).analysis.dof, 0);
  s = chamferCorner(s.entities, s.cons, P('r_1', 'b'), 4, nid, { d2: 8, length: mm => mm + ' ' });
  near(areas(good(s).entities)[0], 800 - 12.5 - 16);
  assert.equal(s.dimensions.length, 2);
  assert.equal(solve(s.entities, s.cons).analysis.dof, 0);
  s.cons.find(c => c.id === s.dimensions[0]).value = '6';
  const now = solve(s.entities, s.cons);
  clean(now, s.cons);
  near(box(now.entities), [0, 0, 40, 20], 1e-6);
});

// ---- mirror ----

test('mirror: every kind of curve follows its original', () => {
  const list = [line('x', [0, -50], [0, 50]), line('l', [5, 0], [20, 8]), circle('c', [30, 10], 5), arc('a', [15, 25], 6, 10, 120), { id: 'e', t: 'ellipse', c: [40, 0], rx: 8, ry: 3, rot: 0.4 }, { id: 's', t: 'spline', pts: [[5, 40], [12, 45], [20, 38]] }, point('p', [9, 9])];
  const m = mirror(list, ['l', 'c', 'a', 'e', 's', 'p'], 'x', nid), entities = [...list, ...m.entities], fix = K('fix', [C('x')], { at: [0, -50, 0, 50] }), cons = [fix, ...m.cons];
  assert.equal(m.entities.length, 6);
  good({ entities, cons });
  assert.equal(solve(entities, cons).analysis.dof, solve(list, [fix]).analysis.dof, 'the copies have nothing free of their own');
  near(sweep(m.entities[2]), 110);
  const moved = solve(entities, cons, { drag: [{ ref: P('s', 'p1'), to: [14, 60] }, { ref: P('a', 'c'), to: [18, 20] }] });
  clean(moved, cons);
  near(moved.entities[11].pts[1], [-14, 60], 1e-3);
  near(moved.entities[9].c, [-moved.entities[3].c[0], moved.entities[3].c[1]], 1e-5);
});

// ---- new shapes ----

test('shapes: what they are and how much of them is free', () => {
  const cases = [
    [circle3([10, 0], [0, 10], [-10, 0], nid), 3], [rect3([0, 0], [30, 10], [0, 20], nid), 5], [midLine([5, 5], [20, 9], nid), 4],
    [polygon([3, 4], [13, 4], 6, nid), 4], [polygon([3, 4], [13, 4], 4, nid, { around: true }), 4], [polygon([3, 4], [13, 9], 7, nid, { around: true }), 4], [polygon([3, 4], [13, 9], 3, nid), 4],
    [arcSlot([0, 0], [30, 0], [0, 12], 4, nid), 6], [arcSlot([0, 0], [30, 0], [-5, 12], 4, nid, { cw: true }), 6], [slot([0, 0], [20, 5], 4, nid), 5],
  ];
  for (const [i, [shape, dof]] of cases.entries()) {
    assert.equal(good(shape, 'shape ' + i).analysis.dof, dof, 'shape ' + i);
    assert.equal(solve(shape.entities, shape.cons).analysis.redundant.length < shape.cons.length, shape.cons.length > 0, 'shape ' + i);
  }
  near([...cases[0][0].entities[0].c, cases[0][0].entities[0].r], [0, 0, 10]);
  near(areas(cases[4][0].entities)[0], 400);
  near(areas(cases[3][0].entities)[0], 6 * 100 * Math.sqrt(3) / 4);
  near(areas(cases[7][0].entities)[0], Math.PI / 4 * (34 ** 2 - 26 ** 2) + Math.PI * 16, 3);
  assert.equal(circle3([0, 0], [1, 1], [2, 2], nid), null);
  assert.equal(rect3([0, 0], [10, 0], [5, 0], nid), null);
  // the clicked points are where the references say
  const m = midLine([5, 5], [20, 9], nid);
  clean(solve(m.entities, [K('coincident', [m.clicks[0], O])]), []);
});

// ---- moving, copying, patterns ----

test('transform: moving and turning a dimensioned shape', () => {
  const r = rect(10, 10, 50, 30, 'r'), out = line('o', [0, 0], [100, 0]), at = D('hdistance', [O, P('r_0', 'a')], 10), tied = K('coincident', [P('r_0', 'a'), P('q', 'p')]), cons = [...r.cons, D('length', [C('r_0')], 40), D('vdistance', [P('r_1', 'a'), P('r_1', 'b')], 20), at, tied, D('distance', [P('r_0', 'a'), C('o')], '5*2')];
  const list = [...r.entities, out, point('q', [10, 10])], ids = r.entities.map(e => e.id), move = transform(list, cons, ids, { move: [5, 7] }, nid);
  near(get(move.entities, 'r_0').a, [15, 17]);
  assert.equal(move.cons.find(c => c.id === at.id).value, '15');
  assert.deepEqual(move.dropped, [tied.id, cons[cons.length - 1].id]);
  assert.equal(at.value, '10', 'the old list is not changed');
  good(move);
  const quarter = transform(list, cons, ids, { turn: Math.PI / 2, about: [10, 10] }, nid);
  assert.equal(quarter.cons.find(c => c.id === r.cons[4].id).type, 'vertical');
  good(quarter);
  const slanted = transform(list, cons, ids, { turn: 0.4, about: [10, 10] }, nid), before = solve(list, cons.slice(0, 10)).analysis.dof;
  good(slanted);
  assert.equal(slanted.cons.filter(c => c.type === 'parallel' || c.type === 'perpendicular').length, 3);
  assert.equal(solve(slanted.entities, slanted.cons.filter(c => !mentionsOther(c, ids))).analysis.dof, before + 1, 'only its angle is new');
});
const mentionsOther = (c, ids) => c.refs.some(r => !ids.includes(r.e));

test('transform: scaling changes the dimensions, a copy has its own', () => {
  const r = rect(0, 0, 40, 20, 'r'), cons = [...r.cons, D('length', [C('r_0')], 40), D('length', [C('r_1')], '#h/2'), D('angle', [C('r_0'), C('r_1')], 90)], ids = r.entities.map(e => e.id);
  const big = transform(r.entities, cons, ids, { scale: 2.5, about: [0, 0] }, nid);
  near(box(big.entities), [0, 0, 100, 50]);
  assert.deepEqual(big.cons.slice(-3).map(c => c.value), ['100', '(#h/2) * 2.5', '90']);
  const copy = transform(r.entities, cons, ids, { move: [100, 0] }, nid, { copy: true });
  assert.equal(copy.entities.length, 8);
  assert.equal(copy.cons.length, 2 * cons.length);
  assert.equal(new Set(copy.cons.map(c => c.id)).size, copy.cons.length);
  assert.equal(copy.ids.length, 4);
  near(box(copy.entities.slice(4)), [100, 0, 140, 20]);
});

test('linear pattern: the copies follow the original and the distance', () => {
  const c = [circle('c', [0, 0], 4), line('l', [-2, 0], [2, 0])], base = [K('coincident', [P('c', 'c'), O]), D('radius', [C('c')], 4), K('fix', [C('l')], { at: [-2, 0, 2, 0] })];
  const p = linearPattern(c, base, ['c', 'l'], [{ count: 4, step: [15, 0] }, { count: 3, step: [0, 12] }], nid), now = good(p);
  assert.equal(p.entities.length, 24);
  assert.equal(now.analysis.dof, 0);
  p.cons.find(k => k.id === p.dimensions[0]).value = '20'; base[1].value = '5';
  const wide = solve(p.entities, p.cons), circles = wide.entities.filter(e => e.t === 'circle');
  clean(wide, p.cons);
  near([...circles[11].c, circles[11].r], [60, 24, 5], 1e-6);
  base[1].value = '4';
  const slant = linearPattern(c, base, ['c'], [{ count: 5, step: [6, 8] }], nid);
  assert.equal(good(slant).analysis.dof, 0);
  near(slant.entities.at(-1).c, [24, 32]);
});

test('circular pattern, other counts, deleted copies', () => {
  const list = [line('l', [10, 0], [20, 0]), arc('a', [20, 0], 3, -90, 90)], base = [K('fix', [C('l')], { at: [10, 0, 20, 0] }), K('fix', [C('a')], { at: valuesOf(list[1]) })], p = circularPattern(list, base, ['l', 'a'], O, { count: 6 }, nid);
  assert.equal(p.entities.length, 12);
  assert.equal(p.cons.at(-1).value, '360/6');
  assert.equal(good(p).analysis.dof, 0);
  near(p.entities[6].a, [-10, 0]);
  const eight = repattern(p.entities, p.cons, p.pattern, [8], nid, { value: '360/8' }), now = solve(eight.entities, eight.cons);
  clean(now, eight.cons);
  assert.equal(eight.entities.length, 16);
  near(get(now.entities, eight.cons.at(-1).refs[1 + 2 * 2].e).a, [0, 10], 1e-6);
  const four = repattern(p.entities, p.cons, p.pattern, [4], nid);
  assert.equal(four.gone.length, 4);
  const left = without(four.entities, four.cons, four.gone, nid);
  good(left);
  // one copy deleted: the others go on
  const less = without(p.entities, p.cons, [p.entities[4].id], nid);
  assert.equal(less.entities.length, 11);
  assert.equal(good(less).analysis.dof, 0);
  assert.equal(without(p.entities, p.cons, ['l'], nid).cons.at(-1).refs.length, 7, 'the arcs stay a pattern');
  assert.ok(!without(p.entities, p.cons, ['l', 'a'], nid).cons.some(c => c.type === 'cpattern'));
  const free = circularPattern(list, [], ['l'], [5, 5], { count: 3, angle: 20 }, nid);
  assert.equal(free.entities.at(-3).t, 'point');
  good(free);
  const lin = linearPattern(list, base, ['l'], [{ count: 3, step: [0, 5] }], nid), five = repattern(lin.entities, lin.cons, lin.pattern, [5], nid);
  near(five.entities.at(-1).a, [10, 20]);
  assert.equal(good(five).analysis.dof, 0);
  const first = without(lin.entities, lin.cons, [lin.entities[2].id], nid);
  assert.ok(!first.cons.some(c => c.type === 'lpattern'), 'without its first copy a pattern of one line says nothing');
});
