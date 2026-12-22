import test from 'node:test';
import assert from 'node:assert/strict';
import { circle, feature, gives, line, near, occ, onTop, plate, rect, run, sketch } from './setup.mjs';

/* Shells, layers, moved and tilted faces where the size is as large as the detail it meets: the right body or an error, never a body that is wrong. */

const PI = Math.PI;
const rod = [sketch('s', 'top', [circle('c', [0, 0], 5)]), feature('e', 'extrude', { sketch: 's', depth: '30' })], rodTop = { part: 'e', face: 'e:end', at: [0, 0, 30] };
const round = { part: 'e', face: 'e:c', at: [5, 0, 1] }, bottom = { part: 'e', face: 'e:start', at: [15, 15, 0] }, top = { part: 'e', face: 'e:end', at: [15, 15, 10] };
const ring = [sketch('s', 'front', [circle('c', [20, 0], 5)]), feature('e', 'revolve', { sketch: 's', axis: 'y' })];
const good = (features, volume, part = 'e') => { const r = run(features); assert.deepEqual(r.status, {}); r.result.parts.forEach(p => p.bodies.forEach(b => assert.ok(occ.isValid(b.shape)))); near(r.volumes[part], volume, 1e-6); };
const fails = (features, key, id = 'h') => assert.deepEqual(run(features).status, { [id]: `error:Feature.${key}` });
const shell = (faces, thickness, more = {}) => feature('h', 'shell', { faces, thickness, ...more });

test('a round wall does not come out on the other side of its axis', () => {
  good([...rod, shell([rodTop], '4')], PI * (750 - 26));
  for (const t of ['6', '9']) fails([...rod, shell([rodTop], t)], 'ShellFailed');
  good([...rod, feature('h', 'moveface', { faces: [round], distance: '-4' })], PI * 30);
  fails([...rod, feature('h', 'moveface', { faces: [round], distance: '-6' })], 'MoveFaceFailed');
  good([...ring, feature('h', 'moveface', { faces: [{ part: 'e', face: 'e:c', at: [25, 0, 0] }], distance: '14' })], 2 * PI * PI * 20 * 19 ** 2);
  fails([...ring, feature('h', 'moveface', { faces: [{ part: 'e', face: 'e:c', at: [25, 0, 0] }], distance: '16' })], 'MoveFaceFailed');
});

test('a tilted wall does not run through its tip', () => {
  const r = a => 5 - 30 * Math.tan(a * PI / 180);
  good([...rod, feature('h', 'draft', { faces: [round], angle: '5' })], PI * 10 * (25 + 5 * r(5) + r(5) ** 2));
  fails([...rod, feature('h', 'draft', { faces: [round], angle: '15' })], 'DraftFailed');
  fails([rod[0], feature('e', 'extrude', { sketch: 's', depth: '30', draft: true, draftAngle: '15' })], 'DraftFailed', 'e');
});

test('a layer on a wall that bends too tightly for it is refused', () => {
  const bump = [sketch('s', 'top', [{ id: 'sp', t: 'spline', pts: [[-20, 0], [-8, 3], [0, 16], [8, 3], [20, 0]] }, line('a', [20, 0], [20, -12]), line('b', [20, -12], [-20, -12]), line('c', [-20, -12], [-20, 0])]), feature('e', 'extrude', { sketch: 's', depth: '15' })];
  const layer = t => feature('h', 'thicken', { faces: [{ part: 'e', face: 'e:sp', at: null }], thickness: t, flip: true });
  // the top of the bump has a radius of 1.03
  assert.deepEqual(run([...bump, layer('1')]).status, {});
  for (const t of ['2', '5']) fails([...bump, layer(t)], 'ThickenFailed');
});

test('details smaller than the wall do not keep a body from becoming hollow', () => {
  const boss = r => [sketch('s2', onTop(10), [circle('c', [0, 0], r)]), feature('b', 'extrude', { sketch: 's2', depth: '5', op: 'add' })];
  const upright = r => feature('f', 'fillet', { edges: [{ part: 'e', faces: ['e:r.0', 'e:r.1'], at: null }], radius: String(r) }), rim = r => feature('f', 'fillet', { edges: [top], radius: String(r) });
  for (const r of [1, 1.9]) good([...plate(), ...boss(r), shell([bottom], '2')], 5632 + PI * r * r * 5);
  good([...plate(), ...boss(4), shell([bottom], '2')], 5632 + PI * 5 * (16 - 4));
  for (const r of [1, 2, 4]) good([...plate(), upright(r), shell([bottom], '2')], 16000 - (1 - PI / 4) * r * r * 10 - (36 * 36 - (r > 2 ? (1 - PI / 4) * (r - 2) ** 2 : 0)) * 8);
  const whole = run([...plate(), rim(2)]).volumes.e;
  good([...plate(), rim(2), shell([bottom], '2')], whole - 36 * 36 * 8);
  // the wall outside fills a hole that is too narrow for it
  const hole = [sketch('s3', onTop(10), [circle('d', [10, 10], 1)]), feature('g', 'extrude', { sketch: 's3', depth: '4', flip: true, op: 'remove' })];
  good([...plate(), ...hole, shell([bottom], '2', { outward: true })], 44 * 44 * 12 - 16000 + 4 * PI);
});

test('a rib thinner than two walls stays solid, its rounded corners too, and one with room becomes hollow', () => {
  const rib = w => [...plate(), sketch('s2', onTop(10), [rect('c', [-w / 2, -8], [w / 2, 8])]), feature('b', 'extrude', { sketch: 's2', depth: '6', op: 'add' })];
  for (const w of [3, 4]) good([...rib(w), shell([bottom], '2')], 5632 + w * 16 * 6);
  good([...rib(5), shell([bottom], '2')], 5632 + (5 * 16 - 12) * 6);
  // rounded where it stands on the plate: the wall below knows nothing of it
  const base = [...rib(3), feature('f', 'fillet', { edges: [0, 1, 2, 3].map(i => ({ part: 'e', faces: ['e:end', `b:c.${i}`], at: null })), radius: '1' })];
  good([...base, shell([bottom], '2')], run(base).volumes.e - 36 * 36 * 8);
});

test('the inside of such a body keeps the names of its faces', () => {
  const r = run([...plate(), feature('f', 'fillet', { edges: [{ part: 'e', faces: ['e:r.0', 'e:r.1'], at: null }], radius: '2' }), shell([bottom], '2')]);
  assert.deepEqual(r.result.parts[0].bodies[0].names.map(n => n[0]).sort(), ['e:end', 'e:r.0', 'e:r.1', 'e:r.2', 'e:r.3', 'e:start', 'f:0', ...['e:end', 'e:r.0', 'e:r.1', 'e:r.2', 'e:r.3'].map(n => `h:in:${n}`)].sort());
});

test('a part with drilled holes becomes hollow: the wall goes around the tip of the drill', () => {
  // the tip of a 118° drill, and the cone at a distance around it: it begins further down and ends further up
  const half = 59 * PI / 180, cone = r => PI * r ** 3 / Math.tan(half) / 3;
  const around = (r, d, t, to) => { const from = d + r / Math.tan(half) + t / Math.sin(half); return PI * (r + t) ** 2 * (from - (r + t) / Math.tan(half) - to) + cone(r + t); };
  const drilled = (params, at = [[3, 4]]) => [...plate('20'), sketch('s2', onTop(20), at.map((p, i) => ({ id: `p${i}`, t: 'point', p }))), feature('g', 'hole', { sketch: 's2', end: 'blind', diameter: '6', depth: '8', ...params })];
  const box = 32000 - PI * 9 * 8 - cone(3);
  good([...drilled(), shell([bottom], '2')], box - 36 * 36 * 18 + around(3, 8, 2, 2));
  good([...drilled({}, [[3, 4], [-9, -9]]), shell([bottom], '2')], 2 * box - 32000 - 36 * 36 * 18 + 2 * around(3, 8, 2, 2));
  // without an opening the kernel rounds the corners at the hole
  const closed = run([...drilled(), shell([{ part: 'e' }], '2')]);
  assert.deepEqual(closed.status, {});
  assert.ok(closed.volumes.e > box - 36 * 36 * 16 + around(3, 8, 2, 2) - 60 && closed.volumes.e <= box - 36 * 36 * 16 + around(3, 8, 2, 2) + 1e-6);
  // the faces inside keep their names
  const names = closed.result.parts[0].bodies[0].names.flat();
  assert.ok(['g:0', 'g:1', 'h:in:g:0', 'h:in:g:1'].every(n => names.includes(n)) && !names.some(n => n.includes('tip')), names.join());
  // a counterbore with a narrow step: the step moves with the wall, it does not vanish in it
  const step = run([...drilled({ kind: 'cbore', diameter: '9', depth: '12', cbDiameter: '11', cbDepth: '5' }), shell([{ part: 'e' }], '2')]);
  near(step.volumes.e, 32000 - PI * 5.5 ** 2 * 5 - PI * 4.5 ** 2 * 7 - cone(4.5) - 36 * 36 * 16 + PI * 7.5 ** 2 * 5 + around(4.5, 12, 2, 7), 1e-6);
});

test('a cone becomes hollow up to its tip', () => {
  const triangle = [sketch('s', 'front', [line('a', [0, 0], [20, 0]), line('b', [20, 0], [0, 30]), line('c', [0, 30], [0, 0])]), feature('e', 'revolve', { sketch: 's', axis: { sketch: 's', entity: 'c' } })];
  const half = Math.atan(2 / 3), V = h => PI * (h * 2 / 3) ** 2 * h / 3;
  good([...triangle, shell([{ part: 'e' }], '2')], V(30) - V(30 - 2 / Math.sin(half) - 2));
  good([...triangle, shell([{ part: 'e', face: 'e:a', at: [0, 0, 0] }], '2')], V(30) - V(30 - 2 / Math.sin(half)));
});

test('deleted faces: what was put on goes without a trace, and a gap that cannot be closed is an error', () => {
  const remove = faces => feature('x', 'deleteface', { faces: faces.map(face => ({ part: 'e', face, at: null })) });
  const post = [...plate(), sketch('q', onTop(), [circle('c', [5, 5], 4)]), feature('b', 'extrude', { sketch: 'q', depth: '6', op: 'add' })];
  good([...post, remove(['b:c', 'b:end'])], 16000);
  // without its top the wall of the post would have to end below: a hole through the plate
  fails([...post, remove(['b:end'])], 'DeleteFaceFailed', 'x');
  fails([...post, remove(['b:c'])], 'DeleteFaceFailed', 'x');
  // the bottom of a blind hole: the hole goes through, and its longer wall keeps its name
  const blind = run([...plate(), sketch('q', onTop(), [circle('c', [5, 5], 4)]), feature('b', 'extrude', { sketch: 'q', depth: '3', flip: true, op: 'remove' }), remove(['b:end'])]);
  assert.deepEqual(blind.status, {});
  near(blind.volumes.e, 16000 - PI * 160);
  assert.ok(blind.result.parts[0].bodies[0].names.flat().includes('b:c'));
  // one wall of a pocket: the kernel would fill all of it
  const pocket = [sketch('s', 'top', [rect('r', [-20.6, -17.3], [20.6, 17.3])]), feature('e', 'extrude', { sketch: 's', depth: '18.3' }), sketch('q', onTop(18.3), [rect('c', [-4, -4], [4, 4])]), feature('b', 'extrude', { sketch: 'q', depth: '6', flip: true, op: 'remove' })];
  for (const i of [0, 1, 2, 3]) { const r = run([...pocket, remove([`b:c.${i}`])]); assert.ok(r.status.x || Math.abs(r.volumes.e - 41.2 * 34.6 * 18.3) > 1, `wall ${i}`); }
});

test('of a top that is divided by a groove those pieces are opened that were picked', () => {
  // the groove leaves a disc in the middle and the rest of the top around it, two faces of one name
  const block = [sketch('s', 'top', [rect('r', [-30, -30], [30, 30])]), feature('e', 'extrude', { sketch: 's', depth: '16' }), sketch('g', 'front', [rect('r', [8, 9], [14, 20])]), feature('b', 'revolve', { sketch: 'g', axis: 'y', op: 'remove' })];
  const disc = { part: 'e', face: 'e:end', at: [0, 0, 16] }, rest = { part: 'e', face: 'e:end', at: [25, 25, 16] };
  const shell = (faces, params = {}, format = 2) => { const r = run([...block, feature('x', 'shell', { faces, thickness: '2.5', ...params })], { format }); assert.deepEqual(r.status, {}); const bodies = r.result.parts.flatMap(p => p.bodies); return (...p) => bodies.some(b => occ.containsPoint(b.shape, { x: p[0], y: p[1], z: p[2] })); };
  for (const format of [1, 2]) {
    const is = shell([disc, rest], {}, format);
    assert.deepEqual([is(0, 0, 15), is(22, 22, 15), is(6.5, 0, 15), is(15, 0, 15), is(29, 0, 15), is(11, 0, 8), is(11, 0, 4)], [false, false, true, true, true, true, false], `both, format ${format}`);
  }
  const middle = shell([disc]), around = shell([rest]);
  assert.deepEqual([middle(0, 0, 15), middle(22, 22, 15)], [false, true]);
  assert.deepEqual([around(0, 0, 15), around(22, 22, 15)], [true, false]);
  const cap = shell([disc], { outward: true });
  assert.deepEqual([cap(0, 0, 17), cap(22, 22, 17), cap(32, 0, 8)], [false, true, true]);
});

test('walls with nothing between them: each comes out right, and is a part of its own in new models', () => {
  const box = [sketch('s', 'top', [rect('r', [-8, -8], [8, 8])]), feature('e', 'extrude', { sketch: 's', depth: '40' })], F = names => names.map(n => ({ part: 'e', face: `e:${n}` }));
  const opened = (names, params) => feature('h', 'shell', { faces: F(names), thickness: '2', ...params });
  // the kernel alone gave one body of 1600 for the first and of 2752 for the second, and said they were fine
  for (const [names, volume] of [[['r.0', 'r.1', 'r.2', 'r.3'], 512], [['start', 'end', 'r.0', 'r.2'], 1280]]) {
    gives([...box, opened(names)], { e: volume, 'e~h': volume });
    gives([...box, opened(names)], { e: 2 * volume }, {}, { format: 1 });
  }
  near(run([...box, opened(['r.0', 'r.1', 'r.2', 'r.3'], { outward: true })]).volumes.e, 512);
  // walls that meet, and none at all
  gives([...box, opened(['start', 'end', 'r.0'])], { e: 40 * (256 - 12 * 14) });
  gives([...box, opened(['start', 'end', 'r.0', 'r.1', 'r.2', 'r.3'])], { e: 10240 }, { h: 'error:Feature.ShellFailed' });
});

test('an opening that runs smoothly into a rounded face: the reason is said, not that the wall is too thick', () => {
  const rounded = faces => [...plate(), feature('f', 'fillet', { edges: [{ part: 'e', faces, at: [0, 0, 0] }], radius: '1' })];
  fails([...rounded(['e:end', 'e:r.0']), shell([top], '2')], 'ShellSmooth');
  // a wall thinner than the rounding goes along with it and ends upright under its rim: 0.5 at the sides, the lip of 1 mm, and the floor
  const lip = run([...rounded(['e:end', 'e:r.0']), shell([top], '0.5')]);
  assert.deepEqual(lip.status, {});
  assert.ok(Math.abs(lip.volumes.e - 1553.76) < 0.01, String(lip.volumes.e));
  assert.deepEqual(run([...rounded(['e:start', 'e:r.0']), shell([top], '2')]).status, {});
});

test('openings in inner corners and walls to the outside: the right wall, and nothing where there is none', () => {
  // a block of 60 x 60 x 40 with a pocket of 20 x 20 x 20 in its top
  const top = { kind: 'face', part: 'e', face: 'e:end', at: [25, 25, 40], frame: { o: [0, 0, 40], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] } };
  const block = [sketch('s', 'top', [rect('r', [-30, -30], [30, 30])]), feature('e', 'extrude', { sketch: 's', depth: '40' }), sketch('q', top, [rect('c', [-10, -10], [10, 10])]), feature('b', 'extrude', { sketch: 'q', depth: '20', flip: true, op: 'remove' })];
  const open = (faces, extra = {}) => run([...block, feature('h', 'shell', { faces: faces.map(face => ({ part: 'e', face })), thickness: '2', ...extra })], { format: 1 });
  const wall = (faces, volume, extra) => {
    const r = open(faces, extra);
    assert.deepEqual(r.status, {}, faces.join(' '));
    assert.ok(Math.abs(Object.values(r.volumes).reduce((a, b) => a + b, 0) - volume) < 0.04 * volume, `${faces.join(' ')}: ${Object.values(r.volumes)} instead of ${volume}`);
    for (const p of r.result.parts) for (const b of p.bodies) assert.ok(b.names.every(n => n.length && !n[0].startsWith('?')), 'every face has a name');
  };
  // (a corner of two walls may be round: a few percent)
  // all sides and the bottom open: the top with a hole, and the cup of the pocket (24 x 24 x 22 without 20 x 20 x 20) hanging on it
  const lid = 60 * 60 * 2 - 24 * 24 * 2, cup = 24 * 24 * 22 - 20 * 20 * 20;
  wall(['e:r.0', 'e:r.1', 'e:r.2', 'e:r.3', 'e:start'], lid + cup);
  // the top open as well: only the cup; without its floor: only the four walls; without one of its walls: three walls and the floor up to the plane of the opening
  wall(['e:r.0', 'e:r.1', 'e:r.2', 'e:r.3', 'e:start', 'e:end'], cup);
  wall(['e:r.0', 'e:r.1', 'e:r.2', 'e:r.3', 'e:start', 'e:end', 'b:end'], (24 * 24 - 20 * 20) * 20);
  wall(['e:r.0', 'e:r.1', 'e:r.2', 'e:r.3', 'e:start', 'e:end', 'b:c.1'], 22 * 24 * 22 - 20 * 20 * 20);
  // to the outside, the floor of the pocket open: a larger block with a smaller pocket down to the floor, without the block itself
  const larger = 64 * 64 * 44 - 16 * 16 * 22, itself = 60 * 60 * 40 - 20 * 20 * 20;
  wall(['b:end'], larger - itself, { outward: true });
  wall(['e:start'], larger - 64 * 64 * 2 - itself, { outward: true });
});

test('walls to the outside without the exact kernel', () => {
  const box = [sketch('s', 'top', [rect('r', [-10, -10], [10, 10])]), feature('e', 'extrude', { sketch: 's', depth: '20' })];
  for (const exact of [true, false]) for (const [faces, volume] of [[['e:end'], 24 * 24 * 22 - 8000], [['e:end', 'e:start'], 24 * 24 * 20 - 8000]]) {
    const r = run([...box, feature('h', 'shell', { faces: faces.map(face => ({ part: 'e', face })), thickness: '2', outward: true })], { exact });
    assert.deepEqual(r.status, {});
    assert.ok(Math.abs(r.volumes.e - volume) < 0.01, `${exact} ${faces}: ${r.volumes.e}`);
  }
});

test('a pocket nearer to the side than two walls, and a blind hole in an open face', () => {
  const block = [sketch('s', 'top', [rect('r', [-20, -20], [20, 20])]), feature('e', 'extrude', { sketch: 's', depth: '20' })], top = { kind: 'face', part: 'e', face: 'e:end', at: [-15, -15, 20], frame: { o: [0, 0, 20], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] } };
  const hollowed = (shape, face) => { const r = run([...block, sketch('q', top, [shape]), feature('b', 'extrude', { sketch: 'q', depth: '10', flip: true, op: 'remove' }), feature('h', 'shell', { faces: [{ part: 'e', face }], thickness: '2' })], { format: 2 }); assert.deepEqual(r.status, {}); return Object.values(r.volumes).reduce((a, b) => a + b, 0); };
  // the tray, without the pocket in its floor, with the walls of the pocket in its cavity; round corners take a little away
  const pocket = hollowed(rect('c', [7, -10], [17, 10]), 'e:start'), sharp = 32000 - 36 * 36 * 18 - 200 * 2 + 13 * 24 * 10 - 200 * 8;
  assert.ok(pocket < sharp && pocket > 0.99 * sharp, `${pocket} instead of ${sharp}`);
  // the tray, and the cup around the hole standing alone in it
  const cup = hollowed(circle('c', [0, 0], 5), 'e:end'), round = 32000 - 36 * 36 * 18 + PI * (49 * 12 - 25 * 10);
  assert.ok(cup < round && cup > 0.99 * round, `${cup} instead of ${round}`);
});
