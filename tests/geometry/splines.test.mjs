import test from 'node:test';
import assert from 'node:assert/strict';
import { circle, feature, line, near, occ, onTop, rect, run, sketch } from './setup.mjs';
import { bezier, splineSpans } from '../../src/MatShape/wwwroot/js/cad/curves.js';

const ring = Array.from({ length: 9 }, (_, i) => { const a = (i % 8) / 4 * Math.PI, r = 20 * (1 + 0.05 * Math.cos(3 * a)); return [r * Math.cos(a), r * Math.sin(a)]; });
const bow = [[-20, 0], [-14, 9], [0, 13], [12, 8], [20, 0]];
const round = [sketch('s', 'top', [{ id: 'sp', t: 'spline', pts: ring }]), feature('e', 'extrude', { sketch: 's', depth: '15' })];
const half = [sketch('s', 'top', [{ id: 'sp', t: 'spline', pts: bow }, line('l', [20, 0], [-20, 0])]), feature('e', 'extrude', { sketch: 's', depth: '15' })];
const end = { part: 'e', face: 'e:end', at: [0, 1, 15] }, wall = { part: 'e', face: 'e:sp', at: null };

/** The area inside of points on a spline, its length and the turn at the joint of a closed one. */
function measured(pts) {
  const spans = splineSpans(pts), list = [...spans.flatMap(s => Array.from({ length: 400 }, (_, i) => bezier(s.p, i / 400))), pts.at(-1)];
  let area = 0, length = 0;
  for (let i = 1; i < list.length; i++) { const [p, q] = [list[i - 1], list[i]]; area += (p[0] * q[1] - p[1] * q[0]) / 2; length += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  const way = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]), turn = way(spans[0].p[0], spans[0].p[1]) - way(spans.at(-1).p[2], spans.at(-1).p[3]);
  return { area: Math.abs(area), length, turn: Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) };
}
const { area, length, turn } = measured(ring);
/** The area within an outline moved inwards by t: its corner stays a corner. */
const inner = t => area - length * t + t * t * (Math.PI - turn / 2 + Math.tan(turn / 2));
const only = (features, status = {}) => { const r = run(features); assert.deepEqual(r.status, status); r.result.parts.forEach(p => p.bodies.forEach(b => assert.ok(occ.isValid(b.shape)))); return r; };

test('a body with a spline around it becomes hollow', () => {
  const shell = x => only([...round, feature('h', 'shell', { faces: [end], thickness: '1', ...x })]);
  const open = shell({});
  near(open.volumes.e, area * 15 - inner(1) * 14, 1e-4);
  assert.ok(open.result.parts[0].bodies[0].names.some(n => n[0] === 'h:in:e:sp'));
  near(shell({ faces: [{ part: 'e' }] }).volumes.e, area * 15 - inner(1) * 13, 1e-4);
});

test('a layer on a wall over a spline has the right volume', () => {
  // around the joint of the spline the layer is round
  near(only([...round, feature('t', 'thicken', { faces: [wall], thickness: '1' })]).volumes.t, (length + Math.PI) * 15, 1e-4);
});

test('faces of a body with a spline are moved', () => {
  near(only([...half, feature('m', 'moveface', { faces: [end], distance: '3' })]).volumes.e, measured([...bow]).area * 18, 1e-6);
});

test('a hole beside a wall over a spline gets a wall of its own', () => {
  const list = [...half, sketch('s2', onTop(15), [circle('c', [0, 5], 2)]), feature('c', 'extrude', { sketch: 's2', end: 'all', flip: true, op: 'remove' })], shell = feature('h', 'shell', { faces: [{ part: 'e', face: 'e:start', at: [0, 1, 0] }], thickness: '1' });
  // what the hole takes off the lid and what its wall adds: a ring of 1 mm around it, 14 mm high
  near(only([...list, shell]).volumes.e - only([...half, shell]).volumes.e, Math.PI * (9 - 4) * 14 - Math.PI * 4, 1e-3);
});

test('where the shell of the kernel gives up, the other way has its opening too', () => {
  const plate = [sketch('s', 'top', [rect('r', [-20, -20], [20, 20])]), feature('e', 'extrude', { sketch: 's', depth: '10' })], top = { part: 'e', face: 'e:end', at: [0, 0, 10] };
  occ.shellWithHistory = () => { throw new Error('not today'); };
  try {
    near(only([...plate, feature('h', 'shell', { faces: [top], thickness: '2' })]).volumes.e, 5632);
    // outwards the offset is round at the edges: 44 x 44 x 12 less what is missing there
    const out = only([...plate, feature('h', 'shell', { faces: [top], thickness: '2', outward: true })]).volumes.e;
    assert.ok(out > 6800 && out < 7232, String(out));
    // leaning walls would get an opening that goes straight up: rather no shell than a wrong one
    const lean = feature('d', 'draft', { faces: [{ part: 'e', face: 'e:r.0' }], angle: '10' });
    only([...plate, lean, feature('h', 'shell', { faces: [top], thickness: '2' })], { h: 'error:Feature.ShellFailed' });
  } finally { delete occ.shellWithHistory; }
});
