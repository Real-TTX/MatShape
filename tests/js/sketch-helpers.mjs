/* What the tests of the sketch share: short ways to write entities, references and constraints, and to look at a result. */
import assert from 'node:assert/strict';
import { solveSketch } from '../../src/MatShape/wwwroot/js/cad/sketchsolve.js';
import { sketchLoops, area2 } from '../../src/MatShape/wwwroot/js/cad/geom.js';

let n = 0;
/** A new id. */
export const id = (p = 'n') => p + (++n);
export const value = c => { const v = Function(`"use strict"; return (${c.value})`)(); if (!Number.isFinite(v)) throw new Error('value'); return v; };
export const P = (e, k) => ({ e, k });
export const C = e => ({ e });
export const O = { e: 'origin', k: 'p' };
export const K = (type, refs, extra) => ({ id: id('k'), type, refs, ...extra });
export const D = (type, refs, v, extra) => ({ id: id('d'), type, refs, value: String(v), ...extra });
export const line = (i, a, b, x) => ({ id: i, t: 'line', a, b, ...x });
export const circle = (i, c, r, x) => ({ id: i, t: 'circle', c, r, ...x });
export const arc = (i, c, r, a0, a1, x) => ({ id: i, t: 'arc', c, r, a0: a0 * Math.PI / 180, a1: a1 * Math.PI / 180, ...x });
export const point = (i, p, x) => ({ id: i, t: 'point', p, ...x });

/** A rectangle as the sketcher draws it: four joined lines pre_0 (bottom), pre_1 (right), pre_2 (top), pre_3 (left), two level and two upright. */
export function rect(x0, y0, x1, y1, pre = id('r')) {
  const at = [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]];
  const entities = at.map(([ax, ay, bx, by], i) => line(pre + '_' + i, [ax, ay], [bx, by]));
  const cons = [0, 1, 2, 3].map(i => K('coincident', [P(pre + '_' + i, 'b'), P(pre + '_' + (i + 1) % 4, 'a')]));
  cons.push(K('horizontal', [C(pre + '_0')]), K('horizontal', [C(pre + '_2')]), K('vertical', [C(pre + '_1')]), K('vertical', [C(pre + '_3')]));
  return { entities, cons };
}

export const solve = (entities, cons, options) => solveSketch(entities, cons, value, options);
export const get = (entities, i) => entities.find(e => e.id === i);
export const near = (a, b, tolerance = 1e-6, what = '') => {
  if (Array.isArray(a)) { a.forEach((v, i) => near(v, b[i], tolerance, what || `[${a}] against [${b}]`)); return; }
  assert.ok(Math.abs(a - b) <= tolerance, `${what} ${a} is not ${b}`);
};
/** No constraint is in conflict or broken. */
export const clean = (result, cons, what = '') => assert.deepEqual(result.analysis.conflicts.map(i => cons.find(c => c.id === i)?.type), [], what + ' conflicts');
/** The areas of the closed regions, from large to small. */
export const areas = entities => sketchLoops(entities).map(l => area2(l.points)).sort((a, b) => b - a);
/** The box of all curves that are not construction lines. */
export function box(entities) {
  const pts = entities.filter(e => !e.cons).flatMap(e => (e.t === 'line' ? [e.a, e.b] : e.t === 'arc' ? Array.from({ length: 65 }, (_, i) => { let s = e.a1 - e.a0; while (s <= 0) s += 2 * Math.PI; const a = e.a0 + s * i / 64; return [e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)]; }) : e.t === 'circle' ? [[e.c[0] - e.r, e.c[1] - e.r], [e.c[0] + e.r, e.c[1] + e.r]] : e.pts || []));
  return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
}
