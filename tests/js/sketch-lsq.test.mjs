/* The numeric core of the solvers (lsq.js) on small problems that have nothing to do with sketches: it is meant for the mates of an assembly too. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { RowSpace, Structure, follow, gradient, groups, minimize, spaceOf, worst } from '../../src/MatShape/wwwroot/js/cad/lsq.js';
import { near } from './sketch-helpers.mjs';

const linear = (vars, k, c, w) => ({ vars, f: x => vars.reduce((s, v, i) => s + k[i] * x[v], 0) - c, grad: (x, g) => k.forEach((v, i) => { g[i] = v; }), w });
/** The distance of two points of three numbers each, beginning at the unknowns i and j. */
const apart = (i, j, d) => ({ vars: [i, i + 1, i + 2, j, j + 1, j + 2], f: x => Math.hypot(x[i] - x[j], x[i + 1] - x[j + 1], x[i + 2] - x[j + 2]) - d });

test('gradients are measured where a row has none', () => near([...gradient({ vars: [0, 1], f: x => x[0] ** 2 * x[1] }, [3, 2]).slice(0, 2)], [12, 9], 1e-6));

test('independent groups are found through others too', () => {
  const g = groups([linear([0, 1], [1, 1], 0), linear([4], [1], 0), linear([2, 3], [1, 1], 0), linear([1, 2], [1, 1], 0), linear([], [], 1)], 6);
  assert.deepEqual(g.map(q => [q.rows.length, q.vars]), [[3, [0, 1, 2, 3]], [1, [4]], [1, []]]);
});

test('minimize: the nearest solution, not any', () => {
  const x = [1, 5, 9];
  assert.ok(minimize([linear([0, 1], [1, 1], 0)], x).cost < 1e-20);
  near(x, [-2, 2, 9], 1e-6);
  // what an unknown moves counts: a large size keeps it
  const y = [1, 5];
  minimize([linear([0, 1], [1, 1], 0)], y, { size: [1, 100] });
  near(y, [-5, 5], 1e-2);
});

test('minimize: rows said twice do no harm, contradicting ones end in the compromise', () => {
  const x = [0, 0];
  minimize([linear([0], [1], 4), linear([0], [2], 8), linear([1], [1], 1), linear([1], [1], 3)], x);
  near(x, [4, 2], 1e-6);
  const y = [0];
  minimize([linear([0], [1], 0, 1), linear([0], [1], 10, 2)], y);
  near(y, [8], 1e-6);
});

test('minimize: a limit keeps an unknown where it may be', () => {
  // x² = 4 from 0.5 with steps that may not leave more than half of x: the positive root
  const x = [0.5];
  minimize([{ vars: [0], f: v => v[0] ** 2 - 4 }], x, { limit: (v, vars, step) => Math.min(1, 0.5 * v[0] / Math.max(1e-12, -step[0])) });
  near(x, [2], 1e-9);
});

test('bodies in space: a tetrahedron from its six distances, and a chain of 300 in a moment', () => {
  const x = Float64Array.from([0, 0, 0, 5, 1, 0, 1, 6, 0, 1, 1, 4]), rows = [[0, 3], [0, 6], [0, 9], [3, 6], [3, 9], [6, 9]].map(([i, j]) => apart(i, j, 10));
  minimize(rows, x);
  assert.ok(worst(rows, x) < 1e-9);
  const n = 300, chain = Float64Array.from({ length: 3 * n }, (_, i) => (i % 3 ? Math.sin(i) * 0.2 : i / 3)), links = Array.from({ length: n - 1 }, (_, i) => apart(3 * i, 3 * i + 3, 1.2)), structure = new Structure(links), t = performance.now();
  minimize(links, chain, { structure });
  const ms = performance.now() - t;
  assert.ok(worst(links, chain) < 1e-9);
  assert.ok(structure.L.length < 9000, 'the factor stays sparse: ' + structure.L.length);
  assert.ok(ms < 200, ms + ' ms');
});

test('follow: pulled along a bent way, the rows hold', () => {
  // a point on a circle of radius 10 is pulled to the other side, from far outside
  const x = [10, 0.5], on = [{ vars: [0, 1], f: v => Math.hypot(v[0], v[1]) - 10 }];
  minimize(on, x);
  const far = follow(on, [linear([0], [1], -30), linear([1], [1], 40)], x);
  near(x, [-6, 8], 2e-3);
  near(far, 40, 1e-4);
  assert.ok(worst(on, x) < 1e-7);
});

test('rank: what is said twice, and which unknowns are determined', () => {
  const rows = [linear([0, 1], [1, 1], 0), linear([1, 2], [1, 1], 0), linear([0, 2], [1, -1], 0), linear([3], [2], 1)], { space, dependent } = spaceOf(rows, [0, 0, 0, 0, 0], 5);
  assert.deepEqual(dependent, [false, false, true, false]);
  assert.equal(space.rank, 3);
  assert.deepEqual([0, 1, 2, 3, 4].map(v => space.fixes(v)), [false, false, false, true, false]);
  assert.ok(space.contains([0, 1, 2], [1, 2, 1]) && !space.contains([0], [1]));
  space.add([2], [1]);
  assert.deepEqual([0, 1, 2, 3, 4].map(v => space.fixes(v)), [true, true, true, true, false]);
});

test('rank: the same as by elimination of the full matrix, on random rows', () => {
  let seed = 5;
  const random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const rankOf = m => { m = m.map(r => [...r]); let rank = 0; for (let c = 0; c < m[0].length; c++) { let p = rank; for (let i = rank; i < m.length; i++) if (Math.abs(m[i][c]) > Math.abs(m[p]?.[c] ?? 0)) p = i; if (rank >= m.length || Math.abs(m[p][c]) < 1e-9) continue; [m[p], m[rank]] = [m[rank], m[p]]; for (let i = rank + 1; i < m.length; i++) { const k = m[i][c] / m[rank][c]; for (let j = c; j < m[0].length; j++) m[i][j] -= k * m[rank][j]; } rank++; } return rank; };
  for (let k = 0; k < 40; k++) {
    const n = 8, m = Array.from({ length: 12 }, () => Array.from({ length: n }, () => (random() < 0.3 ? Math.round(random() * 6 - 3) : 0))), space = new RowSpace(n);
    m.forEach((r, i) => { const vars = r.map((_, v) => v).filter(v => r[v]), fresh = space.add(vars, vars.map(v => r[v])); assert.equal(fresh, rankOf(m.slice(0, i + 1)) > (i ? rankOf(m.slice(0, i)) : 0)); });
    // an unknown is determined when a row that says it alone brings nothing new
    for (let v = 0; v < n; v++) assert.equal(space.fixes(v), rankOf([...m, Array.from({ length: n }, (_, j) => +(j === v))]) === space.rank);
  }
});
