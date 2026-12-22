/* Axes, points and curves in space (feature-datum.js, feature-curves.js, feature-space.js) and what stands on them: revolves, sweeps, coils. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { both, circle, Engine, feature, gives, line, manifold, near, occ, plate, rect, run, sketch, std } from './setup.mjs';

const PI = Math.PI, { hypot, SQRT1_2 } = Math;
const rod = (r = 5, h = 20) => [sketch('s', 'top', [circle('c', [0, 0], r)]), feature('e', 'extrude', { sketch: 's', depth: String(h) })];
const corner = { part: 'e', vertex: true, faces: ['e:end', 'e:r.0', 'e:r.1'], at: [20, -20, 10] };
const same = (a, b, what) => a.forEach((v, i) => near(v, b[i], 1e-9, `${what} [${i}]`));
/** The length of one turn after the other of a coil. */
const coil = (r, pitch, turns) => turns * hypot(2 * PI * r, pitch);
const curve = id => ({ kind: 'curve', id });

test('axes: along an edge, of a round face, of a circle, through points, of two planes, across a plane', () => {
  const axis = (params, before = plate()) => { const r = run([...before, feature('a', 'axis', params)]); assert.deepEqual(r.status, {}); return r.result.axes[0]; };
  const is = (a, o, d, what) => { same(a.d.map(Math.abs), d, what); const v = o.map((x, i) => x - a.o[i]), t = v.reduce((s, x, i) => s + x * a.d[i], 0); near(hypot(...v.map((x, i) => x - t * a.d[i])), 0, 0, what); };
  is(axis({ ref: { part: 'e', faces: ['e:end', 'e:r.0'], at: [0, -20, 10] } }), [0, -20, 10], [1, 0, 0], 'edge');
  is(axis({ ref: { part: 'e', face: 'e:c', at: [5, 0, 10] } }, rod()), [0, 0, 0], [0, 0, 1], 'round face');
  is(axis({ ref: { sketch: 's', entity: 'c' } }, rod()), [0, 0, 0], [0, 0, 1], 'circle');
  is(axis({ kind: 'points', points: [{ origin: true }, corner] }), [0, 0, 0], [2 / 3, 2 / 3, 1 / 3], 'points');
  is(axis({ kind: 'planes', base: std('front'), base2: std('right') }), [0, 0, 0], [0, 0, 1], 'planes');
  is(axis({ kind: 'normal', point: corner, base: std('front') }), [20, 0, 10], [0, 1, 0], 'across');
  assert.equal(run([feature('a', 'axis', { kind: 'planes', base: std('top'), base2: std('top') })]).status.a, 'error:Feature.AxisParallel');
  assert.equal(run([feature('a', 'axis', {})]).status.a, 'error:Feature.AxisReference');
});

test('points: beside one, in a centre, between two, on a curve, where an axis meets a plane', () => {
  const at = (params, before = plate()) => { const r = run([...before, feature('p', 'point', params)]); assert.deepEqual(r.status, {}); return r.result.points[0].o; };
  same(at({ point: corner, dx: '1', dy: '2', dz: '-3' }), [21, -18, 7], 'beside');
  same(at({ kind: 'centre', ref: { part: 'e', faces: ['e:end', 'e:c'], at: [5, 0, 20] } }, rod()), [0, 0, 20], 'centre');
  same(at({ kind: 'between', points: [{ origin: true }, corner], at: '0.25' }), [5, -5, 2.5], 'between');
  same(at({ kind: 'curve', curve: { part: 'e', faces: ['e:end', 'e:r.0'], at: [0, -20, 10] }, at: '0.5' }), [0, -20, 10], 'curve');
  same(at({ kind: 'cross', axis: { part: 'e', faces: ['e:r.0', 'e:r.1'], at: [20, -20, 5] }, base: std('top') }), [20, -20, 0], 'cross');
});

test('what stands on an axis follows the sketch the axis comes from', () => {
  const made = x => [sketch('l', 'front', [line('a', [x, -5], [x, 5])]), feature('a', 'axis', { ref: { sketch: 'l', entity: 'a' } }), sketch('q', 'front', [rect('r', [10, -2], [14, 2])]), feature('v', 'revolve', { sketch: 'q', axis: { kind: 'axis', id: 'a' } })];
  gives(made(0), { v: 2 * PI * 12 * 16 });
  gives(made(-8), { v: 2 * PI * 20 * 16 });
  gives(made(-8).filter(f => f.id !== 'a'), {}, { v: 'error:Feature.MissingAxis' });
  // about an axis across its plane a profile stays flat
  assert.equal(run([sketch('q', 'front', [rect('r', [10, -2], [14, 2])]), feature('a', 'axis', { kind: 'normal', point: { origin: true }, base: std('front') }), feature('v', 'revolve', { sketch: 'q', axis: { kind: 'axis', id: 'a' } })]).status.v, 'error:Feature.RevolveFailed');
});

test('coils: on a face, a circle and an axis, given by pitch, height and turns', () => {
  const spring = (params, r, before = []) => [...before, feature('h', 'helix', params), sketch('q', 'front', [circle('c', [r, 0], 1)]), feature('w', 'sweep', { sketch: 'q', curves: [curve('h')] })];
  /** The round wire is cut across the start of the coil by the plane of its sketch, which leans by the slope of the coil. */
  const volume = (r, pitch, turns) => PI * coil(r, pitch, turns) * (2 * PI * r / hypot(2 * PI * r, pitch));
  gives(spring({ kind: 'axis', axis: 'z', radius: '10', full: false, pitch: '5', turns: '4' }, 10), { w: volume(10, 5, 4) });
  gives(spring({ kind: 'axis', axis: 'z', radius: '10', full: false, by: 'heightturns', height: '30', turns: '6' }, 10), { w: volume(10, 5, 6) });
  gives(spring({ kind: 'axis', axis: 'z', radius: '10', full: false, by: 'heightpitch', height: '30', pitch: '5' }, 10), { w: volume(10, 5, 6) });
  gives(spring({ kind: 'circle', circle: { sketch: 's', entity: 'c' }, full: false, by: 'pitchturns', pitch: '5', turns: '4' }, 12, [sketch('s', 'top', [circle('c', [0, 0], 12)])]), { w: volume(12, 5, 4) });
  // over the whole face: as many turns as fit; the coil follows the size of the face
  for (const [r, h] of [[10, 20], [12, 30]]) {
    const { volumes, status, result } = run(spring({ face: { part: 'e', face: 'e:c', at: [r, 0, 5] }, pitch: '5' }, r, rod(r, h)));
    assert.deepEqual(status, {});
    near(volumes.w, volume(r, 5, h / 5), 1e-3, `coil on a rod of ${r}`);
    near(result.curves[0].points.at(-1)[2], h, 1e-9, 'its end');
  }
  assert.equal(run([feature('h', 'helix', { kind: 'axis', turns: '9999', full: false })]).status.h, 'error:Feature.HelixTurns');
});

const bend = [sketch('p', 'front', [line('a', [0, 0], [0, 30]), { id: 'b', t: 'arc', c: [10, 30], r: 10, a0: PI / 2, a1: PI }, line('c', [10, 40], [40, 40])]), sketch('q', 'top', [circle('c', [0, 0], 3)])];

test('a sweep along single curves of a sketch, in any order, along edges and joined curves', () => {
  const volume = PI * 9 * (60 + PI * 5), path = curves => [...bend, feature('w', 'sweep', { sketch: 'q', curves })];
  const pieces = ['c', 'a', 'b'].map(entity => ({ sketch: 'p', entity }));
  both([...path(pieces)], {}, (r, name, t) => { assert.deepEqual(r.status, {}, name); near(r.volumes.w, volume, Math.max(t, 1e-3), name); });
  both(path([{ sketch: 'p' }]), {}, (r, name, t) => near(r.volumes.w, volume, Math.max(t, 1e-3), name));
  gives(path([{ sketch: 'p', entity: 'a' }]), { w: PI * 9 * 30 });
  near(run([...bend, feature('k', 'curve', { kind: 'path', curves: pieces }), feature('w', 'sweep', { sketch: 'q', curves: [curve('k')] })]).volumes.w, volume, 1e-3, 'joined');
  // a groove along the edges of a plate
  const groove = [...plate(), sketch('g', 'right', [rect('r', [-21, 9], [-19, 11])]), feature('w', 'sweep', { sketch: 'g', op: 'remove', curves: [{ part: 'e', faces: ['e:end', 'e:r.0'], at: [0, -20, 10] }] })];
  const { volumes, status } = run(groove);
  assert.deepEqual(status, {});
  near(volumes.e, 16000 - 40, 1e-6, 'the groove goes all along, wherever the profile was drawn');
  assert.equal(run(path([])).status.w, 'error:Feature.NoPath');
});

test('a sweep that turns, and one that keeps its direction', () => {
  const up = [sketch('p', 'front', [line('a', [0, 0], [0, 40])]), sketch('q', 'top', [rect('c', [-5, -5], [5, 5])])];
  const exact = params => { const r = run([...up, feature('w', 'sweep', { sketch: 'q', path: 'p', ...params })]); assert.deepEqual(r.status, {}); return r; };
  near(exact({ twist: '90' }).volumes.w, 4000, 1e-3, 'a quarter turn');
  const eighth = exact({ twist: '45' }).result.parts[0], top = Array.from({ length: eighth.mesh.positions.length / 3 }, (_, i) => [...eighth.mesh.positions.slice(i * 3, i * 3 + 3)]).filter(p => p[2] > 39.999);
  near(Math.max(...top.map(p => p[0])), 10 * SQRT1_2, 1e-3, 'the end is turned by 45°');
  const slanted = [sketch('p', 'front', [line('a', [0, 0], [30, 40])]), sketch('q', 'top', [rect('c', [-5, -5], [5, 5])])];
  near(run([...slanted, feature('w', 'sweep', { sketch: 'q', path: 'p', orient: 'keep' })]).volumes.w, 4000, 1e-6, 'keeps its direction');
});

test('curves through points and dropped onto a face', () => {
  const points = [[0, 0, 0], [20, 0, 5], [30, 20, 20]].map(([x, y, z], i) => feature('p' + i, 'point', { dx: String(x), dy: String(y), dz: String(z) })), refs = points.map(p => ({ kind: 'point', id: p.id }));
  const k = run([...points, feature('k', 'curve', { points: refs })]).result.curves[0];
  for (const [x, y, z] of [[0, 0, 0], [20, 0, 5], [30, 20, 20]]) assert.ok(k.points.some(p => hypot(p[0] - x, p[1] - y, p[2] - z) < 1.5), `through ${x} ${y} ${z}`);
  assert.equal(run([...points, feature('k', 'curve', { points: refs, closed: true })]).result.curves[0].closed, true);
  assert.equal(run([feature('k', 'curve', { points: refs.slice(0, 1) })]).status.k.startsWith('error:'), true);
  const drop = run([...rod(10, 20), sketch('d', 'front', [line('a', [-5, 5], [0, 15]), line('b', [0, 15], [5, 5])]), feature('k', 'curve', { kind: 'projected', sketch: 'd', faces: [{ part: 'e', face: 'e:c', at: [0, -10, 10] }] })]);
  assert.deepEqual(drop.status, {});
  for (const p of drop.result.curves[0].points) near(hypot(p[0], p[1]), 10, 1e-4, 'it lies on the face');
});

test('a coil is made once, and its copies have the triangles of the first one', () => {
  const engine = new Engine(manifold, occ), made = [], sweep = engine.exact.sweep3.bind(engine.exact), mesh = occ.meshShape.bind(occ);
  let meshes = 0;
  engine.exact.sweep3 = (...args) => { made.push(1); return sweep(...args); };
  occ.meshShape = (...args) => { meshes++; return mesh(...args); };
  try {
    const list = (height, turns, x) => [...plate(height), feature('h', 'helix', { kind: 'axis', axis: 'z', radius: '40', full: false, pitch: '8', turns }), sketch('q', 'front', [circle('c', [40, 0], 1)]), feature('w', 'sweep', { sketch: 'q', curves: [curve('h')] }), feature('t', 'transform', { parts: ['w'], dx: x, axis: 'x', angle: '90 deg' })];
    const go = (...args) => engine.regenerate({ format: 2, parts: {}, features: list(...args) }, 'mm').parts.find(p => p.id === 'w');
    const first = go('10', '2', '0'), [at] = [first.mesh.positions];
    assert.equal(made.length, 1);
    meshes = 0;
    const second = go('12', '2', '100');
    assert.equal(made.length, 1, 'only the plate changed');
    assert.equal(meshes, 1, 'the plate alone gets new triangles');
    for (let i = 0; i < at.length; i += 3001) near(second.mesh.positions[i - (i % 3)], at[i - (i % 3)] + 100, 1e-4);
    // the triangles stand where the body is
    const box = engine.exact.box(second.bodies[0]), z = second.mesh.positions.filter((_, i) => i % 3 === 2);
    near(z.reduce((m, v) => Math.max(m, v), -Infinity), box.max[2], 0.05);
    near(z.reduce((m, v) => Math.min(m, v), Infinity), box.min[2], 0.05);
    go('12', '3', '100');
    assert.equal(made.length, 2);
  } finally { occ.meshShape = mesh; }
});

test('the triangles of a long coil cover all of it', () => {
  // the kernel left out two of its turns at the usual fineness
  const r = run([feature('h', 'helix', { kind: 'axis', axis: 'z', radius: '23.1', pitch: '13.3', turns: '6.1' }), sketch('q', 'front', [circle('c', [23.1, 0], 3.6)]), feature('w', 'sweep', { sketch: 'q', curves: [curve('h')] })]);
  const p = r.result.parts[0].mesh.positions, wire = Math.PI * 3.6 ** 2 * 6.1 * 2 * Math.PI * 23.1;
  let volume = 0;
  for (let i = 0; i < p.length; i += 9) volume += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
  near(r.volumes.w, wire, 1e-4);
  near(volume, wire, 0.01);
});
