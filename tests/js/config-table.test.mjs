/* The table of the configurations as data, and as a CSV file. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { columnsOf, configured } from '../../src/MatShape/wwwroot/js/cad/configure.js';
import { fromCsv, parseCsv, toCsv } from '../../src/MatShape/wwwroot/js/cad/config-csv.js';
import { addColumn, addRow, cellText, cellValue, choices, defaultOf, freeName, moveRow, ownOf, reader, removeColumn, removeRow, setCell } from '../../src/MatShape/wwwroot/js/cad/config-table.js';
import { copy } from '../../src/MatShape/wwwroot/js/cad/content.js';

const base = () => ({
  format: 2, rollback: null, parts: {},
  features: [{ id: 'v1', type: 'variable', name: 'Variable 1', params: { name: 'w', value: '10' } }, { id: 'e1', type: 'extrude', name: 'Base', params: { sketch: 's1', depth: '#w', end: 'blind', flip: false } },
    { id: 'e2', type: 'extrude', name: 'Rib', params: { sketch: 's1', depth: '4', end: 'all', flip: false, draft: true, draftAngle: '3' } }, { id: 'f1', type: 'fillet', name: 'Fillet', suppressed: true, params: { edges: [], radius: '-1' } }],
});
const W = { id: 'value:w', kind: 'value', name: 'w', feature: 'v1', key: 'value' }, DEPTH = { id: 'param:e1:depth', kind: 'param', feature: 'e1', key: 'depth' }, USE = { id: 'use:f1', kind: 'use', feature: 'f1' };
const filled = () => { const c = base(); addRow(c, 'a', 'Small'); addRow(c, 'b', 'Large'); for (const col of [W, DEPTH, USE]) addColumn(c, col); return c; };

test('rows and columns', () => {
  const c = filled();
  assert.deepEqual(columnsOf(c).map(x => x.id), [W.id, DEPTH.id, USE.id]);
  assert.deepEqual(c.configurations.map(x => [ownOf(x, W), ownOf(x, DEPTH), ownOf(x, USE)]), [[null, null, false], [null, null, false]]);
  assert.deepEqual(configured(c, 'a').features, c.features.map(f => (f.id === 'f1' ? { ...f, suppressed: true } : f)), 'a new column changes no model');
  setCell(c, 'b', W, '40');
  setCell(c, 'b', USE, true);
  addRow(c, 'x', 'Large', 'b');
  assert.deepEqual(c.configurations.map(x => x.name), ['Small', 'Large', 'Large 2']);
  assert.deepEqual([ownOf(c.configurations[2], W), ownOf(c.configurations[2], USE)], ['40', true]);
  setCell(c, 'x', W, '50');
  assert.equal(ownOf(c.configurations[1], W), '40', 'a copy is a copy');
  moveRow(c, 'x', -1);
  moveRow(c, 'x', -1);
  moveRow(c, 'x', -1);
  assert.deepEqual(c.configurations.map(x => x.id), ['x', 'a', 'b']);
  c.configuration = 'x';
  removeRow(c, 'x');
  assert.equal(c.configuration, null);
  removeColumn(c, W);
  removeColumn(c, USE);
  removeColumn(c, DEPTH);
  assert.deepEqual(columnsOf(c), []);
  assert.deepEqual(c.configurations, [{ id: 'a', name: 'Small', values: {}, params: {}, off: [], on: [] }, { id: 'b', name: 'Large', values: {}, params: {}, off: [], on: [] }]);
});

test('Default is the Part Studio itself', () => {
  const c = filled();
  setCell(c, null, W, '12');
  setCell(c, null, USE, true);
  assert.equal(c.features[0].params.value, '12');
  assert.equal(c.features[3].suppressed, false);
  assert.deepEqual([defaultOf(c, W), defaultOf(c, USE)], ['12', true]);
});

test('a field the feature does not carry yet gets what it means', () => {
  const c = base(), col = { id: 'param:e2:outward', kind: 'param', feature: 'e2', key: 'depth2' };
  addRow(c, 'a', 'Small');
  addColumn(c, col);
  assert.equal(c.features[2].params.depth2, '4');
});

test('a value that is left out in a configuration is not the one of Default', () => {
  const c = base(), START = { id: 'param:e1:offset', kind: 'param', feature: 'e1', key: 'offset' }, words = { head: 'Configuration', standard: 'Default', caption: col => col.key };
  c.features[1].params.offset = '5';
  addRow(c, 'a', 'Small');
  addColumn(c, START);
  assert.equal(cellText('a', ownOf(c.configurations[0], START)), '', 'as in Default');
  setCell(c, 'a', START, cellValue('a', '–'));
  assert.equal(ownOf(c.configurations[0], START), '');
  assert.equal(configured(c, 'a').features[1].params.offset, '');
  assert.equal(cellText('a', ownOf(c.configurations[0], START)), '–', 'the table says what the kernel gets');
  const again = copy(c);
  setCell(again, 'a', START, null);
  fromCsv(again, toCsv(c, words), words, () => 'x');
  assert.equal(ownOf(again.configurations[0], START), '', 'and so does the file');
  setCell(c, 'a', START, cellValue('a', ''));
  assert.equal(configured(c, 'a').features[1].params.offset, '5');
  // Default itself has nothing it could leave it to
  setCell(c, null, START, cellValue(null, ''));
  assert.equal(c.features[1].params.offset, '');
  assert.equal(cellText(null, defaultOf(c, START)), '');
});

test('what can be a column: only fields that count', () => {
  const list = choices(base());
  assert.deepEqual(list.map(g => g.columns.map(x => x.key || x.kind).join()), ['value', 'use,depth,offset,flip', 'use,draftAngle,offset,flip', 'use,radius']);
});

test('names that are free', () => {
  const c = { configurations: [{ name: 'M' }, { name: 'M 2' }, { name: 'Part 8' }] };
  assert.deepEqual([freeName(c, 'L'), freeName(c, 'M'), freeName(c, 'M 2'), freeName(c, 'Part 8')], ['L', 'M 3', 'M 3', 'Part 2']);
});

test('a cell is read with the variables of its row', () => {
  const c = filled();
  setCell(c, 'b', W, '40');
  const read = reader(c, 1);
  assert.equal(read(null, DEPTH, '#w + 1').value.v, 11);
  assert.equal(read('b', DEPTH, '#w + 1').value.v, 41);
  assert.deepEqual(read('b', DEPTH, '#nothing').error, ['Expr.Unknown', 'nothing']);
  assert.deepEqual(read('b', W, '#w').error, ['Expr.Unknown', 'w'], 'a variable is not known in its own expression');
});

const words = { head: 'Configuration', standard: 'Default', caption: col => (col.kind === 'value' ? '#' + col.name : `${{ e1: 'Base', e2: 'Rib', f1: 'Fillet' }[col.feature]}: ${col.kind === 'use' ? 'Included' : col.key}`) };

test('to a file and back', () => {
  const c = filled();
  setCell(c, 'b', W, '40');
  setCell(c, 'b', DEPTH, '-#w + 2,5; "x"');
  setCell(c, 'a', USE, true);
  const text = toCsv(c, words);
  assert.deepEqual(parseCsv(text), [['Configuration', '#w', 'Base: depth', 'Fillet: Included'], ['Default', '10', '#w', '0'], ['Small', '', '', '1'], ['Large', '40', `'-#w + 2,5; "x"`, '0']]);
  const again = copy(c);
  setCell(again, 'b', W, '1');
  setCell(again, 'a', W, '2');
  assert.deepEqual(fromCsv(again, text, words, () => 'n'), { rows: 3, added: 0, unknown: [], wrong: [] });
  assert.deepEqual(again, c);
});

test('a file from Excel: new rows, a new column, other separators, things it does not know', () => {
  const c = filled();
  let n = 0;
  const out = fromCsv(c, 'configuration\t#W\tRib: draftAngle\tColour\tFillet: included\r\nlarge\t45\t5\tred\tja\r\nHuge\t90\t\tblue\tmaybe\r\ndefault\t11\t\t\t\r\n\r\n', words, () => 'n' + ++n);
  assert.deepEqual(out, { rows: 3, added: 1, unknown: ['Colour'], wrong: ['maybe'] });
  assert.deepEqual(c.configurations.map(x => x.name), ['Small', 'Large', 'Huge']);
  assert.equal(c.features[0].params.value, '11');
  assert.deepEqual(c.configurations[1].values, { w: '45' });
  assert.deepEqual(c.configurations[1].params.e2, { draftAngle: '5' });
  assert.equal(ownOf(c.configurations[1], USE), true);
  assert.deepEqual(c.configurations[2].values, { w: '90' });
  assert.equal(fromCsv(c, 'a,b\r\n1,2', words, () => 'z'), null);
  assert.equal(fromCsv(c, '', words, () => 'z'), null);
});

test('two features of one name are told apart', () => {
  const c = filled(), both = { ...words, caption: col => (col.kind === 'value' ? '#' + col.name : `Same: ${col.key || 'Included'}`) };
  addColumn(c, { id: 'param:e2:draftAngle', kind: 'param', feature: 'e2', key: 'draftAngle' });
  addColumn(c, { id: 'param:e2:flip', kind: 'param', feature: 'e2', key: 'flip' });
  assert.deepEqual(parseCsv(toCsv(c, both))[0], ['Configuration', '#w', 'Same: depth', 'Same: draftAngle', 'Same: flip [e2]', 'Same: Included [f1]']);
});
