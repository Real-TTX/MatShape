/* Instances of an assembly in a configuration of their Part Studio, with the real kernel: every needed configuration is made once, the parts list counts them apart.
   Run: node --test tests/js/config-assembly.test.mjs */

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { manifold, occ, sketch, feature } from '../geometry/setup.mjs';

const CAD = '../../src/MatShape/wwwroot/js/cad/';
const { KernelServer } = await import(CAD + 'kernel/server.js');
const { KernelClient } = await import(CAD + 'kernel/client.js');
const { AssemblyModel, upgraded } = await import(CAD + 'assembly-model.js');
const { connectorsOn } = await import(CAD + 'assembly-connect.js');
const { nearest } = await import(CAD + 'asmsolve.js');
const { faceKey } = await import(CAD + 'model.js');
const { merge } = await import(CAD + 'merge.js');
const { I4, apply, move, moved } = await import(CAD + 'assembly-math.js');

const near = (a, b, tol = 0.5) => assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`);
let client, asked;

before(() => { client = new KernelClient(); client.server = new KernelServer(manifold, occ); client.exact = true; });

/** A block of 20 × 10 × 5; a pin on it that not every configuration has. */
const block = more => ({
  features: [sketch('s', 'top', [{ id: 'r', t: 'rect', a: [0, 0], b: [20, 10] }]), feature('e', 'extrude', { sketch: 's', depth: '5' }), sketch('q', 'top', [{ id: 'c', t: 'circle', c: [60, 5], r: 2 }]), feature('p', 'extrude', { sketch: 'q', depth: '10' })],
  parts: { e: { name: 'Block', density: 1 }, p: { name: 'Pin' } },
  configurations: [{ id: 'tall', name: 'Tall', off: ['p'], params: { e: { depth: '15' } } }, { id: 'flat', name: 'Flat', params: { e: { depth: '1' } } }],
  configuration: 'flat', ...more,
});
const inst = (id, part, configuration, x = 0) => ({ id, studio: 1, part, name: id, transform: move(x, 0, 0), ...(configuration === undefined ? {} : { configuration }) });

function setup(content) {
  const studios = [{ id: 1, name: 'Blocks', content }];
  asked = [];
  const kernel = { regenerate: (c, units) => { asked.push(c.features.find(f => f.id === 'e').params.depth); return client.regenerate(c, units); }, release: r => client.release(r), resolve: items => client.resolve(items) };
  return { studios, model: new AssemblyModel({ kernel: () => kernel, studios: () => studios, units: () => 'mm', partName: p => p.name || 'Part ' + p.number }) };
}

test('every instance has its own configuration; without one it follows the one that is shown; each is made once', async () => {
  const { model, studios } = setup(block()), asm = upgraded({ instances: [inst('a', 'e', 'tall'), inst('b', 'e', null, 50), inst('c', 'e', undefined, 100), inst('d', 'e', 'tall', 150), inst('f', 'e', 'flat', 200)] });
  let layout = await model.load(asm);
  const volume = id => layout.leaves.get(id).part.volume;
  assert.deepEqual(['a', 'b', 'c', 'd', 'f'].map(id => Math.round(volume(id))), [3000, 1000, 200, 3000, 200]);
  assert.deepEqual(asked.sort(), ['1', '15', '5'], 'each configuration is made once');
  assert.deepEqual(['a', 'b', 'c'].map(id => layout.units.get(id).configuration), [{ id: 'tall', name: 'Tall' }, { id: null, name: '' }, { id: 'flat', name: 'Flat' }]);
  assert.ok(layout.fresh());
  assert.equal(layout.leaves.get('a').part, layout.leaves.get('d').part, 'the same part of the same configuration');

  // another one is shown in the Part Studio: only what follows it changes
  studios[0].content = { ...studios[0].content, configuration: 'tall' };
  assert.ok(!layout.fresh());
  layout = await model.load(asm);
  assert.deepEqual(['a', 'b', 'c', 'f'].map(id => Math.round(volume(id))), [3000, 1000, 3000, 200]);
  assert.equal(asked.length, 3, 'nothing had to be made again');

  // a name alone makes nothing again, but is seen
  studios[0].content = { ...studios[0].content, configurations: studios[0].content.configurations.map(c => (c.id === 'tall' ? { ...c, name: 'High' } : c)) };
  assert.ok(!layout.fresh());
  layout = await model.load(asm);
  assert.equal(layout.units.get('a').configuration.name, 'High');
  assert.equal(asked.length, 3);
});

test('a configuration that is gone: the shown one takes its place and it is said', async () => {
  const { model, studios } = setup(block()), asm = upgraded({ instances: [inst('a', 'e', 'old'), inst('b', 'e', 'flat')] });
  let layout = await model.load(asm);
  assert.equal(layout.units.get('a').gone, true);
  assert.equal(layout.units.get('b').gone, false);
  near(layout.leaves.get('a').part.volume, 200);
  assert.equal(layout.asm.instances[0].configuration, 'old', 'it is not forgotten: undo in the Part Studio brings it back');
  // all configurations deleted: the Part Studio as it is
  const { configurations, configuration, ...rest } = studios[0].content;
  studios[0].content = rest;
  layout = await model.load(asm);
  assert.equal(layout.units.get('a').gone, true);
  assert.equal(layout.units.get('a').configuration, null);
  near(layout.leaves.get('a').part.volume, 1000);
});

test('a part that the configuration does not have is missing there, and comes back', async () => {
  const { model } = setup(block()), asm = upgraded({ instances: [inst('a', 'e', 'tall'), inst('p', 'p', 'flat', 50)] });
  let layout = await model.load(asm);
  assert.equal(layout.units.get('p').kind, 'part');
  asm.instances[1].configuration = 'tall';
  layout = await model.load(asm);
  assert.equal(layout.units.get('p').kind, 'missing');
  assert.deepEqual(layout.units.get('p').configuration, { id: 'tall', name: 'Tall' });
  assert.deepEqual(layout.bill().map(r => [r.kind, r.name, r.configuration.id]), [['part', 'Block', 'tall'], ['missing', 'p', 'tall']]);
  asm.instances[1].configuration = 'flat';
  layout = await model.load(asm);
  assert.equal(layout.units.get('p').kind, 'part');
});

test('a mate on a face stays there when the instance gets another configuration', async () => {
  const { model } = setup(block()), asm = upgraded({ instances: [inst('a', 'e', 'tall'), inst('b', 'e', null, 50)] });
  let layout = await model.load(asm);
  const on = async (id, face) => { const leaf = layout.leaves.get(id), n = leaf.part.mesh.faceIds.find(f => faceKey(leaf.cache.result, f) === face); return { inst: id, ...await model.settle(connectorsOn(leaf.part, n, leaf.nameOf)[0], leaf) }; };
  const a = await on('a', 'e:end'), b = await on('b', 'e:start'), world = c => moved(layout.matrix(layout.leaves.get(c.inst)), c.frame);
  asm.mates.push({ id: 'm', type: 'fastened', a, b, dx: 0, dy: 0, offset: 0, ...nearest(world(a), world(b), 'fastened') });
  const under = async () => { layout = await model.load(asm); assert.equal(layout.broken.size + layout.failed.size, 0); return apply(layout.matrix(layout.leaves.get('b')), [0, 0, 0])[2]; };
  near(await under(), 15, 1e-3);
  asm.instances[0].configuration = 'flat';
  near(await under(), 1, 1e-3);
  asm.instances[0].configuration = null;
  near(await under(), 5, 1e-3);
});

test('the parts list counts per configuration, also through a sub-assembly and a pattern', async () => {
  const { model, studios } = setup(block()), inner = { format: 2, instances: [inst('x', 'e', 'tall'), inst('y', 'e', null, 40)], mates: [], relations: [], groups: [], patterns: [], explode: { steps: [] }, positions: [] };
  studios.push({ id: 2, name: 'Pair', content: { features: [], assembly: inner } });
  const asm = upgraded({ instances: [inst('a', 'e', 'tall'), inst('b', 'e', undefined, 60), { id: 's', studio: 2, part: null, name: 'Pair', transform: I4() }], patterns: [{ id: 'k', type: 'linear', seeds: ['b'], axis: null, along: 'y', count: 3, step: 30 }] });
  const layout = await model.load(asm), rows = layout.bill();
  assert.deepEqual(rows.map(r => [r.name, r.configuration?.id ?? null, r.count, Math.round(r.mass)]), [['Block', 'tall', 2, 3], ['Block', 'flat', 3, 0], ['Block', null, 1, 1]]);
  assert.equal(layout.studios.size, 3);
  assert.ok(layout.items().every(x => layout.studios.has(x.studio)), 'the parts say from which result they are');
});

test('a Part Studio without configurations is asked for as before', async () => {
  const { model } = setup(block({ configurations: undefined, configuration: undefined })), layout = await model.load(upgraded({ instances: [inst('a', 'e')] }));
  assert.deepEqual([...layout.studios.keys()], [1]);
  assert.equal(layout.bill()[0].configuration, null);
  near(layout.leaves.get('a').part.volume, 1000);
});

test('a Part Studio that takes a part from another one (Derived) is made again when that one changes', async () => {
  const { model, studios } = setup({ features: [feature('d', 'derived', { source: 2, configuration: 'tall' })], parts: {} }), { configuration, ...source } = block();
  studios.push({ id: 2, name: 'Source', content: source });
  client.sources = id => studios.find(s => s.id === id)?.content;
  const kernel = model.host.kernel();
  model.host.kernel = () => ({ ...kernel, regenerate: (c, units) => client.regenerate(c, units) });
  const asm = upgraded({ instances: [inst('a', 'd.e')] });
  let layout = await model.load(asm);
  near(layout.leaves.get('a').part.volume, 3000);
  studios[1].content = { ...source, configurations: source.configurations.map(c => (c.id === 'tall' ? { ...c, params: { e: { depth: '20' } } } : c)) };
  assert.ok(!layout.fresh());
  layout = await model.load(asm);
  near(layout.leaves.get('a').part.volume, 4000);
  assert.ok(layout.fresh());
  client.sources = null;
});

test('two people: one chooses a configuration, the other moves the same instance', () => {
  const base = { format: 1, features: [], assembly: upgraded({ instances: [inst('a', 'e', undefined)] }) }, mine = structuredClone(base), theirs = structuredClone(base);
  mine.assembly.instances[0].configuration = null;
  theirs.assembly.instances[0].transform = move(5, 0, 0);
  const { content } = merge(base, mine, theirs), [a] = content.assembly.instances;
  assert.equal(a.configuration, null);
  assert.equal(a.transform[12], 5);
});
