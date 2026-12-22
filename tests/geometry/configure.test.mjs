/* Variants of a Part Studio (configure.js) and what parts weigh (mass.js). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { both, circle, feature, manifold, model, near, occ, plate, rect, sketch } from './setup.mjs';
const cad = new URL('../../src/MatShape/wwwroot/js/cad/', import.meta.url);
const { configured, renameVariable, tidy, worn } = await import(new URL('configure.js', cad));
const { densityOf, mainAxes, massOf, numbersOfMesh, placed } = await import(new URL('mass.js', cad));
const { KernelServer } = await import(new URL('kernel/server.js', cad));
const { rotationMatrix } = await import(new URL('geom.js', cad));

const base = () => ({
  format: 2, parts: {}, rollback: null,
  features: [feature('v', 'variable', { name: 'h', value: '10 mm' }), sketch('s', 'top', [rect('r', [-20, -20], [20, 20])]), feature('e', 'extrude', { sketch: 's', depth: '#h' }),
    sketch('s2', 'top', [circle('c', [0, 0], 5)]), feature('cut', 'extrude', { sketch: 's2', op: 'remove', end: 'all' }), { ...feature('f', 'fillet', { edges: [{ part: 'e' }], radius: '1' }), suppressed: true }],
  configurations: [{ id: 'tall', name: 'Tall', values: { h: '25 mm' } }, { id: 'plain', name: 'Plain', off: ['cut'], params: { s: { plane: 'x' }, cut: { depth: '3', nothing: 'x' } } }, { id: 'round', name: 'Round', on: ['f'], off: ['cut'], params: { f: { radius: '2' } } }],
});
const volume = (content, exact) => { const server = new KernelServer(manifold, exact ? occ : null); return server.ask('regenerate', { content, units: 'mm' }).value.parts[0].volume; };

test('a configuration changes values, switches features off and on, and nothing else', () => {
  const content = base(), before = JSON.stringify(content);
  near(volume(content, true), 16000 - Math.PI * 250, 1e-9);
  near(volume({ ...content, configuration: 'tall' }, true), 40000 - Math.PI * 625, 1e-9);
  near(volume({ ...content, configuration: 'plain' }, true), 16000, 1e-9);
  assert.ok(volume({ ...content, configuration: 'round' }, true) < 15950);
  near(volume({ ...content, configuration: 'gone' }, true), 16000 - Math.PI * 250, 1e-9);
  assert.equal(JSON.stringify(content), before);
  const plain = configured({ ...content, configuration: 'plain' });
  assert.deepEqual(plain.features[1], content.features[1]);           // a plane is no value: it stays
  assert.equal(plain.features[0], content.features[0]);               // what does not differ is the same object
  assert.equal(plain.features[4].params.depth, '3');
  assert.ok(!('nothing' in plain.features[4].params) && !('configurations' in plain));
});

test('the content as the editor wears it makes the same, and a configuration that was shown before is there at once', () => {
  const content = base(), server = new KernelServer(manifold, occ), ids = [null, 'tall', 'plain', 'round'], { states } = server.engine;
  const make = c => server.ask('regenerate', { content: c, units: 'mm' }).value.parts[0].volume;
  const volumes = ids.map(id => make({ ...content, configuration: id })), kept = [...states.values()];
  assert.equal(new Set(volumes).size, 4);
  assert.deepEqual(ids.map(id => make(worn(content, id))), volumes);
  assert.deepEqual(new Set(states.values()), new Set(kept), 'no feature was made again');
  // only what comes after the first difference is new: "tall" begins with the first feature, "plain" with the hole, "round" differs from "plain" in the last one alone
  assert.equal(states.size, 6 + 6 + 2 + 1);
});

test('what is gone is taken out of the configurations, a new name of a variable goes with them', () => {
  const content = { ...base(), configuration: 'nobody' };
  renameVariable(content, 'h', 'height');
  assert.deepEqual(content.configurations[0].values, { height: '25 mm' });
  content.features[0].params.name = 'height';
  content.features = content.features.filter(f => f.id !== 'cut');
  assert.equal(tidy(content), true);
  assert.deepEqual([content.configuration, content.configurations[1].off, content.configurations[1].params], [null, [], { s: { plane: 'x' } }]);
  assert.equal(tidy(content), false);
});

test('mass, centre and moments of a plate, exact and as a mesh, also of several parts and turned', () => {
  for (const exact of [true, false]) {
    const server = new KernelServer(manifold, exact ? occ : null), make = features => server.ask('regenerate', { content: { format: 2, features, parts: {} }, units: 'mm' }).value;
    const r = make([...plate('10'), sketch('t', 'top', [rect('q', [100, -20], [140, 20])]), feature('second', 'extrude', { sketch: 't', depth: '10' })]);
    const [a, b] = server.ask('mass', { result: r.id, parts: ['e', 'second'] }).value, m = 16000;
    for (const [i, v] of [m * (1600 + 100) / 12, 0, 0, 0, m * (1600 + 100) / 12, 0, 0, 0, m * 3200 / 12].entries()) near(a.inertia[i], v, 1e-6, `moment ${i}`);
    a.centre.forEach((v, i) => near(v, [0, 0, 5][i], 1e-6)); b.centre.forEach((v, i) => near(v, [120, 0, 5][i], 1e-6));
    const steel = { ...a, density: densityOf({ material: 'steel' }) }, both = massOf([steel, { ...b, density: densityOf({ material: 'steel', density: 7.85 }) }]);
    near(massOf([steel]).mass, 16 * 7.85, 1e-9);
    near(both.centre[0], 60, 1e-9);
    near(both.inertia[8], 2 * 0.00785 * (m * 3200 / 12 + m * 3600), 1e-6);
    assert.deepEqual([both.unknown, massOf([a]).mass, massOf([steel, a]).unknown], [0, null, 1]);
    const turned = placed(a, rotationMatrix([1, 0, 0], 90));
    near(turned.inertia[4], m * 3200 / 12, 1e-6); near(Math.abs(turned.centre[1]), 5, 1e-6);
    near(mainAxes(placed(a, rotationMatrix([0.6, 0, 0.8], 40)).inertia)[2].value, m * 3200 / 12, 1e-9);
  }
});

test('a mesh far away from the origin has the right centre', () => {
  const box = manifold.Manifold.cube([2, 3, 4]).translate([1000, 2000, -3000]), g = box.getMesh(), p = [];
  for (const i of g.triVerts) p.push(g.vertProperties[i * g.numProp], g.vertProperties[i * g.numProp + 1], g.vertProperties[i * g.numProp + 2]);
  const n = numbersOfMesh(new Float32Array(p));
  near(n.volume, 24, 1e-5); near(n.centre[1], 2001.5, 1e-7); near(n.inertia[0], 24 * 25 / 12, 1e-3);
  box.delete();
});
