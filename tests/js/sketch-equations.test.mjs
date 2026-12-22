/* The equations of the constraints: their derivatives are right (against small differences), and every kind holds what it says after solving. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { System, equations, Joints, pointKeys } from '../../src/MatShape/wwwroot/js/cad/sketcheq.js';
import { gradient } from '../../src/MatShape/wwwroot/js/cad/lsq.js';
import { splineSpans } from '../../src/MatShape/wwwroot/js/cad/curves.js';
import { splineSpan } from '../../src/MatShape/wwwroot/js/cad/sketchcurves.js';
import { C, K, O, P, arc, circle, clean, get, line, near, point, solve, D } from './sketch-helpers.mjs';

const entities = () => [
  line('l', [1, 2], [21, 9]), line('m', [3, 30], [17, 5]), line('n', [-9, -4], [-2, 16]), circle('c', [31, 7], 6), circle('d', [12, -9], 11), arc('a', [40, -12], 9, 20, 130), arc('b', [-21, 6], 5, 200, 310),
  point('p', [7, 13]), point('q', [-3, 18]), { id: 's', t: 'spline', pts: [[0, 40], [9, 47], [21, 42], [30, 50], [41, 44]] }, { id: 'u', t: 'spline', pts: [[3, 60], [12, 52], [24, 63], [33, 57], [40, 66]] },
  { id: 'e', t: 'ellipse', c: [60, 10], rx: 14, ry: 6, rot: 0.4 }, { id: 'f', t: 'ellipse', c: [90, -10], rx: 9, ry: 12, rot: -0.7 }, { id: 'g', t: 'polygon', c: [-40, 0], r: 8, n: 6, rot: 10 }, { id: 'r', t: 'rect', a: [70, 40], b: [90, 55] },
];
const V = { e: 'l', e2: 'm', k: 'x' };
const kinds = [
  ['coincident', [P('l', 'a'), P('m', 'b')]], ['coincident', [P('a', 's'), P('b', 'e')]], ['coincident', [V, P('p', 'p')]], ['coincident', [P('e', 'x0'), P('s', 'p2')]], ['coincident', [P('e', 'y1'), P('l', 'm')]], ['coincident', [P('a', 'm'), P('f', 'x1')]],
  ['coincident', [C('l'), C('m')]], ['coincident', [C('c'), C('a')]], ['coincident', [P('p', 'p'), C('c')]],
  ['onCurve', [P('p', 'p'), C('l')]], ['onCurve', [P('a', 'e'), C('c')]], ['onCurve', [V, C('b')]], ['onCurve', [P('p', 'p'), C('e')]], ['onCurve', [P('q', 'p'), C('s')]],
  ['horizontal', [C('l')]], ['vertical', [C('n')]], ['horizontal', [P('a', 's'), P('c', 'c')]], ['vertical', [C('e')]], ['parallel', [C('l'), C('m')]], ['parallel', [C('l'), C('e')]], ['perpendicular', [C('l'), C('n')]],
  ['equal', [C('l'), C('m')]], ['equal', [C('c'), C('a')]], ['equal', [C('e'), C('f')]], ['equal', [P('l', 'a'), V, P('p', 'p'), P('q', 'p')]], ['concentric', [C('c'), C('e')]],
  ['tangent', [C('l'), C('c')]], ['tangent', [C('c'), C('d')]], ['tangent', [C('c'), C('d')], { inside: true }], ['tangent', [C('l'), C('e')]], ['tangent', [C('l'), C('s')]], ['tangent', [C('c'), C('e')]], ['tangent', [C('s'), C('d')]], ['tangent', [C('e'), C('f')]], ['tangent', [C('s'), C('u')]],
  ['normal', [C('l'), C('c')]], ['normal', [C('l'), C('m')]], ['normal', [C('c'), C('d')]], ['normal', [C('l'), C('e')]], ['normal', [C('n'), C('s')]],
  ['midpoint', [P('p', 'p'), C('l')]], ['midpoint', [P('p', 'p'), C('a')]], ['midpoint', [P('p', 'p'), V, P('a', 's')]], ['fix', [C('a')], { at: [1, 2, 3, 0.5, null] }], ['fix', [V], { at: [4, 5] }],
  ['symmetric', [P('p', 'p'), P('q', 'p'), C('l')]], ['symmetric', [C('m'), C('n'), C('l')]], ['symmetric', [C('m'), C('n'), C('l')], { ends: true }], ['symmetric', [C('c'), C('d'), C('l')]], ['symmetric', [C('a'), C('b'), C('l')], { ends: true }], ['symmetric', [C('e'), C('f'), C('l')]], ['symmetric', [C('s'), C('u'), C('l')]],
  ['distance', [P('l', 'a'), P('p', 'p')]], ['distance', [P('p', 'p'), C('l')]], ['distance', [C('l'), C('n')]], ['distance', [V, P('q', 'p')]], ['hdistance', [P('a', 's'), P('p', 'p')]], ['vdistance', [O, P('p', 'p')]], ['length', [C('l')]], ['radius', [C('a')]], ['diameter', [C('c')]], ['radius', [C('g')]],
  ['angle', [C('l'), C('m')]], ['angle', [C('l'), C('m')], { flip: true }], ['angle', [C('l'), C('e')]], ['arclength', [C('a')]], ['width', [C('r')]], ['height', [C('r')]], ['offset', [C('l'), C('m'), C('c'), C('d')]],
  ['lpattern', [C('l'), C('c'), C('m'), C('d'), C('n'), { e: 'c' }], { n: [3] }], ['cpattern', [P('p', 'p'), C('l'), C('a'), C('m'), C('b')], { n: [2] }], ['cpattern', [P('p', 'p'), C('e'), C('f')], { n: [2] }],
];

test('the derivatives of every kind of constraint', () => {
  for (const [type, refs, more] of kinds) {
    const list = entities(), sys = new System(list), out = equations(sys, { id: 'k', type, refs, ...more }, { v: 25 }), x = Float64Array.from(sys.x);
    assert.ok(out.rows?.length, `${type} ${JSON.stringify(refs)} has equations: ${out.error}`);
    for (let i = 0; i < x.length; i++) x[i] += Math.sin(i * 7.3) * 0.01;
    out.rows.forEach((row, i) => {
      const own = gradient(row, x), measured = gradient({ vars: row.vars, f: row.f }, x);
      for (let j = 0; j < row.vars.length; j++) near(own[j], measured[j], 1e-5 * (1 + Math.abs(measured[j])), `${type} ${JSON.stringify(refs)} equation ${i} by number ${j}:`);
    });
  }
});

test('the derivatives of tangents at joints', () => {
  const list = entities(), joints = [['l', 'b', 'a', 's'], ['a', 'e', 'b', 's'], ['l', 'a', 's', 'a'], ['s', 'b', 'a', 'e'], ['l', 'b', 's', 'p2'], ['s', 'b', 'u', 'a']];
  for (const type of ['tangent', 'normal']) for (const [e, k, f, q] of joints) {
    const sys = new System(list), c = K(type, [C(e), C(f)]), { rows } = equations(sys, c, { v: 0 }, new Joints([K('coincident', [P(e, k), P(f, q)]), c])), x = Float64Array.from(sys.x);
    for (const row of rows) { const own = gradient(row, x), other = gradient({ vars: row.vars, f: row.f }, x); row.vars.forEach((_, j) => near(own[j], other[j], 1e-5 * (1 + Math.abs(other[j])), `${type} ${e}.${k} ${f}.${q}`)); }
  }
});

test('the spline of the equations is the one of the profiles', () => {
  for (const { pts } of [...entities().filter(e => e.t === 'spline'), { pts: [[0, 0], [4, 5]] }]) splineSpans(pts).forEach((s, i) => s.p.forEach((p, j) => near(splineSpan(pts, i)[j], p, 1e-12)));
});

test('every kind can be solved from an ordinary place and then holds', () => {
  for (const [type, refs, more] of kinds) {
    if (type === 'cpattern' && refs.length === 3) continue;
    const c = { ...K(type, refs, more), value: '25' }, list = entities(), before = solve(list, []).analysis.dof, res = solve(list, [c]);
    clean(res, [c], `${type} ${JSON.stringify(refs)}`);
    assert.ok(res.analysis.dof < before, `${type} takes a degree of freedom`);
    assert.deepEqual(solve(res.entities, [c], { iterations: -1 }).analysis.conflicts, [], `${type} ${JSON.stringify(refs)} holds`);
  }
});

test('pointKeys names every point of a spline and the axes of an ellipse', () => {
  assert.deepEqual(pointKeys(get(entities(), 's')), ['a', 'p1', 'p2', 'p3', 'b']);
  assert.deepEqual(pointKeys(get(entities(), 'e')), ['c', 'x0', 'x1', 'y0', 'y1']);
});

test('dimensions of the half axes of an ellipse, its axis level', () => {
  const cons = [K('coincident', [P('e', 'c'), O]), K('horizontal', [P('e', 'c'), P('e', 'x0')]), D('distance', [P('e', 'c'), P('e', 'x0')], 30), D('distance', [P('e', 'y1'), P('e', 'y0')], 24)];
  const res = solve([get(entities(), 'e')], cons), e = res.entities[0];
  clean(res, cons);
  assert.equal(res.analysis.dof, 0);
  near([e.rx, e.ry, Math.sin(e.rot), ...e.c], [30, 12, 0, 0, 0]);
});
