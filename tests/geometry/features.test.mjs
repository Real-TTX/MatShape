import test from 'node:test';
import assert from 'node:assert/strict';
import { both, circle, feature, gives, line, model, near, onTop, plate, point, rect, run, sketch, std } from './setup.mjs';

const PI = Math.PI;

test('bodies that share a face become one, whatever their size', () => {
  for (const t of ['12.7', '0.7', '0.9', '3.3', '6.35', '7.7']) {
    const features = [...plate(t), feature('p', 'plane', { offset: t }), sketch('s2', { kind: 'plane', id: 'p' }, [rect('c', [-8, -8], [8, 8])]), feature('b', 'extrude', { sketch: 's2', depth: '10', op: 'add' })];
    gives(features, { e: 1600 * Number(t) + 2560 });
    assert.equal(run(features, { exact: false }).result.parts[0].manifold.decompose().length, 1, t);
  }
  gives([sketch('s', 'top', [rect('r', [0, 0], [12.7, 10])]), feature('e', 'extrude', { sketch: 's', depth: '5' }), feature('p', 'plane', { base: std('right'), offset: '12.7' }),
    feature('m', 'mirror', { parts: ['e'], plane: { kind: 'plane', id: 'p' }, merge: true })], { e: 1270 });
});

test('a sketch on a face follows the face', () => {
  const boss = depth => [...plate(depth), sketch('s2', onTop(), [rect('q', [-5, -5], [5, 5])]), feature('b', 'extrude', { sketch: 's2', depth: '5', op: 'add' })];
  gives(boss('10'), { e: 16500 });
  gives(boss('20'), { e: 32500 });
  gives(boss('5'), { e: 8500 });
  // the face is gone: it stays where it was and says so
  const lost = boss('10');
  lost[2].params.plane = { ...onTop(), face: 'x:nope', at: [500, 0, 0] };
  gives(lost, { e: 16500 }, { s2: 'warn:Feature.PlaneFaceGone' });
});

test('missing references are told', () => {
  const shell = faces => [...plate(), feature('h', 'shell', { faces: faces.map(face => ({ part: 'e', face })), thickness: '2' })];
  gives(shell(['e:end']), { e: 5632 });
  gives(shell(['e:zz']), { e: 16000 }, { h: 'error:Feature.FacesMissing' });
  gives(shell(['e:end', 'e:zz']), { e: 5632 }, { h: 'warn:Feature.FacesMissing' });
  gives([...plate(), feature('m', 'mirror', { parts: ['e', 'zz'], plane: std('front'), merge: false })], { e: 16000, 'm.0': 16000 }, { m: 'warn:Feature.PartsMissing' });
  gives([sketch('s', 'top', [rect('r', [0, 0], [10, 10]), circle('c', [30, 0], 5)]), feature('e', 'extrude', { sketch: 's', profiles: ['r', 'q'] })], { e: 1000 }, { e: 'warn:Feature.ProfilesMissing' });
});

test('Add joins only what it touches', () => {
  const ring = [sketch('s', 'top', [rect('o', [-50, -50], [50, 50]), rect('i', [-30, -30], [30, 30])]), feature('ring', 'extrude', { sketch: 's' }), sketch('s2', 'top', [rect('k', [-10, -10], [10, 10])]),
    feature('core', 'extrude', { sketch: 's2' }), feature('p', 'plane', { offset: '10' })];
  const boss = entities => [...ring, sketch('s3', { kind: 'plane', id: 'p' }, entities), feature('b', 'extrude', { sketch: 's3', depth: '5', op: 'add' })];
  gives(boss([rect('c', [-4, -4], [4, 4])]), { ring: 64000, core: 4320 });
  gives(boss([rect('c', [-40, -2], [0, 2])]), { ring: 68800 });
  // one touches, the other one is a part of its own
  const r = run(boss([rect('c', [-4, -4], [4, 4]), rect('d', [18, 0], [22, 4])]));
  near(r.volumes.core, 4320); near(r.volumes.b, 80); near(r.volumes.ring, 64000);
});

test('a cut that divides a part makes two parts', () => {
  const slot = [...plate(), sketch('s2', 'front', [rect('q', [-2, -5], [5, 15])]), feature('c', 'extrude', { sketch: 's2', end: 'through', op: 'remove' })];
  gives(slot, { e: 7200, 'e~c': 6000 });
  // models made before keep one part of two bodies
  gives(slot, { e: 13200 }, {}, { format: 1 });
});

test('of equal copies the one that was there first stays the part', () => {
  // the boxes of the exact kernel differ in their last digits, which once decided it
  const hexagon = [sketch('s', 'top', [{ id: 'p', t: 'polygon', c: [0, 0], r: 17.3, n: 6, rot: 0.37 }]), feature('e', 'extrude', { sketch: 's', depth: '19.4' })];
  both([...hexagon, feature('f', 'fillet', { edges: [{ part: 'e', faces: ['e:p.0', 'e:p.1'], at: null }], radius: '2' }), feature('l', 'lpattern', { parts: ['e'], dir: 'z', distance: '69.2', count: '4', merge: true })], {}, r => {
    assert.deepEqual(r.ids, ['e', 'e~l', 'e~l.2', 'e~l.3']);
    assert.deepEqual(r.result.parts.map(p => Math.round(model.properties(p, r.engine?.exact).box.min[2] * 10)), [0, 692, 1384, 2076]);
  });
});

test('a failed cut leaves nothing behind that a pattern could repeat', () => {
  const miss = [...plate(), sketch('s2', onTop(), [circle('c', [30, 0], 3)]), feature('h', 'extrude', { sketch: 's2', depth: '5', flip: true, op: 'remove' }), feature('p', 'fpattern', { features: ['h'], count: '3', distance: '20', flip: true })];
  const r = run(miss);
  assert.deepEqual(r.status, { h: 'error:Feature.NothingToRemove', p: 'error:Feature.NotRepeatable' });
  near(r.volumes.e, 16000);
});

test('a cut without effect is no success', () => {
  const cut = [...plate(), sketch('s2', onTop(), [circle('c', [0, 0], 5)]), feature('c', 'extrude', { sketch: 's2', depth: '5', op: 'remove' })];
  gives(cut, { e: 16000 }, { c: 'error:Feature.NothingToRemove' });
  gives(cut, { e: 16000 }, { c: 'warn:Feature.NothingToRemove' }, { format: 1 });
  // the same for parts that are cut by a part that is somewhere else, and a common volume that is empty: no part is gone without a word
  const apart = [...plate(), sketch('s2', 'top', [rect('q', [100, 0], [110, 10])]), feature('f', 'extrude', { sketch: 's2', depth: '10' })], b = op => [...apart, feature('b', 'boolean', { op, targets: ['e'], tools: ['f'] })];
  gives(b('subtract'), { e: 16000, f: 1000 }, { b: 'error:Feature.NothingToRemove' });
  gives(b('intersect'), { e: 16000, f: 1000 }, { b: 'error:Feature.NothingToIntersect' });
  gives(b('subtract'), { e: 16000 }, { b: 'warn:Feature.NothingToRemove' }, { format: 1 });
  gives([...plate(), apart[2], feature('f', 'extrude', { sketch: 's2', depth: '10', op: 'intersect' })], { e: 16000 }, { f: 'error:Feature.NothingToIntersect' });
});

test('through all goes one way, through both goes both', () => {
  const cut = end => [...plate(), feature('p', 'plane', { offset: '5' }), sketch('s2', { kind: 'plane', id: 'p' }, [rect('c', [-5, -5], [5, 5])]), feature('c', 'extrude', { sketch: 's2', end, op: 'remove' })];
  gives(cut('all'), { e: 15500 });
  gives(cut('through'), { e: 15000 });
});

test('a sweep starts at its profile, however the path was drawn', () => {
  const sweep = (...path) => [sketch('s', 'top', [rect('c', [-2, -2], [2, 2])]), sketch('p', 'front', path), feature('w', 'sweep', { sketch: 's', path: 'p' })];
  const up = features => both(features, {}, (r, name) => assert.ok(r.result.parts[0].manifold.boundingBox().min[2] > -1e-3, name));
  for (const path of [[line('a', [0, 0], [0, 50])], [line('a', [0, 50], [0, 0])]]) { gives(sweep(...path), { w: 800 }); up(sweep(...path)); }
  for (const path of [[line('a', [0, 50], [0, 0]), line('b', [0, 50], [50, 50])], [line('a', [50, 50], [0, 50]), line('b', [0, 50], [0, 0])]]) { gives(sweep(...path), { w: 1600 }); up(sweep(...path)); }
  up(sweep({ id: 'a', t: 'arc', c: [-20, 0], r: 20, a0: 0, a1: PI / 2 }));
  up(sweep({ id: 'a', t: 'arc', c: [20, 0], r: 20, a0: PI / 2, a1: PI }));
  // closed paths: from a corner and from the middle of a side
  gives(sweep(line('a', [0, 0], [0, 40]), line('b', [0, 40], [40, 40]), line('c', [40, 40], [40, 0]), line('d', [40, 0], [0, 0])), { w: 2560 });
  gives(sweep(rect('a', [0, -20], [40, 20])), { w: 2560 });
  gives(sweep(circle('a', [20, 0], 20)), { w: 16 * 2 * PI * 20 });
  gives(sweep(line('a', [0, 0], [0, 30]), line('b', [10, 0], [10, 30])), { w: 480 }, { w: 'warn:Feature.PathRest' });
});

test('holes', () => {
  const holes = (points, extra = {}) => [...plate(), sketch('h', 'top', [circle('k', [0, 0], 15, { cons: true }), point('p1', [15, 0]), point('p2', [-15, 0]), circle('z', [0, -15], 1)]),
    feature('ho', 'hole', { sketch: 'h', diameter: '5', flip: true, points, ...extra })];
  const one = PI * 6.25 * 10;
  gives(holes(null), { e: 16000 - 3 * one });
  gives(holes(['p1', 'k']), { e: 16000 - 2 * one });
  gives(holes(['p1', 'gone']), { e: 16000 - one }, { ho: 'warn:Feature.PointsMissing' });
});

/** Which way a thread of pitch 1 turns: where its deepest points lie at two angles, as places on the pitch (1: right-handed, -1: left-handed). */
function hand(r, radius) {
  const p = r.result.parts[0].mesh.positions, sum = [[0, 0], [0, 0]];
  for (let i = 0; i < p.length; i += 3) {
    const d = Math.hypot(p[i], p[i + 1]), a = Math.atan2(p[i + 1], p[i]), k = [0, PI / 2].findIndex(x => Math.abs(a - x) < 0.15);
    if (k < 0 || d < radius || d > 5 || p[i + 2] < 2 || p[i + 2] > 8) continue;
    sum[k][0] += Math.cos(p[i + 2] * 2 * PI); sum[k][1] += Math.sin(p[i + 2] * 2 * PI);
  }
  const [low, next] = sum.map(q => Math.atan2(q[1], q[0]) / (2 * PI)), up = (((next - low) % 1) + 1) % 1;
  return up < 0.5 ? 1 : -1;
}

test('tapped holes are right-handed, or left-handed when asked for', () => {
  const tapped = left => [...plate(), sketch('h', 'top', [point('p', [0, 0])]), feature('ho', 'hole', { sketch: 'h', diameter: '5', flip: true, thread: true, pitch: '1', cosmetic: false, left })];
  both(tapped(false), {}, (r, name) => assert.equal(hand(r, 2.95), 1, name));
  both(tapped(true), {}, (r, name) => assert.equal(hand(r, 2.95), -1, name));
});

test('parts keep their ids when the bodies are moved past each other', () => {
  const two = (a, b) => [sketch('s', 'top', [rect('a', [a, 0], [a + 5, 5]), rect('b', [b, 0], [b + 8, 8])]), feature('e', 'extrude', { sketch: 's' })];
  gives(two(0, 30), { e: 250, 'e.b': 640 });
  gives(two(30, 0), { e: 250, 'e.b': 640 });
  gives([...two(0, 30), feature('d', 'deletepart', { parts: ['e.0'] })], { 'e.b': 640 });
  gives([...two(0, 30), feature('d', 'deletepart', { parts: ['e.1'] })], { e: 250 });
});

test('of several faces of one name the picked one counts', () => {
  const posts = [sketch('s', 'top', [rect('c', [-16, -4], [-8, 4])]), feature('po', 'extrude', { sketch: 's', depth: '20' }), sketch('s2', 'top', [rect('q', [-20, -5], [20, 5])]),
    feature('b', 'extrude', { sketch: 's2', depth: '5', op: 'add' }), feature('l', 'lpattern', { parts: ['po'], distance: '12', count: '2', merge: true })];
  const r = run([...posts, feature('m', 'moveface', { faces: [{ part: 'po', face: 'po:end', at: [0, 0, 20] }], distance: '3' })]);
  const before = run(posts);
  near(r.volumes.po - before.volumes.po, 64 * 3);
});

test('sizes that do not fit are errors', () => {
  const box = [sketch('s', 'top', [rect('r', [0, 0], [40, 20])]), feature('e', 'extrude', { sketch: 's' })], shell = thickness => [...box, feature('h', 'shell', { faces: [{ part: 'e' }], thickness })];
  gives(shell('2'), { e: 4544 });
  for (const t of ['6', '11']) gives(shell(t), { e: 8000 }, { h: 'error:Feature.ShellFailed' });
  const bar = [sketch('s', 'top', [rect('r', [0, 0], [10, 10])]), feature('e', 'extrude', { sketch: 's', depth: '50' })];
  gives([...bar, feature('d', 'draft', { faces: [0, 1, 2, 3].map(i => ({ part: 'e', face: `e:r.${i}` })), angle: '10' })], { e: 5000 }, { d: 'error:Feature.DraftFailed' });
  gives([...bar, feature('d', 'fillet', { edges: [1, 3].map(i => ({ part: 'e', faces: ['e:end', `e:r.${i}`], at: [i === 1 ? 10 : 0, 5, 50] })), radius: '9' })], { e: 5000 }, { d: 'error:Feature.BlendFailed' });
});

test('lofts keep their corners and their holes', () => {
  const loft = (a, b) => [sketch('a', 'top', a), feature('p', 'plane', { offset: '10' }), sketch('b', { kind: 'plane', id: 'p' }, b), feature('l', 'loft', { sketches: ['a', 'b'] })];
  gives(loft([rect('r', [0, 0], [20, 13])], [rect('q', [0, 0], [20, 13])]), { l: 2600 });
  gives(loft([rect('r', [0, 0], [100, 3])], [rect('q', [0, 0], [100, 3])]), { l: 3000 });
  const holed = [rect('r', [-10, -10], [10, 10]), circle('c', [0, 0], 5)];
  near(run(loft(holed, holed)).volumes.l, 4000 - PI * 250);
  gives(loft(holed, [rect('r', [-10, -10], [10, 10])]), { l: 4000 }, { l: 'warn:Feature.LoftHoles' });
});

test('a revolve turns profiles on both sides of the axis', () => {
  gives([sketch('s', 'front', [rect('a', [10, 0], [20, 10]), rect('b', [-15, 20], [-10, 25])]), feature('v', 'revolve', { sketch: 's' })], { v: 300 * 10 * PI, 'v.b': 125 * 5 * PI });
});

test('chosen regions keep their holes', () => {
  const plateWith = (y, profiles) => [sketch('s', 'top', [rect('r', [0, 0], [40, 20]), circle('c', [20, y], 5)]), feature('e', 'extrude', { sketch: 's', depth: '1', profiles })];
  gives(plateWith(10, null), { e: 800 - 25 * PI });
  gives(plateWith(5, null), { e: 800 - 25 * PI });          // the hole touches the edge
  gives(plateWith(10, ['r>']), { e: 800 - 25 * PI });
  gives(plateWith(10, ['r>', 'c>']), { e: 800 });
  gives(plateWith(10, ['r']), { e: 800 }, {}, { format: 1 });
});

test('thin walls', () => {
  const thin = (entities, extra) => run([sketch('s', 'top', entities), feature('x', 'extrude', { sketch: 's', depth: '5', thin: true, thickness: '2', ...extra })]);
  const L = [line('a', [0, 0], [20, 0]), line('b', [20, 0], [20, 20])];
  near(thin(L).volumes.x, 400);
  near(thin(L, { thinSide: 'two', thickness2: '1' }).volumes.x, 585);
  near(thin([rect('r', [0, 0], [20, 20])], { thinSide: 'out' }).volumes.x, 880);
  near(thin([rect('r', [0, 0], [20, 20])], { thinSide: 'in' }).volumes.x, 720);
  near(thin([circle('r', [0, 0], 10)]).volumes.x, 200 * PI);
  near(thin([line('a', [0, 0], [20, 0]), { id: 'q', t: 'arc', c: [20, 10], r: 10, a0: -PI / 2, a1: 0 }]).volumes.x, 200 + 50 * PI);
  assert.equal(thin([circle('r', [0, 0], 3)], { thickness: '8' }).status.x, 'error:Feature.ThinFailed');
});

test('extrudes in two directions, with leaning walls, up to a face', () => {
  const on = (params, plane = onTop()) => [...plate(), sketch('h', plane, [rect('c', [-3, -3], [3, 3])]), feature('x', 'extrude', { sketch: 'h', op: 'add', depth: '5', ...params })];
  gives(on({ second: true, depth2: '12' }), { e: 16000 + 36 * 7 });
  const t = Math.tan(5 * PI / 180), frustum = (a, b, height) => height / 3 * (a * a + a * b + b * b);
  near(run(on({ draft: true, draftAngle: '5' })).volumes.e, 16000 + frustum(6, 6 - 10 * t, 5));
  const wall = [...plate(), sketch('w', 'top', [rect('q', [30, -20], [40, 20])]), feature('v', 'extrude', { sketch: 'w', depth: '40' }), sketch('k', 'right', [rect('c', [-2, 2], [2, 6])])];
  near(run([...wall, feature('x', 'extrude', { sketch: 'k', end: 'face', endFace: { part: 'v', face: 'v:q.1', at: [40, 0, 20] } })]).volumes.x, 640);
  near(run([...wall, feature('x', 'extrude', { sketch: 'k', end: 'face', endFace: { part: 'v', face: 'v:q.3', at: [30, 0, 20] } })]).volumes.x, 480);
});

test('direct editing and repeated features', () => {
  near(run([...plate(), feature('x', 'moveface', { faces: [{ part: 'e', face: 'e:end', at: [0, 0, 10] }], distance: '5' })]).volumes.e, 24000);
  const cut = [...plate(), sketch('h', 'top', [rect('c', [8, 8], [12, 12])]), feature('x', 'extrude', { sketch: 'h', end: 'all', op: 'remove' })];
  near(run([...cut, feature('d', 'deleteface', { faces: [0, 1, 2, 3].map(i => ({ part: 'e', face: `x:c.${i}` })) })]).volumes.e, 16000);
  const all = run([...cut, feature('m', 'fmirror', { features: ['x'], plane: std('right') }), feature('n', 'fpattern', { features: ['x', 'm'], dir: 'y', flip: true, distance: '20', count: '2' })]);
  assert.deepEqual(all.status, {});
  near(all.volumes.e, 16000 - 4 * 160);
});

test('fillets and chamfers', () => {
  const edge = { part: 'e', faces: ['e:end', 'e:r.1'], at: [20, 0, 10] };
  gives([...plate(), feature('x', 'fillet', { edges: [edge], radius: '2' })], { e: 16000 - (4 - PI) * 40 });
  gives([...plate(), feature('x', 'chamfer', { edges: [edge], mode: 'angle', distance: '2', angle: '30' })], { e: 16000 - 2 * Math.tan(PI / 6) * 2 / 2 * 40 });
  const r = run([...plate(), feature('x', 'fillet', { edges: [edge], radius: '2', variable: true, radius2: '5' })]);
  assert.deepEqual(r.status, {});
  assert.ok(r.volumes.e < 16000 - (4 - PI) * 40 && r.volumes.e > 16000 - (25 - 25 * PI / 4) * 40);
});

test('a plain number beside a length has the unit of the model', () => {
  const features = [sketch('s', 'top', [rect('r', [0, 0], [1, 1])]), feature('w', 'variable', { name: 'w', value: '2 in' }), feature('e', 'extrude', { sketch: 's', depth: '#w + 1' })];
  gives(features, { e: 76.2 }, {}, { units: 'in' });
  gives(features, { e: 51.8 }, {}, { units: 'in', format: 1 });
});

test('curves taken from the model follow it', () => {
  const uses = [{ id: 'q', use: true, from: { part: 'e', faces: ['e:end', 'e:r.2'], at: [0, 20, 10] }, ...line('q', [20, 20], [-20, 20]) }];
  const wide = [sketch('s', 'top', [rect('r', [-20, -20], [20, 30])]), feature('e', 'extrude', { sketch: 's', depth: '25' }), sketch('u', onTop(), uses)];
  const [, u] = run(wide).result.sketches;
  assert.deepEqual([u.entities[0].a, u.entities[0].b].map(p => p.map(Math.round)), [[20, 30], [-20, 30]]);
  uses[0].from.faces[1] = 'e:zz'; uses[0].from.at = [900, 0, 0];
  assert.deepEqual(run(wide).status, { u: 'warn:Feature.UsedMissing' });
});

test('the number of a part is kept when a feature is put in above', () => {
  const r = run([...plate(), sketch('s2', 'top', [rect('q', [50, 0], [60, 10])]), feature('f', 'extrude', { sketch: 's2' })], { parts: { e: { n: 4 }, f: { material: 'steel', density: 7.85 } } });
  assert.deepEqual(r.result.parts.map(p => p.number), [4, 2]);
  assert.equal(r.result.parts[1].density, 7.85);
});

test('meshes only: rounded corners leave nothing behind in the kernel', () => {
  const edges = [{ part: 'e' }], features = [...plate(), feature('x', 'fillet', { edges, radius: '2' }), sketch('h', 'top', [point('p', [0, 0])]), feature('ho', 'hole', { sketch: 'h', flip: true })];
  const size = () => { const m = process.memoryUsage(); return m.arrayBuffers + m.external; };
  const again = n => { for (let i = 0; i < n; i++) model.dispose(run(features, { exact: false }).result); };
  again(5);
  const before = size();
  again(25);
  assert.ok(size() - before < 40e6, `${Math.round((size() - before) / 1e6)} MB more after 25 runs`);
});

test('a face that leans already gets the angle that was asked for', () => {
  const draft = (id, angle, flip) => feature(id, 'draft', { faces: [0, 1, 2, 3].map(i => ({ part: 'e', face: `e:r.${i}` })), angle, flip }), t = Math.tan(3 * Math.PI / 180);
  // 40 x 40 at the bottom, 10 high
  const top = 40 - 20 * t, volume = 10 / 3 * (1600 + 40 * top + top * top);
  gives([...plate(), draft('d', '3', false)], { e: volume });
  gives([...plate(), draft('b', '7', true), draft('d', '3', false)], { e: volume });
  gives([...plate(), draft('b', '7', true), draft('d', '0', false)], { e: 16000 });
  gives([...plate(), draft('d', '0', false)], { e: 16000 });
  // documents of the old format: the angle comes on top, as when they were made
  gives([...plate(), draft('b', '7', true), draft('d', '10', false)], { e: volume }, {}, { format: 1 });
});

test('a counterbore or countersink that does not fit its hole is an error, no pin in the middle', () => {
  const hole = params => [...plate(), sketch('q', onTop(), [point('p', [0, 0])]), feature('g', 'hole', { sketch: 'q', end: 'blind', depth: '5', diameter: '4', cbDiameter: '8', cbDepth: '3', csDiameter: '8', ...params })];
  const bad = [{ kind: 'cbore', cbDepth: '7' }, { kind: 'cbore', cbDepth: '5' }, { kind: 'cbore', cbDiameter: '4' }, { kind: 'csink', csAngle: '40' }, { kind: 'csink', csDiameter: '3' }];
  for (const params of bad) both(hole(params), {}, (r, name) => assert.deepEqual(r.status, { g: 'error:Feature.HoleCounter' }, `${name} ${JSON.stringify(params)}`));
  for (const params of [{ kind: 'cbore' }, { kind: 'csink' }, { cbDepth: '7' }]) both(hole(params), {}, (r, name) => assert.deepEqual(r.status, {}, `${name} ${JSON.stringify(params)}`));
  // documents of the old format stay as they are
  assert.deepEqual(run(hole(bad[0]), { format: 1 }).status, {});
});

test('a profile that reaches over the axis: what is left out is told, unless a full turn covers it', () => {
  const turn = (entities, params = {}, axis = 'y') => [sketch('s', 'front', entities), feature('v', 'revolve', { sketch: 's', axis, ...params })], told = { v: 'warn:Feature.AxisCut' };
  gives(turn([circle('c', [0, 0], 5)]), { v: 4 / 3 * PI * 125 });
  gives(turn([rect('a', [-5, 0], [10, 4])]), { v: PI * 400 });
  gives(turn([rect('a', [0, 0], [10, 4])], { angle: '90' }), { v: PI * 100 });
  gives(turn([rect('a', [-5, 0], [10, 4])], { angle: '90' }), { v: PI * 100 }, told);
  gives(turn([rect('a', [0, -5], [4, 10])], { angle: '90' }, 'x'), { v: PI * 100 }, told);
  // the piece on the left lies higher than the one on the right
  gives(turn([line('a', [0, 0], [10, 0]), line('b', [10, 0], [10, 4]), line('c', [10, 4], [0, 4]), line('d', [0, 4], [0, 8]), line('e', [0, 8], [-5, 8]), line('g', [-5, 8], [-5, 2]), line('h', [-5, 2], [0, 2]), line('i', [0, 2], [0, 0])]), { v: PI * 400 }, told);
  gives(turn([rect('a', [-5, 0], [10, 4])], { angle: '90' }), { v: PI * 100 }, {}, { format: 1 });
});

test('through all ends with the last part when it makes a body, and cuts everything', () => {
  const pin = params => [sketch('s4', 'top', [circle('a', [0, 0], 6)]), feature('x', 'extrude', { sketch: 's4', depth: '10', op: 'new', ...params })], A = PI * 36, ok = 'error:Feature.NothingAhead';
  // a plate from 0 to 10 and a lid from 40 to 50
  const two = [...plate(), feature('p', 'plane', { offset: '40' }), sketch('s2', { kind: 'plane', id: 'p' }, [rect('c', [-20, -20], [20, 20])]), feature('l', 'extrude', { sketch: 's2', depth: '10' })], both = { e: 16000, l: 16000 };
  gives([...two, ...pin({ end: 'all' })], { ...both, x: A * 50 });
  gives([...two, ...pin({ end: 'all', offset: '15' })], { ...both, x: A * 35 });
  gives([...two, ...pin({ end: 'all', flip: true })], both, { x: ok });
  gives([...two, ...pin({ end: 'through' })], { ...both, x: A * 50 });
  gives([...two, ...pin({ end: 'blind', second: true, end2: 'all', flip: true })], { ...both, x: A * 60 });
  gives([...two, ...pin({ end: 'all', op: 'add' })], { e: 32000 + A * 30 });
  gives([...two, ...pin({ end: 'all', op: 'remove' })], { e: 16000 - A * 10, l: 16000 - A * 10 });
  gives(pin({ end: 'all' }), {}, { x: ok });
  gives(pin({ end: 'through' }), {}, { x: ok });
  // along a slanted direction: from the origin to the corner of the plate that is farthest along it
  const s = Math.SQRT1_2, slant = { kind: 'face', frame: { o: [0, 0, 0], x: [0, 1, 0], y: [-s, 0, s], n: [s, 0, s] } };
  gives([...plate(), sketch('s4', slant, [rect('q', [-1, -1], [1, 1])]), feature('x', 'extrude', { sketch: 's4', end: 'all' })], { e: 16000, x: 4 * 30 * s });
  // models of before keep what they had: far beyond everything
  const old = run([...two, ...pin({ end: 'all' })], { format: 1 }).volumes.x;
  near(old, A * 1400, 1e-6);
});
