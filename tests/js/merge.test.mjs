// The three-way merge of two people's changes (js/cad/merge.js) and the helpers it stands on (js/cad/content.js): node --test tests/js/merge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { changeKind, copy, equal, normalize, placeAfter, problemOf, share, sizeOf } from '../../src/MatShape/wwwroot/js/cad/content.js';
import { merge, usesOf } from '../../src/MatShape/wwwroot/js/cad/merge.js';

const F = (id, depth = 10, more = {}) => ({ id, type: 'extrude', name: 'Name ' + id, params: { sketch: null, depth: String(depth) }, ...more });
const C = (features, more = {}) => ({ features, parts: {}, rollback: null, ...more });
const ids = r => r.content.features.map(f => f.id).join(' ');
const depth = (r, id) => r.content.features.find(f => f.id === id)?.params.depth;
/** No side may be changed by a merge. */
const frozen = v => { if (v && typeof v === 'object') { Object.values(v).forEach(frozen); Object.freeze(v); } return v; };
const run = (b, m, t, choices) => merge(frozen(b), frozen(m), frozen(t), choices && (key => choices[key]));

test('content: equal does not care about the order of keys and about keys without a value', () => {
  assert.ok(equal({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }));
  assert.ok(equal({ a: 1, b: undefined }, { a: 1 }));
  assert.ok(equal({ a: 1 }, { a: 1, b: undefined }));
  assert.ok(!equal({ a: 1 }, { a: 1, b: null }));
  assert.ok(!equal([1, 2], [1]));
  assert.ok(!equal([], {}));
});

test('content: share keeps what did not change and copies what did', () => {
  const big = 'x'.repeat(1000), prev = C([F('a'), F('b', 5, { params: { bodies: [{ p: big }] } }), F('c')]);
  const work = copy(prev);
  work.features[2].params.depth = '99';
  const next = share(prev, work);
  assert.notEqual(next, prev);
  assert.equal(next.features[0], prev.features[0]);
  assert.equal(next.features[1], prev.features[1]);
  assert.notEqual(next.features[2], work.features[2], 'a version never holds an object that is still worked on');
  assert.equal(share(prev, copy(prev)), prev);
  // a feature that moved or came in front of others is still the same object
  assert.equal(share(prev, C([F('new'), ...copy(prev).features])).features[2], prev.features[1]);
  assert.deepEqual(share(null, { a: undefined, b: NaN }), { b: null });
});

test('content: what a change means for the view', () => {
  const a = C([F('a'), F('b')]);
  assert.equal(changeKind(a, copy(a)), '');
  assert.equal(changeKind(a, C([F('a', 10, { name: 'x' }), F('b')])), 'look');
  assert.equal(changeKind(a, C([F('a', 10, { view: 'hide' }), F('b')])), 'look');
  assert.equal(changeKind(a, { ...copy(a), parts: { a: { color: '#fff' } } }), 'look');
  assert.equal(changeKind(a, C([F('a', 11), F('b')])), 'shape');
  assert.equal(changeKind(a, C([F('b'), F('a')])), 'shape');
  assert.equal(changeKind(a, C([F('a', 10, { suppressed: true }), F('b')])), 'shape');
  assert.equal(changeKind(a, C([F('a', 10, { suppressed: false }), F('b')])), 'look');
  assert.equal(changeKind(a, { ...copy(a), rollback: 1 }), 'shape');
  assert.equal(changeKind(a, { ...copy(a), format: 2 }), 'shape');
  assert.equal(changeKind({ ...a, drawing: { scale: 'auto' } }, { ...a, drawing: { scale: '1:2' } }), 'shape');
  assert.equal(changeKind(a, { ...copy(a), views: [{ name: 'V' }] }), 'look');
});

test('content: places, sizes, problems', () => {
  const list = [F('a'), F('c'), F('d')];
  assert.equal(placeAfter(list, ['a', 'b']), 1);
  assert.equal(placeAfter(list, ['a', 'c']), 2);
  assert.equal(placeAfter(list, []), 0);
  assert.equal(problemOf(C([F('a'), F('a')])), 'ids');
  assert.equal(problemOf(C([F('a')])), null);
  assert.equal(problemOf(C([F('a')]), 20), 'large');
  const c = C([F('a', 10, { name: 'Bügel „oben“' })]);
  assert.ok(Math.abs(sizeOf(c) - Buffer.byteLength(JSON.stringify(c))) < 20);
  assert.equal(normalize({ features: [F('a')], rollback: 7 }).rollback, null);
});

test('only one side changed: its state as it is', () => {
  const b = C([F('a'), F('b')]), x = C([F('a', 20)]);
  assert.equal(merge(b, x, copy(b)).content, x);
  assert.equal(merge(b, copy(b), x).content, x);
  assert.deepEqual(merge(b, x, copy(x)).conflicts, []);
});

test('changes of different features come together', () => {
  const r = run(C([F('a'), F('b'), F('c')]), C([F('a', 20), F('b'), F('c')]), C([F('a'), F('b', 30), F('c')]));
  assert.deepEqual([depth(r, 'a'), depth(r, 'b'), r.conflicts.length], ['20', '30', 0]);
});

test('added features: both stay, theirs first at the same place', () => {
  assert.equal(ids(run(C([F('a')]), C([F('a'), F('x1'), F('x2')]), C([F('a'), F('y1'), F('y2')]))), 'a y1 y2 x1 x2');
  assert.equal(ids(run(C([F('a'), F('b')]), C([F('a'), F('x'), F('b')]), C([F('a'), F('b'), F('y')]))), 'a x b y');
  assert.equal(ids(run(C([]), C([F('x')]), C([F('y')]))), 'y x');
});

test('deleted: gone when the other side left it alone, a question when it changed it', () => {
  const b = C([F('a'), F('b'), F('c')]);
  assert.equal(ids(run(b, C([F('a'), F('c')]), C([F('a', 5), F('b'), F('c')]))), 'a c');
  assert.equal(ids(run(b, C([F('a', 5), F('b'), F('c')]), C([F('b'), F('c')]))), 'a b c', 'open question: mine stays');
  const r = run(b, C([F('a', 5), F('b'), F('c')]), C([F('b'), F('c')]));
  assert.deepEqual(r.conflicts, [{ key: 'feature:a', kind: 'feature', id: 'a', name: 'Name a', type: 'extrude', mine: 'changed', theirs: 'deleted' }]);
  assert.equal(ids(run(b, C([F('a', 5), F('b'), F('c')]), C([F('b'), F('c')]), { 'feature:a': 'theirs' })), 'b c');
  const mineGone = [b, C([F('b'), F('c')]), C([F('a', 5), F('b'), F('c')])];
  assert.deepEqual(run(...mineGone).conflicts.map(c => [c.mine, c.theirs]), [['deleted', 'changed']]);
  assert.equal(ids(run(...mineGone, { 'feature:a': 'mine' })), 'b c');
  assert.equal(ids(run(...mineGone, { 'feature:a': 'theirs' })), 'a b c');
  assert.equal(ids(run(b, C([F('a')]), C([F('c')]))), '');
});

test('deleted by one, newly used by the other: a question, no feature that lost its sketch without a word', () => {
  const s = { id: 's', type: 'sketch', name: 'S', params: { entities: [] } }, use = F('e', 10, { params: { sketch: 's', depth: '4' } });
  const mineUses = [C([s, F('a')]), C([s, F('a'), use]), C([F('a')])];
  assert.deepEqual(run(...mineUses).conflicts.map(c => [c.id, c.mine, c.theirs]), [['s', 'used', 'deleted']]);
  assert.equal(ids(run(...mineUses, { 'feature:s': 'mine' })), 's a e');
  assert.equal(ids(run(...mineUses, { 'feature:s': 'theirs' })), 'a e');
  assert.deepEqual(run(mineUses[0], mineUses[2], mineUses[1]).conflicts.map(c => [c.id, c.mine, c.theirs]), [['s', 'deleted', 'used']]);
  // a face or a part of a feature counts as the feature
  const face = { id: 'r', type: 'fillet', name: 'R', params: { edges: [{ part: 'a.1', faces: ['a:end', 'a:s1'] }] } };
  assert.equal(run(C([F('a'), F('b')]), C([F('a'), F('b'), face]), C([F('b')])).conflicts[0]?.mine, 'used');
  // a feature that used it before both began: whoever deleted it saw the warning
  assert.equal(run(C([s, use]), C([s, use, F('n')]), C([use])).conflicts.length, 0);
});

test('the same feature changed by both: one question per feature, the choice decides', () => {
  const b = C([F('a'), F('b')]), m = C([F('a', 1), F('b', 7)]), t = C([F('a', 2), F('b')]);
  const r = run(b, m, t);
  assert.deepEqual(r.conflicts.map(c => c.key), ['feature:a']);
  assert.equal(depth(r, 'a'), '1');
  assert.equal(depth(run(b, m, t, { 'feature:a': 'theirs' }), 'a'), '2');
  assert.equal(depth(run(b, m, t, { 'feature:a': 'theirs' }), 'b'), '7', 'the other changes stay');
  assert.deepEqual(run(b, m, t, { 'feature:a': 'mine' }).conflicts, []);
  assert.equal(run(b, C([F('a', 3), F('b')]), C([F('a', 3), F('b')])).conflicts.length, 0, 'the same change is no question');
});

test('name, visibility and suppressed count for themselves, the parameters as one', () => {
  const b = C([F('a')]);
  const r = run(b, C([F('a', 10, { name: 'Mine' })]), C([F('a', 44, { view: 'show' })]));
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.content.features[0], F('a', 44, { name: 'Mine', view: 'show' }));
  assert.equal(run(b, C([F('a', 10, { name: 'Mine' })]), C([F('a', 10, { name: 'Theirs' })])).conflicts.length, 1);
  const sketch = p => C([{ id: 's', type: 'sketch', name: 'S', params: p }]);
  assert.equal(run(sketch({ entities: [1], cons: [] }), sketch({ entities: [1, 2], cons: [] }), sketch({ entities: [1], cons: [9] })).conflicts.length, 1, 'lines and constraints belong together');
});

test('moved: mine, theirs, both', () => {
  const l = s => C(s.split('').map(id => F(id)));
  assert.equal(ids(run(l('abcd'), l('dabc'), l('abcd'))), 'd a b c');
  assert.equal(ids(run(l('abcd'), l('bacd'), l('abcdx'))), 'b a c d x');
  assert.equal(ids(run(l('abcde'), l('eabcd'), l('bacde'))), 'e b a c d');
  assert.equal(ids(run(l('abcd'), l('abcd'), l('cabd'))), 'c a b d');
  const both = run(l('abcd'), l('dabc'), l('adbc'));
  assert.deepEqual(both.conflicts.map(c => [c.id, c.mine, c.theirs]), [['d', 'moved', 'moved']]);
  assert.equal(ids(run(l('abcd'), l('dabc'), l('adbc'), { 'feature:d': 'theirs' })), 'a d b c');
  // moved by one, changed by the other
  const r = run(l('abc'), l('cab'), C([F('a'), F('b'), F('c', 77)]));
  assert.deepEqual([ids(r), depth(r, 'c'), r.conflicts.length], ['c a b', '77', 0]);
});

test('every order of mine comes out as it is when nobody else moved anything', () => {
  const base = ['a', 'b', 'c', 'd', 'e'], all = [];
  const permute = (head, rest) => { if (!rest.length) all.push(head); rest.forEach((x, i) => permute([...head, x], rest.filter((_, k) => k !== i))); };
  permute([], base);
  for (const p of all) {
    const r = merge(C(base.map(id => F(id))), C(p.map(id => F(id))), C(base.map(id => F(id, id === 'b' ? 3 : 10))));
    assert.equal(ids(r), p.join(' '));
    assert.equal(r.conflicts.length, 0);
  }
});

test('the rollback bar stays before its feature', () => {
  const l = (s, rollback = null) => C(s.split('').map(id => F(id)), { rollback });
  assert.equal(run(l('abc'), l('abc', 1), l('xabc')).content.rollback, 2);
  assert.equal(run(l('abc'), l('abcx'), l('abc', 2)).content.rollback, 2);
  assert.equal(run(l('abc'), l('abc', 1), l('ac')).content.rollback, 1, 'its feature is gone: before the next one');
  assert.equal(run(l('abc', 1), l('abc'), l('abcx', 1)).content.rollback, null);
  assert.equal(run(l('ab'), l('ab', 1), l('a')).content.rollback, null);
});

test('parts: names and colours value by value', () => {
  const p = parts => C([F('a')], { parts });
  const r = run(p({ a: { name: 'P', color: '#111' } }), p({ a: { name: 'Mine', color: '#111' }, b: { name: 'B' } }), p({ a: { name: 'P', color: '#222' } }));
  assert.deepEqual([r.content.parts, r.conflicts.length], [{ a: { name: 'Mine', color: '#222' }, b: { name: 'B' } }, 0]);
  const c = run(p({}), p({ a: { color: '#111' } }), p({ a: { color: '#222' } }));
  assert.deepEqual(c.conflicts.map(x => [x.key, x.kind]), [['part:a', 'part']]);
  assert.deepEqual(run(p({}), p({ a: { color: '#111' } }), p({ a: { color: '#222' } }), { 'part:a': 'theirs' }).content.parts, { a: { color: '#222' } });
  assert.deepEqual(run(p({ a: { name: 'x' } }), p({}), p({ a: { name: 'x' }, c: { name: 'c' } })).content.parts, { c: { name: 'c' } });
});

test('assembly: instances and mates by id, value by value', () => {
  const asm = (instances, mates) => C([], { assembly: { instances, mates } });
  const i = (id, more) => ({ id, studio: 1, part: 'p', name: id, fixed: false, ...more }), m = (id, more) => ({ id, type: 'revolute', a: { inst: 'i1' }, b: { inst: 'i2' }, angle: 0, offset: 0, ...more });
  const base = asm([i('i1'), i('i2')], [m('m1')]);
  const r = run(base, asm([i('i1'), i('i2'), i('i3')], [m('m1', { angle: 30 })]), asm([i('i1', { fixed: true }), i('i2')], [m('m1', { offset: 5 }), m('m2')]));
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.content.assembly, { instances: [i('i1', { fixed: true }), i('i2'), i('i3')], mates: [m('m1', { angle: 30, offset: 5 }), m('m2')] });
  const c = run(base, asm([i('i1'), i('i2')], [m('m1', { angle: 30 })]), asm([i('i1'), i('i2')], [m('m1', { angle: 60 })]));
  assert.deepEqual(c.conflicts.map(x => [x.key, x.kind, x.type]), [['assembly.mates:m1', 'item', 'revolute']]);
  // an instance I put a mate on was deleted by somebody else
  assert.equal(run(base, asm([i('i1'), i('i2')], [m('m1'), m('m3', { b: { inst: 'i2' } })]), asm([i('i1')], [])).conflicts.find(x => x.id === 'i2')?.mine, 'used');
});

test('drawing: notes by id, settings key by key', () => {
  const d = drawing => C([], { drawing });
  const r = run(d({ sheet: 'A3', scale: 'auto', views: { front: true, top: true }, notes: [], moved: {} }), d({ sheet: 'A2', scale: 'auto', views: { front: true, top: false }, notes: [{ id: 'n1' }], moved: { top: [1, 2] } }),
    d({ sheet: 'A3', scale: '1:2', views: { front: false, top: true }, notes: [{ id: 'n2' }], moved: { front: [3, 4] } }));
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.content.drawing, { sheet: 'A2', scale: '1:2', views: { front: false, top: false }, notes: [{ id: 'n2' }, { id: 'n1' }], moved: { top: [1, 2], front: [3, 4] } });
  assert.deepEqual(run(d({ scale: 'auto' }), d({ scale: '1:1' }), d({ scale: '1:2' })).conflicts.map(x => [x.key, x.kind]), [['setting:drawing.scale', 'setting']]);
});

test('drawing: the further sheets, each for itself while they are the same ones', () => {
  const d = (...sheets) => C([], { drawing: { source: 1, notes: [], sheets } }), b = d({ source: 1, scale: 'auto', notes: [] }, { source: 2, notes: [] });
  const r = run(b, d({ source: 1, scale: '2:1', notes: [{ id: 'n1' }] }, { source: 2, notes: [] }), d({ source: 1, scale: 'auto', notes: [{ id: 'n2' }] }, { source: 2, notes: [{ id: 'n3' }] }));
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.content.drawing.sheets, [{ source: 1, scale: '2:1', notes: [{ id: 'n2' }, { id: 'n1' }] }, { source: 2, notes: [{ id: 'n3' }] }]);
  // one was deleted: which is which is not known any more
  assert.deepEqual(run(b, d({ source: 2, notes: [] }), d({ source: 1, scale: 'auto', notes: [{ id: 'n2' }] }, { source: 2, notes: [] })).conflicts.map(x => x.key), ['setting:drawing.sheets']);
});

test('folders: taken away by one, a feature in it changed by the other is no question; one put into it is', () => {
  const inFolder = (id, depth = 10) => F(id, depth, { folder: 'o' }), b = C([F('a'), inFolder('b')], { folders: [{ id: 'o', name: 'O' }] }), without = C([F('a'), F('b')]);
  const r = run(b, without, C([F('a'), inFolder('b', 33)], { folders: b.folders }));
  assert.deepEqual([r.conflicts, r.content.features[1].params.depth, 'folder' in r.content.features[1]], [[], '33', false]);
  assert.deepEqual(run(b, without, C([F('a'), inFolder('b'), inFolder('c')], { folders: b.folders })).conflicts.map(x => [x.key, x.mine, x.theirs]), [['folders:o', 'deleted', 'used']]);
});

test('configurations: cell by cell of a row; named views: each for itself; what is shown is no question', () => {
  const row = (id, more) => ({ id, name: 'Row ' + id, ...more }), view = (id, zoom) => ({ id, name: 'View ' + id, zoom });
  const b = C([F('a'), F('b')], { configurations: [row('s', { values: { d: '1' }, params: { a: { depth: '5' } }, off: ['b'] }), row('l')], configuration: null, views: [view('v', 1)] });
  const m = { ...b, configurations: [row('s', { values: { d: '2' }, params: { a: { depth: '5' } }, off: ['b'] }), row('l'), row('m')], configuration: 'm', views: [view('v', 1), view('mine', 2)] };
  const t = { ...b, configurations: [row('s', { values: { d: '1', e: '7' }, params: { a: { depth: '6' } } }), row('l', { name: 'Large' })], configuration: 's', views: [view('v', 3)] };
  const r = run(b, m, t);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.content.configurations.map(c => [c.name, c.values, c.params, c.off || []]), [['Row s', { d: '2', e: '7' }, { a: { depth: '6' } }, []], ['Large', undefined, undefined, []], ['Row m', undefined, undefined, []]]);
  assert.deepEqual([r.content.configuration, r.content.views], ['m', [view('v', 3), view('mine', 2)]]);
  // both the same cell: one question for the row, and only this cell is meant
  const same = { ...b, configurations: [row('s', { values: { d: '9', x: '1' }, params: { a: { depth: '5' } }, off: ['b'] }), row('l')] };
  assert.deepEqual(run(b, m, same).conflicts.map(c => [c.key, c.name]), [['configurations:s', 'Row s']]);
  assert.deepEqual(run(b, m, same, { 'configurations:s': 'theirs' }).content.configurations[0].values, { d: '9', x: '1' });
  // the one that is shown was deleted by the other: Default is shown
  assert.equal(run(m, { ...m, name: 'x' }, { ...m, configurations: m.configurations.slice(0, 2), configuration: null }).content.configuration, null);
  // undo of an own cell after somebody else changed another one of the row
  assert.deepEqual(run({ ...b, configurations: m.configurations }, b, { ...b, configurations: [{ ...m.configurations[0], values: { d: '2', e: '7' } }, ...m.configurations.slice(1)] }).content.configurations.map(c => c.values), [{ d: '1', e: '7' }, undefined]);
});

test('without a base every difference is a question', () => {
  const r = run(null, C([F('a', 1), F('b')]), C([F('a', 2), F('b'), F('c')]));
  assert.deepEqual(r.conflicts.map(c => [c.key, c.mine, c.theirs]), [['feature:a', 'added', 'added'], ['feature:c', 'deleted', 'added']]);
  assert.equal(merge(null, C([F('a')]), C([F('a')])).conflicts.length, 0);
});

test('undo of an own step after somebody else went on: only the own step goes back', () => {
  // the step: depth of a from 10 to 20; then somebody else added y and changed b
  const before = C([F('a'), F('b')]), after = C([F('a', 20), F('b')]), now = C([F('a', 20), F('b', 5), F('y')]);
  const r = run(after, before, now);
  assert.deepEqual([ids(r), depth(r, 'a'), depth(r, 'b'), r.conflicts.length], ['a b y', '10', '5', 0]);
  // undo of a deletion puts the feature back where it was
  assert.equal(ids(run(C([F('a'), F('c')]), C([F('a'), F('b'), F('c')]), C([F('a'), F('c'), F('y')]))), 'a b c y');
  // undo of an added sketch somebody else has built on: a question
  assert.equal(run(C([F('s')]), C([]), C([F('s'), F('e', 1, { params: { sketch: 's' } })])).conflicts.length, 1);
});

test('random work of two people: nothing of either is lost, and it does not matter who saves first', () => {
  let seed = 7;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 300; round++) {
    const base = C(Array.from({ length: 8 }, (_, i) => F('f' + i)));
    // each has own features to change, delete and move; both add
    const work = (who, mine) => {
      const c = copy(base);
      for (const id of mine) {
        const at = c.features.findIndex(f => f.id === id), what = rnd(4);
        if (what === 0) c.features[at].params.depth = who + rnd(100);
        else if (what === 1) c.features.splice(at, 1);
        else if (what === 2) c.features[at].name = who;
      }
      for (let k = rnd(3); k > 0; k--) c.features.splice(rnd(c.features.length + 1), 0, F(who + k));
      return c;
    };
    const m = work('m', ['f0', 'f2', 'f4']), t = work('t', ['f1', 'f3', 'f5']);
    const a = run(base, m, t), z = run(base, t, m);
    assert.deepEqual([a.conflicts, z.conflicts], [[], []]);
    assert.deepEqual(new Set(a.content.features.map(f => JSON.stringify(f))), new Set(z.content.features.map(f => JSON.stringify(f))));
    for (const f of a.content.features) {
      const own = m.features.find(x => x.id === f.id), other = t.features.find(x => x.id === f.id);
      assert.ok(equal(f, own) || equal(f, other));
    }
    for (const [side, gone] of [[m, ['f0', 'f2', 'f4']], [t, ['f1', 'f3', 'f5']]]) for (const id of gone) assert.equal(a.content.features.some(f => f.id === id), side.features.some(f => f.id === id));
    for (const c of [m, t]) {
      // the order of each side is kept
      const seq = c.features.map(f => f.id).filter(id => a.content.features.some(f => f.id === id));
      assert.deepEqual(a.content.features.map(f => f.id).filter(id => seq.includes(id)), seq);
    }
  }
});

test('usesOf: the features a feature is built on', () => {
  const all = new Set(['s1', 'e1', 'p1', 'x']);
  assert.deepEqual(usesOf({ id: 'e1', params: { sketch: 's1', scope: ['x.1'], plane: { kind: 'plane', id: 'p1' } } }, all).sort(), ['p1', 's1', 'x']);
});
