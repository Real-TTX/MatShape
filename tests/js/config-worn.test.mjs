/* The content as the active configuration shows it: what is edited goes to the right place, and what two people did to the table meets cell by cell. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bare, columnsOf, configured, flat, settled, tidy, unflat, worn } from '../../src/MatShape/wwwroot/js/cad/configure.js';
import { changeKind, copy, equal } from '../../src/MatShape/wwwroot/js/cad/content.js';
import { merge } from '../../src/MatShape/wwwroot/js/cad/merge.js';

const variable = (id, name, value) => ({ id, type: 'variable', name: 'Variable', params: { name, value } });
const base = () => ({
  format: 2, rollback: null, parts: {},
  features: [variable('v1', 'w', '10'), variable('v2', 'h', '#w * 2'), { id: 'e1', type: 'extrude', name: 'Extrude 1', params: { sketch: 's1', depth: '#h + 1', flip: false } }, { id: 'f1', type: 'fillet', name: 'Fillet 1', params: { edges: [], radius: '2' } }],
  configurations: [{ id: 'a', name: 'Small', values: { w: null }, params: {}, off: ['f1'], on: [] }, { id: 'b', name: 'Large', values: { w: '40' }, params: { e1: { depth: '#h' } }, off: [], on: ['f1'] }],
  configuration: 'b',
});
const params = (content, id) => content.features.find(f => f.id === id).params;

test('columns are what any configuration says, in the order of the features', () => {
  assert.deepEqual(columnsOf(base()).map(c => c.id), ['value:w', 'param:e1:depth', 'use:f1']);
  assert.deepEqual(columnsOf({ features: [] }), []);
});

test('putting a configuration on and taking it off again changes nothing', () => {
  const content = base(), before = copy(content), shown = worn(content);
  assert.equal(params(shown, 'v1').value, '40');
  assert.equal(params(shown, 'e1').depth, '#h');
  assert.equal(shown.features[1], content.features[1], 'a feature it does not touch stays the same object');
  assert.ok(equal(bare(shown), before));
  assert.ok(equal(content, before), 'the content itself is not changed');
  assert.ok(equal(configured(shown), configured(content)), 'the kernel makes the same');
  assert.equal(worn({ ...content, configuration: null }).features[0].base, undefined);
});

test('Default is asked for while another one is shown: nobody puts the shown one in afterwards', () => {
  const content = base(), plain = configured(content, null);
  assert.equal(params(plain, 'v1').value, '10');
  assert.equal(configured(plain), plain, 'the kernel, which puts in the active one, leaves it');
  assert.equal(configured(content, 'gone').features, content.features);
  const none = { ...content, configuration: null };
  assert.equal(configured(none), none, 'nothing to do, nothing new');
});

test('a change goes to the configuration where it says something of its own, and to the feature everywhere else', () => {
  const shown = worn(base());
  params(shown, 'v1').value = '55';
  params(shown, 'e1').depth = '7';
  params(shown, 'e1').flip = true;
  shown.features[3].suppressed = true;
  const out = bare(shown), [small, large] = out.configurations;
  assert.deepEqual(large.values, { w: '55' });
  assert.deepEqual(large.params, { e1: { depth: '7' } });
  assert.deepEqual([large.off, large.on], [['f1'], []]);
  assert.deepEqual(small, base().configurations[0]);
  assert.equal(params(out, 'v1').value, '10');
  assert.equal(params(out, 'e1').depth, '#h + 1');
  assert.equal(params(out, 'e1').flip, true, 'no configuration speaks about the direction');
  assert.equal('suppressed' in out.features[3], false);
});

test('a row that leaves a value to Default gets one of its own when it is changed, not before', () => {
  const content = { ...base(), configuration: 'a' };
  assert.deepEqual(bare(worn(content)).configurations[0].values, { w: null });
  const shown = worn(content);
  params(shown, 'v1').value = '3';
  assert.deepEqual(bare(shown).configurations[0].values, { w: '3' });
  assert.equal(params(bare(shown), 'v1').value, '10');
});

test('a feature that is copied or was put on before the row went away keeps the value of Default', () => {
  const shown = worn(base());
  shown.features.push({ ...copy(shown.features[2]), id: 'e2' });
  assert.equal(params(bare(shown), 'e2').depth, '#h + 1');
  shown.configurations = shown.configurations.slice(0, 1);
  params(shown, 'v1').value = '99';
  assert.equal(params(bare(shown), 'v1').value, '10');
});

test('a variable that gets another name is renamed where it is used, also in the configurations', () => {
  const before = base(), shown = worn(copy(before));
  before.configurations[0].values.h = '#w * 3';
  shown.configurations[0].values.h = '#w * 3';
  params(shown, 'v1').name = 'width';
  const out = settled(shown, before);
  assert.equal(params(out, 'v2').value, '#width * 2');
  assert.deepEqual(out.configurations.map(c => c.values), [{ width: null, h: '#width * 3' }, { width: '40' }]);
  // a name that is there already is no new name for this one
  const twice = copy(base());
  params(twice, 'v1').name = 'h';
  assert.equal(params(settled(twice, base()), 'v2').value, '#w * 2');
});

test('one of two variables of a name is renamed: what the configurations say still counts for both', () => {
  const content = { ...base(), features: [variable('v1', 'w', '10'), variable('v2', 'h', '#w * 2'), variable('v3', 'w', '20'), variable('v4', 'k', '#w')] }, shown = worn(copy(content));
  shown.features[0] = { ...shown.features[0], params: { ...shown.features[0].params, name: 'a' } };
  const next = settled(shown, content), made = c => configured(c).features.map(f => f.params.value);
  assert.deepEqual(made(content), ['40', '#w * 2', '40', '#w']);
  assert.deepEqual(made(next), ['40', '#a * 2', '40', '#w']);
});

test('what is deleted goes out of the table', () => {
  const content = base();
  content.features = content.features.filter(f => f.id !== 'f1' && f.id !== 'v1');
  assert.equal(tidy(content), true);
  assert.deepEqual(content.configurations.map(c => [c.values, c.off, c.on]), [[{}, [], []], [{}, [], []]]);
  assert.equal(tidy(content), false);
});

test('only what the shown configuration changes needs the kernel', () => {
  const a = base(), name = copy(a), other = copy(a), own = copy(a), another = copy(a);
  name.configurations[1].name = 'Big';
  other.configurations[0].values.w = '5';
  own.configurations[1].values.w = '41';
  another.configuration = 'a';
  assert.deepEqual([name, other, own, another].map(b => changeKind(a, b)), ['look', 'look', 'shape', 'shape']);
  // a configuration that says the same as the one before
  const same = copy(a);
  same.configurations.push({ ...copy(a.configurations[1]), id: 'c', name: 'Copy' });
  same.configuration = 'c';
  assert.equal(changeKind(a, same), 'look');
});

test('a configuration as cells and back', () => {
  for (const c of base().configurations) assert.ok(equal(unflat(flat(c)), c));
});

test('two people fill in the same table', () => {
  const start = base(), mine = copy(start), theirs = copy(start);
  mine.configurations[0].values.w = '5';
  mine.configuration = 'a';
  theirs.configurations[0].params.e1 = { depth: '3' };
  theirs.configurations[1].name = 'Big';
  theirs.configurations.push({ id: 'c', name: 'Huge', values: { w: '90' }, params: {}, off: [], on: [] });
  const { content, conflicts } = merge(start, mine, theirs);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(content.configurations.map(c => c.name), ['Small', 'Big', 'Huge']);
  assert.deepEqual([content.configurations[0].values, content.configurations[0].params, content.configurations[0].off], [{ w: '5' }, { e1: { depth: '3' } }, ['f1']]);
  assert.equal(content.configuration, 'a');
});

test('the same cell is a question, the shown configuration never', () => {
  const start = base(), mine = copy(start), theirs = copy(start);
  mine.configurations[0].values.w = '5';
  theirs.configurations[0].values.w = '6';
  mine.configuration = 'a';
  theirs.configuration = null;
  const open = merge(start, mine, theirs);
  assert.deepEqual(open.conflicts.map(c => [c.kind, c.name]), [['item', 'Small']]);
  assert.equal(open.content.configuration, 'a');
  assert.equal(merge(start, mine, theirs, () => 'theirs').content.configurations[0].values.w, '6');
  // the one that is shown was deleted by somebody else
  const gone = copy(start);
  gone.configurations = [start.configurations[0]];
  const named = copy(start);
  named.features[0].name = 'Width';
  assert.equal(merge(start, named, gone).content.configuration, null);
});
