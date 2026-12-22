/* The STEP file of mesh parts: closed solids for every mesh the kernel or the view can give, umlauts in the names; read back with OpenCascade. The STL header.
   Run: node --test tests/js/step.test.mjs */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { manifold, model, sketch, feature, rect, circle, point } from '../geometry/setup.mjs';

const WWW = '../../src/MatShape/wwwroot/', CAD = WWW + 'js/cad/';
const { stepText, toStep, readCad } = await import(CAD + 'step.js');
const { toStl } = await import(CAD + 'export.js');
const LIB = new URL(WWW + 'lib/occt/', import.meta.url);
// the reader is an old script: loaded as one, it asks for its .wasm beside it
const occt = await createRequire(import.meta.url)(fileURLToPath(new URL('occt-import-js.js', LIB)))({ locateFile: f => fileURLToPath(new URL(f, LIB)) });

const { Manifold } = manifold;
const read = text => readCad(new TextEncoder().encode(text), 'step', occt);
const volume = m => { let v = 0; const p = m.positions, i = m.indices; for (let t = 0; t < i.length; t += 3) { const [a, b, c] = [i[t] * 3, i[t + 1] * 3, i[t + 2] * 3]; v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6; } return v; };
/** Edges of every shell that are not used once in each direction. */
function openEdges(text) {
  const uses = new Map();
  for (const m of text.matchAll(/ORIENTED_EDGE\('',\*,\*,#(\d+),\.([TF])\.\)/g)) uses.set(m[1], (uses.get(m[1]) || 0) + (m[2] === 'T' ? 1 : -1));
  return [...uses.values()].filter(n => n).length;
}
const parts = features => model.regenerate(manifold, { format: 2, features, parts: {} }, 'mm').parts;
/** The triangles of a mesh with corners of their own, as the 3D view has them. */
const soup = m => { const g = m.getMesh(), n = g.triVerts.length, v = new Float32Array(n * 3); g.triVerts.forEach((i, k) => v.set(g.vertProperties.subarray(i * g.numProp, i * g.numProp + 3), k * 3)); return { numProp: 3, vertProperties: v, triVerts: Uint32Array.from({ length: n }, (_, i) => i) }; };

test('DRA-4: triangles without shared corners become closed solids with their colours', async () => {
  const box = Manifold.cube([20, 10, 5]), open = [];
  const text = toStep([{ mesh: soup(box), name: 'A', color: '#ff0000' }, { mesh: soup(box.translate(100, 0, 0)), name: 'B', color: '#0000ff' }], 'Two', open);
  assert.equal(openEdges(text), 0);
  assert.deepEqual(open, []);
  const bodies = await read(text);
  assert.deepEqual(bodies.map(b => b.color), ['#ff0000', '#0000ff']);
  assert.equal((text.match(/ADVANCED_FACE/g) || []).length, 12);
  for (const b of bodies) assert.ok(Math.abs(volume(b) - 1000) < 1e-3, `volume ${volume(b)}`);
});

test('DRA-4: a bolt with a cut thread and a threaded hole are one closed solid each', async () => {
  const bolt = parts([sketch('s', 'top', [circle('c', [0, 0], 5)]), feature('e', 'extrude', { sketch: 's', depth: '30' }), feature('t', 'thread', { faces: [{ part: 'e', face: 'e:p0:c', at: [5, 0, 15] }], pitch: '1.5' })]);
  const nut = parts([sketch('s', 'top', [rect('r', [-10, -10], [10, 10])]), feature('e', 'extrude', { sketch: 's', depth: '12' }), sketch('p', { kind: 'face', part: 'e', face: 'e:end', at: [0, 0, 12], frame: { o: [0, 0, 12], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] } }, [point('a', [0, 0])]),
    feature('h', 'hole', { sketch: 'p', kind: 'simple', diameter: '8.5', end: 'through', thread: true, pitch: '1.5' })]);
  for (const [name, list] of [['bolt', bolt], ['nut', nut]]) {
    assert.equal(list.length, 1);
    const open = [], text = toStep([{ manifold: list[0].manifold, name, color: '#336699' }], name, open);
    assert.equal(openEdges(text), 0, name);
    assert.deepEqual(open, []);
    const bodies = await read(text), v = list[0].manifold.volume();
    assert.equal(bodies.length, 1, name);
    assert.equal(bodies[0].color, '#336699');
    assert.ok(Math.abs(volume(bodies[0]) - v) < v * 1e-4, `${name}: ${volume(bodies[0])} instead of ${v}`);
  }
});

test('a needle between two faces is taken in by its neighbour', () => {
  // a corner in the middle of an edge that only one side knows, and the triangle without area that closes the gap
  const vertProperties = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10, 5, 0, 0]), triVerts = new Uint32Array([0, 2, 4, 4, 2, 1, 0, 4, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]), open = [];
  const text = toStep([{ mesh: { numProp: 3, vertProperties, triVerts } }], 'Needle', open);
  assert.equal(openEdges(text), 0);
  assert.deepEqual(open, []);
  assert.equal((text.match(/ADVANCED_FACE/g) || []).length, 4);
});

test('a hollow and two loose pieces in one part', async () => {
  const hollow = Manifold.cube([20, 20, 20]).subtract(Manifold.cube([10, 10, 10]).translate(5, 5, 5)), two = Manifold.cube([5, 5, 5]).add(Manifold.cube([5, 5, 5]).translate(30, 0, 0));
  const text = toStep([{ manifold: hollow, name: 'Hollow' }, { manifold: two, name: 'Pieces' }]);
  assert.equal((text.match(/BREP_WITH_VOIDS/g) || []).length, 1);
  assert.equal((text.match(/MANIFOLD_SOLID_BREP/g) || []).length, 2);
  const bodies = await read(text);
  assert.deepEqual(bodies.map(b => Math.round(volume(b))).sort((a, b) => a - b), [125, 125, 7000]);
});

test('a surface with a gap is named', () => {
  const mesh = soup(Manifold.cube([10, 10, 10])), open = [];
  toStep([{ mesh: { ...mesh, triVerts: mesh.triVerts.subarray(3) }, name: 'Torn' }], 'x', open);
  assert.deepEqual(open, ['Torn']);
});

test('DRA-14: names keep their umlauts in STEP', async () => {
  assert.equal(stepText("Gehäuse 'Größe' C:\\x"), "'Geh\\X2\\00E4\\X0\\use ''Gr\\X2\\00F600DF\\X0\\e'' C:\\\\x'");
  assert.equal(stepText('Ø 🙂'), "'\\X2\\00D8\\X0\\ \\X4\\0001F642\\X0\\'");
  const text = toStep([{ manifold: Manifold.cube([1, 2, 3]), name: 'Gehäusedeckel Ø20' }], 'Größe');
  assert.ok(/^[\x0a\x20-\x7e]*$/.test(text), 'only ASCII');
  assert.match(text, /MANIFOLD_SOLID_BREP\('Geh\\X2\\00E4\\X0\\usedeckel \\X2\\00D8\\X0\\20'/);
  assert.match((await read(text))[0].name, /Größe|Gehäusedeckel Ø20/);
});

test('DRA-14: a long title with umlauts fits the 80 bytes of an STL file', async () => {
  const mesh = { positions: new Float32Array(9), triangles: 1 };
  for (const title of ['Gehäusedeckel für die Übergröße mit äußerst vielen Umlauten: äöüäöüäöüäöüäöüäöüäöüäöüäöü', 'x'.repeat(66) + 'ä', 'kurz']) {
    const bytes = new Uint8Array(await toStl([{ mesh }], title).arrayBuffer());
    assert.equal(bytes.length, 134);
    assert.equal(new DataView(bytes.buffer).getUint32(80, true), 1);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, 80)).replace(/\0+$/, '');
    assert.ok(`MatShape STL: ${title}`.startsWith(text) && text.length > 15);
  }
});
