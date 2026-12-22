/* Sweeps and lofts: a path that bends to both sides, and bodies that would run through themselves. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { both, circle, feature, line, near, rect, run, sketch, std } from './setup.mjs';

const PI = Math.PI, spline = pts => [{ id: 'l', t: 'spline', pts }], S = spline([[0, 0], [0, 10], [10, 20], [20, 20]]);
const along = (profile, path) => [sketch('s', 'top', [profile]), sketch('p', 'front', path), feature('e', 'sweep', { sketch: 's', path: 'p' })];
const square = w => rect('c', [-w, -w], [w, w]);
const coil = (pitch, profile, turns = 3) => [feature('h', 'helix', { kind: 'axis', axis: 'z', radius: '10', pitch: String(pitch), turns: String(turns) }), sketch('q', 'front', [profile]), feature('e', 'sweep', { sketch: 'q', curves: [{ kind: 'curve', id: 'h' }] })];
const loft = heights => [...heights.flatMap((z, i) => [feature(`k${i}`, 'plane', { base: std('top'), offset: String(z) }), sketch(`t${i}`, { kind: 'plane', id: `k${i}` }, [square(5 + i)])]), feature('e', 'loft', { sketches: heights.map((_, i) => `t${i}`) })];
const refused = (features, key) => both(features, {}, (r, name) => assert.equal(r.status.e, `error:Feature.${key}`, name));

test('a profile does not turn over where the path goes from one bend into the other', () => {
  const pipe = run(along(circle('c', [0, 0], 1.5), S)), bar = run(along(square(1.5), S)), length = pipe.volumes.e / (PI * 2.25);
  assert.deepEqual([pipe.status, bar.status], [{}, {}]);
  near(length, 34.6083, 1e-5);
  near(bar.volumes.e, 9 * length, 1e-4);
  // the bar stays as wide across to the plane of the path as it is, and a smooth wall needs few triangles
  const box = pipe.engine.exact.box(bar.result.parts[0].bodies[0]);
  near(box.max[1], 1.5, 1e-5);
  near(box.min[1], -1.5, 1e-5);
  assert.ok(pipe.result.parts[0].mesh.positions.length / 9 < 15000);
});

test('turns that run into each other are refused, turns that touch are not', () => {
  refused(coil(1.5, circle('c', [10, 0], 1)), 'SweepCrosses');
  refused(coil(1.5, rect('c', [9, -1], [11, 1])), 'SweepCrosses');
  for (const pitch of [2, 2.5]) both(coil(pitch, circle('c', [10, 0], 1)), {}, r => assert.deepEqual(r.status, {}, `pitch ${pitch}`));
});

test('a bend tighter than the profile and a path that comes back through the body are refused', () => {
  const bend = r => along(circle('c', [0, 0], 3), [line('l', [0, 0], [0, 10]), { id: 'a', t: 'arc', c: [r, 10], r, a0: PI / 2, a1: PI }, line('m', [r, 10 + r], [25, 10 + r])]);
  refused(bend(1.5), 'SweepCrosses');
  for (const r of [3, 5]) both(bend(r), {}, x => assert.deepEqual(x.status, {}, `radius ${r}`));
  refused(along(circle('c', [0, 0], 2), [line('l', [0, 0], [0, 20]), line('m', [0, 20], [10, 20]), line('n', [10, 20], [10, 10]), line('o', [10, 10], [-10, 10])]), 'SweepCrosses');
  refused(along(circle('c', [0, 0], 1.5), spline([[0, 0], [0, 10], [1, 11], [2, 10], [2, 0]])), 'SweepCrosses');
});

test('a loft through profiles in a wrong order is refused', () => {
  refused(loft([0, 20, 10]), 'LoftFailed');
  both(loft([0, 10, 20]), {}, r => assert.deepEqual(r.status, {}));
});

test('documents of the old format keep such bodies', () => {
  assert.deepEqual(run(coil(1.5, circle('c', [10, 0], 1)), { format: 1 }).status, {});
  assert.deepEqual(run(loft([0, 20, 10]), { format: 1 }).status, {});
});
