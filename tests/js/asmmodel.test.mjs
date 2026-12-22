/* Assemblies with the real kernel: connectors follow their parts, instances find theirs again, patterns, sub-assemblies, the parts list, the STEP file.
   Run: node --test tests/js/asmmodel.test.mjs */

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { manifold, occ, sketch, feature } from '../geometry/setup.mjs';

const CAD = '../../src/MatShape/wwwroot/js/cad/';
const { KernelServer } = await import(CAD + 'kernel/server.js');
const { KernelClient } = await import(CAD + 'kernel/client.js');
const { faceKey } = await import(CAD + 'model.js');
const { AssemblyModel, boxOf, tidy, upgraded } = await import(CAD + 'assembly-model.js');
const { connectorsOn, meant } = await import(CAD + 'assembly-connect.js');
const { nearest } = await import(CAD + 'asmsolve.js');
const { I4, apply, move, moved } = await import(CAD + 'assembly-math.js');

const near = (a, b, tol = 1e-3) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${JSON.stringify(a)} is not ${JSON.stringify(b)}`));
const partName = p => p.name || `Part ${p.number}`;
let client;

before(() => { client = new KernelClient(); client.server = new KernelServer(manifold, occ); client.exact = true; });

/** A plate with a hole at its middle and a pin that fits. */
const plate = (height = 10, width = 80) => ({ features: [sketch('s', 'top', [{ id: 'r', t: 'rect', a: [0, 0], b: [width, 50] }, { id: 'c', t: 'circle', c: [40, 25], r: 5 }]), feature('e', 'extrude', { sketch: 's', depth: String(height) })], parts: { e: { name: 'Plate', density: 7.85, material: 'steel' } } });
const pin = (length = 30, r = 5) => ({ features: [sketch('s', 'top', [{ id: 'c', t: 'circle', c: [0, 0], r }]), feature('p', 'extrude', { sketch: 's', depth: String(length) })], parts: { p: { name: 'Pin', color: '#c08040' } } });

function setup(tabs) {
  const studios = Object.entries(tabs).map(([id, content]) => ({ id: Number(id), name: 'Tab ' + id, content }));
  return { studios, model: new AssemblyModel({ kernel: () => client, studios: () => studios, units: () => 'mm', partName }) };
}
const inst = (id, studio, part, transform = I4(), more = {}) => ({ id, studio, part, name: id, transform, ...more });

/** The connector on a face (by its name) of a part in a layout, exactly as a click makes it. */
async function connector(model, layout, id, face, spot = null, at = null) {
  const leaf = layout.leaves.get(id), n = leaf.part.mesh.faceIds.find(f => faceKey(leaf.cache.result, f) === face);
  const list = connectorsOn(leaf.part, n, leaf.nameOf).filter(c => c && (!spot || c.spot === spot));
  if (at) list.sort((a, b) => Math.hypot(...a.frame.o.map((v, i) => v - at[i])) - Math.hypot(...b.frame.o.map((v, i) => v - at[i])));
  const c = await model.settle(list[0], leaf), [first, ...rest] = id.split('/');
  return { inst: first, ...(rest.length ? { path: rest.join('/') } : {}), ...c };
}
/** Joins two connectors like the editor does. */
async function join(model, asm, type, a, b, more = {}) {
  let layout = await model.load(asm);
  const world = c => { const leaf = layout.leaves.get(c.path ? `${c.inst}/${c.path}` : c.inst); return moved(layout.matrix(leaf), c.frame); };
  const mate = { id: 'm' + (asm.mates.length + 1), type, a, b, dx: 0, dy: 0, offset: 0, ...nearest(world(a), world(b), type), ...more };
  layout.sys.bring(layout.raw(mate));
  layout.sys.settle();
  for (const i of asm.instances) i.transform = layout.sys.matrix(i.id);
  asm.mates.push(mate);
  layout = await model.load(asm);
  layout.keep();
  return layout;
}
const point = (layout, id, p) => apply(layout.matrix(layout.leaves.get(id)), p);

test('the connectors of a face: middle, corners, edges, the centre of a hole; a round face: its axis', async () => {
  const { model } = setup({ 1: plate() }), asm = upgraded({ instances: [inst('a', 1, 'e')] }), layout = await model.load(asm), leaf = layout.leaves.get('a');
  const face = name => connectorsOn(leaf.part, leaf.part.mesh.faceIds.find(f => faceKey(leaf.cache.result, f) === name), leaf.nameOf);
  const top = face('e:end'), of = spot => top.filter(c => c.spot === spot);
  near(top[0].frame.o, [40, 25, 10], 1e-2); near(top[0].frame.n, [0, 0, 1]);
  assert.equal(of('corner').length, 4); assert.equal(of('edge').length, 4); assert.equal(of('centre').length, 1);
  near(of('centre')[0].frame.o, [40, 25, 10]);
  const hole = face('e:c');
  assert.equal(hole[0].spot, 'axis'); near(hole[0].frame.o, [40, 25, 5]); assert.equal(hole[0].out, false); near([hole[0].r], [5]);
  assert.deepEqual(hole.slice(1).map(c => Math.sign(c.frame.n[2]) * Math.round(c.frame.o[2]) + 0).sort((a, b) => a - b), [0, 10]);
  // the pointer near the rim means the hole, near a corner the corner, else the face
  const away = p => q => Math.hypot(...q.map((v, i) => v - p[i]));
  assert.equal(meant(top, of('centre')[0].edge, away([44, 25, 10])).spot, 'centre');
  assert.equal(meant(top, null, away([2, 2, 10])).spot, 'corner');
  assert.equal(meant(top, null, away([20, 25, 10])).spot, 'face');
});

test('a mate follows the part when it changes (DRA-3): height 20 to 35, one more circle in the sketch', async () => {
  const { model, studios } = setup({ 1: plate(20), 2: pin(30, 4) }), asm = upgraded({ instances: [inst('a', 1, 'e'), inst('b', 2, 'p', move(200, 0, 0))] });
  let layout = await model.load(asm);
  const a = await connector(model, layout, 'a', 'e:end'), b = await connector(model, layout, 'b', 'p:start');
  layout = await join(model, asm, 'fastened', a, b);
  near(point(layout, 'b', [0, 0, 0]), [40, 25, 20], 1e-2);
  studios[0].content = plate(35);
  layout = await model.load(asm);
  near(point(layout, 'b', [0, 0, 0]), [40, 25, 35], 1e-2);
  assert.equal(layout.broken.size, 0);
  // a second closed outline in the sketch: the part gets another number
  const two = plate(35);
  two.features[0].params.entities.push({ id: 'z', t: 'circle', c: [120, 25], r: 10 });
  studios[0].content = two;
  layout = await model.load(asm);
  assert.equal(layout.units.get('a').kind, 'part');
  near([boxOf(layout.items().filter(x => x.id === 'a')).max[0]], [80]);
  near(point(layout, 'b', [0, 0, 0]), [40, 25, 35], 1e-2);
});

test('a stack stays closed when the plate gets thicker (GAP-7), and says when a face is gone', async () => {
  const { model, studios } = setup({ 1: plate(10), 2: pin(30, 4) }), asm = upgraded({ instances: [inst('a', 1, 'e'), inst('b', 1, 'e', move(0, 0, 50)), inst('c', 2, 'p', move(100, 0, 0))] });
  let layout = await model.load(asm);
  layout = await join(model, asm, 'fastened', await connector(model, layout, 'a', 'e:end'), await connector(model, layout, 'b', 'e:start'));
  near(point(layout, 'b', [0, 0, 0]), [0, 0, 10], 1e-2);
  layout = await join(model, asm, 'cylindrical', await connector(model, layout, 'b', 'e:c'), await connector(model, layout, 'c', 'p:c'));
  assert.equal(layout.freedom.of.get('c'), 2);
  studios[0].content = plate(15);
  layout = await model.load(asm);
  near(point(layout, 'b', [0, 0, 0]), [0, 0, 15], 1e-2);
  assert.deepEqual(await layout.interference(), []);
  // the hole goes: the mate keeps the last place and is marked
  const closed = plate(15);
  closed.features[0].params.entities.pop();
  studios[0].content = closed;
  layout = await model.load(asm);
  assert.equal(layout.broken.get('m2'), 'gone');
  near(point(layout, 'c', [0, 0, 0]).slice(0, 2), [40, 25]);
  // it is found again when it comes back
  studios[0].content = plate(12);
  layout = await model.load(asm);
  assert.equal(layout.broken.size, 0);
});

test('an assembly of before: the same places, and its mates follow from now on', async () => {
  const old = { instances: [{ id: 'a', studio: 1, part: 'e', name: 'A', fixed: true, transform: I4() }, { id: 'b', studio: 2, part: 'p', name: 'B', fixed: false, transform: move(90, 0, 0) }],
    mates: [{ id: 'm', type: 'revolute', a: { inst: 'a', frame: { o: [40, 25, 5], x: [0, 1, 0], y: [-1, 0, 0], n: [0, 0, 1] } }, b: { inst: 'b', frame: { o: [0, 0, 15], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] } }, flip: false, angle: 30, offset: 2, dx: 0, dy: 0 }] };
  const { model, studios } = setup({ 1: plate(), 2: pin(30, 4) }), asm = upgraded(old), layout = await model.load(asm);
  near(point(layout, 'b', [0, 0, 15]), [40, 25, 7]);
  // x of the pin: x of the connector (0, 1, 0) turned by 30°
  near(point(layout, 'b', [1, 0, 15]), [40 - 0.5, 25 + Math.cos(Math.PI / 6), 7]);
  assert.ok(asm.mates[0].a.ref && asm.mates[0].b.ref);
  studios[0].content = plate(20);
  near(point(await model.load(asm), 'b', [0, 0, 15]), [40, 25, 12]);
  // a frame that fits no face stays as it is
  const lost = upgraded({ ...old, mates: [{ ...old.mates[0], a: { inst: 'a', frame: { ...old.mates[0].a.frame, o: [1, 2, 3] } } }] }), other = await model.load(lost);
  assert.equal(lost.mates[0].a.ref, undefined);
  near(point(other, 'b', [0, 0, 15]), [1, 2, 5]);
});

test('fixing, deleting a mate, deleting the first part: nothing moves (DRA-12)', async () => {
  const { model } = setup({ 1: plate(), 2: pin(30, 4) }), asm = upgraded({ instances: [inst('a', 1, 'e'), inst('b', 2, 'p', move(200, 0, 0)), inst('c', 2, 'p', move(300, 0, 0))] });
  let layout = await model.load(asm);
  layout = await join(model, asm, 'fastened', await connector(model, layout, 'a', 'e:end'), await connector(model, layout, 'b', 'p:start'));
  layout = await join(model, asm, 'fastened', await connector(model, layout, 'b', 'p:end'), await connector(model, layout, 'c', 'p:start'));
  const places = () => ['b', 'c'].map(id => point(layout, id, [0, 0, 0])), was = places();
  near(was[1], [40, 25, 40], 1e-2);
  asm.instances[2].fixed = true;
  layout = await model.load(asm); near(places().flat(), was.flat());
  asm.mates.shift();
  layout = await model.load(asm); near(places().flat(), was.flat());
  asm.instances.shift();
  layout = await model.load(asm); near(places().flat(), was.flat());
});

test('patterns: along an edge of the part and around its hole; copies count in the parts list', async () => {
  const { model } = setup({ 1: plate(), 2: pin(10, 2) }), asm = upgraded({ instances: [inst('a', 1, 'e'), inst('b', 2, 'p', move(10, 10, 10))] });
  let layout = await model.load(asm);
  asm.patterns.push({ id: 'l', type: 'linear', seeds: ['b'], axis: null, along: 'x', count: 3, step: 25, skip: [] });
  asm.patterns.push({ id: 'k', type: 'circular', seeds: ['b'], axis: await connector(model, layout, 'a', 'e:c'), along: 'z', count: 4, step: null, skip: [2] });
  layout = await model.load(asm);
  near(point(layout, 'l.2.b', [0, 0, 0]), [60, 10, 10]);
  near(point(layout, 'k.1.b', [0, 0, 0]), [55, -5, 10]);
  assert.equal(layout.leaves.has('k.2.b'), false);
  const rows = layout.bill();
  assert.deepEqual(rows.map(r => [r.name, r.count]), [['Plate', 1], ['Pin', 5]]);
  near([rows[0].mass], [rows[0].volume / 1000 * 7.85]);
  assert.equal(rows[1].mass, null);
});

test('sub-assemblies: rigid and flexible, no loops', async () => {
  const inner = upgraded({ instances: [inst('a', 1, 'e'), inst('b', 2, 'p', move(200, 0, 0))] }), { model, studios } = setup({ 1: plate(), 2: pin(30, 4) });
  let layout = await model.load(inner);
  layout = await join(model, inner, 'revolute', await connector(model, layout, 'a', 'e:c', 'centre', [40, 25, 10]), await connector(model, layout, 'b', 'p:c', 'centre', [0, 0, 0]));
  near(point(layout, 'b', [0, 0, 0]), [40, 25, 10], 1e-2);
  studios.push({ id: 3, name: 'Hinge', content: { features: [], assembly: inner } });
  const asm = upgraded({ instances: [inst('x', 3, null, move(0, 0, 100)), inst('y', 3, null, move(0, 200, 0))] });
  layout = await model.load(asm);
  near(point(layout, 'x/b', [0, 0, 0]), [40, 25, 110], 1e-2);
  assert.equal(layout.freedom.of.get('y'), 6);
  // a mate that takes hold of a part inside
  layout = await join(model, asm, 'fastened', await connector(model, layout, 'x/a', 'e:end'), await connector(model, layout, 'y/a', 'e:start'));
  near(point(layout, 'y/a', [0, 0, 0]), [0, 0, 110], 1e-2);
  assert.deepEqual(layout.bill().map(r => [r.name, r.count]), [['Plate', 2], ['Pin', 2]]);
  assert.deepEqual(layout.bill(true).map(r => [r.kind, r.name, r.count]), [['assembly', 'Hinge', 2]]);
  asm.instances[0].flexible = true;
  layout = await model.load(asm);
  assert.equal(layout.freedom.of.get('x/b'), 1);
  near(point(layout, 'x/b', [0, 0, 0]), [40, 25, 110], 1e-2);
  assert.ok(layout.sys.pull('x/b', [4, 0, 5], [40, 60, 115]));
  layout.keep();
  near(point(await model.load(asm), 'x/b', [4, 0, 0]), [40, 29, 110], 0.05);
  assert.equal(model.cycles(3, 3), true);
  studios.push({ id: 4, name: 'Top', content: { features: [], assembly: asm } });
  assert.equal(model.cycles(3, 4), true);
  assert.equal(model.cycles(4, 3), false);
});

test('exploded: by itself or step by step; the interference stays the one of the real places (DRA-11)', async () => {
  const { model } = setup({ 1: plate() }), asm = upgraded({ instances: [inst('a', 1, 'e'), inst('b', 1, 'e', move(0, 0, 5))] });
  let layout = await model.load(asm);
  near(layout.exploded(1).get('b'), [0, 0, 3]);
  asm.explode.steps.push({ id: 's', items: ['b'], move: [0, 0, 40] }, { id: 't', items: ['a'], move: [10, 0, 0] });
  layout = await model.load(asm);
  near(layout.exploded(0.25).get('b'), [0, 0, 20]); assert.equal(layout.exploded(0.5).has('a'), false); near(layout.exploded(1).get('a'), [10, 0, 0]);
  const found = await layout.interference();
  assert.equal(found.length, 1); near([found[0].volume], [(80 * 50 - Math.PI * 25) * 5], 30);
});

test('the STEP file of an assembly: solids with names, colours and places (DRA-4)', async () => {
  const { model } = setup({ 1: plate(), 2: pin(30, 4) }), asm = upgraded({ instances: [inst('a', 1, 'e'), inst('b', 2, 'p', move(200, 0, 0))] });
  let layout = await model.load(asm);
  layout = await join(model, asm, 'fastened', await connector(model, layout, 'a', 'e:end'), await connector(model, layout, 'b', 'p:start'));
  const text = await client.step(layout.items().map(x => ({ part: x.part, matrix: x.matrix, name: x.name, color: x.part.color })), 'Two');
  const back = await client.read(new TextEncoder().encode(text), 'step');
  assert.deepEqual(back.map(b => b.name), ['a', 'b']);
  assert.equal(new Set(back.map(b => b.color)).size, 2);
  assert.equal((text.match(/MANIFOLD_SOLID_BREP/g) || []).length, 2);
});

test('what names something that is gone goes too: mates, relations, groups, patterns, steps', () => {
  const asm = upgraded({ format: 2, instances: [inst('a', 1, 'e'), inst('b', 1, 'e')],
    mates: [{ id: 'm1', a: { inst: 'a' }, b: { inst: 'b' } }, { id: 'm2', a: { inst: 'a' }, b: { inst: 'c' } }, { id: 'm3', a: { inst: 'a' }, b: { inst: 'p.2.b' } }, { id: 'm4', a: { inst: 'a' }, b: { inst: 'q.1.b' } }],
    relations: [{ id: 'r1', a: 'm1', b: 'm3' }, { id: 'r2', a: 'm1', b: 'm2' }],
    groups: [{ id: 'g1', items: ['a', 'b'] }, { id: 'g2', items: ['a', 'c'] }],
    patterns: [{ id: 'p', type: 'linear', seeds: ['b'], count: 3, step: 10 }],
    explode: { steps: [{ id: 'x1', items: ['c'], move: [0, 0, 1] }, { id: 'x2', items: ['b', 'c', 'p.1.b'], move: [0, 0, 1] }] } });
  tidy(asm);
  assert.deepEqual(asm.mates.map(m => m.id), ['m1', 'm3']);
  assert.deepEqual(asm.relations.map(r => r.id), ['r1']);
  assert.deepEqual(asm.groups.map(g => g.id), ['g1']);
  assert.deepEqual(asm.explode.steps.map(x => [x.id, x.items]), [['x2', ['b', 'p.1.b']]]);
});

test('a hundred instances of one part: made once, put together again in a moment', async () => {
  const { model } = setup({ 1: plate(), 2: pin() }), instances = Array.from({ length: 100 }, (_, i) => inst('i' + i, 1 + i % 2, i % 2 ? 'p' : 'e', move(i * 100, 0, 0), { fixed: !i }));
  const asm = upgraded({ format: 2, instances }), layout = await model.load(asm);
  assert.equal(new Set(layout.items().map(x => x.part.mesh)).size, 2);
  const started = performance.now();
  assert.ok(model.make(asm));
  assert.ok(performance.now() - started < 50, 'made in ' + (performance.now() - started).toFixed(1) + ' ms');
});
