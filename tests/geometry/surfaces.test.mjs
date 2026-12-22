/* Faces that become solids, that end at another one, and that cut (kernel/surfacing.js), and lofts of our own surfaces (kernel/lofting.js). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { circle, feature, gives, line, near, occ, onTop, plate, rect, run, sketch, std } from './setup.mjs';

const PI = Math.PI, top = { part: 'e', face: 'e:end', at: [0, 0, 10] }, side = i => ({ part: 'e', face: 'e:r.' + i, at: [[0, -20, 5], [20, 0, 5], [0, 20, 5], [-20, 0, 5]][i] });
const rod = (r = 5, h = 20) => [sketch('s', 'top', [circle('c', [0, 0], r)]), feature('e', 'extrude', { sketch: 's', depth: String(h) })];
const plane = (id, z, extra = {}) => feature(id, 'plane', { base: std('top'), offset: String(z), ...extra });
/** Exact: these volumes, valid bodies, nothing to complain about. */
function exact(features, volumes, tolerance = 1e-6) {
  const r = run(features);
  assert.deepEqual(r.status, {});
  for (const [id, v] of Object.entries(volumes)) near(r.volumes[id], v, tolerance, id);
  for (const p of r.result.parts) for (const b of p.bodies) assert.ok(occ.isValid(b.shape), p.id + ' is valid');
  return r;
}
const names = (r, id) => new Set(r.result.parts.find(p => p.id === id).bodies.flatMap(b => b.names.map(n => n[0])));

test('faces become a layer: outwards, inwards, on both sides, over a corner, around a rod', () => {
  const layer = (params, before = plate()) => [...before, feature('t', 'thicken', { faces: [top], ...params })];
  exact(layer({}), { e: 16000, t: 3200 });
  exact(layer({ flip: true, thickness: '3' }), { t: 4800 });
  exact(layer({ thickness2: '1' }), { t: 4800 });
  exact(layer({ op: 'add' }), { e: 19200 });
  exact(layer({ op: 'remove', flip: true }), { e: 12800 });
  exact(layer({ faces: [top, side(0)] }), { t: 3200 + 800 + 160 });
  exact(layer({ faces: [{ part: 'e', face: 'e:c', at: [5, 0, 10] }] }, rod()), { t: PI * (49 - 25) * 20 });
  exact(layer({ faces: [{ part: 'e', face: 'e:c', at: [5, 0, 10] }], flip: true, thickness2: '1' }, rod()), { t: PI * (36 - 9) * 20 });
  assert.equal(run(layer({ thickness: '0' })).status.t, 'error:Feature.ThicknessPositive');
  assert.equal(run(layer({}), { exact: false }).status.t, 'error:Feature.NeedsExact');
});

test('the faces of a layer have names that later features find again', () => {
  const made = depth => [...plate(depth), feature('t', 'thicken', { faces: [top] }), feature('f', 'fillet', { edges: [{ part: 't', face: 't:end', at: [0, 0, Number(depth) + 2] }], radius: '1' })];
  const r = exact(made('10'), {});
  for (const n of ['t:start', 't:end', 't:side:e:r.0', 't:side:e:r.3']) assert.ok(names(r, 't').has(n), n);
  near(exact(made('30'), {}).volumes.t, r.volumes.t, 1e-9, 'the same layer on a thicker plate');
});

test('a face ends at a plane, at a leaning one, or at a cylinder', () => {
  const to = (target, params = {}, before = []) => [...plate(), ...before, feature('r', 'replaceface', { faces: [top], target, ...params })];
  exact(to({ kind: 'plane', id: 'q' }, {}, [plane('q', 25)]), { e: 40000 });
  exact(to({ kind: 'plane', id: 'q' }, { offset: '1' }, [plane('q', 4)]), { e: 8000 });
  exact(to({ kind: 'plane', id: 'q' }, { offset: '1', flip: true }, [plane('q', 4)]), { e: 4800 });
  // leaning by 10° about the middle of the plate, 20 above it
  const lean = [feature('a', 'axis', { kind: 'points', points: [{ kind: 'point', id: 'o' }, { kind: 'point', id: 'u' }] })], points = [feature('o', 'point', { dz: '20' }), feature('u', 'point', { dz: '20', dy: '10' })];
  exact(to({ kind: 'plane', id: 'q' }, {}, [...points, ...lean, feature('q', 'plane', { kind: 'angle', base: std('top'), axis: { kind: 'axis', id: 'a' }, angle: '10' })]), { e: 32000 });
  // up to a rod that lies above it: 2 · the circle over a width of 6
  const under = 6 * (5 * 0) + 6 * (6 * 20 - (3 * Math.sqrt(64 - 9) + 64 * Math.asin(3 / 8)));
  exact([sketch('s', 'top', [rect('r', [-3, -3], [3, 3])]), feature('e', 'extrude', { sketch: 's', depth: '5' }), sketch('c', 'front', [circle('c', [0, 20], 8)]), feature('c2', 'extrude', { sketch: 'c', depth: '40', end: 'symmetric' }),
    feature('r', 'replaceface', { faces: [{ part: 'e', face: 'e:end', at: [0, 0, 5] }], target: { part: 'c2', face: 'c2:c', at: [0, 0, 12] } })], { e: under });
  const r = run(to(null));
  assert.equal(r.status.r, 'error:Feature.NoTarget');
  assert.ok(names(exact(to({ kind: 'plane', id: 'q' }, {}, [plane('q', 25)]), {}), 'e').has('e:end'), 'the face keeps its name');
});

test('parts are cut at a face and along a sketch', () => {
  const rod2 = [sketch('s2', 'top', [circle('c', [0, 0], 6)]), feature('e2', 'extrude', { sketch: 's2', depth: '30' })];
  exact([...plate(), ...rod2, feature('x', 'split', { parts: ['e'], by: 'face', face: { part: 'e2', face: 'e2:c', at: [6, 0, 20] } })], { e: 16000 - PI * 360, 'e~x': PI * 360 });
  const zigzag = sketch('z', 'top', [line('a', [-30, -5], [0, 5]), line('b', [0, 5], [30, -5])]), halves = run([...plate(), zigzag, feature('x', 'split', { parts: ['e'], by: 'sketch', sketch: 'z' })]);
  assert.deepEqual(halves.status, {});
  // the zigzag stands 5/3 above the middle of the plate on the average
  assert.deepEqual(Object.values(halves.volumes).sort((a, b) => a - b).map(v => Math.round(v)), [Math.round(16000 * (0.5 - 5 / 3 / 40)), Math.round(16000 * (0.5 + 5 / 3 / 40))]);
  exact([...plate(), sketch('z', 'top', [circle('a', [0, 0], 6)]), feature('x', 'split', { parts: ['e'], by: 'sketch', sketch: 'z' })], { e: 16000 - PI * 360, 'e~x': PI * 360 });
  assert.equal(run([...plate(), sketch('z', 'top', [line('a', [50, 0], [60, 0])]), feature('x', 'split', { parts: ['e'], by: 'sketch', sketch: 'z' })]).status.x, 'error:Feature.NothingToSplit');
});

const upright = { start: 'normal', end: 'normal' };
const between = (a, b, params = {}, height = 20) => [sketch('a', 'top', a), plane('p', height), sketch('b', { kind: 'plane', id: 'p' }, b), feature('l', 'loft', { sketches: ['a', 'b'], ...params })];

test('a loft stands upright on its profiles', () => {
  exact(between([circle('c', [0, 0], 10)], [circle('d', [0, 0], 10)], upright), { l: PI * 2000 }, 1e-5);
  // the radius goes from 10 to 5 as a smooth step 3t² - 2t³
  const step = 20 * PI * (100 - 2 * 10 * 5 * 0.5 + 25 * 13 / 35);
  exact(between([circle('c', [0, 0], 10)], [circle('d', [0, 0], 5)], upright), { l: step }, 1e-3);
});

test('a circle becomes a rectangle without a twist', () => {
  for (const params of [{}, upright]) {
    const r = exact(between([circle('c', [0, 0], 10)], [rect('r', [-8, -8], [8, 8])], params), {}), shape = r.result.parts[0].bodies[0].shape, volume = occ.getVolume(shape);
    for (const n of [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }]) near(occ.getVolume(occ.common(shape, occ.mirror(shape, { x: 0, y: 0, z: 0 }, n))), volume, 2e-4, 'the same on both sides');
    for (const n of ['l:start', 'l:end']) assert.ok(names(r, 'l').has(n), n);
  }
});

test('profiles with other numbers of corners', () => {
  const poly = (n, r, a0) => Array.from({ length: n }, (_, i) => line('l' + i, [r * Math.cos(a0 + i * 2 * PI / n), r * Math.sin(a0 + i * 2 * PI / n)], [r * Math.cos(a0 + (i + 1) * 2 * PI / n), r * Math.sin(a0 + (i + 1) * 2 * PI / n)]));
  const area = (n, r) => n / 2 * r * r * Math.sin(2 * PI / n);
  for (const [a, b] of [[3, 4], [6, 4], [5, 3]]) { const { volumes } = exact(between(poly(a, 10, 0.3), poly(b, 7, 0.1), upright), {}); assert.ok(volumes.l > 20 * area(b, 7) * 0.8 && volumes.l < 20 * area(a, 10) * 1.2, `${a} to ${b} corners`); }
});

test('a loft closes to a ring, and follows a centre line', () => {
  const at = i => [feature('p' + i, 'plane', { kind: 'angle', base: std('front'), axis: 'z', angle: String(i * 60) }), sketch('s' + i, { kind: 'plane', id: 'p' + i }, [circle('c', [20, 0], 4)])], ring = [0, 1, 2, 3, 4, 5];
  exact([...ring.flatMap(at), feature('l', 'loft', { sketches: ring.map(i => 's' + i), closed: true })], { l: 2 * PI * PI * 20 * 16 }, 6e-3);
  assert.equal(run([...ring.flatMap(at), feature('l', 'loft', { sketches: ['s0', 's1'], closed: true })]).status.l, 'error:Feature.LoftThree');
  const bend = [sketch('a', 'top', [circle('c', [0, 0], 4)]), sketch('w', 'front', [{ id: 'b', t: 'arc', c: [30, 0], r: 30, a0: PI / 2, a1: PI }]), feature('q', 'plane', { base: std('right'), offset: '30' }), sketch('d', { kind: 'plane', id: 'q' }, [circle('c', [0, 30], 4)])];
  exact([...bend, feature('l', 'loft', { sketches: ['a', 'd'], curves: [{ sketch: 'w' }] })], { l: PI * 16 * 15 * PI }, 1e-4);
});
test('only the exact kernel follows a centre line', () => {
  const r = run([...between([circle('c', [0, 0], 10)], [circle('d', [0, 0], 5)], upright)], { exact: false });
  assert.equal(r.status.l, 'error:Feature.NeedsExact');
  gives(between([rect('r', [-5, -5], [5, 5])], [rect('q', [-5, -5], [5, 5])], { smooth: false }), { l: 2000 });
});

test('a STEP file has the new bodies with exact surfaces', () => {
  const { result: { parts }, engine, volumes, status } = run([...plate(),
    sketch('l1', 'top', [circle('c', [60, 0], 8)]), feature('up', 'plane', { base: std('top'), offset: '20' }), sketch('l2', { kind: 'plane', id: 'up' }, [rect('r', [54, -6], [66, 6])]), feature('l', 'loft', { sketches: ['l1', 'l2'], start: 'normal', end: 'normal' }),
    feature('h', 'helix', { kind: 'axis', axis: 'z', radius: '40', full: false, pitch: '8', turns: '2' }), sketch('q', 'front', [circle('c', [40, 0], 1)]), feature('w', 'sweep', { sketch: 'q', curves: [{ kind: 'curve', id: 'h' }] }),
    feature('t', 'thicken', { faces: [{ part: 'l', face: 'l:end', at: [60, 0, 20] }], thickness: '2' })]);
  assert.deepEqual(status, {});
  const kernel = engine.exact, back = kernel.read(new TextEncoder().encode(kernel.step(parts.map(p => ({ name: p.id, color: '#8899aa', bodies: p.bodies, key: p.id })), 'Test')), 'step');
  assert.deepEqual(back.map(b => b.name), parts.map(p => p.id));
  back.forEach((b, i) => near(kernel.properties(kernel.fromBrep(b.brep, String)).volume, volumes[parts[i].id], 1e-6, parts[i].id));
});

test('a split keeps the side that was asked for, and every loose piece is a part of its own', () => {
  const corners = [[0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [10, 10], [10, 30], [0, 30]], u = [sketch('s', 'top', corners.map((a, i) => line(`l${i}`, a, corners[(i + 1) % 8]))), feature('e', 'extrude', { sketch: 's', depth: '10' })];
  const plane = feature('p', 'plane', { base: { kind: 'std', name: 'front' }, offset: '-20' }), across = (a, b) => sketch('z', 'top', [line('a', [a, 20], [b, 20])]);
  const byPlane = keep => [...u, plane, feature('x', 'split', { parts: ['e'], plane: { kind: 'plane', id: 'p' }, keep })], bySketch = (keep, ...ends) => [...u, across(...ends), feature('x', 'split', { parts: ['e'], by: 'sketch', sketch: 'z', keep })];
  gives(byPlane('both'), { e: 5000, 'e~x': 1000, 'e~x.2': 1000 });
  gives(byPlane('front'), { e: 5000 });
  gives(byPlane('back'), { e: 1000, 'e~x': 1000 });
  // on the left of the line are the two ends of the U
  exact(bySketch('both', -5, 35), { e: 1000, 'e~x': 5000, 'e~x.2': 1000 });
  exact(bySketch('front', -5, 35), { e: 1000, 'e~x': 1000 });
  exact(bySketch('back', -5, 35), { e: 5000 });
  assert.deepEqual([run(bySketch('front', -5, 35)).ids, run(bySketch('back', -5, 35)).ids], [['e', 'e~x'], ['e']]);
  exact(bySketch('front', 35, -5), { e: 5000 });
  // models of format 1 keep the two halves they had
  assert.deepEqual(run(byPlane('both'), { format: 1 }).ids, ['e', 'e~x']);
});

test('a top that is lowered takes its pockets with it, but never the plate a post stands on', () => {
  const other = z => [sketch('w', 'top', [rect('r', [100, 0], [110, 10])]), feature('t', 'extrude', { sketch: 'w', depth: String(z) })], to = (face, z) => [...other(z), feature('x', 'replaceface', { faces: [{ part: 'e', face, at: null }], target: { part: 't', face: 't:end', at: [105, 5, z] } })];
  const round = params => [sketch('q', onTop(), [circle('c', [5, 5], 4)]), feature('b', 'extrude', { sketch: 'q', ...params })], post = [...plate(), ...round({ depth: '6', op: 'add' })], pocket = [...plate(), ...round({ depth: '3', flip: true, op: 'remove' })];
  exact([...post, ...to('b:end', 12)], { e: 16000 + PI * 32, t: 1200 });
  assert.equal(run([...post, ...to('b:end', 7)]).status.x, 'error:Feature.ReplaceFailed');
  exact([...pocket, ...to('e:end', 8)], { e: 12800 - PI * 16, t: 800 });
  exact([...pocket, ...to('e:end', 4)], { e: 6400, t: 400 });
});

test('of a top that is divided by a groove only the piece that was picked is replaced', () => {
  const block = [sketch('s', 'top', [rect('r', [-30, -30], [30, 30])]), feature('e', 'extrude', { sketch: 's', depth: '16' }), sketch('g', 'front', [rect('r', [8, 9], [14, 20])]), feature('b', 'revolve', { sketch: 'g', axis: 'y', op: 'remove' })];
  const V = 57600 - PI * 132 * 7, to = (at, z) => [sketch('w', 'top', [rect('r', [100, 0], [110, 10])]), feature('t', 'extrude', { sketch: 'w', depth: String(z) }), feature('x', 'replaceface', { faces: [{ part: 'e', face: 'e:end', at }], target: { part: 't', face: 't:end', at: [105, 5, z] } })];
  for (const [at, area] of [[[0, 0, 16], PI * 64], [[25, 25, 16], 3600 - PI * 196]]) for (const z of [20, 13]) exact([...block, ...to(at, z)], { e: V + area * (z - 16), t: 100 * z });
  const names = run([...block, ...to([0, 0, 16], 13)]).result.parts[0].bodies[0].names.flat();
  assert.ok(names.includes('e:end') && !names.some(n => n.includes('picked')));
});

test('the flat sides of a loft are planes: to sketch on, to tilt, to open', () => {
  const half = 7.5, up = 30, lean = Math.hypot(5, up), n = [0, -up / lean, 5 / lean], y = [0, 5 / lean, up / lean];
  const pyramid = [sketch('a', 'top', [rect('r', [-10, -10], [10, 10])]), feature('p', 'plane', { offset: String(up) }), sketch('b', { kind: 'plane', id: 'p' }, [rect('r', [-5, -5], [5, 5])]), feature('e', 'loft', { sketches: ['a', 'b'] })];
  for (const format of [1, 2]) {
    const plain = run(pyramid, { format }), [body] = plain.result.parts[0].bodies;
    assert.deepEqual(plain.status, {});
    near(plain.volumes.e, up / 3 * (400 + 100 + 200));
    assert.deepEqual(occ.getSubShapes(body.shape, 'face').map(f => occ.surfaceType(f)), Array(6).fill('plane'));
    assert.deepEqual(body.names.map(x => x[0]).sort(), ['e:end', 'e:side:r.0', 'e:side:r.1', 'e:side:r.2', 'e:side:r.3', 'e:start']);
    const side = { kind: 'face', part: 'e', face: 'e:side:r.0', at: [0, -half, 15], frame: { o: [0, -half, 15], x: [1, 0, 0], y, n } };
    const peg = run([...pyramid, sketch('q', side, [circle('c', [0, 0], 2)]), feature('c', 'extrude', { sketch: 'q', depth: '5', op: 'add' })], { format });
    assert.deepEqual(peg.status, {});
    near(peg.volumes.e, 7000 + Math.PI * 4 * 5);
  }
  // straight up again: the lean of a side is 9.46 degrees
  const upright = run([...pyramid, feature('d', 'draft', { faces: [0, 1, 2, 3].map(i => ({ part: 'e', face: `e:side:r.${i}` })), angle: '3' })]);
  assert.deepEqual(upright.status, {});
  assert.ok(upright.volumes.e > 7000 && upright.volumes.e < 12000, String(upright.volumes.e));
});
