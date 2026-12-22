// The content of a tab as data (js/cad/content.js): node --test tests/js/content.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { changeKind, readTabFile, share, tabFile } from '../../src/MatShape/wwwroot/js/cad/content.js';
import { cut } from '../../src/MatShape/wwwroot/js/cad/util.js';

const F = (id, params = {}, more = {}) => ({ id, type: 'extrude', name: id, params, ...more }), C = (features, more = {}) => ({ format: 2, features, parts: {}, rollback: null, ...more });

test('a tab as a file comes back as it was, a drawing and an assembly too', () => {
  for (const content of [C([F('a', { depth: '10' })], { parts: { a: { name: 'Größe Ø', color: '#112233' } }, views: [{ id: 'v', name: 'V' }] }), C([], { drawing: { source: 3 } }), C([], { assembly: { format: 2, instances: [], mates: [] } })]) {
    assert.deepEqual(readTabFile(tabFile('in', content)), { units: 'in', content });
  }
});

test('any other file is refused, also one with two features of the same id', () => {
  for (const text of ['', 'null', '[]', '{"a":1}', 'solid x', '{"format":"MatShape Part Studio 1"}', tabFile('mm', { features: 'x' }), tabFile('mm', C([F('a'), F('a')])), tabFile('mm', C([null]))]) assert.throws(() => readTabFile(text), undefined, text);
});

test('a version takes over what did not change', () => {
  const a = C([F('a', { depth: '1' }), F('b')]), b = share(a, structuredClone(a));
  assert.equal(b, a);
  const c = structuredClone(a);
  c.features[0].params.depth = '2';
  const d = share(a, c);
  assert.deepEqual([d === a, d.features[0] === a.features[0], d.features[1] === a.features[1], d.parts === a.parts], [false, false, true, true]);
});

test('what a change means for the view', () => {
  const a = C([F('a', { depth: '1' }), F('b')]), change = fn => { const c = structuredClone(a); fn(c); return changeKind(a, c); };
  assert.equal(change(() => {}), '');
  assert.equal(change(c => { c.features[0].name = 'x'; c.parts.a = { color: '#000000' }; c.views = [{ id: 'v' }]; c.folders = [{ id: 'o', name: 'O' }]; }), 'look');
  for (const fn of [c => { c.features[0].params.depth = '2'; }, c => { c.features[1].suppressed = true; }, c => { c.features.reverse(); }, c => { c.rollback = 1; }, c => { c.something = 1; }]) assert.equal(change(fn), 'shape');
});

test('a name is cut between characters, never through an emoji', () => {
  assert.equal(cut('abc', 5), 'abc');
  assert.equal(cut('a'.repeat(119) + '😀', 120), 'a'.repeat(119));
  assert.equal(cut('a'.repeat(118) + '😀b', 120), 'a'.repeat(118) + '😀');
});
