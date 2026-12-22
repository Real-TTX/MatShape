/* The solver of assemblies (asmsolve.js): chains, closed loops, limits, relations, conflicts, degrees of freedom, dragging. Run: node --test tests/js/asmsolve.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const js = '../../src/MatShape/wwwroot/js/cad/';
const { AsmSystem, MATES, mateMatrix, nearest, placeAsTree, todaysValues } = await import(js + 'asmsolve.js');
const { I4, apply, applyDir, differs, frame, invert, mul, move, moved, turn } = await import(js + 'assembly-math.js');

const Z = [0, 0, 1], X = [1, 0, 0], Y = [0, 1, 0];
const at = (o, n = Z, x = X) => frame(o, n, x);
const near = (a, b, tolerance = 1e-6, message) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tolerance, `${message || ''} ${a} is not ${b}`));
const body = (id, matrix = I4(), fixed = false, centre = [0, 0, 0]) => ({ id, matrix, fixed, centre });
const mate = (id, type, a, fa, b, fb, more = {}) => ({ id, type, a: { body: a, frame: fa }, b: { body: b, frame: fb }, flip: false, ...more });
/** How far the connectors of a mate are apart. */
const gap = (sys, m) => { const A = moved(sys.matrix(m.a.body), m.a.frame), B = moved(sys.matrix(m.b.body), m.b.frame); return Math.hypot(...A.o.map((v, i) => v - B.o[i])); };

/** A planar linkage: bars between joints, every bar a body whose own origin is its first joint and whose x axis points to the second. */
function linkage(joints, bars, driveFixed = true) {
  const place = ([p, q]) => mul(move(...joints[p], 0), turn(Z, Math.atan2(joints[q][1] - joints[p][1], joints[q][0] - joints[p][0])));
  const L = ([p, q]) => Math.hypot(joints[q][0] - joints[p][0], joints[q][1] - joints[p][1]);
  return { bodies: [body('ground', I4(), driveFixed), ...bars.map((b, i) => body('bar' + i, place(b), false, [L(b) / 2, 0, 0]))], length: L };
}

test('a chain of fastened mates is one rigid body: exact, no unknowns', () => {
  const bodies = Array.from({ length: 10 }, (_, i) => body('b' + i, move(i * 50, 7, 3), i === 0));
  const mates = Array.from({ length: 9 }, (_, i) => mate('m' + i, 'fastened', 'b' + i, at([0, 0, 10]), 'b' + (i + 1), at([0, 0, 0])));
  const s = new AsmSystem({ bodies, mates });
  assert.equal(s.solve(), true);
  assert.equal(s.n, 0);
  near(s.matrix('b9').slice(12, 15), [0, 7, 93]);
  assert.equal(s.freedom().total, 0);
});

test('faces against each other: flip, offset away from the first face, quarter turn', () => {
  const s = new AsmSystem({ bodies: [body('a', I4(), true), body('b')], mates: [mate('m', 'fastened', 'a', at([5, 5, 10]), 'b', at([0, 0, 0], [0, 0, -1]), { flip: true, offset: 2, angle: 90 })] });
  s.solve();
  const M = s.matrix('b');
  near(apply(M, [0, 0, 0]), [5, 5, 12]);
  near(applyDir(M, Z), Z);
  assert.ok(Math.abs(s.measure('m').angle - 90) < 1e-9 && Math.abs(s.measure('m').offset - 2) < 1e-9);
});

test('every kind of mate leaves the right degrees of freedom', () => {
  const wanted = { fastened: 0, revolute: 1, slider: 1, cylindrical: 2, planar: 3, ball: 3, pinslot: 2, parallel: 4 };
  for (const [type, free] of Object.entries(wanted)) {
    const start = mul(move(12, -7, 31), turn([1, 2, 3], 0.6));
    const s = new AsmSystem({ bodies: [body('a', I4(), true), body('b', start, false, [10, 5, 5])], mates: [mate('m', type, 'a', at([10, 20, 30], [0, 1, 1]), 'b', at([1, 2, 3], [1, 0, 0], Y))] });
    assert.equal(s.solve(), true, type);
    assert.equal(s.freedom().total, free, type);
    assert.equal(s.freedom().of.get('b'), free, type);
    const v = s.measure('m');
    for (const key of MATES[type].hold) assert.ok(Math.abs(v[key]) < 1e-7, `${type} ${key} ${v[key]}`);
  }
});

test('nothing jumps: what the mates leave free stays where it was', () => {
  const start = mul(move(40, 0, 0), turn(Z, 0.7));
  const s = new AsmSystem({ bodies: [body('a', I4(), true), body('b', start)], mates: [mate('m', 'planar', 'a', at([0, 0, 5]), 'b', at([0, 0, 0]), { offset: 0 })] });
  s.solve();
  near(s.matrix('b'), mul(move(0, 0, 5), start), 1e-7);
  // solved again from there: not a hair
  const t = new AsmSystem({ bodies: [body('a', I4(), true), body('b', s.matrix('b'))], mates: [mate('m', 'planar', 'a', at([0, 0, 5]), 'b', at([0, 0, 0]))] });
  t.solve();
  assert.ok(!differs(t.matrix('b'), s.matrix('b'), 1e-9));
});

const FOUR = { A: [0, 0], B: [100, 0], C: [90, 80], D: [0, 40] };
function fourBar(offZ = 0) {
  const { bodies, length } = linkage(FOUR, [['A', 'D'], ['D', 'C'], ['C', 'B']]);
  const [l0, l1, l2] = [['A', 'D'], ['D', 'C'], ['C', 'B']].map(length);
  const mates = [
    mate('a', 'revolute', 'ground', at([0, 0, 0]), 'bar0', at([0, 0, 0])), mate('d', 'revolute', 'bar0', at([l0, 0, 0]), 'bar1', at([0, 0, 0])),
    mate('c', 'revolute', 'bar1', at([l1, 0, 0]), 'bar2', at([0, 0, 0])), mate('b', 'revolute', 'bar2', at([l2, 0, 0]), 'ground', at([100, 0, offZ])),
  ];
  return { bodies, mates };
}

test('a four-bar linkage: a closed loop with one degree of freedom, although its mates say some things twice', () => {
  const input = fourBar(), s = new AsmSystem(input);
  assert.equal(s.solve(), true);
  const f = s.freedom();
  assert.equal(f.total, 1);
  assert.deepEqual(['ground', 'bar0', 'bar1', 'bar2'].map(b => f.of.get(b)), [0, 1, 1, 1]);
  // the crank is driven once around: the loop stays closed all the way, and it comes back to the start
  const first = s.matrix('bar1'), a0 = s.measure('a').angle;
  let worst = 0;
  for (let k = 1; k <= 36; k++) { s.drive('a', 'angle', a0 + k * 10); for (const m of input.mates) worst = Math.max(worst, gap(s, m)); }
  assert.ok(worst < 1e-6, 'gap ' + worst);
  assert.ok(Math.abs(s.measure('a').angle - a0 - 360) < 1e-6);
  near(s.matrix('bar1'), first, 1e-4);
});

test('a loop that cannot be closed names the mate that was made last', () => {
  const input = fourBar(3), s = new AsmSystem(input);           // the last joint is 3 mm beside the plane of the others
  assert.equal(s.solve(), false);
  assert.deepEqual([...s.failed.keys()], ['b']);
  for (const m of input.mates.slice(0, 3)) assert.ok(gap(s, m) < 1e-6);
});

test('slider-crank: the piston follows the crank', () => {
  const r = 30, l = 90, a = 0.8, px = r * Math.cos(a) + Math.sqrt(l * l - (r * Math.sin(a)) ** 2);
  const joints = { O: [0, 0], P: [r * Math.cos(a), r * Math.sin(a)], S: [px, 0] };
  const { bodies } = linkage(joints, [['O', 'P'], ['P', 'S']]);
  bodies.push(body('piston', move(px, 0, 0)));
  const mates = [
    mate('crank', 'revolute', 'ground', at([0, 0, 0]), 'bar0', at([0, 0, 0])), mate('big', 'revolute', 'bar0', at([r, 0, 0]), 'bar1', at([0, 0, 0])),
    mate('small', 'revolute', 'bar1', at([l, 0, 0]), 'piston', at([0, 0, 0])), mate('bore', 'slider', 'ground', at([0, 0, 0], X, Y), 'piston', at([0, 0, 0], X, Y)),
  ];
  const s = new AsmSystem({ bodies, mates });
  assert.equal(s.solve(), true);
  assert.equal(s.freedom().total, 1);
  for (const deg of [90, 180, 270, 405]) {
    s.drive('crank', 'angle', deg);
    const w = deg * Math.PI / 180, x = r * Math.cos(w) + Math.sqrt(l * l - (r * Math.sin(w)) ** 2);
    assert.ok(Math.abs(s.measure('bore').offset - x) < 1e-6, `${deg}: ${s.measure('bore').offset} / ${x}`);
  }
  // and the other way round: the piston is pushed, the crank turns
  s.drive('bore', 'offset', 100);
  assert.ok(Math.abs(s.measure('bore').offset - 100) < 1e-6);
  // beyond its reach the mechanism stops instead of falling apart
  s.drive('bore', 'offset', 150);
  assert.ok(s.measure('bore').offset <= r + l + 1e-6);
  for (const m of mates.slice(0, 3)) assert.ok(gap(s, m) < 1e-6);
});

test('relations: gears, rack and pinion, screw', () => {
  const bodies = [body('f', I4(), true), body('g1'), body('g2', move(60, 0, 0)), body('rack', move(0, -20, 0)), body('bolt', move(0, 100, 0))];
  const mates = [
    mate('r1', 'revolute', 'f', at([0, 0, 0]), 'g1', at([0, 0, 0])), mate('r2', 'revolute', 'f', at([60, 0, 0]), 'g2', at([0, 0, 0])),
    mate('s', 'slider', 'f', at([0, -20, 0], X, Y), 'rack', at([0, 0, 0], X, Y)), mate('t', 'cylindrical', 'f', at([0, 100, 0]), 'bolt', at([0, 0, 0])),
  ];
  const relations = [{ id: 'gear', type: 'gear', a: 'r1', b: 'r2', ratio: -0.5, phase: 0 }, { id: 'rk', type: 'rack', a: 'r1', b: 's', ratio: 2 * Math.PI * 20 / 360, phase: 0 }, { id: 'scr', type: 'screw', a: 't', ratio: 1.5 / 360, phase: 0 }];
  const s = new AsmSystem({ bodies, mates, relations });
  assert.equal(s.solve(), true);
  assert.equal(s.freedom().total, 2);
  s.drive('r1', 'angle', 720);
  assert.ok(Math.abs(s.measure('r1').angle - 720) < 1e-6);
  assert.ok(Math.abs(s.measure('r2').angle + 360) < 1e-6, 'gear ' + s.measure('r2').angle);
  assert.ok(Math.abs(s.measure('s').offset - 4 * Math.PI * 20) < 1e-6, 'rack ' + s.measure('s').offset);
  s.drive('t', 'offset', 6);
  assert.ok(Math.abs(s.measure('t').angle - 4 * 360) < 1e-4, 'screw ' + s.measure('t').angle);
});

test('limits hold while driving and while dragging', () => {
  const bodies = [body('f', I4(), true), body('door', I4(), false, [40, 0, 0]), body('drawer')];
  const mates = [mate('h', 'revolute', 'f', at([0, 0, 0]), 'door', at([0, 0, 0]), { limits: { angle: [0, 110] } }), mate('s', 'slider', 'f', at([0, 200, 0], X, Y), 'drawer', at([0, 0, 0], X, Y), { limits: { offset: [null, 80] } })];
  const s = new AsmSystem({ bodies, mates });
  s.solve();
  s.drive('h', 'angle', 200);
  assert.ok(Math.abs(s.measure('h').angle - 110) < 1e-6, String(s.measure('h').angle));
  s.pull('drawer', [0, 0, 0], [500, 210, 3]);
  assert.ok(Math.abs(s.measure('s').offset - 80) < 1e-6, String(s.measure('s').offset));
  s.pull('drawer', [0, 0, 0], [-60, 210, 3]);
  assert.ok(Math.abs(s.measure('s').offset + 60) < 1e-3);
  // a placement outside of the limits is brought inside
  const t = new AsmSystem({ bodies: [bodies[0], body('door', turn(Z, -0.5))], mates: [{ ...mates[0], angle: -0.5 * 180 / Math.PI }] });
  assert.equal(t.solve(), true);
  assert.ok(Math.abs(t.measure('h').angle) < 1e-6);
});

test('driving one joint of an arm carries the rest along: the other joints stay as they are', () => {
  const bodies = [body('g', I4(), true)], mates = [];
  for (let i = 1; i <= 6; i++) { bodies.push(body('l' + i, move(i * 100 - 100, 0, 0), false, [50, 0, 0])); mates.push(mate('j' + i, 'revolute', i > 1 ? 'l' + (i - 1) : 'g', at([i > 1 ? 100 : 0, 0, 0]), 'l' + i, at([0, 0, 0]))); }
  const s = new AsmSystem({ bodies, mates });
  s.solve();
  assert.ok(Math.abs(s.drive('j3', 'angle', 90) - 90) < 1e-6);
  near(apply(s.matrix('l6'), [100, 0, 0]), [200, 400, 0]);
  assert.ok(Math.abs(s.drive('j1', 'angle', -90) + 90) < 1e-6);
  near(apply(s.matrix('l6'), [100, 0, 0]), [400, -200, 0]);
  for (const [id, angle] of [['j2', 0], ['j3', 90], ['j5', 0]]) assert.ok(Math.abs(s.measure(id).angle - angle) < 1e-6, id);
  // the second side is the fixed one: the first moves the other way
  const t = new AsmSystem({ bodies: [body('a'), body('b', I4(), true)], mates: [mate('m', 'cylindrical', 'a', at([0, 0, 0]), 'b', at([0, 0, 0]))] });
  t.solve();
  t.drive('m', 'angle', 90); t.drive('m', 'offset', 7);
  near(apply(t.matrix('a'), [10, 0, 0]), [0, -10, -7]);
});

test('dragging: a lever turns, a loose part only moves, a held part stays', () => {
  const bodies = [body('f', I4(), true), body('lever', I4(), false, [30, 0, 0]), body('loose', move(0, 90, 0)), body('stuck')];
  const s = new AsmSystem({ bodies, mates: [mate('h', 'revolute', 'f', at([0, 0, 0]), 'lever', at([0, 0, 0])), mate('k', 'fastened', 'f', at([0, 0, 50]), 'stuck', at([0, 0, 0]))] });
  s.solve();
  for (let k = 1; k <= 9; k++) { const w = k * 10 * Math.PI / 180; s.pull('lever', [60, 0, 0], [60 * Math.cos(w), 60 * Math.sin(w), 5]); }
  assert.ok(Math.abs(s.measure('h').angle - 90) < 0.05, String(s.measure('h').angle));
  s.pull('loose', [10, 0, 0], [50, 50, 50]);
  near(s.matrix('loose'), move(40, 50, 50), 1e-9);
  assert.equal(s.pull('stuck', [0, 0, 0], [9, 9, 9]), false);
  assert.equal(s.held('stuck'), true);
});

test('dragging as it looks on the screen: a wheel and a slider seen at an angle stay under the hand', () => {
  const l = 1 / Math.sqrt(3), look = [-l, l, -l], on = a => [30 * Math.cos(a * Math.PI / 180), 30 * Math.sin(a * Math.PI / 180), 0];
  // where the hand is: on the plane across the look through the place that was grabbed
  const hand = (p, grabbed) => { const k = look.reduce((n, v, i) => n + v * (p[i] - grabbed[i]), 0); return p.map((v, i) => v - look[i] * k); };
  const wheel = new AsmSystem({ bodies: [body('f', I4(), true), body('w')], mates: [mate('h', 'revolute', 'f', at([0, 0, 0]), 'w', at([0, 0, 0]))] });
  wheel.solve();
  for (let a = 10; a <= 170; a += 10) wheel.pull('w', on(0), hand(on(a), on(0)), look);
  assert.ok(Math.abs(wheel.measure('h').angle - 170) < 0.5, String(wheel.measure('h').angle));
  const drawer = new AsmSystem({ bodies: [body('f', I4(), true), body('d')], mates: [mate('h', 'slider', 'f', at([0, 0, 0], X, Y), 'd', at([0, 0, 0], X, Y))] });
  drawer.solve();
  for (let x = 10; x <= 100; x += 10) drawer.pull('d', [0, 0, 0], hand([x, 0, 0], [0, 0, 0]), look);
  assert.ok(Math.abs(drawer.measure('h').offset - 100) < 0.5, String(drawer.measure('h').offset));
});

test('over-defined but consistent: two pins in two holes', () => {
  const bodies = [body('a', I4(), true), body('b', move(3, 1, 30))];
  const s = new AsmSystem({ bodies, mates: [mate('c1', 'cylindrical', 'a', at([0, 0, 0]), 'b', at([0, 0, 0])), mate('c2', 'cylindrical', 'a', at([50, 0, 0]), 'b', at([50, 0, 0])), mate('p', 'planar', 'a', at([0, 0, 10]), 'b', at([0, 0, 0]))] });
  assert.equal(s.solve(), true);
  assert.equal(s.freedom().total, 0);
  near(s.matrix('b'), move(0, 0, 10), 1e-6);
});

test('a conflict names the mate, the others hold', () => {
  const bodies = [body('a', I4(), true), body('b', move(0, 0, 10)), body('c', move(100, 0, 0))];
  const mates = [mate('ok1', 'fastened', 'a', at([0, 0, 10]), 'b', at([0, 0, 0])), mate('ok2', 'revolute', 'b', at([20, 0, 0]), 'c', at([0, 0, 0])), mate('bad', 'fastened', 'a', at([0, 0, 25]), 'b', at([0, 0, 0])), mate('ok3', 'planar', 'a', at([0, 0, 10]), 'c', at([0, 0, 0]))];
  const s = new AsmSystem({ bodies, mates });
  assert.equal(s.solve(), false);
  assert.deepEqual([...s.failed.keys()], ['bad']);
  near(s.matrix('b'), move(0, 0, 10));
  assert.ok(gap(s, mates[1]) < 1e-6);
});

test('tangent: a rod on a plate, a ball in a tube', () => {
  const plane = { kind: 'plane' }, rod = { kind: 'cylinder', r: 5, out: true };
  const s = new AsmSystem({ bodies: [body('plate', I4(), true), body('rod', mul(move(10, 10, 20), turn(X, 0.3)))], mates: [{ id: 't', type: 'tangent', flip: true, a: { body: 'plate', frame: at([0, 0, 0]), ...plane }, b: { body: 'rod', frame: at([0, 0, 0], X, Y), ...rod } }] });
  assert.equal(s.solve(), true);
  assert.ok(Math.abs(s.matrix('rod')[14] - 5) < 1e-6);
  assert.equal(s.freedom().total, 4);
  const t = new AsmSystem({ bodies: [body('tube', I4(), true), body('ball', move(3, 4, 8))], mates: [{ id: 't', type: 'tangent', flip: true, a: { body: 'tube', frame: at([0, 0, 0]), kind: 'cylinder', r: 20, out: false }, b: { body: 'ball', frame: at([0, 0, 0]), kind: 'sphere', r: 6, out: true } }] });
  assert.equal(t.solve(), true);
  assert.ok(Math.abs(Math.hypot(t.matrix('ball')[12], t.matrix('ball')[13]) - 14) < 1e-6);
  assert.equal(t.freedom().total, 5);
});

test('copies follow their original and their axis', () => {
  // three planets around the axis of a carrier that turns; each planet copy turns with the first one
  const third = turn(Z, 2 * Math.PI / 3);
  const input = { bodies: [body('f', I4(), true), body('carrier'), body('planet', move(40, 0, 0))], copies: [{ id: 'p2', of: 'planet', about: 'carrier', motion: third }, { id: 'p3', of: 'planet', about: 'carrier', motion: mul(third, third) }],
    mates: [mate('c', 'revolute', 'f', at([0, 0, 0]), 'carrier', at([0, 0, 0])), mate('p', 'revolute', 'carrier', at([40, 0, 0]), 'planet', at([0, 0, 0]))] };
  const s = new AsmSystem(input);
  s.solve();
  assert.equal(s.freedom().total, 2);
  assert.equal(s.freedom().of.get('p2'), 2);
  s.drive('c', 'angle', 30); s.drive('p', 'angle', 50);
  near(s.matrix('p2'), mul(mul(mul(s.matrix('carrier'), third), invert(s.matrix('carrier'))), s.matrix('planet')), 1e-7);
  // dragging a copy moves the original
  const before = s.measure('c').angle, w = 170 * Math.PI / 180;
  s.pull('p2', [0, 0, 0], [40 * Math.cos(w), 40 * Math.sin(w), 0]);
  assert.ok(Math.abs(s.measure('c').angle - 50) < 0.5, `${before} -> ${s.measure('c').angle}`);
  // a mate on a copy holds it: only the turn of the planet is left, seen through the copy
  const t = new AsmSystem({ ...input, mates: [...input.mates, mate('hold', 'ball', 'f', at([40 * Math.cos(w), 40 * Math.sin(w), 0]), 'p2', at([0, 0, 0]))] });
  assert.equal(t.solve(), true);
  assert.ok(Math.abs(t.measure('c').angle - 50) < 1e-6);
  assert.equal(t.freedom().total, 1);
  // copies of something fastened to its axis are rigid with it
  const u = new AsmSystem({ ...input, mates: [input.mates[0], { ...input.mates[1], type: 'fastened' }] });
  u.solve();
  assert.equal(u.n, 1);
});

test('groups stay as they stand', () => {
  const s = new AsmSystem({ bodies: [body('f', I4(), true), body('a', move(10, 0, 0)), body('b', move(10, 25, 0))], groups: [['a', 'b']], mates: [mate('m', 'revolute', 'f', at([0, 0, 0]), 'a', at([-10, 0, 0]))] });
  s.solve();
  assert.equal(s.freedom().total, 1);
  s.drive('m', 'angle', 90);
  near(apply(s.matrix('b'), [0, 0, 0]), [-25, 10, 0], 1e-6);
});

test('a new mate: the parts keep their direction (DRA-7)', () => {
  const box = { right: at([40, 15, 10], X, Y), left: at([0, 15, 10], [-1, 0, 0], Y), top: at([20, 15, 20]), bottom: at([20, 15, 0], [0, 0, -1]), front: at([20, 0, 10], [0, -1, 0]), back: at([20, 30, 10], Y) };
  const b0 = move(60, 0, 0);
  for (const [fa, fb, where] of [['right', 'left', [40, 0, 0]], ['top', 'bottom', [0, 0, 20]], ['front', 'back', [0, -30, 0]], ['bottom', 'top', [0, 0, -20]]]) {
    const pick = nearest(box[fa], moved(b0, box[fb]), 'fastened');
    assert.equal(pick.flip, true);
    const m = mate('m', 'fastened', 'a', box[fa], 'b', box[fb], pick), s = new AsmSystem({ bodies: [body('a', I4(), true), body('b', b0)], mates: [m] });
    s.solve();
    near(s.matrix('b'), move(...where), 1e-9, `${fa}-${fb}`);
  }
  // a pin into a hole by their axes, whichever way the axis of the hole was given
  for (const n of [Z, [0, 0, -1]]) {
    const pin = move(80, 0, 50), pick = nearest(at([20, 15, 10], n), moved(pin, at([0, 0, 0])), 'cylindrical');
    const s = new AsmSystem({ bodies: [body('a', I4(), true), body('pin', pin)], mates: [mate('m', 'cylindrical', 'a', at([20, 15, 10], n), 'pin', at([0, 0, 0]), pick)] });
    s.solve();
    near(applyDir(s.matrix('pin'), Z), Z, 1e-9);
    near(applyDir(s.matrix('pin'), X), X, 1e-9);
  }
});

test('a new mate carries what already hangs on the second part along', () => {
  const chain = [mate('k', 'revolute', 'b', at([20, 0, 0]), 'c', at([0, 0, 0]))];
  const before = new AsmSystem({ bodies: [body('a', I4(), true), body('b', move(200, 50, 0)), body('c', move(220, 50, 0))], mates: chain });
  before.solve();
  const fresh = mate('new', 'revolute', 'a', at([0, 0, 0]), 'b', at([0, 0, 0]));
  assert.equal(before.bring(fresh), true);
  before.settle();
  near(before.matrix('b').slice(12, 15), [0, 0, 0]);
  near(before.matrix('c').slice(12, 15), [20, 0, 0]);
  const s = new AsmSystem({ bodies: before.bodies, mates: [...chain, fresh] });
  assert.equal(s.solve(), true);
  near(s.matrix('c').slice(12, 15), [20, 0, 0]);
});

test('assemblies of before: the values and the tree', () => {
  // an old mate counted its moves after the turn, in the axes of b
  const old = { flip: true, angle: 30, offset: 4, dx: 2, dy: -3 }, legacy = mul(mul([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1], turn(Z, Math.PI / 6)), move(2, -3, 4));
  near(mateMatrix({ flip: true, ...todaysValues(old) }), legacy, 1e-8);
  const T = placeAsTree([{ id: 'a', fixed: true }, { id: 'b' }, { id: 'c', transform: move(1, 2, 3) }], [{ id: 'm', type: 'fastened', a: { inst: 'a', frame: at([0, 0, 10]) }, b: { inst: 'b', frame: at([0, 0, 0]) }, flip: false }]);
  near(T.get('b'), move(0, 0, 10));
  near(T.get('c'), move(1, 2, 3));
});

test('100 instances: a warm start under 50 ms, a drag step too', () => {
  // a chain of 100 links with revolute mates, closed at both ends, every link its own body
  const n = 100, step = 20, bodies = [body('g', I4(), true)], mates = [];
  let p = [0, 0], prev = 'g', prevAt = at([0, 0, 0]);
  for (let i = 0; i < n; i++) {
    const w = 0.5 * Math.sin(i / 7);
    bodies.push(body('l' + i, mul(move(p[0], p[1], 0), turn(Z, w)), false, [step / 2, 0, 0]));
    mates.push(mate('m' + i, 'revolute', prev, prevAt, 'l' + i, at([0, 0, 0])));
    p = [p[0] + step * Math.cos(w), p[1] + step * Math.sin(w)];
    prev = 'l' + i; prevAt = at([step, 0, 0]);
  }
  mates.push(mate('end', 'revolute', prev, prevAt, 'g', at([p[0], p[1], 0])));
  const cold = new AsmSystem({ bodies, mates });
  assert.equal(cold.solve(), true);
  cold.settle();
  let best = Infinity;
  for (let k = 0; k < 5; k++) { const t0 = performance.now(), s = new AsmSystem({ bodies: cold.bodies, mates }); assert.equal(s.solve(), true); best = Math.min(best, performance.now() - t0); }
  assert.ok(best < 50, `warm ${best.toFixed(1)} ms`);
  const t1 = performance.now(), f = cold.freedom();
  const free = performance.now() - t1;
  assert.equal(f.total, 98);
  const o = apply(cold.matrix('l50'), [0, 0, 0]);
  let drag = 0;
  for (let k = 1; k <= 10; k++) { const t0 = performance.now(); cold.pull('l50', [0, 0, 0], [o[0] - k, o[1] - 2 * k, 0]); drag = Math.max(drag, performance.now() - t0); }
  for (const m of mates) assert.ok(gap(cold, m) < 1e-5, m.id + ' ' + gap(cold, m));
  console.log(`100 links: warm ${best.toFixed(1)} ms, freedom ${free.toFixed(1)} ms, slowest drag step ${drag.toFixed(1)} ms`);
});
