/* Parts taken over from another Part Studio (feature-derived.js), through the client and the server of the kernel as the page uses them. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { circle, feature, manifold, near, occ, onTop, plate, point, rect, sketch } from './setup.mjs';

const JS = new URL('../../src/MatShape/wwwroot/js/cad/', import.meta.url);
const { KernelClient } = await import(new URL('kernel/client.js', JS)), { KernelServer } = await import(new URL('kernel/server.js', JS));

/** A model with tabs; run(content) builds a content and tells volumes and states. */
function studio(tabs, kernel = occ) {
  const client = new KernelClient();
  client.server = new KernelServer(manifold, kernel);
  client.sources = id => tabs[id] || null;
  const run = async content => {
    const r = await client.regenerate({ format: 2, parts: {}, ...content }, 'mm');
    return { r, volumes: Object.fromEntries(r.parts.map(p => [p.id, p.volume])), status: Object.fromEntries(Object.entries(r.status).filter(([, s]) => s.state !== 'ok').map(([id, s]) => [id, s.key])), box: id => r.parts.find(p => p.id === id).box };
  };
  return { run };
}
const drilled = depth => ({ format: 2, parts: { e: { name: 'Plate', color: '#ff0000', material: 'steel' } }, configurations: [{ id: 'big', name: 'Big', values: { d: '10' } }],
  features: [...plate(depth), feature('v', 'variable', { name: 'd', value: '5' }), sketch('h', onTop(Number(depth)), [point('p', [0, 0])]), feature('x', 'hole', { sketch: 'h', diameter: '#d' })] });
const derived = (id, params) => feature(id, 'derived', params), hole = (d, depth) => Math.PI * d * d / 4 * depth;

for (const [name, kernel, tolerance] of [['exact', occ, 1e-6], ['meshes', null, 2e-3]]) {
  test(`parts follow the Part Studio they come from (${name})`, async () => {
    const tabs = { A: drilled('10') }, { run } = studio(tabs, kernel), mine = { features: [derived('k', { source: 'A' })] };
    const first = await run(mine), [part] = first.r.parts;
    assert.deepEqual(first.status, {});
    near(first.volumes['k.e'], 16000 - hole(5, 10), tolerance);
    assert.equal(part.color, '#ff0000');
    assert.equal(part.given.material, 'steel');
    tabs.A = drilled('20');
    near((await run(mine)).volumes['k.e'], 32000 - hole(5, 20), tolerance, 'after a change there');
    near((await run({ features: [derived('k', { source: 'A', configuration: 'big' })] })).volumes['k.e'], 32000 - hole(10, 20), tolerance, 'in a configuration');
  });

  test(`they are moved and turned, some of them or all, and taken over again (${name})`, async () => {
    const tabs = { A: { format: 2, features: [...plate(), sketch('c', 'top', [circle('c', [50, 0], 3)]), feature('z', 'extrude', { sketch: 'c', depth: '4' })] } }, { run } = studio(tabs, kernel);
    tabs.B = { format: 2, features: [derived('k', { source: 'A', parts: ['z'], dx: '10' })] };
    const b = await run(tabs.B);
    assert.deepEqual(Object.keys(b.volumes), ['k.z']);
    near(b.box('k.z').min[0], 57, 1e-3);
    const turned = await run({ features: [derived('k', { source: 'A', parts: ['z'], axis: 'z', angle: '90', dz: '5' })] });
    near(turned.box('k.z').max[1], 53, 1e-3); near(turned.box('k.z').min[2], 5, 1e-3);
    const again = await run({ features: [derived('m', { source: 'B' })] });
    assert.deepEqual(Object.keys(again.volumes), ['m.k.z']);
    near(again.box('m.k.z').min[0], 57, 1e-3, 'through two studios');
  });
}

test('its faces keep the names they have there, so later features find them', async () => {
  const tabs = { A: { format: 2, features: plate() } }, { run } = studio(tabs);
  const round = { features: [derived('k', { source: 'A' }), feature('f', 'fillet', { edges: [{ part: 'k.e', faces: ['k/e:r.0', 'k/e:r.1'], at: [20, -20, 5] }], radius: '5' })] };
  const r = await run(round);
  assert.deepEqual(r.status, {});
  near(r.volumes['k.e'], 16000 - (25 - Math.PI * 25 / 4) * 10);
});

test('what does not work is told', async () => {
  const tabs = { A: { format: 2, features: plate() }, X: { format: 2, features: [derived('a', { source: 'Y' })] }, Y: { format: 2, features: [...plate(), derived('a', { source: 'X' })] }, E: { format: 2, features: [] }, Bad: { format: 2, features: [...plate(), feature('f', 'fillet', { edges: [], radius: '2' })] } }, { run } = studio(tabs);
  const states = await run({ features: [derived('none', {}), derived('gone', { source: 'nope' }), derived('part', { source: 'A', parts: ['q'] }), derived('empty', { source: 'E' }), derived('bad', { source: 'Bad' })] });
  assert.deepEqual(states.status, { none: 'Feature.NoSource', gone: 'Feature.SourceGone', part: 'Feature.SourceParts', empty: 'Feature.SourceEmpty', bad: 'Feature.SourceErrors' });
  assert.deepEqual(Object.keys(states.volumes), ['bad.e'], 'the parts of a studio with errors are there all the same');
  assert.equal((await run(tabs.X)).status.a, 'Feature.DerivedCircle');
});

test('a content without derived parts carries nothing of the other tabs', async () => {
  let asked = 0;
  const client = new KernelClient();
  client.server = new KernelServer(manifold, occ);
  client.sources = () => { asked++; return null; };
  await client.regenerate({ format: 2, parts: {}, features: plate() }, 'mm');
  assert.equal(asked, 0);
});

test('a configuration that is gone is told, the parts are as in Default', async () => {
  const tabs = { A: drilled('10') }, { run } = studio(tabs), mine = { features: [derived('k', { source: 'A', configuration: 'big' })] };
  assert.deepEqual((await run(mine)).status, {});
  tabs.A = { ...tabs.A, configurations: [] };
  const gone = await run(mine);
  assert.deepEqual(gone.status, { k: 'Feature.SourceConfiguration' });
  near(gone.volumes['k.e'], 16000 - hole(5, 10));
});
