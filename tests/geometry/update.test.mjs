/* From the rules of format 1 to those of today (feature-update.js): what is compared, and that references go with the parts. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { circle, feature, manifold, near, occ, plate, rect, sketch } from './setup.mjs';

globalThis.document ??= { getElementById: () => null };
const JS = new URL('../../src/MatShape/wwwroot/js/cad/', import.meta.url);
const { KernelClient } = await import(new URL('kernel/client.js', JS)), { KernelServer } = await import(new URL('kernel/server.js', JS)), { isOld, updateRules } = await import(new URL('feature-update.js', JS));
const client = new KernelClient();
client.server = new KernelServer(manifold, occ);
const volumes = async content => Object.fromEntries((await client.regenerate(content, 'mm')).parts.map(p => [p.id, p.volume]));

test('only a Part Studio of the old format is updated', () => {
  assert.equal(isOld({ features: plate() }), true);
  assert.equal(isOld({ format: 2, features: plate() }), false);
  assert.equal(isOld({ features: [] }), false);
});

test('a model that means the same under both rules stays as it is', async () => {
  const old = { features: [...plate(), feature('f', 'fillet', { edges: [{ part: 'e', face: 'e:end' }], radius: '2' })], parts: { e: { name: 'Plate' } }, rollback: 2 }, before = JSON.stringify(old);
  const found = await updateRules(client, old, 'mm');
  assert.equal(found.same, true);
  assert.equal(found.content.format, 2);
  assert.equal(found.content.rollback, 2);
  assert.deepEqual(found.content.features, old.features);
  assert.equal(JSON.stringify(old), before, 'the content itself is not touched');
});

test('parts of one feature get their new names, and what names them goes with it', async () => {
  const two = [sketch('s', 'top', [rect('a', [0, 0], [5, 5]), rect('b', [30, 0], [38, 8])]), feature('e', 'extrude', { sketch: 's' })];
  const old = { features: [...two, feature('d', 'deletepart', { parts: ['e.1'] }), feature('t', 'transform', { parts: ['e.0'], dz: '5' })], parts: { 'e.0': { name: 'Small', color: '#112233' } } };
  const was = await volumes(old), found = await updateRules(client, old, 'mm'), now = await volumes(found.content);
  assert.equal(Object.keys(was).length, 1);
  assert.deepEqual(Object.values(now).map(Math.round), Object.values(was).map(Math.round));
  assert.equal(found.same, true);
  const [id] = Object.keys(now);
  assert.equal(found.content.parts[id].name, 'Small');
  assert.deepEqual(found.content.features.find(f => f.id === 't').params.parts, [id]);
});

test('what does change is told with its volumes', async () => {
  // -2^2 was read as (-2)^2 before
  const old = { features: [sketch('s', 'top', [circle('c', [0, 0], 5)]), feature('e', 'extrude', { sketch: 's', depth: '-2^2 + 10' })], parts: {} };
  const { parts, same, content } = await updateRules(client, old, 'mm');
  assert.equal(same, false);
  near(parts[0].before, Math.PI * 25 * 14);
  near(parts[0].after, Math.PI * 25 * 6);
  near((await volumes(content)).e, Math.PI * 25 * 6);
});
