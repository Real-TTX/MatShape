/* Variables as data: values, places, who uses them, and what is offered while an expression is typed. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { insertAt, known, moveVariable, nameProblem, namesIn, placeFor, renameUses, shown, usersOf, valueOf, variablesOf } from '../../src/MatShape/wwwroot/js/cad/variables.js';
import { suggest } from '../../src/MatShape/wwwroot/js/cad/variables-complete.js';

const variable = (id, name, value, more = {}) => ({ id, type: 'variable', name: id, params: { name, value }, ...more });
const sketch = { id: 's1', type: 'sketch', name: 'Sketch', params: { plane: { kind: 'std', name: 'top' }, entities: [{ id: 'a', t: 'text', text: '#w', c: [0, 0] }], cons: [{ t: 'distance', v: '#w / 2' }] } };
const content = () => ({ format: 2, rollback: 3, parts: {}, features: [variable('v1', 'w', '10'), variable('v2', 'h', '#w * 2'), sketch, variable('v3', 'w', '#w + 5'), { id: 'e1', type: 'extrude', name: 'Extrude', params: { depth: '#w - #wide', color: '#w' } }] });

test('every variable with its value where it stands', () => {
  const list = variablesOf({ features: [...content().features, variable('v4', 'bad', '#nothing'), variable('v5', '2x', '1'), variable('v6', 'off', '3', { suppressed: true }), variable('v7', 'n', '#off')], format: 2 });
  assert.deepEqual(list.map(x => x.error ?? x.v), [10, 20, 15, ['Expr.Unknown', 'nothing'], ['Feature.VariableName'], 3, ['Expr.Unknown', 'off']]);
  assert.deepEqual(list.map(x => x.twice), [false, false, true, false, false, false, false]);
  assert.deepEqual(known(content(), 'e1'), { w: { v: 15, d: 0 }, h: { v: 20, d: 0 } });
  assert.deepEqual(known(content(), 'v1'), {});
});

test('who uses it: up to the next one of the same name, in features and configurations', () => {
  const c = { ...content(), configurations: [{ id: 'c1', name: 'Large', values: { h: '#w * 9' }, params: { e1: { depth: '#h' } }, off: [], on: [] }] };
  assert.deepEqual(usersOf(c, 'v1').map(u => u.id), ['v2', 's1', 'v3', 'c1']);
  assert.deepEqual(usersOf(c, 'v3').map(u => u.id), ['e1']);
  assert.deepEqual(usersOf(c, 'v2').map(u => u.id), ['c1']);
});

test('a new name goes everywhere the old one meant this variable', () => {
  const c = { ...content(), configurations: [{ id: 'c1', name: 'Large', values: { h: '#w * 9' }, params: { e1: { depth: '#w' } }, off: [], on: [] }] };
  c.features[0].params.name = 'width';
  renameUses(c, 'v1', 'w');
  assert.equal(c.features[1].params.value, '#width * 2');
  assert.equal(c.features[2].params.cons[0].v, '#width / 2');
  assert.equal(c.features[2].params.entities[0].text, '#w', 'a text of a sketch is a text');
  assert.equal(c.features[3].params.value, '#width + 5');
  assert.deepEqual(c.features[4].params, { depth: '#w - #wide', color: '#w' }, 'from here on it is the other one');
  assert.deepEqual([c.configurations[0].values.h, c.configurations[0].params.e1.depth], ['#width * 9', '#w']);
});

test('where a new one goes', () => {
  assert.equal(placeFor(content()), 2);
  assert.equal(placeFor(content(), '#h + 1'), 2);
  assert.equal(placeFor(content(), '#w + 1'), 4);
  assert.equal(placeFor({ features: [] }), 0);
  const c = content();
  insertAt(c, 2, variable('n', 'n', '1'));
  assert.equal(c.features[c.rollback].id, 'v3', 'the bar stays before its feature');
});

test('up and down among the variables', () => {
  const c = content();
  assert.equal(moveVariable(c, 'v3', -1), true);
  assert.deepEqual(c.features.map(f => f.id), ['v1', 'v3', 'v2', 's1', 'e1']);
  assert.equal(c.features[c.rollback].id, 'e1');
  assert.equal(moveVariable(c, 'v2', 1), false);
  assert.equal(moveVariable(c, 'v1', 1), true);
  assert.deepEqual(c.features.map(f => f.id), ['v3', 'v1', 'v2', 's1', 'e1']);
});

test('names', () => {
  assert.equal(nameProblem(content(), 'depth'), null);
  assert.deepEqual(nameProblem(content(), 'h'), ['Var.Twice', 'h']);
  assert.equal(nameProblem(content(), 'h', 'v2'), null);
  assert.deepEqual(nameProblem(content(), 'wall thickness'), ['Feature.VariableName']);
  assert.deepEqual(namesIn('#a+#b_2 / sin(#a)'), ['a', 'b_2', 'a']);
});

test('values for people', () => {
  const say = (kind, text) => shown(valueOf(kind, text, { w: { v: 25.4, d: 1 } }, 25.4), text, { units: 'in', unit: 25.4, fmt: v => String(Math.round(v * 1000) / 1000) });
  assert.deepEqual([say('variable', '#w * 2'), say('variable', '#w * #w'), say('variable', '4'), say('variable', '30 deg'), say('length', '3'), say('angle', '45'), say('count', '2.6'), say('length?', '')], ['2 in', '1 in²', '4', '30°', '3 in', '45°', '3', '']);
});

const vars = { w: { v: 1, d: 1 }, width: { v: 2, d: 1 }, sinus: { v: 3, d: 0 } };
const names = (text, caret = text.length) => suggest(text, caret, vars)?.items.map(x => (x.kind === 'variable' ? '#' : '') + x.name) ?? null;

test('what is offered', () => {
  assert.deepEqual(names('2 * #').slice(0, 4), ['#w', '#width', '#sinus', 'sin']);
  assert.equal(names('#').at(-1), 'pi');
  assert.deepEqual(names('#si'), ['#sinus', 'sin']);
  assert.deepEqual(names('#id'), ['#width']);
  assert.deepEqual(names('si'), ['#sinus', 'sin']);
  assert.equal(names('w'), null, 'one letter is not enough');
  assert.equal(names('25 mi'), null, 'letters behind a number are a unit');
  assert.deepEqual(names('25 / mi'), ['min']);
  assert.equal(names('#nothing'), null);
  assert.equal(suggest('#w', 2, vars).exact, true);
  assert.equal(suggest('#wi', 3, vars).exact, false);
});

test('what taking it puts in', () => {
  const put = (text, caret, i = 0) => { const { from, to, items } = suggest(text, caret, vars), { insert, back } = items[i], at = from + insert.length - back; return text.slice(0, from) + insert.slice(0, at - from) + '|' + insert.slice(at - from) + text.slice(to); };
  assert.equal(put('2 * #wi + 1', 7), '2 * #width| + 1');
  assert.equal(put('2*sq', 4), '2*sqrt(|)');
  assert.equal(put('sq(4)', 2), 'sqrt|(4)');
  assert.equal(put('#widt', 3), '#width|');
});
