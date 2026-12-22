// What a Part Studio says about its parts (js/cad/part-look.js): looks that are taken over, changed for some parts only, numbers that stay: node --test tests/js/part-look.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { changeKind, copy } from '../../src/MatShape/wwwroot/js/cad/content.js';
import { merge } from '../../src/MatShape/wwwroot/js/cad/merge.js';
import { PART_COLORS, colourOf, dress, keepNumbers, lookOf, numbersOf, paint } from '../../src/MatShape/wwwroot/js/cad/part-look.js';

const F = id => ({ id, type: 'extrude', name: id, params: { depth: '10' } });
const C = (parts = {}, features = ['a', 'b', 'c'].map(F), format = 2) => ({ format, features, parts, rollback: null });

test('a part without anything: a colour by its number, no material, no appearance', () => {
  for (const odd of [undefined, null, {}, { a: null }, { a: 7 }, { a: { faces: [1], material: { density: 3 }, opacity: 'x', density: -2, color: 5 } }]) {
    const c = { ...C(), parts: odd };
    assert.deepEqual(lookOf(c, 'a'), { material: null, density: null, appearance: null, faceColors: null });
    assert.equal(colourOf(c, 'a', 3), PART_COLORS[2]);
  }
  assert.equal(colourOf(C(), 'a', PART_COLORS.length + 1), PART_COLORS[0]);
});

test('a material brings its density and its look; what the part says itself counts more', () => {
  const steel = lookOf(C({ a: { material: 'steel' } }), 'a');
  assert.equal(steel.material, 'steel');
  assert.equal(steel.density, 7.85);
  assert.ok(steel.appearance.metalness > 0.5 && steel.appearance.opacity === undefined);
  assert.equal(colourOf(C({ a: { material: 'steel' } }), 'a', 1), '#a9afb6');
  assert.ok(lookOf(C({ a: { material: 'glass' } }), 'a').appearance.opacity < 0.5);
  const own = C({ a: { material: 'steel', density: 7.7, metalness: 0, opacity: 2, color: '#112233' } });
  assert.equal(lookOf(own, 'a').density, 7.7);
  assert.deepEqual([lookOf(own, 'a').appearance.metalness, lookOf(own, 'a').appearance.opacity], [0, 1]);
  assert.equal(colourOf(own, 'a', 1), '#112233');
  // plastics have no colour of their own: the part keeps the one of its number
  assert.equal(colourOf(C({ a: { material: 'pla' } }), 'a', 2), PART_COLORS[1]);
  assert.deepEqual(lookOf(C({ a: { material: { name: 'Zamak 5', density: 6.7 } } }), 'a'), { material: { name: 'Zamak 5', density: 6.7 }, density: 6.7, appearance: null, faceColors: null });
  assert.equal(lookOf(C({ a: { material: 'something of a later version' } }), 'a').material, null);
});

test('a body and a cut off piece take over the look they come from until they have one of their own', () => {
  const c = C({ a: { material: 'steel', color: '#ff0000', name: 'Base', n: 1 }, 'b.2': { opacity: 0.5 } });
  for (const id of ['a', 'a.1', 'a~c', 'a~c.2', 'a.1~c']) { assert.equal(lookOf(c, id).material, 'steel', id); assert.equal(colourOf(c, id, 4), '#ff0000', id); }
  assert.equal(lookOf(c, 'b.2~c').appearance.opacity, 0.5, 'a piece of a body: the look of the body');
  assert.equal(lookOf(c, 'b').appearance, null);
  // a name alone is no look
  assert.equal(colourOf(C({ a: { color: '#ff0000' }, 'a~c': { name: 'Half', n: 7 } }), 'a~c', 7), '#ff0000');
  // the colour a feature gave its body comes before what is taken over, and after the own one
  assert.equal(colourOf(c, 'a.1', 2, '#00ff00'), '#00ff00');
  assert.equal(colourOf(c, 'a', 2, '#00ff00'), '#ff0000');
  // format 1 knew the feature only
  const old = C({ a: { color: '#ff0000' }, 'a.1': { color: '#0000ff' } }, undefined, 1);
  assert.equal(colourOf(old, 'a.1~c', 1), '#ff0000');
  assert.equal(colourOf({ ...old, format: 2 }, 'a.1~c', 1), '#0000ff');
});

test('dress: only the parts that were meant change', () => {
  const all = ['a', 'a~c', 'b'], c = C();
  dress(c, ['a'], { color: '#ff0000' }, all);
  assert.equal(colourOf(c, 'a', 1), '#ff0000');
  assert.equal(colourOf(c, 'a~c', 3), PART_COLORS[2], 'the other half keeps its colour');
  assert.deepEqual(Object.keys(c.parts).sort(), ['a', 'a~c']);
  // cut off later: a new piece still takes over the look of its part
  assert.equal(colourOf(c, 'a~d', 4), '#ff0000');
  // the half that took over something gets it as its own before something is changed
  const d = C({ a: { material: 'steel', opacity: 0.5 } });
  dress(d, ['a~c'], { color: '#00ff00' }, all);
  assert.deepEqual(d.parts['a~c'], { color: '#00ff00', material: 'steel', opacity: 0.5 });
  dress(d, ['a'], { material: 'glass' }, all);
  assert.equal(lookOf(d, 'a~c').material, 'steel');
  // no look any more, though the part it came from has one
  dress(d, ['a~c'], { color: undefined, material: undefined, opacity: undefined }, all);
  assert.deepEqual(d.parts['a~c'], { material: '' });
  assert.deepEqual(lookOf(d, 'a~c'), { material: null, density: null, appearance: null, faceColors: null });
});

test('dress: names and numbers stay, empty entries go', () => {
  const c = C({ a: { name: 'Base', n: 4, color: '#ff0000' } });
  dress(c, ['a', 'b'], { opacity: 0.3 }, ['a', 'b']);
  assert.deepEqual(c.parts, { a: { name: 'Base', n: 4, color: '#ff0000', opacity: 0.3 }, b: { opacity: 0.3 } });
  dress(c, ['a', 'b'], look => ({ opacity: undefined, color: look.color }), ['a', 'b']);
  assert.deepEqual(c.parts, { a: { name: 'Base', n: 4, color: '#ff0000' } });
});

test('paint: colours of faces by their names', () => {
  const c = C({ a: { color: '#ff0000' } }), all = ['a', 'a~c'];
  paint(c, new Map([['a', ['a:end', 'a:start']]]), '#0000ff', all);
  assert.deepEqual(lookOf(c, 'a').faceColors, { 'a:end': '#0000ff', 'a:start': '#0000ff' });
  assert.equal(lookOf(c, 'a~c').faceColors, null, 'the other half does not change');
  assert.equal(colourOf(c, 'a~c', 2), '#ff0000');
  paint(c, new Map([['a', ['a:end']]]), null, all);
  assert.deepEqual(lookOf(c, 'a').faceColors, { 'a:start': '#0000ff' });
  paint(c, new Map([['a', null]]), null, all);
  assert.deepEqual(c.parts.a, { color: '#ff0000' });
});

test('numbers: the place a part was made at, until the content knows better', () => {
  const list = (...x) => x.map(([id, created]) => ({ id, created }));
  assert.deepEqual([...numbersOf(list(['a', 1], ['b', 2], ['c', 4]), C())], [['a', 1], ['b', 2], ['c', 4]]);
  // x was put in above b: b and c keep their numbers, x gets the next free one
  const kept = C({ b: { n: 2 }, c: { n: 4 }, a: { n: 1 } });
  assert.deepEqual(Object.fromEntries(numbersOf(list(['a', 1], ['x', 2], ['b', 3], ['c', 5], ['y', 6]), kept)), { a: 1, b: 2, c: 4, x: 5, y: 6 });
  // the number of a part that is not there now (consumed, rolled back) is not given away
  assert.equal(numbersOf(list(['x', 2]), kept).get('x'), 5);
  // twice the same number, or something that is none
  const odd = numbersOf(list(['a', 1], ['b', 2], ['c', 3]), C({ a: { n: 2 }, b: { n: 2 }, c: { n: -1 } }));
  assert.equal(new Set(odd.values()).size, 3);
  assert.equal(odd.get('a'), 2);
});

test('numbers are kept with a change, taken back with it, and nobody is asked about them', () => {
  const before = C({ gone: { n: 9 }, 'gone~a': { name: 'Named', n: 8 } }), shown = new Map([['a', 1], ['b', 2], ['c~b', 3], ['old', 4]]), after = copy(before);
  after.features.splice(1, 0, F('x'));
  assert.equal(keepNumbers(after, shown), true);
  assert.deepEqual(after.parts, { a: { n: 1 }, b: { n: 2 }, 'c~b': { n: 3 }, 'gone~a': { name: 'Named', n: 8 } });
  assert.equal(changeKind(before, after), 'shape');
  assert.equal(keepNumbers(after, shown), false, 'a second time there is nothing to do');
  // undone: as it was
  assert.deepEqual(merge(after, before, after).content, before);
  // two people: both keep the same numbers, so there is no question
  const theirs = copy(before);
  theirs.features.push(F('y'));
  keepNumbers(theirs, shown);
  const both = merge(before, after, theirs);
  assert.deepEqual(both.conflicts, []);
  assert.deepEqual(both.content.features.map(f => f.id).join(' '), 'a x b c y');
  assert.deepEqual(both.content.parts, after.parts);
  // a part that shows its number nowhere does not need it
  const named = C({ a: { name: 'Base', color: '#ff0000' } });
  keepNumbers(named, new Map([['a', 1]]));
  assert.deepEqual(named.parts, { a: { name: 'Base', color: '#ff0000' } });
});
