/* The forms of the features without a screen: what a new one starts with, and what clicks in the view do with it (dialogs.js, fields.js, feature-forms.js on the small page of
   sketcher-dom.mjs; the parts and sketches come from the real kernel). Run: node --test tests/js/dialogs.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Element, page } from './sketcher-dom.mjs';
import { feature, line, rect, circle, run, sketch } from '../geometry/setup.mjs';

page();
// what the page of the sketcher did not need
Element.prototype.replaceWith ??= function (node) { const { parentElement } = this, i = parentElement.childNodes.indexOf(this); node.remove?.(); node.parentElement = parentElement; parentElement.childNodes[i] = node; this.parentElement = null; };
const js = '../../src/MatShape/wwwroot/js/cad/';
const { buildDialog, startSizes } = await import(js + 'dialogs.js');
const { FEATURES } = await import(js + 'model.js');

/** The form of a new feature after these ones: { p, field(key or legend), take(hit, field), build() }. */
function open(type, before, params = {}) {
  const { result } = run(before, { exact: false }), form = new Element('form'), box = ({ positions: p }) => ({ min: [0, 1, 2].map(i => Math.min(...p.filter((_, k) => k % 3 === i))), max: [0, 1, 2].map(i => Math.max(...p.filter((_, k) => k % 3 === i))) }), f = { id: 'new', type, name: 'New', params: { ...FEATURES[type].params(), ...params } };
  for (const part of result.parts) part.box ??= box(part.mesh);   // as the worker of the kernel sends it
  const ctx = {
    feature: f, isNew: true, turned: false, input: result, before, units: 'mm', unit: 1, format: 2, changed() {}, pick() {}, marked() {}, point() {}, featureName: id => before.find(x => x.id === id)?.name || id, partName: part => part.id,
    rebuild: () => { d.fields = buildDialog(form, ctx); },
  };
  const d = { p: f.params, ctx, form, get first() { return d.fields.first; }, other: hit => ctx.fields.find(x => x !== d.first && x.wants(hit)) };
  ctx.rebuild();
  return d;
}
const curve = (sketch, entity, t = 'line') => ({ kind: 'curve', sketch, entity, t }), whole = sketch => ({ kind: 'sketch', sketch });
const squares = [sketch('a', 'top', [rect('r', [0, 0], [10, 10])]), sketch('b', 'top', [rect('r', [20, 0], [30, 10])]), sketch('c', 'top', [rect('r', [40, 0], [50, 10])])];
const onTop = { kind: 'face', part: 'e', face: 'e:end', at: [5, 5, 10], frame: { o: [0, 0, 10], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] } };

test('a new feature starts with sizes that suit the unit of the model', () => {
  const start = (type, unit) => startSizes(FEATURES[type].params(), unit);
  assert.deepEqual(start('extrude', 1), FEATURES.extrude.params());
  assert.deepEqual([start('extrude', 10).depth, start('extrude', 25.4).depth, start('extrude', 1000).depth], ['1', '0.5', '0.01']);
  assert.deepEqual([start('fillet', 25.4).radius, start('chamfer', 25.4).distance, start('hole', 10).diameter, start('replaceface', 25.4).offset], ['0.1', '0.05', '0.6', '0']);
  // counts and angles have no unit
  assert.deepEqual([start('lpattern', 25.4).count, start('cpattern', 25.4).angle, start('extrude', 25.4).draftAngle], ['3', '360', undefined]);
});

test('the guess of a loft is replaced by the first click, then the clicks add', () => {
  const d = open('loft', squares);
  assert.deepEqual(d.p.sketches, ['b', 'c']);
  assert.equal(d.first.has(whole('c')), false);
  for (const id of ['c', 'a', 'b']) d.first.take(whole(id));
  assert.deepEqual(d.p.sketches, ['c', 'a', 'b']);
  assert.equal(d.first.has(whole('c')), true);
  d.first.take(whole('a'));
  assert.deepEqual(d.p.sketches, ['c', 'b']);
});

test('the guessed path of a sweep is replaced by the first click, also when the profile was changed before', () => {
  const lines = [...squares, sketch('p', 'front', [line('l', [0, 0], [0, 20])]), sketch('q', 'front', [line('l', [5, 0], [5, 20]), line('m', [5, 20], [9, 30])])];
  const d = open('sweep', lines);
  assert.deepEqual([d.p.sketch, d.p.path], ['c', 'q']);
  d.first.take(whole('a'));
  assert.deepEqual([d.p.sketch, d.p.path], ['a', 'q']);
  d.other(curve('p', 'l')).take(curve('p', 'l'));
  assert.deepEqual([d.p.path, d.p.curves], [null, [{ sketch: 'p', entity: 'l' }]]);
  for (const id of ['l', 'm']) d.other(curve('q', id)).take(curve('q', id));
  assert.equal(d.p.curves.length, 3);
});

test('the last region of an extrusion cannot be taken away', () => {
  const d = open('extrude', [sketch('s', 'top', [rect('r', [0, 0], [10, 10]), rect('t', [20, 0], [30, 10])])]);
  const ticks = () => d.form.querySelectorAll('.ms-checklist input').filter(i => i.closest('.ms-checklist').parentElement === d.first.node), on = () => d.first.chosen().loops;
  assert.deepEqual([d.p.profiles, on()], [null, [0, 1]]);
  ticks()[0].dispatchEvent({ type: 'change' });
  assert.deepEqual([d.p.profiles.length, on()], [1, [1]]);
  ticks()[1].dispatchEvent({ type: 'change' });
  assert.deepEqual([d.p.profiles, on()], [null, [0, 1]]);
});

test('a cut goes into the material until the person turns it round', () => {
  const base = [sketch('s', 'top', [rect('r', [0, 0], [10, 10])]), feature('e', 'extrude', { sketch: 's', depth: '10' })], on = plane => [...base, { ...sketch('h', 'top', [circle('c', [5, 5], 2)]), params: { plane, entities: [circle('c', [5, 5], 2)], cons: [] } }];
  assert.equal(open('extrude', on(onTop), { op: 'remove' }).p.flip, true);
  assert.equal(open('extrude', on(onTop), { op: 'add' }).p.flip, false);
  // the part stands in front of this plane already
  assert.equal(open('extrude', on({ kind: 'std', name: 'top' }), { op: 'remove' }).p.flip, false);
  // the direction that was chosen stays, whatever is changed afterwards
  const d = open('extrude', on(onTop), { op: 'remove' });
  Object.assign(d.p, { flip: false });
  d.ctx.turned = true;
  d.ctx.rebuild();
  assert.equal(d.p.flip, false);
});

test('what was chosen before the tool never goes into the parts a feature is kept to', () => {
  const d = open('extrude', [...squares, feature('e', 'extrude', { sketch: 'a' })], { op: 'remove' }), part = { kind: 'part', part: 'e', ref: { part: 'e' } };
  assert.deepEqual(d.ctx.fields.filter(f => f.wants(part)).map(f => !!f.aside), [true]);
});
