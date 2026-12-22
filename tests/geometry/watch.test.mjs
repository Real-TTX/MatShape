/* A feature in which the kernel hangs for ever (client.js, watch): the page goes on without it, and what it still holds keeps its numbers. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { circle, feature, manifold, near, onTop, plate, sketch } from './setup.mjs';

const { KernelClient } = await import('../../src/MatShape/wwwroot/js/cad/kernel/client.js');
const { KernelServer } = await import('../../src/MatShape/wwwroot/js/cad/kernel/server.js');

/** A worker like worker.js, without a thread: it hangs when a feature with a radius of 13 is computed. */
let started = 0;
class FakeWorker {
  constructor() { started++; this.server = new KernelServer(manifold); this.dead = false; }
  say(data) { if (!this.dead) setTimeout(() => this.dead || this.onmessage({ data: structuredClone(data) })); }
  terminate() { this.dead = true; }
  postMessage({ id, op, args }) {
    if (this.dead || this.hangs) return;
    const { engine } = this.server;
    if (op === 'init') { this.server.resume(args); engine.begin = key => this.say({ step: key }); this.say({ id, value: { exact: false } }); return; }
    // the feature begins, and nothing is heard of it any more
    const bad = args.content?.features.findIndex(f => f.params.radius === '13'), begin = engine.begin, chain = engine.chain;
    let stops = null;
    if (bad >= 0) {
      engine.chain = (...a) => { const keys = chain.apply(engine, a); stops = keys[bad]; return keys; };
      engine.begin = key => { begin(key); if (key === stops) throw HANG; };
    }
    try { this.say({ id, value: this.server.ask(op, args).value }); } catch (e) { if (e === HANG) this.hangs = true; else this.say({ id, error: e.message }); }
    Object.assign(engine, { begin, chain });
  }
}
const HANG = new Error('hang');

const content = radius => ({ format: 2, features: [...plate(), feature('f', 'fillet', { edges: [{ part: 'e', faces: ['e:r.0', 'e:r.1'], at: null }], radius }), sketch('s2', onTop(), [circle('c', [0, 0], 5)]), feature('b', 'extrude', { sketch: 's2', depth: '5', op: 'add' })], parts: {} });

test('a feature that never ends is left out, and the page keeps working', async () => {
  globalThis.Worker = FakeWorker;
  const client = new KernelClient();
  client.patience = 60;
  await client.startWorker();
  const before = await client.regenerate(content('3')), names = client.faceKeys.slice();
  assert.equal(before.status.f.state, 'ok');
  const warn = console.warn; console.warn = () => {};
  const after = await client.regenerate(content('13'), 'mm', 'studio');
  console.warn = warn;
  assert.equal(started, 2);
  assert.deepEqual(after.status.f, { state: 'error', key: 'Feature.TooLong' });
  near(after.parts[0].volume, 16000 + 25 * Math.PI * 5, 0.01);
  // the numbers of faces, results and meshes go on where they were
  assert.deepEqual(client.faceKeys.slice(0, names.length), names);
  assert.ok(after.id > before.id && after.parts[0].meshId > before.parts[0].meshId);
  const face = n => client.faceKeys[n - (1 << 20)];
  assert.ok([...before.parts[0].mesh.faceIds].every(n => /^(e|f|b):/.test(face(n))) && [...after.parts[0].mesh.faceIds].every(n => /^(e|b):/.test(face(n))));
  // another value is tried again, by the same worker
  assert.equal((await client.regenerate(content('4'))).status.f.state, 'ok');
  assert.equal(started, 2);
});

test('somebody who takes the value back does not wait for the feature that hangs', async () => {
  globalThis.Worker = FakeWorker;
  const client = new KernelClient(), warn = console.warn;
  client.patience = 3000;
  await client.startWorker();
  console.warn = () => {};
  const from = performance.now(), hanging = client.regenerate(content('13'), 'mm', 'studio'), next = client.regenerate(content('3'), 'mm', 'studio');
  assert.equal(await hanging, null, 'overtaken');
  assert.equal((await next).status.f.state, 'ok');
  console.warn = warn;
  assert.ok(performance.now() - from < 2000);
  assert.deepEqual(client.stuck, [], 'nobody waited long enough to say that it never ends');
});

test('what the view asks meanwhile gets an answer from the new kernel, no error that nobody catches', async () => {
  globalThis.Worker = FakeWorker;
  const client = new KernelClient(), warn = console.warn;
  client.patience = 60;
  await client.startWorker();
  const shown = await client.regenerate(content('3')), [part] = shown.parts;
  console.warn = () => {};
  const next = client.regenerate(content('13'), 'mm', 'studio');
  await new Promise(r => setTimeout(r));
  const asked = [client.resolve([{ part: 'e', face: 'e:end', at: [0, 0, 10] }], shown), client.mass([part]), client.distance({ part, face: 0 }, { point: [0, 0, 0] }), client.section([part], { o: [0, 0, 5], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] }), client.overlaps(shown)];
  // what somebody waits for is no empty file: it fails
  const file = assert.rejects(client.fine([part], {}));
  assert.deepEqual(await Promise.all(asked), [[null], [], null, [], []]);
  await file;
  assert.deepEqual((await next).status.f, { state: 'error', key: 'Feature.TooLong' });
  console.warn = warn;
});
