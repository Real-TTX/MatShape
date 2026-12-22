/* Sketches on a model that changes under them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circle, feature, line, near, rect, run, sketch } from './setup.mjs';

test('a hole that is dimensioned to edges of the model stays on its side of them', () => {
  const face = { kind: 'face', part: 'e', face: 'e:end', at: [1, 1, 10], frame: { o: [0, 0, 10], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] } };
  const model = (w, h) => [sketch('s', 'top', [rect('r', [0, 0], [w, h])]), feature('e', 'extrude', { sketch: 's', depth: '10' }),
    sketch('s2', face, [{ ...line('u', [40, 0], [40, 30]), use: true, from: { part: 'e', faces: ['e:end', 'e:r.1'], at: [40, 15, 10] } }, { ...line('v', [40, 30], [0, 30]), use: true, from: { part: 'e', faces: ['e:end', 'e:r.2'], at: [20, 30, 10] } }, circle('c', [35, 25], 2)],
      { cons: [{ id: 'd1', type: 'distance', refs: [{ e: 'c', k: 'c' }, { e: 'u' }], value: '5' }, { id: 'd2', type: 'distance', refs: [{ e: 'c', k: 'c' }, { e: 'v' }], value: '5' }, { id: 'd3', type: 'radius', refs: [{ e: 'c' }], value: '2' }] }),
    feature('h', 'extrude', { sketch: 's2', depth: '10', op: 'remove', end: 'through' })];
  // drawn at 40 x 30; smaller, larger, and so that the edges pass the hole
  for (const [w, h] of [[40, 30], [60, 30], [36, 30], [30, 20], [30, 60], [60, 30]]) {
    const r = run(model(w, h)), [x, y] = r.result.sketches.find(s => s.fid === 's2').entities.find(e => e.id === 'c').c;
    assert.deepEqual(r.status, {});
    near(x, w - 5, 1e-6); near(y, h - 5, 1e-6);
    near(r.volumes.e, w * h * 10 - Math.PI * 4 * 10, 1e-6);
  }
});
