/* Threads (kernel/threads.js): drawn as marks on a face, or cut into the body. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { circle, feature, near, occ, onTop, plate, point, run, sketch } from './setup.mjs';

const PI = Math.PI, rod = (r = 5, h = 20) => [sketch('s', 'top', [circle('c', [0, 0], r)]), feature('e', 'extrude', { sketch: 's', depth: String(h) })];
const thread = params => feature('t', 'thread', { faces: [{ part: 'e', face: 'e:c', at: [5, 0, 10] }], pitch: '1.5', ...params });

test('a new thread is drawn: the body stays as it is, the marks say what it is', () => {
  const r = run([...rod(), thread({ length: '12' })]), [mark] = r.result.threads;
  assert.deepEqual(r.status, {});
  near(r.volumes.e, PI * 25 * 20);
  assert.equal(r.result.threads.length, 1);
  assert.equal(mark.part, 'e');
  near(mark.pitch, 1.5); near(mark.length, 12); near(mark.r, 5);
  assert.ok(mark.minor < 5 || mark.depth > 0, 'how deep it goes');
});

test('the marks go with copies, and end where the face ends', () => {
  const far = run([...rod(), thread({}), feature('m', 'transform', { parts: ['e'], dx: '100' })]).result.threads;
  assert.equal(far.length, 1);
  near(far[0].o[0], 100);
  near(far[0].length, 20);
  const holes = run([...plate('20'), sketch('h', onTop(20), [point('a', [-10, 0])]), feature('x', 'hole', { sketch: 'h', diameter: '5', pitch: '1', thread: true, end: 'blind', depth: '15', threadLength: '10' }), feature('p', 'fpattern', { features: ['x'], count: '2', distance: '20' })]);
  assert.deepEqual(holes.status, {});
  assert.deepEqual(holes.result.threads.map(x => Math.round(x.o[0])).sort((a, b) => a - b), [-10, 10]);
  for (const x of holes.result.threads) near(x.length, 10);
});

test('cut into the body it takes away what a 60° groove takes', () => {
  const r = run([...rod(5, 20), thread({ cosmetic: false })]), pitch = 1.5, depth = 0.6134 * pitch, cut = PI * 25 * 20 - r.volumes.e;
  assert.deepEqual(r.status, {});
  assert.ok(occ.isValid(r.result.parts[0].bodies[0].shape));
  // the groove: between a triangle and a full layer of its depth
  const layer = PI * (25 - (5 - depth) ** 2) * 20;
  assert.ok(cut > layer * 0.35 && cut < layer * 0.75, `${cut} of ${layer}`);
  const left = run([...rod(5, 20), thread({ cosmetic: false, left: true })]).volumes.e;
  near(left, r.volumes.e, 1e-3, 'the same to the left');
});

test('a long modelled thread does not take long', () => {
  const start = performance.now();
  run([...rod(5, 20), thread({ cosmetic: false })]);
  const from = performance.now(), short = from - start, r = run([...rod(10, 60), thread({ cosmetic: false })]), took = performance.now() - from;
  assert.deepEqual(r.status, {});
  // 40 turns; it took 4.4 s when the whole coil was cut at once (measured by the short one too: a build machine is slower)
  assert.ok(took < Math.max(2500, 6 * short), `${Math.round(took)} ms, the short one ${Math.round(short)} ms`);
});

test('a thread of a model of before keeps its pointed groove', () => {
  const options = { format: 1 }, groove = depth => { const a = depth * Math.tan(PI / 6); return a * depth * 2 * PI * (5 - depth / 3); };
  const before = run([...rod(), thread({ length: '12', cosmetic: false })], { ...options, exact: false }), now = run([...rod(), thread({ length: '12', cosmetic: false })], options), today = run([...rod(), thread({ length: '12', cosmetic: false })]);
  assert.deepEqual([before.status, now.status, today.status], [{}, {}, {}]);
  near(now.volumes.e, before.volumes.e, 0.012);
  // eight turns, and what the groove needs to run out
  const away = v => PI * 25 * 20 - v;
  assert.ok(away(now.volumes.e) > 8 * groove(0.92) && away(now.volumes.e) < 10 * groove(0.92), `${away(now.volumes.e)} taken away, a turn is ${groove(0.92)}`);
  assert.ok(away(today.volumes.e) > 1.25 * away(now.volumes.e), 'the groove of new models is wider');
});
