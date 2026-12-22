import test from 'node:test';
import assert from 'node:assert/strict';
import { circle, feature, line, plate, rect, run, sketch } from './setup.mjs';

const ROOT = new URL('../../src/MatShape/wwwroot/js/cad/', import.meta.url);
const { nameHit, placesIn, planeOf, regionAt, startWith, viewRef } = await import(new URL('hits.js', ROOT));
const { meshIndex } = await import(new URL('picking.js', ROOT));

/** What the view would give for the face or the edge nearest to a point. */
function faceHit(part, point, from) {
  const index = meshIndex(part.mesh), d = [0, 1, 2].map(i => point[i] - from[i]), l = Math.hypot(...d), hit = index.ray(from, d.map(x => x / l), { from: 0 });
  const at = from.map((x, i) => x + d[i] / l * hit.t);
  return { kind: 'face', partId: part.id, faceId: part.mesh.faceIds[hit.triangle], point: at, local: at };
}
function edgeHit(part, point) {
  const e = part.mesh.edges, { of, list } = meshIndex(part.mesh).edges;
  let best = 0, far = Infinity;
  for (let i = 0; i < e.count; i++) { const m = [0, 1, 2].map(k => (e.pos[i * 6 + k] + e.pos[i * 6 + 3 + k]) / 2), d = Math.hypot(...m.map((x, k) => x - point[k])); if (d < far) { far = d; best = i; } }
  return { kind: 'edge', partId: part.id, segments: list.get(of[best]), faces: [e.faces[best * 2], e.faces[best * 2 + 1]], point, local: point };
}

const holed = [...plate(), sketch('h', 'top', [circle('a', [-10, 0], 3), circle('b', [10, 0], 3)]), feature('c', 'extrude', { sketch: 'h', end: 'all', op: 'remove' })];

for (const exact of [true, false]) test(`what the pointer meets gets a name, and is found again (${exact ? 'exact' : 'mesh'})`, () => {
  const { result } = run(holed, { exact }), part = result.parts[0];
  const top = nameHit(faceHit(part, [0, 15, 10], [0, 15, 100]), result);
  assert.deepEqual([top.kind, top.flat, top.round, top.ref.face, top.ref.at], ['face', true, false, 'e:end', [0, 15, 10]]);
  assert.deepEqual(top.frame.o, [0, 0, 10]);
  const wall = nameHit(faceHit(part, [13, 0, 5], [10, 0, 5]), result);
  assert.deepEqual([wall.flat, wall.round, wall.ref.face], [false, true, 'c:b']);
  assert.equal(viewRef(wall.ref, result).face, faceHit(part, [13, 0, 5], [10, 0, 5]).faceId);
  const side = nameHit(edgeHit(part, [20, 0, 10]), result);
  assert.deepEqual([side.shape, side.ref.faces], ['line', ['e:end', 'e:r.1']]);
  const rim = nameHit(edgeHit(part, [10, 3, 10]), result), found = viewRef(rim.ref, result);
  assert.deepEqual([rim.shape, rim.ref.faces], ['circle', ['c:b', 'e:end']]);
  assert.ok(found.segments.length > 8 && found.segments.every(i => Math.abs(Math.hypot(part.mesh.edges.pos[i * 6] - 10, part.mesh.edges.pos[i * 6 + 1]) - 3) < 0.05));
  assert.equal(viewRef({ part: 'e', face: 'gone' }, result), null);
  // where they are, for the handles
  const at = placesIn(result), near = (a, b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 0.06, `${a} is not ${b}`));
  near(at.frame(top.ref).n, [0, 0, 1]);
  for (const ref of [wall.ref, rim.ref]) { const x = at.axis(ref); near([x.o[0], x.o[1], Math.abs(x.d[2])], [10, 0, 1]); }
  near(at.axis(side.ref).d.map(Math.abs), [0, 1, 0]);
  near(at.edge(side.ref).inwards, [-Math.SQRT1_2, 0, -Math.SQRT1_2]);
  assert.equal(at.axis({ part: 'e', face: 'gone' }), null);
  assert.equal(viewRef({ part: 'nobody' }, result), null);
});

test('planes, axes and points of sketches', () => {
  const { result } = run([sketch('s', 'front', [line('l', [0, 0], [10, 0]), rect('r', [20, 0], [40, 20]), circle('c', [30, 10], 5)])]), sk = result.sketches[0];
  assert.deepEqual(nameHit({ kind: 'plane', plane: 'front' }, result).ref, { kind: 'std', name: 'front' });
  assert.deepEqual(nameHit({ kind: 'plane', plane: 'f7' }, result).ref, { kind: 'plane', id: 'f7' });
  assert.deepEqual(nameHit({ kind: 'curve', sketch: 's', curve: 'l' }, result), { kind: 'curve', sketch: 's', entity: 'l', t: 'line' });
  assert.deepEqual(nameHit({ kind: 'point', sketch: 's', ref: { sketch: 's', point: 'l.b' } }, result).ref, { sketch: 's', entity: 'l', k: 'b' });
  assert.deepEqual(viewRef({ sketch: 's', entity: 'l', k: 'b' }, result), { sketch: 's', point: 'l.b' });
  const inner = regionAt(sk, [30, 0, 10]), outer = regionAt(sk, [22, 0, 2]);
  assert.ok(inner >= 0 && outer >= 0 && inner !== outer);
  assert.equal(regionAt(sk, [5, 0, 5]), -1);
  assert.deepEqual(planeOf([3, 4, 10], [0, 0, 1]).o, [0, 0, 10]);
});

test('the frame of a slightly leaning face is square', () => {
  for (const n of [[0.2, 0.1, 0.97], [0.3, 0, -0.95], [0, 0, 1], [1, 0, 0], [0.5, 0.5, 0.7]]) {
    const l = Math.hypot(...n), f = planeOf([1, 2, 3], n.map(x => x / l)), dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
    for (const [a, b, v] of [['x', 'x', 1], ['y', 'y', 1], ['n', 'n', 1], ['x', 'y', 0], ['x', 'n', 0], ['y', 'n', 0]]) assert.ok(Math.abs(dot(f[a], f[b]) - v) < 1e-5, `${n}: ${a}${b}`);
  }
});

test('what was chosen before the tool says how its feature starts', () => {
  const region = { kind: 'region', sketch: 'a', loop: 0 }, curve = (sketch, entity, t = 'line') => ({ kind: 'curve', sketch, entity, t }), edge = shape => ({ kind: 'edge', part: 'e', ref: { part: 'e', faces: ['x', 'y'] }, shape });
  const flat = (part = 'e') => ({ kind: 'face', part, ref: { part, face: 'f' }, flat: true }), round = { kind: 'face', part: 'e', ref: { part: 'e', face: 'r' }, flat: false, round: true }, corner = { kind: 'vertex', part: 'e', ref: { part: 'e', vertex: true } };
  const plane = { kind: 'plane', ref: { kind: 'std', name: 'top' } }, axis = { kind: 'curve', sketch: 'ax', entity: 'axis', t: 'axis', ref: { kind: 'axis', id: 'ax' } }, coil = { ...axis, t: 'space', ref: { kind: 'curve', id: 'hx' } }, dot = { kind: 'point', ref: { sketch: 'a', entity: 'c', k: 'c' } }, part = id => ({ kind: 'part', part: id, ref: { part: id } });
  const input = { sketches: [{ fid: 'a', loops: [{}], entities: [{ id: 'l' }, { id: 'm', cons: true }] }, { fid: 'o', loops: [], entities: [{ id: 'l' }] }] };
  const kind = (type, ...hits) => startWith(type, {}, hits, input).params.kind, starts = (type, hits, params = { sketch: null }) => startWith(type, params, hits, input);
  // [chosen], the kind of the plane, of the axis, of the point
  for (const [hits, ...kinds] of [
    [[plane], undefined, 'normal', undefined], [[flat()], undefined, 'normal', 'centre'], [[flat(), plane], 'mid', 'planes', 'centre'], [[edge('line')], 'normal', 'line', 'curve'], [[edge('circle')], 'normal', 'line', 'centre'], [[edge('line'), flat()], 'angle', 'line', 'cross'],
    [[round], 'tangent', 'line', 'centre'], [[corner], 'parallel', 'normal', 'point'], [[corner, corner], 'points', 'points', 'between'], [[corner, corner, corner], 'points', 'points', 'between'], [[axis], 'angle', 'line', 'cross'], [[coil], 'normal', 'line', 'curve'],
  ]) assert.deepEqual(['plane', 'axis', 'point'].map(type => kind(type, ...hits)), kinds, JSON.stringify(hits.map(h => h.kind)));
  assert.deepEqual([kind('helix', round), kind('helix', edge('circle')), kind('helix', axis), kind('curve', corner, corner), kind('curve', coil), kind('curve', curve('o', 'l'), flat())], ['face', 'circle', 'axis', 'points', 'path', 'projected']);
  // the sketch of a region, of a curve; the curve has then done its work
  assert.deepEqual(starts('extrude', [region]), { params: { sketch: 'a' }, rest: [region] });
  assert.deepEqual(starts('extrude', [curve('a', 'l')]), { params: { sketch: 'a' }, rest: [] });
  assert.deepEqual(starts('extrude', [flat(), curve('a', 'l')]).params, {});
  assert.deepEqual(starts('hole', [dot]), { params: { sketch: 'a' }, rest: [dot] });
  // the path of a sweep is no profile; a construction line is the axis of a revolve
  assert.deepEqual(starts('sweep', [curve('o', 'l')]), { params: {}, rest: [curve('o', 'l')] });
  assert.deepEqual(starts('sweep', [curve('o', 'l'), curve('a', 'l')]), { params: { sketch: 'a' }, rest: [curve('o', 'l')] });
  assert.deepEqual(starts('revolve', [curve('a', 'm')]), { params: { sketch: 'a' }, rest: [curve('a', 'm')] });
  assert.deepEqual(starts('revolve', [curve('a', 'l')]), { params: { sketch: 'a' }, rest: [] });
  assert.deepEqual(starts('revolve', [axis]), { params: {}, rest: [axis] });
  // a preset knows its sketch
  assert.deepEqual(starts('extrude', [region], { sketch: 'o' }).params, {});
  assert.deepEqual(starts('boolean', [part('p'), part('q'), flat('r'), flat('q')], { op: 'subtract' }), { params: { targets: ['p'], tools: ['q', 'r'] }, rest: [] });
  assert.deepEqual(starts('boolean', [part('p'), part('q')], { op: 'union' }).rest.length, 2);
  assert.deepEqual(starts('split', [part('p'), round], {}).params, { by: 'face' });
});
