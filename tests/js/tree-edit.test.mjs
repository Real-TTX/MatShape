// Moving, deleting, the rollback bar and the folders of the feature list (tree-edit.js), also together with undo and with two people at once (merge.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tidy } from '../../src/MatShape/wwwroot/js/cad/configure.js';
import { changeKind, copy, normalize, share } from '../../src/MatShape/wwwroot/js/cad/content.js';
import { merge } from '../../src/MatShape/wwwroot/js/cad/merge.js';
import { barPlace, dissolve, dropPlace, foldersOf, makeFolder, membersOf, move, rangeOf, remove, rollTo, settle, stepOf } from '../../src/MatShape/wwwroot/js/cad/tree-edit.js';

/** "a b [K c d] | e": features, a folder with its members, the rollback bar. */
function read(text) {
  const content = { format: 2, features: [], parts: {}, rollback: null }, folders = [];
  let open = null;
  for (const word of text.split(' ').filter(Boolean)) {
    if (word === '|') { content.rollback = content.features.length; continue; }
    if (word === ']') { open = null; continue; }
    if (word.startsWith('[')) { open = word.slice(1); folders.push({ id: open, name: 'Folder ' + open }); continue; }
    content.features.push({ id: word, type: 'extrude', name: word, params: {}, ...(open ? { folder: open } : {}) });
  }
  if (folders.length) content.folders = folders;
  return content;
}
function show(content) {
  const of = foldersOf(content), out = [];
  content.features.forEach((f, i) => {
    if (of[i - 1] && of[i] !== of[i - 1]) out.push(']');
    if (i === content.rollback) out.push('|');
    if (of[i] && of[i] !== of[i - 1]) out.push('[' + of[i]);
    out.push(f.id);
  });
  if (of.at(-1)) out.push(']');
  return out.join(' ');
}
const after = (text, fn) => { const c = read(text); fn(c); assert.deepEqual(normalize(copy(c)), c); return show(c); };

test('reading and showing are the same', () => { for (const x of ['a b c', 'a [K b c ] d', '[K a ] [L b ] | c', 'a [K b | c ] d']) assert.equal(show(read(x)), x); });

test('move: before a feature, to the end, several together', () => {
  assert.equal(after('a b c d', c => move(c, ['d'], { before: 'b' })), 'a d b c');
  assert.equal(after('a b c d', c => move(c, ['a'], {})), 'b c d a');
  assert.equal(after('a b c d', c => move(c, ['d', 'a'], { before: 'c' })), 'b a d c');
  assert.equal(after('a b c d', c => move(c, ['b'], { before: 'b' })), 'a b c d');
  assert.equal(after('a b c d', c => move(c, ['b', 'c'], { before: 'c' })), 'a b c d');
  // somebody deleted the feature it was to go before: to the end
  assert.equal(after('a b c', c => move(c, ['a'], { before: 'gone' })), 'b c a');
  assert.equal(move(read('a b'), ['gone'], {}), false);
});

test('move: the rollback bar stays between the same features', () => {
  assert.equal(after('a b | c d', c => move(c, ['a'], { before: 'd' })), 'b | c a d');
  assert.equal(after('a b | c d', c => move(c, ['d'], { before: 'a' })), 'd a b | c');
  // at the bar the place says on which side
  assert.equal(after('a b | c d', c => move(c, ['a'], { before: 'c' })), 'b a | c d');
  assert.equal(after('a b | c d', c => move(c, ['a'], { before: 'c', below: true })), 'b | a c d');
  // the first one behind the bar is moved
  assert.equal(after('a | b c', c => move(c, ['b'], { before: 'a' })), 'b a | c');
  assert.equal(after('a | b', c => move(c, ['b'], { before: 'a' })), 'b a');
  assert.equal(after('a b | c', c => move(c, ['a'], { below: true })), 'b | c a');
  assert.equal(after('| a b', c => move(c, ['b'], { before: 'a', below: true })), '| b a');
});

test('folders: made of a run, with what stands between; never in the middle of another', () => {
  assert.equal(after('a b c d', c => makeFolder(c, ['b', 'c'], { id: 'K', name: 'x' })), 'a [K b c ] d');
  assert.equal(after('a b c d', c => makeFolder(c, ['d', 'b'], { id: 'K', name: 'x' })), 'a [K b c d ]');
  assert.deepEqual(rangeOf(read('a b c d'), ['a', 'c']), ['a', 'b', 'c']);
  assert.equal(rangeOf(read('[K a b c ]'), ['b']), null);
  assert.equal(makeFolder(read('[K a b c ]'), ['b'], { id: 'L', name: '' }), false);
  assert.equal(after('[K a b c ] d', c => makeFolder(c, ['c', 'd'], { id: 'L', name: 'x' })), '[K a b ] [L c d ]');
  assert.equal(after('a [K b c ] d', c => makeFolder(c, ['a', 'd'], { id: 'L', name: 'x' })), '[L a b c d ]');
});

test('folders: what is stored', () => {
  const c = read('a b c');
  makeFolder(c, ['b'], { id: 'K', name: 'Handle' });
  assert.deepEqual([c.folders, c.features.map(f => f.folder)], [[{ id: 'K', name: 'Handle' }], [undefined, 'K', undefined]]);
  dissolve(c, 'K');
  assert.deepEqual(c, read('a b c'));
});

test('folders: in, out, as a whole', () => {
  assert.equal(after('a [K b c ] d', c => move(c, ['a'], { before: 'c', folder: 'K' })), '[K b a c ] d');
  assert.equal(after('a [K b c ] d', c => move(c, ['b'], { before: 'a' })), 'b a [K c ] d');
  assert.equal(after('a [K b c ] d', c => move(c, ['c'], { before: 'd', folder: null })), 'a [K b ] c d');
  assert.equal(after('a [K b c ] d', c => move(c, ['b', 'c'], { whole: ['K'] })), 'a d [K b c ]');
  assert.equal(after('a [K b ] c', c => move(c, ['b'], {})), 'a c b');
  // a folder with its last feature gone is gone
  const c = read('a [K b ] c');
  remove(c, ['b']);
  assert.deepEqual(c, read('a c'));
});

test('folders: a new feature between two of a folder is in it, one behind the last is not', () => {
  const c = read('a [K b c ] d');
  c.features.splice(2, 0, { id: 'n', type: 'hole', params: {} });
  assert.equal(show(c), 'a [K b n c ] d');
  c.features.splice(4, 0, { id: 'm', type: 'hole', params: {} });
  assert.equal(show(c), 'a [K b n c ] m d');
});

test('folders: odd contents are read without failing', () => {
  const c = read('a b c d e');
  Object.assign(c, { folders: [{ id: 'K' }, null, { name: 'no id' }, { id: 'L', name: 'L' }] });
  ['K', 'L', 'K', 'gone', 7].forEach((x, i) => { c.features[i].folder = x; });
  assert.deepEqual(foldersOf(c), ['K', 'L', null, null, null]);
  settle(c);
  assert.deepEqual(c.features.map(f => f.folder), ['K', 'L', undefined, undefined, undefined]);
  for (const folders of [undefined, null, 'x', {}, 3]) assert.deepEqual(foldersOf({ features: [{ id: 'a', folder: 'K' }], folders }), [null]);
});

test('one step up and down: the bar and the edge of a folder are steps', () => {
  const steps = (text, id, way, opts = {}) => { const c = read(text), seen = []; for (let i = 0; i < 12; i++) { const to = stepOf(c, [].concat(id), way, opts); if (!to) break; move(c, [].concat(id), to); seen.push(show(c)); } return seen; };
  assert.deepEqual(steps('a b c', 'c', -1), ['a c b', 'c a b']);
  assert.deepEqual(steps('a | b c', 'c', -1), ['a | c b', 'a c | b', 'c a | b']);
  assert.deepEqual(steps('a b | c', 'a', 1), ['b a | c', 'b | a c', 'b | c a']);
  assert.deepEqual(steps('a [K b c ] d', 'd', -1), ['a [K b c d ]', 'a [K b d c ]', 'a [K d b c ]', 'a d [K b c ]', 'd a [K b c ]']);
  assert.deepEqual(steps('a [K b c ] d', 'a', 1), ['[K a b c ] d', '[K b a c ] d', '[K b c a ] d', '[K b c ] a d', '[K b c ] d a']);
  // a closed folder is passed as one, and so is every folder by a folder
  assert.deepEqual(steps('a [K b c ] d', 'd', -1, { closed: new Set(['K']) }), ['a d [K b c ]', 'd a [K b c ]']);
  assert.deepEqual(steps('a [K b c ] [L d ] e', ['d'], -1, { whole: ['L'] }), ['a [L d ] [K b c ] e', '[L d ] a [K b c ] e']);
  assert.deepEqual(steps('[K a b ] c', ['a', 'b'], 1, { whole: ['K'] }), ['c [K a b ]']);
});

test('delete: the bar goes with it, and the configurations forget what is gone when it is saved', () => {
  assert.equal(after('a b | c d', c => remove(c, ['a'])), 'b | c d');
  assert.equal(after('a b | c d', c => remove(c, ['c'])), 'a b | d');
  assert.equal(after('a b | c d', c => remove(c, ['c', 'd', 'a'])), 'b');
  assert.equal(after('a [K b | c ] d', c => remove(c, ['b', 'd'])), 'a | [K c ]');
  const c = { ...read('a b'), configurations: [{ id: 'k', name: 'x', values: {}, params: { a: { depth: '1' }, b: { depth: '2' } }, off: ['a'], on: [] }] };
  remove(c, ['a']);
  tidy(c);
  assert.deepEqual([c.configurations[0].params, c.configurations[0].off], [{ b: { depth: '2' } }, []]);
});

test('the bar', () => {
  assert.equal(after('a b c', c => rollTo(c, 'b')), 'a | b c');
  assert.equal(after('a | b c', c => rollTo(c, null)), 'a b c');
  assert.equal(after('a b', c => rollTo(c, 'a')), '| a b');
});

/** The rows as they are seen, 10 high each, and what comes of dropping at a height. */
function rowsOf(content, closed = []) {
  const of = foldersOf(content), rows = [];
  const add = row => rows.push({ ...row, top: rows.length * 10, bottom: rows.length * 10 + 10 });
  const list = content.features, next = i => list[i]?.id ?? null;
  list.forEach((f, i) => {
    const bar = i === content.rollback;
    if (bar) add({ kind: 'bar', folder: of[i] && of[i] === of[i - 1] ? of[i] : null, next: f.id });
    if (of[i] && of[i] !== of[i - 1]) add({ kind: 'folder', id: of[i], folder: null, open: !closed.includes(of[i]), first: f.id, next: next(of.lastIndexOf(of[i]) + 1), barAbove: bar });
    if (!closed.includes(of[i])) add({ kind: 'feature', id: f.id, folder: of[i], next: next(i + 1), barAbove: bar });
  });
  if (content.rollback === null) add({ kind: 'bar', folder: null, next: null });
  return rows;
}
const drop = (text, id, y, closed = [], whole = []) => { const c = read(text), p = dropPlace(rowsOf(c, closed), y, whole.length > 0); move(c, [].concat(id), { ...p, whole }); return show(c); };

test('dropping: the upper half of a row is before it, the lower one behind it', () => {
  assert.equal(drop('a b c', 'c', 2), 'c a b');
  assert.equal(drop('a b c', 'c', 8), 'a c b');
  assert.equal(drop('a b c', 'a', 28), 'b c a');
  assert.equal(drop('a b c', 'a', 500), 'b c a');
  assert.equal(drop('a b c', 'c', -500), 'c a b');
});

test('dropping at the bar: above it or below it', () => {
  //                                           0 a, 10 b, 20 bar, 30 c
  assert.equal(drop('a b | c', 'a', 18), 'b a | c');
  assert.equal(drop('a b | c', 'a', 22), 'b a | c');
  assert.equal(drop('a b | c', 'a', 28), 'b | a c');
  assert.equal(drop('a b | c', 'a', 31), 'b | a c');
});

test('dropping at folders', () => {
  // 0 a, 10 K, 20 b, 30 c, 40 d, 50 bar
  const at = y => drop('a [K b c ] d', 'd', y);
  assert.equal(at(12), 'a d [K b c ]');
  assert.equal(at(18), 'a [K d b c ]');
  assert.equal(at(28), 'a [K b d c ]');
  assert.equal(at(38), 'a [K b c d ]');
  assert.equal(at(41), 'a [K b c ] d');
  // closed: 0 a, 10 K, 20 d, 30 bar
  assert.equal(drop('a [K b c ] d', 'a', 15, ['K']), '[K b c a ] d');
  assert.equal(drop('a [K b c ] d', 'a', 19, ['K']), '[K b c ] a d');
  assert.equal(drop('a [K b c ] d', 'd', 11, ['K']), 'a d [K b c ]');
  // a folder goes beside a folder, never into it: 0 K, 10 a, 20 b, 30 L, 40 c, 50 bar
  for (const [y, text] of [[2, '[L c ] [K a b ]'], [12, '[L c ] [K a b ]'], [28, '[K a b ] [L c ]']]) assert.equal(drop('[K a b ] [L c ]', 'c', y, [], ['L']), text);
  // the bar in front of a folder: 0 a, 10 bar, 20 K, 30 b, 40 c
  assert.equal(drop('a | [K b ] c', 'c', 31), 'a | [K c b ]');
  assert.equal(drop('a | [K b ] c', 'c', 22), 'a | c [K b ]');
});

test('dragging the bar', () => {
  const roll = (text, y, closed) => { const c = read(text); rollTo(c, barPlace(rowsOf(c, closed), y).before); return show(c); };
  assert.equal(roll('a b c', 12), 'a | b c');
  assert.equal(roll('a b c', 18), 'a b | c');
  assert.equal(roll('a b c', 99), 'a b c');
  assert.equal(roll('a b c', 0), '| a b c');
  assert.equal(roll('a [K b c ] d', 18), 'a | [K b c ] d');
  assert.equal(roll('a [K b c ] d', 28), 'a [K b | c ] d');
  assert.equal(roll('a [K b c ] d', 18, ['K']), 'a [K b c ] | d');
});

test('whatever is done, the list keeps its features and the folders stay runs', () => {
  let seed = 7;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let round = 0; round < 400; round++) {
    const c = read('a b [K c d ] e [L f g h ] | i j'), ids = c.features.map(f => f.id);
    for (let k = 0; k < 6; k++) {
      const some = ids.filter(() => rnd(4) === 0), rows = rowsOf(c, rnd(2) ? ['K'] : []), whole = rnd(4) ? [] : foldersOf(c).filter(Boolean).slice(0, 1);
      const what = whole.length ? membersOf(c, whole[0]) : some;
      if (rnd(3)) move(c, what, { ...dropPlace(rows, rnd(rows.length * 10), whole.length > 0), whole });
      else { const to = what.length && stepOf(c, what, rnd(2) ? 1 : -1, { whole }); if (to) move(c, what, to); }
      if (whole.length && c.features.length) assert.deepEqual(membersOf(c, whole[0]).sort(), what.sort());
      assert.deepEqual(c.features.map(f => f.id).sort(), ids);
      assert.ok(c.rollback === null || (c.rollback >= 0 && c.rollback < ids.length));
      // what is written down is what is read
      const of = foldersOf(c);
      assert.deepEqual(c.features.map(f => f.folder ?? null), of);
      assert.deepEqual((c.folders || []).map(f => f.id).sort(), [...new Set(of.filter(Boolean))].sort());
    }
  }
});

test('a folder is no change of the model', () => {
  const c = read('a b c d'), before = share(null, c), next = copy(before);
  makeFolder(next, ['b', 'c'], { id: 'K', name: 'x' });
  assert.equal(changeKind(before, next), 'look');
  const renamed = copy(next);
  renamed.folders[0].name = 'y';
  assert.equal(changeKind(next, renamed), 'look');
  // moved out of it past another one is one
  const out = copy(next);
  move(out, ['b'], { before: 'a' });
  assert.equal(changeKind(next, out), 'shape');
});

test('two people: folders and features of both', () => {
  const base = read('a b c d e'), mine = copy(base), theirs = copy(base);
  makeFolder(mine, ['b', 'c'], { id: 'K', name: 'Handle' });
  theirs.features.splice(2, 0, { id: 'n', type: 'hole', name: 'n', params: {} });
  theirs.features[4].params = { depth: '7' };
  makeFolder(theirs, ['d', 'e'], { id: 'L', name: 'Lid' });
  const { content, conflicts } = merge(base, mine, theirs);
  assert.deepEqual(conflicts, []);
  assert.equal(show(content), 'a [K b n c ] [L d e ]');
  assert.deepEqual(content.folders.map(f => f.name).sort(), ['Handle', 'Lid']);
  assert.deepEqual(content.features.find(f => f.id === 'd').params, { depth: '7' });
});

test('two people: one dissolves a folder the other one renames or fills', () => {
  const base = read('a [K b c ] d'), mine = copy(base), theirs = copy(base);
  dissolve(mine, 'K');
  move(theirs, ['d'], { before: 'b', folder: 'K' });
  // it asks, and either answer gives a list that can be read
  for (const side of ['mine', 'theirs']) {
    const { content } = merge(base, mine, theirs, () => side);
    assert.deepEqual(content.features.map(f => f.id).sort(), ['a', 'b', 'c', 'd']);
    settle(content);
    assert.ok(['a d b c', 'a [K d ] b c', 'a [K d b c ]'].includes(show(content)), show(content));
  }
});

test('undo gives the list back as it was', () => {
  const base = read('a [K b c ] d | e'), step = copy(base);
  move(step, ['e', 'a'], { before: 'c', folder: 'K' });
  makeFolder(step, ['d'], { id: 'L', name: 'x' });
  const { content, conflicts } = merge(step, base, step);
  assert.deepEqual([content, conflicts], [base, []]);
});
