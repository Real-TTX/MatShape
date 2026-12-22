/* Opening an older sketch turns its rectangles into lines: nothing that hangs on them may be lost. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { both, circle, feature, near, plate, rect, sketch, onTop } from './setup.mjs';
const cad = new URL('../../src/MatShape/wwwroot/js/cad/', import.meta.url);
const { adoptSketch } = await import(new URL('sketchsolve.js', cad));
const { renaming, renameIn } = await import(new URL('renames.js', cad));
const { sketchLoops } = await import(new URL('geom.js', cad));

test('regions, edges, faces and axes keep their meaning when a rectangle becomes four lines', () => {
  const tops = [rect('r', [-15, -10], [15, 10]), circle('c', [0, 0], 4)], ring = sketchLoops(tops).find(l => l.holes.length);
  const features = [...plate(),
    sketch('s2', onTop(), tops),
    feature('b', 'extrude', { sketch: 's2', op: 'add', depth: '6', profiles: [{ key: ring.sig, at: [10, 5] }] }),
    feature('f', 'fillet', { edges: [{ part: 'e', faces: ['b:end', 'b:r.1'], at: [15, 0, 16] }], radius: '2' }),
    feature('m', 'moveface', { faces: [{ part: 'e', face: 'b:r.3', at: [-15, 0, 13] }], distance: '1' })];
  const content = { features: structuredClone(features), parts: { e: { faces: { 'b:r.0': { color: '#ff0000' }, 'e:end': { color: '#00ff00' } } } } };
  const adopted = adoptSketch(structuredClone(tops), [], { infer: true, id: n => `${n}-new` });
  const names = renaming(tops, adopted.entities, adopted.replaced), lines = adopted.replaced.r;
  assert.equal(lines.length, 4);
  Object.assign(content.features[2].params, { entities: adopted.entities, cons: adopted.cons });
  renameIn(content, 's2', names);
  const [, , , b, f, m] = content.features;
  assert.notEqual(b.params.profiles[0].key, ring.sig);
  assert.deepEqual(f.params.edges[0].faces, ['b:end', `b:${lines[1]}`]);
  assert.equal(m.params.faces[0].face, `b:${lines[3]}`);
  assert.deepEqual(Object.keys(content.parts.e.faces), [`b:${lines[0]}`, 'e:end']);
  let before;
  const status = name => (name === 'exact' ? {} : { m: 'error:Feature.NeedsExact' });
  both(features, {}, (r, name) => { assert.deepEqual(r.status, status(name), name); before = { ...before, [name]: r.volumes.e }; });
  both(content.features, {}, (r, name) => { assert.deepEqual(r.status, status(name), name); near(r.volumes.e, before[name], 1e-9, name); });
});

test('only the features of this sketch are renamed', () => {
  const content = { features: [{ id: 'x', type: 'fillet', params: { edges: [{ part: 'q', faces: ['other:r.1', 'p/b:side:r.2'], at: [0, 0, 0] }] } }, { id: 'b', type: 'sweep', params: { sketch: 's', path: { sketch: 't', entity: 'r', k: 1 } } }, { id: 'c', type: 'revolve', params: { sketch: 'u', axis: { sketch: 's', entity: 'r', k: 2 } } }] };
  renameIn(content, 's', { replaced: { r: ['A', 'B', 'C', 'D'] }, regions: new Map() });
  assert.deepEqual(content.features[0].params.edges[0].faces, ['other:r.1', 'p/b:side:C']);
  assert.deepEqual(content.features[1].params.path, { sketch: 't', entity: 'r', k: 1 });
  assert.deepEqual(content.features[2].params.axis, { sketch: 's', entity: 'C' });
});
