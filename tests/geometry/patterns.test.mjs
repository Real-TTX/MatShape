/* Patterns (feature-patterns.js): copies in rows, rings and along curves, their distances, the ones that are left out, and what a dialog marks. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { both, circle, feature, gives, near, onTop, rect, run, sketch } from './setup.mjs';

const PI = Math.PI;
const cube = [sketch('s', 'top', [rect('r', [0, 0], [4, 4])]), feature('e', 'extrude', { sketch: 's', depth: '2' })];
const centres = r => Object.fromEntries(r.result.parts.map(p => { const b = p.box || r.engine.exact.box(p.bodies[0]); return [p.id, b.min.map((v, i) => Math.round((v + b.max[i]) * 5e3) / 1e4 + 0)]; }));

test('rows: to the next one or all within a length, in two directions, without some', () => {
  gives([...cube, feature('p', 'lpattern', { parts: ['e'], distance: '10' })], { e: 32, 'p.0.1': 32, 'p.0.2': 32 });
  const r = run([...cube, feature('p', 'lpattern', { parts: ['e'], distance: '10', spacing: 'total', second: true, distance2: '8', count2: '3', spacing2: 'total', skip: ['1,1'] })]);
  assert.deepEqual(r.status, {});
  assert.equal(r.ids.length, 8);
  assert.ok(!r.ids.includes('p.0.1-1'));
  assert.deepEqual(centres(r)['p.0.2-2'], [12, 10, 1]);
  // the marks of the view: every place but the original, also the one that is left out
  const places = r.result.places.p;
  assert.equal(places.length, 8);
  assert.deepEqual(places.find(x => x.skipped).key, '1,1');
  assert.deepEqual(places.find(x => x.key === '2').at.map(v => Math.round(v * 1e4) / 1e4), [12, 2, 1]);
});

test('merged copies are one body, whose faces keep their names', () => {
  both([...cube, feature('p', 'lpattern', { parts: ['e'], distance: '3', merge: true })], {}, (r, name, t) => { assert.deepEqual(r.ids, ['e'], name); near(r.volumes.e, 10 * 4 * 2, t, name); });
});

test('rings: over an angle, or with the angle to the next one', () => {
  const ring = params => run([...cube, feature('p', 'cpattern', { parts: ['e'], ...params })]);
  assert.equal(ring({ count: '6' }).ids.length, 6);
  assert.deepEqual(centres(ring({ count: '4', skip: ['1', '3'] })), { e: [2, 2, 1], 'p.0.2': [-2, -2, 1] });
  assert.deepEqual(centres(ring({ count: '3', spacing: 'each', angle: '90', skip: ['2'] })), { e: [2, 2, 1], 'p.0.1': [-2, 2, 1] });
  assert.deepEqual(centres(ring({ count: '3', spacing: 'each', angle: '90', flip: true, skip: ['2'] })), { e: [2, 2, 1], 'p.0.1': [2, -2, 1] });
});

const arc = r => sketch('w', 'top', [{ id: 'b', t: 'arc', c: [0, 0], r, a0: 0, a1: PI }]), small = [sketch('s', 'top', [rect('r', [48, -2], [52, 2])]), feature('e', 'extrude', { sketch: 's', depth: '2' })];

test('along a curve: turned with it or not, spread over it or at a distance', () => {
  const along = params => run([arc(50), ...small, feature('p', 'curvepattern', { parts: ['e'], curves: [{ sketch: 'w' }], ...params })]);
  const turned = centres(along({ count: '3' }));
  assert.deepEqual(turned, { e: [50, 0, 1], 'p.0.1': [0, 50, 1], 'p.0.2': [-50, 0, 1] });
  const step = centres(along({ count: '2', spacing: 'each', distance: '20' }))['p.0.1'];
  near(step[0], 50 * Math.cos(0.4), 1e-4); near(step[1], 50 * Math.sin(0.4), 1e-4);
  assert.equal(along({ count: '5', spacing: 'each', distance: '60' }).status.p, 'error:Feature.CurveTooShort');
  // the copies follow the curve; without turning they move as far as it goes
  const wide = keep => centres(run([arc(80), ...small, feature('p', 'curvepattern', { parts: ['e'], curves: [{ sketch: 'w' }], count: '3', keep })]))['p.0.2'];
  assert.deepEqual(wide(false), [-50, 0, 1]);
  assert.deepEqual(wide(true), [-110, 0, 1]);
});

test('holes along the round edge of a disc', () => {
  const disc = r => [sketch('s', 'top', [circle('c', [0, 0], r)]), feature('e', 'extrude', { sketch: 's', depth: '5' }), sketch('h', onTop(5), [circle('q', [25, 0], 2)]), feature('x', 'extrude', { sketch: 'h', depth: '5', op: 'remove', flip: true })];
  const rim = { part: 'e', faces: ['e:end', 'e:c'], at: [30, 0, 5] };
  const ring = skip => [...disc(30), feature('p', 'fpattern', { features: ['x'], kind: 'curve', curves: [rim], count: '8', skip })];
  for (const [skip, left] of [[[], 8], [['2', '3'], 6]]) { const r = run(ring(skip)); assert.deepEqual(r.status, {}); near(r.volumes.e, PI * 5 * (900 - 4 * left)); }
  assert.equal(run(ring([]), { exact: false }).status.p, 'error:Feature.NeedsExact');
});

test('repeated features in rows with a total length', () => {
  const holes = [sketch('s', 'top', [rect('r', [-50, -10], [50, 10])]), feature('e', 'extrude', { sketch: 's', depth: '5' }), sketch('h', onTop(5), [circle('q', [-45, 0], 2)]), feature('x', 'extrude', { sketch: 'h', depth: '5', op: 'remove', flip: true })];
  near(run([...holes, feature('p', 'fpattern', { features: ['x'], count: '10', distance: '90', spacing: 'total' })]).volumes.e, 10000 - 10 * PI * 20);
  assert.equal(run([...holes, feature('p', 'fpattern', { features: ['x'], count: '2', distance: '20', skip: ['1'] })]).volumes.e.toFixed(3), (10000 - PI * 20).toFixed(3));
});
