/* What parts weigh (mass.js) with the numbers of the kernel, and what the kernel makes of the looks and numbers a content gives its parts (part-look.js). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circle, feature, manifold, near, occ, plate, rect, run, sketch } from './setup.mjs';
const JS = new URL('../../src/MatShape/wwwroot/js/cad/', import.meta.url);
const { KernelServer } = await import(new URL('kernel/server.js', JS));
const { MATERIALS, densityOf, mainAxes, massOf, numbersOfMesh, placed } = await import(new URL('mass.js', JS));
const { PART_COLORS, keepNumbers } = await import(new URL('part-look.js', JS));

const close = (list, wanted, slack, what) => list.forEach((v, i) => assert.ok(Math.abs(v - wanted[i]) <= slack, `${what} ${i}: ${v} is not ${wanted[i]}`));
/** What the kernel says about the parts of features. */
function ask(features, exact = true) {
  const server = new KernelServer(manifold, exact ? occ : null), { value } = server.ask('regenerate', { content: { format: 2, features, parts: {} }, units: 'mm' });
  return server.ops.mass({ result: value.id, parts: value.parts.map(p => p.id) });
}

for (const exact of [true, false]) {
  test(`a steel plate: mass, centre and moments (${exact ? 'exact' : 'meshes'})`, () => {
    const [p] = ask(plate('10'), exact), m = massOf([{ ...p, density: densityOf({ material: 'steel' }) }]), g = 16 * 7.85;
    near(p.volume, 16000, 1e-6);
    near(p.area, 2 * 1600 + 4 * 400, 1e-6);
    near(m.mass, g, 1e-6);
    close(m.centre, [0, 0, 5], 1e-6, 'centre');
    close(m.inertia, [g / 12 * 1700, 0, 0, 0, g / 12 * 1700, 0, 0, 0, g / 12 * 3200], 1e-2, 'inertia');
    assert.equal(m.unknown, 0);
  });
}

test('a cylinder is exact, its axis is a main axis', () => {
  const [p] = ask([sketch('s', 'front', [circle('c', [7, 3], 5)]), feature('e', 'extrude', { sketch: 's', depth: '20' })]), m = massOf([{ ...p, density: 1 }]), g = Math.PI * 25 * 20 / 1000;
  near(m.mass, g, 1e-6);
  const [small, a, b] = mainAxes(m.inertia);
  near(small.value, g * 25 / 2, 1e-6);
  assert.ok(Math.abs(Math.abs(small.axis[1]) - 1) < 1e-9, 'along Y');
  for (const x of [a, b]) near(x.value, g * (3 * 25 + 400) / 12, 1e-6);
});

test('two parts of different materials, one without', () => {
  const block = (id, x) => [sketch('s' + id, 'top', [rect('r', [x, -5], [x + 10, 5])]), feature(id, 'extrude', { sketch: 's' + id, depth: '10' })];
  const [a, b] = ask([...block('a', 0), ...block('b', 30)]), both = massOf([{ ...a, density: 2 }, { ...b, density: 6 }]);
  near(both.mass, 8, 1e-9);
  close(both.centre, [(5 * 2 + 35 * 6) / 8, 0, 5], 1e-9, 'centre');
  // Steiner: about Z both blocks and their distances to the common centre
  near(both.inertia[8], 8 * 200 / 12 + 2 * 22.5 ** 2 + 6 * 7.5 ** 2, 1e-9);
  const one = massOf([{ ...a, density: 2 }, { ...b, density: null }]);
  assert.equal(one.unknown, 1);
  near(one.mass, 2, 1e-9);
  near(one.volume, 2000, 1e-9);
  const none = massOf([{ ...a, density: null }, { ...b, density: null }]);
  assert.equal(none.mass, null);
  close(none.centre, [20, 0, 5], 1e-9, 'centre of the volume');
  // turned by 90° about Z and moved: the moments go with it
  const turned = placed({ ...both, volume: 1 }, [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1]);
  close(turned.centre, [100 - both.centre[1], both.centre[0], 5], 1e-9, 'moved centre');
  close([turned.inertia[0], turned.inertia[4]], [both.inertia[4], both.inertia[0]], 1e-6, 'turned moments');
  assert.deepEqual(numbersOfMesh(new Float32Array(0)).volume, 0);
});

test('every material has what the panel needs', () => {
  for (const m of MATERIALS) assert.ok(m.key && m.density > 0 && ['metal', 'plastic', 'wood', 'other'].includes(m.group) && m.metalness >= 0 && m.roughness >= 0, m.key);
  assert.equal(new Set(MATERIALS.map(m => m.key)).size, MATERIALS.length);
});

test('colours and numbers of the parts as the content has them', () => {
  const block = (id, x) => [sketch('s' + id, 'top', [rect('r', [x, -5], [x + 10, 5])]), feature(id, 'extrude', { sketch: 's' + id, depth: '10' })];
  const parts = (features, looks = {}) => Object.fromEntries(run(features, { parts: looks }).result.parts.map(p => [p.id, [p.number, p.color]]));
  const two = [...block('a', 0), ...block('b', 20)], before = parts(two);
  assert.deepEqual(before, { a: [1, PART_COLORS[0]], b: [2, PART_COLORS[1]] });
  assert.equal(parts(two, { b: { material: 'steel' } }).b[1], MATERIALS[0].color);
  // a body put in between: with the numbers kept, the old ones stay what they were
  const three = [...block('a', 0), ...block('x', 40), ...block('b', 20)], content = { features: three, parts: {} };
  assert.deepEqual(parts(three).b, [3, PART_COLORS[2]], 'without them it would be renamed');
  keepNumbers(content, new Map(Object.entries(before).map(([id, [n]]) => [id, n])));
  assert.deepEqual(parts(three, content.parts), { a: before.a, b: before.b, x: [3, PART_COLORS[2]] });
  // cut in two: the piece looks like its part
  const cut = [...plate('10'), sketch('k', 'top', [rect('q', [-2, -30], [2, 30])]), feature('c', 'extrude', { sketch: 'k', op: 'remove', end: 'all' })];
  const halves = parts(cut, { e: { material: 'copper' } });
  assert.equal(Object.keys(halves).length, 2);
  for (const [, colour] of Object.values(halves)) assert.equal(colour, '#c47c52');
});
