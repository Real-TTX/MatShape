/* The editor of an assembly without a page: what a change leaves behind, named positions. The solver and the model behind it are real, the view is not there.
   Run: node --test tests/js/asmeditor.test.mjs */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manifold, occ, sketch, feature, rect, circle } from '../geometry/setup.mjs';

// the words of the page: none are needed here
globalThis.document ||= { getElementById: () => null };

const CAD = '../../src/MatShape/wwwroot/js/cad/';
const { KernelServer } = await import(CAD + 'kernel/server.js');
const { KernelClient } = await import(CAD + 'kernel/client.js');
const { AssemblyEditor } = await import(CAD + 'assembly.js');
const { AssemblyModel, upgraded } = await import(CAD + 'assembly-model.js');
const { I4, move } = await import(CAD + 'assembly-math.js');

const near = (a, b, tol = 1e-2) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${JSON.stringify(a)} is not ${JSON.stringify(b)}`));
const client = new KernelClient();
client.server = new KernelServer(manifold, occ);
client.exact = true;

const block = { format: 2, features: [sketch('s', 'top', [rect('r', [0, 0], [40, 10])]), feature('e', 'extrude', { sketch: 's', depth: '5' })], parts: { e: { name: 'Block' } } };
const inst = (id, studio, part, transform = I4(), more = {}) => ({ id, studio, part, name: id, transform, ...more });

/** An editor over tabs { id: content }, open at an assembly; content is what the tab has. */
async function editor(tabs, assembly) {
  const studios = Object.entries(tabs).map(([id, content]) => ({ id: Number(id), name: 'Tab ' + id, content })), nothing = () => {}, content = structuredClone(assembly);
  const host = { kernel: () => client, studios: () => studios, units: () => 'mm', unit: () => 1, partName: p => p.name || `Part ${p.number}`, canEdit: () => true, status: nothing, tab: () => 99, change: fn => fn(content), viewport: { setParts: nothing, setMatrices: nothing, setSelection: nothing, fit: nothing } };
  const ed = Object.assign(Object.create(AssemblyEditor.prototype), { host, model: new AssemblyModel(host), marks: { show: nothing, clear: nothing }, panel: { render: nothing, follow: nothing, show: nothing }, ui: {}, range: {}, selection: new Set(), hidden: new Set(), chosen: null, step: null, found: null, explode: 0, tool: null, grab: null, turn: 0, items: [], tab: null, saved: null, layout: null });
  ed.reset = () => {};
  ed.open(content);
  await ed.busy;
  return { ed, content, studios };
}

test('overlaps belong to the places they were measured at: every movement ends them', async () => {
  const { ed, content } = await editor({ 1: block }, { format: 2, instances: [inst('a', 1, 'e', I4(), { fixed: true }), inst('b', 1, 'e', move(20, 0, 0))], mates: [] });
  const look = async () => { ed.found = await ed.layout.interference(); return ed.found.length; };
  assert.equal(await look(), 1);
  near([ed.found[0].volume], [20 * 10 * 5], 0.1);
  // a drag
  ed.layout.sys.pull('b', [0, 0, 0], [30, 0, 0]);
  ed.settled();
  assert.equal(ed.found, null, 'after a drag');
  assert.equal(await look(), 1);
  await ed.edit(a => { a.instances[1].transform[12] = 80; });
  assert.equal(ed.found, null, 'after a change');
  // undo, or somebody else
  ed.found = [];
  const other = structuredClone(content);
  other.instances[1].transform[12] = 10;
  ed.open(other);
  await ed.busy;
  assert.equal(ed.found, null, 'after a change from outside');
  near(ed.layout.asm.instances[1].transform.slice(12, 13), [10]);
});

test('a named position brings back a flexible sub-assembly too', async () => {
  const inner = upgraded({ format: 2, instances: [inst('p', 1, 'e', I4(), { fixed: true }), inst('q', 1, 'e', move(0, 20, 0))], mates: [] });
  const { ed, content } = await editor({ 1: block, 3: { features: [], assembly: inner } }, { format: 2, instances: [inst('x', 3, null, I4(), { fixed: true, flexible: true })], mates: [], positions: [] });
  const at = () => ed.layout.sys.matrix('x/q').slice(12, 15);
  near(at(), [0, 20, 0]);
  globalThis.window = { MatUi: { prompt: async () => 'Closed' } };
  await ed.addPosition();
  await ed.busy;
  assert.equal(content.positions.length, 1);
  ed.layout.sys.pull('x/q', [0, 0, 0], [0, 70, 0]);
  ed.settled();
  near(at(), [0, 70, 0], 0.05);
  await ed.goTo(content.positions[0].id);
  await new Promise(r => setTimeout(r, 20));
  near(at(), [0, 20, 0]);
  near(content.instances[0].inner.q.slice(12, 15), [0, 20, 0]);
});
