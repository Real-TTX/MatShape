/* Instances of an assembly that share space, asked of the kernel of the worker (kernel/server.js) without a worker. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circle, feature, manifold, near, occ, plate, rect, sketch } from './setup.mjs';
const { KernelServer } = await import(new URL('../../src/MatShape/wwwroot/js/cad/kernel/server.js', import.meta.url));

const turned = (angle, x = 0, z = 0) => { const c = Math.cos(angle), s = Math.sin(angle); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, x, 0, z, 1]; };
const block = hole => [...plate(), sketch('h', 'top', [circle('c', [0, 0], hole)]), feature('cut', 'extrude', { sketch: 'h', op: 'remove', end: 'all' })];
const pin = r => [sketch('p', 'top', [circle('c', [0, 0], r)]), feature('pin', 'extrude', { sketch: 'p', depth: '30' })];

for (const exact of [true, false]) {
  test(`a pin in its hole does not overlap, a thicker one does (${exact ? 'exact' : 'meshes'})`, () => {
    const server = new KernelServer(manifold, exact ? occ : null), make = features => server.ask('regenerate', { content: { format: 2, features, parts: {} }, units: 'mm' }).value;
    const results = [make(block(5)), make(pin(5)), make(pin(5.02))], ids = results.map(r => r.id);
    const items = (b, angle, x) => [{ result: ids[0], part: 'e', matrix: turned(0) }, { result: ids[b], part: 'pin', matrix: turned(angle, x, -5) }];
    const same = server.ops.interference({ items: items(1, 0.0123, 0) });
    if (exact) assert.deepEqual(same, []);
    const thick = server.ops.interference({ items: items(2, 0.0123, 0) });
    assert.equal(thick.length, 1);
    if (exact) near(thick[0].volume, Math.PI * (5.02 ** 2 - 25) * 10, 1e-4);
    const moved = server.ops.interference({ items: items(1, 0, 2) });
    assert.equal(moved.length, 1);
    assert.ok(moved[0].volume > 150 && moved[0].volume < 200, String(moved[0].volume));
    // what was placed for the question is freed with the next model
    make(plate('12'));
    assert.equal(server.ops.interference({ items: items(1, 0.4, 0) }).length, exact ? 0 : 1);
  });
}

test('the volume two instances share is that of the exact bodies, not of their triangles', () => {
  // a shaft of radius 50 that stands 1 mm beside the hole of the same radius it is in: the crescent of two circles
  const server = new KernelServer(manifold, occ), make = features => server.ask('regenerate', { content: { format: 2, features, parts: {} }, units: 'mm' }).value;
  const holed = make([sketch('s', 'top', [rect('r', [-80, -80], [80, 80])]), feature('e', 'extrude', { sketch: 's', depth: '50' }), sketch('h', 'top', [circle('c', [0, 0], 50)]), feature('cut', 'extrude', { sketch: 'h', op: 'remove', end: 'all' })]);
  const shaft = make([sketch('p', 'top', [circle('c', [0, 0], 50)]), feature('pin', 'extrude', { sketch: 'p', depth: '50' })]);
  const [shared] = server.ops.interference({ items: [{ result: holed.id, part: 'e', matrix: turned(0) }, { result: shaft.id, part: 'pin', matrix: turned(0.3, 1) }] });
  const r = 50, d = 1, lens = 2 * r * r * Math.acos(d / 2 / r) - d / 2 * Math.sqrt(4 * r * r - d * d);
  near(shared.volume, (Math.PI * r * r - lens) * 50, 1e-5);
});
