/* Files of other CAD programs: STEP out and in again (names, colours, places, very many faces) and bodies that are not closed. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feature, near, plate, run } from './setup.mjs';
const { packArray } = await import(new URL('../../src/MatShape/wwwroot/js/cad/step.js', import.meta.url));

const at = (x, y = 0, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const bytes = text => new TextEncoder().encode(text);

test('a colour is the same in the file and after reading it', () => {
  const { result, engine } = run(plate()), bodies = result.parts[0].bodies, text = engine.exact.step([{ name: 'Red', color: '#cc3311', bodies, key: 'a' }], 'Colours');
  const [r, g, b] = /COLOUR_RGB\('[^']*',([^,]+),([^,]+),([^)]+)\)/.exec(text).slice(1).map(Number);
  near(r, 0.8, 1e-6); near(g, 0.2, 1e-6); near(b, 1 / 15, 1e-6);
  assert.deepEqual(engine.exact.read(bytes(text), 'step').map(x => [x.name, x.color]), [['Red', '#cc3311']]);
});

test('a part that is used several times is one product with its own name', () => {
  const { result, engine } = run(plate()), bodies = result.parts[0].bodies, part = (name, x) => ({ name, color: '#8899aa', bodies, key: 'pin', matrix: at(x) });
  const text = engine.exact.step([part('Sub <1> / Pin <1>', 0), part('Pin <2>', 100)], 'Assembly'), products = [...text.matchAll(/PRODUCT\('([^']*)'/g)].map(m => m[1]);
  assert.ok(products.includes('Pin') && !products.some(n => n.includes('Sub')), products.join());
  assert.equal(engine.exact.read(bytes(text), 'step').length, 2);
});

test('a body with more faces than a call takes arguments', () => {
  const { result, engine } = run(plate()), B = engine.exact, body = { ...result.parts[0].bodies[0], topo: null, owned: [] }, real = B.k, many = Array.from({ length: 200000 }, (_, i) => i);
  B.k = Object.assign(Object.create(real), { getSubShapes: (_, kind) => (kind === 'face' ? many : []), ancestorsIndexed: () => ({ offsets: [0], values: [] }) });
  try { assert.equal(B.topo(body).faces.length, many.length); } finally { B.k = real; }
});

test('an open mesh is left out and said, the closed ones of the file come in', () => {
  const box = () => ({ p: new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 10, 10]), i: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) });
  const packed = (cut = 0) => { const b = box(); return { p: packArray(b.p), i: packArray(b.i.slice(0, b.i.length - cut)) }; }, make = bodies => run([feature('m', 'import', { bodies })], { exact: false });
  const some = make([packed(), packed(6)]);
  near(Object.values(some.volumes).reduce((a, b) => a + b, 0), 1000);
  assert.match(some.status.m, /ImportSomeOpen/);
  assert.match(make([packed(6)]).status.m, /^error:Feature\.Import/);
});
