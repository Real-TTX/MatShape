/* Finding commands by a few letters (commandsearch.js, commandwords.js). Run: node --test tests/js/commands.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = '../../src/MatShape/wwwroot/js/cad/';
const { fits, fold, remember, search } = await import(js + 'commandsearch.js');
const { WORDS } = await import(js + 'commandwords.js');
const { TOOLS, CONSTRAINT_KEYS } = await import(js + 'sketch-toolbar.js');

const texts = JSON.parse(readFileSync(new URL('../../src/MatShape/Resources/Texts/Studio.json', import.meta.url), 'utf8'));
const frame = readFileSync(new URL('../../src/MatShape/Pages/Shared/_Studio.cshtml', import.meta.url), 'utf8');
/** The tools of the features as the page shows them in a language. */
const features = lang => [...frame.matchAll(/class="ms-tool" data-feature="(\w+)"/g)].map(m => ({ id: 'feature:' + m[1], name: texts['Feature.' + m[1]][lang] }));
const cut = { en: { id: 'make:cut', name: 'Extrude: cut' }, de: { id: 'make:cut', name: 'Extrudieren: Schnitt' } };
const all = lang => [...features(lang), cut[lang], { id: 'export:stl', name: 'STL (3D-Druck)' }, { id: 'action:section', name: lang === 'de' ? 'Schnittansicht' : 'Section view' }, { id: 'view:top', name: lang === 'de' ? 'Oben' : 'Top' }, { id: 'open:e1', name: 'Grundplatte', group: 'Features' }];
const first = (query, lang, recent) => search(query, all(lang), recent)[0]?.command.id;

test('a name is found in the language of the page, by a part of it, without marks', () => {
  for (const [query, id] of [['Bohrung', 'feature:hole'], ['bohr', 'feature:hole'], ['Verrundung', 'feature:fillet'], ['grundpl', 'open:e1'], ['oben', 'view:top'], ['flache loschen', 'feature:deleteface'], ['flaeche loeschen', 'feature:deleteface']]) assert.equal(first(query, 'de'), id, query);
  for (const [query, id] of [['hole', 'feature:hole'], ['extr', 'feature:extrude'], ['SWEEP', 'feature:sweep'], ['section', 'action:section']]) assert.equal(first(query, 'en'), id, query);
});

test('the English name and the words of other programs are found on a German page', () => {
  for (const [query, id] of [['hole', 'feature:hole'], ['drill', 'feature:hole'], ['Loch', 'feature:hole'], ['fillet', 'feature:fillet'], ['pocket', 'make:cut'], ['Tasche', 'make:cut'], ['cut', 'make:cut'], ['union', 'feature:boolean'], ['drehteil', 'feature:revolve'], ['3d-druck', 'export:stl'], ['top', 'view:top'], ['abrunden', 'feature:fillet'], ['wandstärke', 'feature:shell']]) assert.equal(first(query, 'de'), id, query);
  for (const [query, id] of [['Bohrung', 'feature:hole'], ['Loch', 'feature:hole'], ['bevel', 'feature:chamfer'], ['hollow', 'feature:shell']]) assert.equal(first(query, 'en'), id, query);
});

test('several words, a sentence, the first letters, a slip of the finger', () => {
  assert.equal(first('linear pattern', 'en'), 'feature:lpattern');
  assert.equal(first('pattern linear', 'en'), 'feature:lpattern');
  assert.equal(first('make a hole', 'en'), 'feature:hole');
  assert.equal(first('ein loch machen', 'de'), 'feature:hole');
  // what it is done with
  for (const [query, id] of [['split part', 'feature:split'], ['mirror part', 'feature:mirror'], ['move body', 'feature:transform'], ['combine parts', 'feature:boolean']]) assert.equal(first(query, 'en'), id, query);
  for (const [query, id] of [['teil spiegeln', 'feature:mirror'], ['körper teilen', 'feature:split']]) assert.equal(first(query, 'de'), id, query);
  assert.equal(first('extrdue', 'en'), 'feature:extrude');
  assert.equal(first('chamfr', 'de'), 'feature:chamfer');
  assert.ok(search('lp', all('en')).some(x => x.command.id === 'feature:lpattern'));
  assert.deepEqual(search('xqzw', all('en')), []);
  // every word has to fit somewhere
  assert.deepEqual(search('hole xqzw', all('en')), []);
});

test('nothing typed: everything in its order; what was used last wins where two fit alike', () => {
  assert.deepEqual(search('  ', all('de')).map(x => x.command.id), all('de').map(c => c.id));
  const two = [{ id: 'a:one', name: 'Plate top' }, { id: 'a:two', name: 'Plate bottom' }];
  assert.equal(search('plate', two)[0].command.id, 'a:one');
  assert.equal(search('plate', two, ['a:two'])[0].command.id, 'a:two');
  // but a word that is typed whole is not pushed aside by habit
  assert.equal(first('hole', 'en', ['make:cut', 'feature:thread', 'feature:deleteface']), 'feature:hole');
});

test('the letters that were met are marked in the name as it is written', () => {
  const [x] = search('große', [{ id: 'a:b', name: 'Die große Platte' }]);
  assert.deepEqual(x.marks.map(([a, b]) => x.command.name.slice(a, b)), ['große']);
  const [y] = search('flache ob', [{ id: 'a:c', name: 'Obere Fläche' }]);
  assert.deepEqual(y.marks.map(([a, b]) => y.command.name.slice(a, b)), ['Ob', 'Fläche']);
  // found by another word: nothing of the name is marked
  assert.deepEqual(search('drill', [{ id: 'feature:hole', name: 'Bohrung' }])[0].marks, []);
});

test('a tool without words of its own is found by its id and the group it stands in', () => {
  const list = [{ id: 'feature:sheetMetal', name: 'Blech', group: 'Körper' }];
  assert.equal(search('sheet', list).length, 1);
  assert.equal(search('metal', list).length, 1);
  assert.equal(search('körper', list).length, 1);
});

test('folding and fitting', () => {
  assert.equal(fold('Größe ÄÖÜ é').text, 'grosse aou e');
  assert.equal(fold(undefined).text, '');
  assert.ok(fits('hole', 'hole').score > fits('hole', 'hole callout').score);
  assert.ok(fits('hole', 'hole callout').score > fits('hole', 'tapped hole').score);
  assert.ok(fits('hole', 'tapped hole').score > fits('ole', 'tapped hole').score);
  assert.equal(fits('hxxe', 'hole'), null);
});

test('the list of the last used ones: each once, the newest first, not endless', () => {
  assert.deepEqual(remember(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
  assert.deepEqual(remember(null, 'x'), ['x']);
  assert.deepEqual(remember([1, {}, 'a'], 'x'), ['x', 'a']);
  assert.equal(remember(Array.from({ length: 40 }, (_, i) => 'n' + i), 'x').length, 12);
});

test('every tool of the page has other words, and the words belong to something', () => {
  const missing = [...features('en').map(f => f.id), ...Object.keys(TOOLS).map(k => 'sketchTool:' + k), ...Object.keys(CONSTRAINT_KEYS).map(k => 'sketchConstraint:' + k)].filter(id => !WORDS[id]);
  assert.deepEqual(missing, []);
  for (const [id, words] of Object.entries(WORDS)) assert.ok(/^[a-zA-Z]+:[\w-]+$/.test(id) && words.split(',').every(w => w.trim()), id);
  // the English name in the table is the one the page shows in English
  for (const f of features('en')) assert.equal(WORDS[f.id].split(',')[0].toLowerCase(), f.name.toLowerCase(), f.id);
});
