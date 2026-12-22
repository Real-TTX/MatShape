// Saving without losing anything (js/cad/store.js): the server, the storage of the device and the clock are made here, so every order of events can be played: node --test tests/js/store.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { copy } from '../../src/MatShape/wwwroot/js/cad/content.js';
import { createStore } from '../../src/MatShape/wwwroot/js/cad/store.js';

const F = (id, depth = 10, more = {}) => ({ id, type: 'extrude', name: 'Name ' + id, params: { depth: String(depth) }, ...more });
const C = (...features) => ({ features, parts: {}, rollback: null });
const failure = (status, body, after) => Object.assign(new Error('failure ' + (status || 'no answer')), { status, body, after });
const frozen = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(frozen); } return v; };
const ids = content => content.features.map(f => f.id).join(' ');
const depthOf = (content, id) => content.features.find(f => f.id === id)?.params.depth;

/** Time that only passes when the test says so. */
class Clock {
  constructor() { this.time = 1000; this.waiting = []; }
  now() { return this.time; }
  after(ms, fn) { const handle = { at: this.time + ms, fn }; this.waiting.push(handle); return handle; }
  cancel(handle) { this.waiting = this.waiting.filter(h => h !== handle); }
  async run(ms) {
    const end = this.time + ms;
    for (;;) {
      await settled();
      const next = this.waiting.filter(h => h.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.waiting = this.waiting.filter(h => h !== next);
      this.time = Math.max(this.time, next.at);
      next.fn();
    }
    this.time = end;
    await settled();
  }
}
const settled = async () => { for (let i = 0; i < 5; i++) await new Promise(done => setImmediate(done)); };

/** The server: tabs with revisions as the real one keeps them, answers late, and fails when told to. */
class Server {
  constructor(clock, tabs) { this.clock = clock; this.tabs = new Map(); this.fail = null; this.latency = 50; this.saves = []; this.canEdit = true; this.next = 100; for (const [id, content] of Object.entries(tabs)) this.put(Number(id), content, 'Anna'); }
  put(id, content, by = 'Ben') { const old = this.tabs.get(id); this.tabs.set(id, { id, name: old?.name || 'Tab ' + id, position: old?.position ?? this.tabs.size, revision: (old?.revision || 0) + 1, by, json: JSON.stringify(content) }); }
  /** A change somebody else makes. */
  change(id, fn, by) { const c = this.content(id); fn(c); this.put(id, c, by); }
  content(id) { return JSON.parse(this.tabs.get(id).json); }
  list() { return [...this.tabs.values()].sort((a, b) => a.position - b.position); }
  async wait() { if (this.latency) await new Promise(done => this.clock.after(this.latency, done)); }
  async call(what, work, lostAnswer) {
    const fail = this.fail?.(what);
    if (fail && !fail.after?.work) { await this.wait(); throw fail; }
    await this.wait();
    const answer = work();
    await this.wait();
    if (fail) throw failure();
    return answer;
  }
  net() {
    return {
      load: () => this.call('load', () => ({ canEdit: this.canEdit, studios: [...this.tabs.values()].map(t => ({ id: t.id, name: t.name, position: t.position, revision: t.revision, content: JSON.parse(t.json) })) })),
      revision: id => this.call('revision', () => { const t = this.tabs.get(id); if (!t) throw failure(404); return { revision: t.revision, by: t.by, tabs: this.list().map(x => ({ id: x.id, name: x.name })) }; }),
      save: (id, revision, content) => {
        const json = JSON.stringify(content);
        // one save per tab at a time (of the pages here only one saves in the tests that count)
        this.saving = (this.saving || 0) + 1;
        this.mostSaving = Math.max(this.mostSaving || 0, this.saving);
        return this.call('save', () => {
          const t = this.tabs.get(id);
          if (!t || !this.canEdit) throw failure(404);
          if (t.revision !== revision) throw failure(409, { revision: t.revision, content: JSON.parse(t.json) });
          t.revision++; t.json = json; t.by = 'me';
          this.saves.push({ id, at: this.clock.now() });
          return { revision: t.revision };
        }).finally(() => { this.saving--; });
      },
      create: (name, kind) => this.call('create', () => { const id = this.next++; this.tabs.set(id, { id, name, position: this.tabs.size, revision: 1, by: 'me', json: JSON.stringify(C()) }); return { id, name, position: this.tabs.get(id).position, revision: 1, content: C() }; }),
    };
  }
}

/** The storage of the device; it is still there when a page is closed. */
class Disk {
  constructor() { this.rows = new Map(); this.pages = new Set(); this.full = false; this.writes = 0; }
  of(page) {
    this.pages.add(page);
    const check = () => { if (this.full) throw new Error('QuotaExceededError'); this.writes++; };
    return {
      list: async () => [...this.rows.values()].map(r => ({ ...r })),
      put: async (r, withBase) => { check(); const old = this.rows.get(r.key); this.rows.set(r.key, { ...r, base: withBase ? r.base : old.base }); },
      saved: async (r, withBase) => { check(); const old = this.rows.get(r.key); this.rows.set(r.key, { ...r, base: withBase ? r.base : old.base, content: null }); },
      drop: async key => { this.rows.delete(key); },
      alive: async p => this.pages.has(p),
    };
  }
  waiting() { return [...this.rows.values()].filter(r => r.content); }
}

/** One open page on the model. */
async function page(world, name = 'p1', options = {}) {
  const events = [], store = createStore({ net: world.server.net(), disk: world.disk.of(name), clock: world.clock, page: name, emit: e => events.push(e), ...options });
  const model = options.model || await play(world, world.server.net().load());
  await play(world, store.open(model));
  return {
    store, events,
    /** A change as the editor makes it: on a copy of what is there. */
    edit(id, fn) { const c = copy(frozen(store.content(id))); fn(c); const problem = store.commit(id, c); frozen(store.content(id)); return problem; },
    close() { world.disk.pages.delete(name); world.clock.waiting = world.clock.waiting.filter(h => h.foreign); store.closed = true; },
    seen: type => events.filter(e => e.type === type),
  };
}
/** Lets the time pass until a promise has ended. */
async function play(world, promise) { let over = false; const p = promise.finally(() => { over = true; }); p.catch(() => {}); for (let i = 0; i < 100 && !over; i++) await world.clock.run(50); return p; }
function world(tabs = { 1: C(F('a'), F('b')), 2: C(F('z')) }) { const clock = new Clock(); return { clock, server: new Server(clock, tabs), disk: new Disk() }; }
const add = f => c => { c.features.push(f); }, set = (id, d) => c => { c.features.find(f => f.id === id).params.depth = String(d); }, drop = id => c => { c.features = c.features.filter(f => f.id !== id); };

test('a change is kept on the device at once and sent after a short pause; several are one save', async () => {
  const w = world(), p = await page(w);
  p.edit(1, add(F('c')));
  await settled();
  assert.equal(ids(w.disk.waiting()[0].content), 'a b c');
  assert.equal(p.store.overall().state, 'waiting');
  await w.clock.run(300);
  p.edit(1, set('a', 20));
  await w.clock.run(1000);
  assert.equal(w.server.saves.length, 1);
  assert.deepEqual([ids(w.server.content(1)), depthOf(w.server.content(1), 'a')], ['a b c', '20']);
  assert.equal(p.store.overall().state, 'saved');
  assert.equal(w.disk.waiting().length, 0);
});

test('a change while a save is under way is sent after it', async () => {
  const w = world(), p = await page(w);
  w.server.latency = 400;
  p.edit(1, add(F('c')));
  await w.clock.run(800);
  assert.equal(p.store.overall().state, 'saving');
  p.edit(1, add(F('d')));
  await w.clock.run(5000);
  assert.equal(ids(w.server.content(1)), 'a b c d');
  assert.equal(w.server.saves.length, 2);
  assert.equal(w.server.mostSaving, 1, 'one save per tab at a time');
  assert.equal(p.store.overall().state, 'saved');
});

test('changed and changed back while the save is under way: nothing more is sent', async () => {
  const w = world(), p = await page(w);
  w.server.latency = 400;
  p.edit(1, set('a', 20));
  await w.clock.run(800);
  p.edit(1, set('a', 30));
  p.edit(1, set('a', 20));
  await w.clock.run(5000);
  assert.deepEqual([w.server.saves.length, p.store.overall().state, w.disk.waiting().length], [1, 'saved', 0]);
});

test('a tab change while a save is under way: the newest change of the first tab still arrives, and nothing of it gets into the second', async () => {
  const w = world(), p = await page(w);
  w.server.latency = 400;
  p.edit(1, add(F('c')));
  await w.clock.run(800);
  p.edit(1, add(F('d')));
  // what the editor does when another tab is opened
  p.store.flush([1]);
  p.edit(2, add(F('y')));
  p.store.flush([1]);
  await w.clock.run(5000);
  assert.equal(ids(w.server.content(1)), 'a b c d');
  assert.equal(ids(w.server.content(2)), 'z y');
  assert.ok(w.server.mostSaving <= 2, 'one per tab');
  assert.equal(w.server.saves.length, 3);
});

test('the page is closed with a save under way: the next page sends what is missing', async () => {
  const w = world(), p = await page(w);
  p.edit(1, add(F('c')));
  await settled();
  p.close();
  const q = await page(w, 'p2');
  assert.equal(ids(q.store.content(1)), 'a b c');
  await w.clock.run(2000);
  assert.equal(ids(w.server.content(1)), 'a b c');
  assert.equal(w.disk.waiting().length, 0);
  assert.equal(q.seen('conflict').length, 0);
});

test('closed after the server took the save and before its answer: the next page asks nothing', async () => {
  const w = world(), p = await page(w);
  w.server.latency = 400;
  p.edit(1, add(F('c')));
  await w.clock.run(1200);
  assert.equal(ids(w.server.content(1)), 'a b c');
  assert.equal(w.disk.waiting().length, 1, 'the answer is still on its way');
  p.close();
  const q = await page(w, 'p2');
  await w.clock.run(3000);
  assert.deepEqual([ids(q.store.content(1)), q.store.overall().state, w.disk.waiting().length, w.server.saves.length], ['a b c', 'saved', 0, 1]);
});

test('two people, different features: both changes stay, without a question', async () => {
  const w = world(), p = await page(w);
  p.edit(1, set('a', 20));
  w.server.change(1, c => { set('b', 5)(c); add(F('x'))(c); });
  await w.clock.run(3000);
  const now = w.server.content(1);
  assert.deepEqual([ids(now), depthOf(now, 'a'), depthOf(now, 'b')], ['a b x', '20', '5']);
  assert.deepEqual(p.store.content(1), now);
  assert.deepEqual(p.seen('content').map(e => e.from), ['merge']);
  assert.equal(p.store.overall().state, 'saved');
});

test('two people, the same feature: a question, nothing is overwritten before the answer', async () => {
  for (const answer of ['mine', 'theirs']) {
    const w = world(), p = await page(w);
    p.edit(1, c => { set('a', 20)(c); add(F('c'))(c); });
    w.server.change(1, set('a', 33));
    await w.clock.run(3000);
    assert.equal(p.store.overall().state, 'conflict');
    assert.deepEqual(p.store.conflict(1).conflicts.map(c => c.id), ['a']);
    assert.equal(depthOf(w.server.content(1), 'a'), '33');
    assert.equal(depthOf(p.store.content(1), 'a'), '20', 'the person still sees their work');
    assert.equal(w.disk.waiting().length, 1);
    // work goes on while the question is open
    p.edit(1, add(F('d')));
    await w.clock.run(20000);
    assert.equal(ids(w.server.content(1)), 'a b');
    assert.equal(p.store.resolve(1, { 'feature:a': answer }), true);
    await w.clock.run(2000);
    assert.deepEqual([ids(w.server.content(1)), depthOf(w.server.content(1), 'a')], ['a b c d', answer === 'mine' ? '20' : '33']);
    assert.equal(p.store.overall().state, 'saved');
  }
});

test('the question changes when the server goes on, a page closed with an open question asks again', async () => {
  const w = world(), p = await page(w);
  p.edit(1, set('a', 20));
  w.server.change(1, set('a', 33));
  await w.clock.run(2000);
  w.server.change(1, set('b', 44));
  await play(w, p.store.refresh([1]));
  assert.equal(p.store.overall().state, 'conflict');
  p.store.resolve(1, { 'feature:a': 'mine' });
  await w.clock.run(2000);
  assert.deepEqual([depthOf(w.server.content(1), 'a'), depthOf(w.server.content(1), 'b')], ['20', '44']);
  // and closed
  p.edit(1, set('a', 21));
  w.server.change(1, set('a', 34));
  await w.clock.run(2000);
  p.close();
  const q = await page(w, 'p2');
  assert.deepEqual([q.store.overall().state, depthOf(q.store.content(1), 'a')], ['conflict', '21']);
  assert.equal(q.seen('conflict').length, 1);
});

test('somebody else works on: polling takes their changes over, also of the tabs an assembly shows', async () => {
  const w = world(), p = await page(w);
  p.store.poll(() => [1, 2]);
  w.server.change(2, set('z', 7), 'Clara');
  await w.clock.run(9000);
  assert.equal(depthOf(p.store.content(2), 'z'), '7');
  assert.deepEqual(p.seen('content'), [{ type: 'content', id: 2, from: 'server', by: 'Clara' }]);
  // in the background nothing is asked
  p.store.sleep(true);
  let asked = 0;
  w.server.fail = () => { asked++; return null; };
  await w.clock.run(60000);
  assert.equal(asked, 0);
  w.server.change(1, set('a', 8));
  p.store.sleep(false);
  await w.clock.run(1000);
  assert.equal(depthOf(p.store.content(1), 'a'), '8');
});

test('in the middle of a sketch nothing is exchanged; afterwards both come together', async () => {
  const w = world();
  let sketching = false;
  const p = await page(w, 'p1', { busy: id => sketching && id === 1 });
  sketching = true;
  w.server.change(1, set('b', 5));
  await play(w, p.store.refresh([1]));
  assert.equal(depthOf(p.store.content(1), 'b'), '10');
  assert.equal(p.seen('content').length, 0);
  // the sketch is accepted: committed while the other state still waits at the door
  p.edit(1, add(F('s')));
  await w.clock.run(1000);
  assert.equal(w.server.saves.length, 0);
  sketching = false;
  p.store.settle();
  await w.clock.run(1000);
  assert.deepEqual([ids(w.server.content(1)), depthOf(w.server.content(1), 'b')], ['a b s', '5']);
  // a save that meets a newer state while the person is in the next sketch
  p.edit(1, add(F('t')));
  w.server.change(1, set('b', 6));
  sketching = true;
  await w.clock.run(3000);
  assert.equal(ids(w.server.content(1)), 'a b s');
  assert.equal(depthOf(p.store.content(1), 'b'), '5');
  sketching = false;
  p.store.settle();
  await w.clock.run(1000);
  assert.deepEqual([ids(w.server.content(1)), depthOf(w.server.content(1), 'b')], ['a b s t', '6']);
});

test('failed saves are tried again with growing pauses until the server is back', async () => {
  const w = world(), p = await page(w), tries = [];
  w.server.fail = what => { if (what === 'save') tries.push(w.clock.now()); return what === 'save' ? failure(502) : null; };
  p.edit(1, add(F('c')));
  await w.clock.run(120000);
  assert.deepEqual(tries.slice(1, 7).map((t, i) => Math.round((t - tries[i]) / 1000)), [2, 5, 15, 30, 60]);
  assert.equal(p.store.overall().state, 'retry');
  // working on does not make it try more often
  const before = tries.length;
  for (let i = 0; i < 10; i++) { p.edit(1, set('a', i)); await w.clock.run(1000); }
  assert.ok(tries.length <= before + 1);
  w.server.fail = null;
  await w.clock.run(61000);
  assert.deepEqual([p.store.overall().state, ids(w.server.content(1))], ['saved', 'a b c']);
});

test('429: at least the pause the server asks for', async () => {
  const w = world(), p = await page(w), tries = [];
  w.server.fail = what => { if (what === 'save') tries.push(w.clock.now()); return what === 'save' && tries.length < 2 ? failure(429, null, 12000) : null; };
  p.edit(1, add(F('c')));
  await w.clock.run(30000);
  assert.ok(tries[1] - tries[0] >= 12000);
  assert.equal(p.store.overall().state, 'saved');
});

test('no connection: everything is kept, a change of another tab too, and all of it is sent as soon as the server answers', async () => {
  const w = world(), p = await page(w);
  p.store.poll(() => [2]);
  w.server.fail = () => failure();
  p.edit(1, add(F('c')));
  await w.clock.run(1000);
  p.edit(2, add(F('y')));
  await w.clock.run(60000);
  assert.deepEqual([p.store.overall().state, p.store.overall().waiting, p.store.overall().kept], ['offline', 2, true]);
  w.server.fail = null;
  await play(w, p.store.retry());
  await w.clock.run(1000);
  assert.deepEqual([ids(w.server.content(1)), ids(w.server.content(2)), p.store.overall().state], ['a b c', 'z y', 'saved']);
});

test('no connection: the look for changes of others notices that the server is back, long before the pause ends', async () => {
  const w = world(), p = await page(w);
  p.store.poll(() => [1]);
  p.edit(1, add(F('c')));
  w.server.fail = what => (what === 'save' ? failure() : null);
  await w.clock.run(60000);
  w.server.fail = null;
  await w.clock.run(9000);
  assert.deepEqual([ids(w.server.content(1)), p.store.overall().state], ['a b c', 'saved']);
});

test('offline, reloaded from the copy of the service worker, went on, online again', async () => {
  const w = world(), first = await play(w, w.server.net().load());
  const p = await page(w, 'p1', { model: first });
  p.edit(1, add(F('c')));
  await w.clock.run(2000);
  assert.equal(w.server.tabs.get(1).revision, 2);
  w.server.fail = () => failure();
  p.edit(1, add(F('d')));
  await w.clock.run(3000);
  p.close();
  // the copy of the model is from before the first save
  const stale = () => ({ ...copy(first), stale: true });
  const q = await page(w, 'p2', { model: stale() });
  assert.equal(ids(q.store.content(1)), 'a b c d');
  q.edit(1, add(F('e')));
  await w.clock.run(3000);
  q.close();
  const r = await page(w, 'p3', { model: stale() });
  assert.equal(ids(r.store.content(1)), 'a b c d e');
  w.server.fail = null;
  await play(w, r.store.retry());
  await w.clock.run(1000);
  assert.equal(ids(w.server.content(1)), 'a b c d e');
  assert.equal(r.seen('conflict').length, 0);
  assert.equal(w.disk.waiting().length, 0);
});

test('offline, reloaded without a change that waits: the last saved state, not the older copy of the model', async () => {
  const w = world(), first = await play(w, w.server.net().load());
  const p = await page(w, 'p1', { model: first });
  p.edit(1, add(F('c')));
  await w.clock.run(2000);
  p.close();
  w.server.fail = () => failure();
  const q = await page(w, 'p2', { model: { ...copy(first), stale: true } });
  assert.equal(ids(q.store.content(1)), 'a b c');
  // online the copies of closed pages are cleared away
  w.server.fail = null;
  q.close();
  await page(w, 'p3');
  assert.equal(w.disk.rows.size, 0);
});

test('offline changes meet the work of somebody else: merged when the page opens again', async () => {
  const w = world(), p = await page(w);
  w.server.fail = () => failure();
  p.edit(1, add(F('c')));
  await w.clock.run(1000);
  p.close();
  w.server.fail = null;
  w.server.change(1, c => { set('a', 5)(c); add(F('x'))(c); });
  const q = await page(w, 'p2');
  assert.equal(ids(q.store.content(1)), 'a b x c');
  await w.clock.run(2000);
  assert.deepEqual([ids(w.server.content(1)), depthOf(w.server.content(1), 'a')], ['a b x c', '5']);
});

test('the same model open twice in one browser: neither takes the waiting changes of the other', async () => {
  const w = world(), p = await page(w);
  w.server.fail = () => failure();
  p.edit(1, add(F('c')));
  await w.clock.run(1000);
  w.server.fail = null;
  const q = await page(w, 'p2');
  assert.equal(ids(q.store.content(1)), 'a b');
  q.edit(1, add(F('d')));
  await w.clock.run(90000);
  assert.deepEqual(w.server.content(1).features.map(f => f.id).sort(), ['a', 'b', 'c', 'd']);
  // both closed with something waiting: the next page takes both
  w.server.fail = () => failure();
  p.edit(1, add(F('e')));
  q.edit(1, add(F('f')));
  await w.clock.run(500);
  p.close(); q.close();
  w.server.fail = null;
  const r = await page(w, 'p3');
  await w.clock.run(2000);
  assert.deepEqual([w.server.content(1).features.map(f => f.id).sort().join(''), r.store.overall().state, w.disk.waiting().length], ['abcdef', 'saved', 0]);
});

test('401: nothing is dropped or sent until the person has signed in again', async () => {
  const w = world(), p = await page(w);
  let out = true, asked = 0;
  w.server.fail = () => { asked++; return out ? failure(401) : null; };
  p.edit(1, add(F('c')));
  await w.clock.run(60000);
  assert.deepEqual([p.store.overall().state, asked, w.disk.waiting().length], ['signin', 1, 1]);
  p.edit(1, add(F('d')));
  await play(w, p.store.retry());
  assert.equal(p.store.overall().state, 'signin');
  out = false;
  await play(w, p.store.sleep(false));
  await w.clock.run(1000);
  assert.deepEqual([ids(w.server.content(1)), p.store.overall().state], ['a b c d', 'saved']);
});

test('a change made while the page knows that the person is signed out goes out after the sign-in', async () => {
  const w = world(), p = await page(w);
  w.server.fail = () => failure(401);
  await play(w, p.store.refresh([1]));
  assert.equal(p.store.overall().state, 'signin');
  p.edit(1, add(F('c')));
  p.edit(2, add(F('y')));
  await w.clock.run(20000);
  w.server.fail = null;
  await play(w, p.store.retry());
  await w.clock.run(2000);
  assert.deepEqual([ids(w.server.content(1)), ids(w.server.content(2)), p.store.overall().state], ['a b c', 'z y', 'saved']);
});

test('an attempt with nothing to send does not end the saving: undo without a connection, signed in again, too big and smaller again', async () => {
  const cases = {
    'taken back without a connection': async (w, p) => { w.server.fail = () => failure(); p.edit(1, set('a', 20)); await w.clock.run(1500); p.store.undo(1); await w.clock.run(5000); w.server.fail = null; },
    'signed in again, noticed by the look for changes': async (w, p) => { w.server.fail = () => failure(401); await play(w, p.store.refresh([1])); w.server.fail = null; await play(w, p.store.refresh([1])); },
    'too big, and smaller again': async (w, p) => { p.edit(1, add({ ...F('i'), params: { bodies: 'x'.repeat(6000) } })); await w.clock.run(2000); p.edit(1, drop('i')); },
  };
  for (const [name, work] of Object.entries(cases)) {
    const w = world(), p = await page(w, 'p1', { limit: () => 5000 });
    await work(w, p);
    await w.clock.run(1000);
    p.edit(1, add(F('c')));
    await w.clock.run(3000);
    assert.deepEqual([ids(w.server.content(1)), p.store.overall().state], ['a b c', 'saved'], name);
  }
});

test('404 because the tab is gone: the work stays and becomes a new tab', async () => {
  const w = world(), p = await page(w);
  p.edit(1, add(F('c')));
  w.server.tabs.delete(1);
  await w.clock.run(3000);
  assert.equal(p.store.overall().state, 'gone');
  assert.equal(w.disk.waiting().length, 1);
  p.edit(1, add(F('d')));
  await w.clock.run(3000);
  assert.equal(p.store.overall().state, 'gone');
  const id = await play(w, p.store.fork(1, 'Copy'));
  await w.clock.run(2000);
  assert.deepEqual([ids(w.server.content(id)), p.store.has(1), p.store.overall().state, w.disk.waiting().length], ['a b c d', false, 'saved', 0]);
});

test('the work goes into a new tab while the server is slow: what is drawn meanwhile goes with it, also what is asked for twice makes one tab', async () => {
  const w = world(), p = await page(w);
  p.edit(1, add(F('c')));
  w.server.tabs.delete(1);
  await w.clock.run(3000);
  w.server.latency = 1000;
  const first = p.store.fork(1, 'Copy'), again = p.store.fork(1, 'Copy');
  await w.clock.run(500);
  p.edit(1, add(F('d')));
  const id = await play(w, first);
  assert.equal(await play(w, again), id);
  await w.clock.run(20000);
  assert.deepEqual([ids(w.server.content(id)), p.store.has(1), p.store.tabs().length, w.server.tabs.size, p.store.overall().state], ['a b c d', false, 2, 2, 'saved']);
});

test('the tab is deleted while a sketch is open in it: it stays until the sketch is closed, then the work is asked about or there was none', async () => {
  for (const cancelled of [false, true]) {
    let open = true;
    const w = world(), p = await page(w, 'p1', { busy: id => open && id === 1 });
    w.server.tabs.delete(1);
    await play(w, p.store.refresh([1]));
    assert.deepEqual([p.store.has(1), p.store.overall().state, p.seen('tabs')], [true, 'gone', [{ type: 'tabs', gone: [] }]]);
    open = false;
    if (!cancelled) p.edit(1, add(F('c')));
    p.store.settle();
    assert.equal(p.store.has(1), !cancelled);
    if (cancelled) { assert.deepEqual([p.seen('tabs').at(-1).gone, p.store.overall().state], [[1], 'saved']); continue; }
    const id = await play(w, p.store.fork(1, 'Mine'));
    await w.clock.run(2000);
    assert.equal(ids(w.server.content(id)), 'a b c');
  }
});

test('a tab that is younger than the copy of the model for working offline is there without a network, with what was changed in it', async () => {
  const w = world(), first = await play(w, w.server.net().load()), p = await page(w);
  p.store.add(await play(w, w.server.net().create('New')));
  p.edit(100, add(F('n')));
  await w.clock.run(2000);
  w.server.fail = () => failure();
  p.edit(100, add(F('o')));
  await w.clock.run(1000);
  p.close();
  const q = await page(w, 'p2', { model: { ...structuredClone(first), stale: true } });
  assert.deepEqual([q.store.tabs().map(t => t.name), ids(q.store.content(100)), q.store.orphans().length, q.store.overall().waiting], [['Tab 1', 'Tab 2', 'New'], 'n o', 0, 1]);
  w.server.fail = null;
  await play(w, q.store.retry());
  await w.clock.run(2000);
  assert.deepEqual([ids(w.server.content(100)), q.store.overall().state], ['n o', 'saved']);
});

test('the tab is gone when the page opens: the change waits for an answer', async () => {
  const w = world(), p = await page(w);
  w.server.fail = () => failure();
  p.edit(1, add(F('c')));
  await w.clock.run(1000);
  p.close();
  w.server.fail = null;
  w.server.tabs.delete(1);
  const q = await page(w, 'p2');
  assert.deepEqual(q.store.orphans().map(r => [r.studio, ids(r.content)]), [[1, 'a b c']]);
  const id = await play(w, q.store.fork(q.store.orphans()[0].key, 'Again'));
  await w.clock.run(2000);
  assert.deepEqual([ids(w.server.content(id)), q.store.orphans().length, w.disk.waiting().length], ['a b c', 0, 0]);
});

test('404 because the right to change was taken away: kept, said, not sent', async () => {
  const w = world(), p = await page(w);
  p.edit(1, add(F('c')));
  w.server.canEdit = false;
  await w.clock.run(3000);
  assert.deepEqual([p.store.overall().state, p.seen('access').length, w.disk.waiting().length], ['denied', 1, 1]);
  p.close();
  const q = await page(w, 'p2');
  assert.deepEqual([ids(q.store.content(1)), q.store.orphans().length], ['a b', 1]);
});

test('422 and 413: no loop, the next change tries again, the last saved state can be taken back', async () => {
  for (const [status, state] of [[422, 'invalid'], [413, 'large']]) {
    const w = world(), p = await page(w);
    let tries = 0;
    w.server.fail = what => { if (what === 'save') tries++; return what === 'save' && tries < 2 ? failure(status, { error: 'the id a is used twice' }) : null; };
    p.edit(1, add(F('c')));
    await w.clock.run(90000);
    assert.deepEqual([tries, p.store.overall().state, w.disk.waiting().length], [1, state, 1]);
    if (status === 422) assert.equal(p.store.overall().error, 'the id a is used twice');
    p.store.discard(1);
    assert.deepEqual([ids(p.store.content(1)), p.store.overall().state], ['a b', 'saved']);
    // and the work is one step away
    p.store.undo(1);
    assert.equal(ids(p.store.content(1)), 'a b c');
    await w.clock.run(2000);
    assert.equal(ids(w.server.content(1)), 'a b c');
  }
});

test('too big for the server: not even sent', async () => {
  const w = world(), p = await page(w, 'p1', { limit: () => 5000 });
  p.edit(1, add({ ...F('i'), params: { bodies: 'x'.repeat(6000) } }));
  await w.clock.run(3000);
  assert.deepEqual([p.store.overall().state, w.server.saves.length], ['large', 0]);
  p.edit(1, drop('i'));
  assert.equal(p.store.overall().state, 'saved', 'back to what the server has');
});

test('the storage of the device is full: it is said, and saving goes on', async () => {
  const w = world(), p = await page(w);
  w.disk.full = true;
  w.server.fail = () => failure();
  p.edit(1, add(F('c')));
  await w.clock.run(1000);
  assert.deepEqual([p.store.overall().state, p.store.overall().kept], ['unkept', false]);
  w.server.fail = null;
  await w.clock.run(5000);
  assert.deepEqual([p.store.overall().state, ids(w.server.content(1))], ['saved', 'a b c']);
});

test('the storage of the device is full: nothing is said while the server takes the changes; it is tried again, and nothing old is left in it', async () => {
  const w = world(), p = await page(w), said = [];
  const look = async ms => { for (let i = 0; i < ms / 50; i++) { await w.clock.run(50); said.push(p.store.overall().state); } };
  p.edit(1, add(F('c')));
  await settled();
  w.disk.full = true;
  await look(2000);
  p.edit(1, drop('c'));
  await look(2000);
  assert.deepEqual([said.includes('unkept'), p.store.overall().state, ids(w.server.content(1))], [false, 'saved', 'a b']);
  // no connection: now it matters, until there is room again
  w.server.fail = () => failure();
  p.edit(1, add(F('d')));
  await w.clock.run(1000);
  assert.deepEqual([p.store.overall().state, p.store.overall().kept], ['unkept', false]);
  w.disk.full = false;
  await w.clock.run(3000);
  assert.deepEqual([p.store.overall().state, p.store.overall().kept], ['offline', true]);
});

test('the storage of the device fills up after a change was kept: what was taken back since does not come back with the next visit', async () => {
  const w = world(), p = await page(w);
  p.edit(1, add(F('c')));
  await settled();
  w.disk.full = true;
  await w.clock.run(2000);
  p.edit(1, drop('c'));
  await w.clock.run(2000);
  p.close();
  w.disk.full = false;
  const q = await page(w, 'p2');
  await w.clock.run(3000);
  assert.deepEqual([ids(q.store.content(1)), ids(w.server.content(1))], ['a b', 'a b']);
});

test('the answer of a save gets lost, the person goes on: no question about their own work', async () => {
  const w = world(), p = await page(w);
  let first = true;
  w.server.fail = what => (what === 'save' && first ? ((first = false), { after: { work: true } }) : null);
  p.edit(1, set('a', 20));
  await w.clock.run(1000);
  assert.equal(depthOf(w.server.content(1), 'a'), '20', 'the server has it');
  p.edit(1, set('a', 30));
  await w.clock.run(5000);
  assert.deepEqual([depthOf(w.server.content(1), 'a'), p.seen('conflict').length, p.store.overall().state], ['30', 0, 'saved']);
});

test('the answer of a save gets lost and the person takes the change back: it does not come back as the work of somebody else', async () => {
  const w = world(), p = await page(w);
  let first = true;
  w.server.fail = what => (what === 'save' && first ? ((first = false), { after: { work: true } }) : null);
  p.edit(1, set('a', 20));
  await w.clock.run(1000);
  p.store.undo(1);
  await play(w, p.store.refresh([1]));
  await w.clock.run(3000);
  assert.deepEqual([depthOf(p.store.content(1), 'a'), depthOf(w.server.content(1), 'a'), p.seen('content').length, p.store.overall().state], ['10', '10', 0, 'saved']);
});

test('undo and redo', async () => {
  const w = world(), p = await page(w);
  assert.equal(p.store.canUndo(1), false);
  p.edit(1, set('a', 20));
  p.edit(1, add(F('c')));
  assert.equal(p.store.undo(1).done, true);
  assert.equal(ids(p.store.content(1)), 'a b');
  p.store.undo(1);
  assert.equal(depthOf(p.store.content(1), 'a'), '10');
  assert.equal(p.store.canUndo(1), false);
  p.store.redo(1); p.store.redo(1);
  assert.deepEqual([ids(p.store.content(1)), depthOf(p.store.content(1), 'a'), p.store.canRedo(1)], ['a b c', '20', false]);
  p.store.undo(1);
  p.edit(1, add(F('d')));
  assert.equal(p.store.canRedo(1), false);
  assert.equal(p.edit(1, () => {}), null);
  await w.clock.run(2000);
  assert.equal(ids(w.server.content(1)), 'a b d');
});

test('undo after somebody else worked on takes back only the own step', async () => {
  const w = world(), p = await page(w);
  p.edit(1, set('a', 20));
  p.edit(1, add(F('c')));
  await w.clock.run(2000);
  w.server.change(1, c => { set('b', 5)(c); add(F('x'))(c); });
  await play(w, p.store.refresh([1]));
  assert.equal(p.store.undo(1).done, true);
  assert.deepEqual([ids(p.store.content(1)), depthOf(p.store.content(1), 'b')], ['a b x', '5']);
  p.store.undo(1);
  assert.deepEqual([depthOf(p.store.content(1), 'a'), depthOf(p.store.content(1), 'b')], ['10', '5']);
  p.store.redo(1);
  assert.equal(depthOf(p.store.content(1), 'a'), '20');
  await w.clock.run(2000);
  assert.deepEqual([ids(w.server.content(1)), depthOf(w.server.content(1), 'b')], ['a b x', '5']);
});

test('undo of a step somebody else has changed since asks first', async () => {
  const w = world(), p = await page(w);
  p.edit(1, set('a', 20));
  await w.clock.run(2000);
  w.server.change(1, set('a', 99));
  await play(w, p.store.refresh([1]));
  const r = p.store.undo(1);
  assert.deepEqual([r.done, r.conflicts.map(c => c.id), depthOf(p.store.content(1), 'a'), p.store.canUndo(1)], [false, ['a'], '99', true]);
  assert.equal(p.store.undo(1, () => 'mine').done, true);
  assert.equal(depthOf(p.store.content(1), 'a'), '10');
});

test('the history of each tab stays when the tab is left, and shares what did not change', async () => {
  const w = world({ 1: C(F('big', 1, { params: { bodies: 'x'.repeat(1e6) } }), F('a')), 2: C() }), p = await page(w);
  for (let i = 0; i < 230; i++) p.edit(1, set('a', i));
  p.edit(2, add(F('q')));
  let n = 0;
  while (p.store.undo(1).done) n++;
  assert.equal(n, 200);
  assert.equal(depthOf(p.store.content(1), 'a'), '29');
  p.store.undo(2);
  assert.equal(ids(p.store.content(2)), '');
});

test('big things that only the history holds do not fill the memory', async () => {
  const w = world(), p = await page(w);
  for (let i = 0; i < 12; i++) { p.edit(1, add(F('i' + i, 1, { params: { bodies: String(i).padEnd(10e6, 'x') } }))); p.edit(1, drop('i' + i)); }
  let n = 0;
  while (p.store.undo(1).done) n++;
  assert.ok(n >= 10 && n <= 14, 'about six imports of 10 MB, not twelve: ' + n);
});

test('two features with the same id are never taken', async () => {
  const w = world(), p = await page(w);
  assert.equal(p.edit(1, add(F('a'))), 'ids');
  assert.equal(ids(p.store.content(1)), 'a b');
  await w.clock.run(2000);
  assert.equal(w.server.saves.length, 0);
});

test('revert: the work of the assistant goes, what came after it stays', async () => {
  const w = world(), p = await page(w), before = p.store.content(1);
  p.edit(1, c => { add(F('r1'))(c); set('a', 50)(c); });
  const after = p.store.content(1);
  p.edit(1, add(F('mine')));
  assert.equal(p.store.revert(1, before, after).done, true);
  assert.deepEqual([ids(p.store.content(1)), depthOf(p.store.content(1), 'a')], ['a b mine', '10']);
});

test('tabs that others add, rename and delete', async () => {
  const w = world(), p = await page(w);
  w.server.put(3, C(F('n')));
  w.server.tabs.get(1).name = 'Housing';
  w.server.tabs.delete(2);
  await play(w, p.store.refresh([1, 2]));
  assert.deepEqual(p.store.tabs().map(t => t.id + ' ' + t.name), ['1 Housing', '3 Tab 3']);
  assert.deepEqual(p.seen('tabs'), [{ type: 'tabs', gone: [2] }]);
});

test('tabs nobody has open here: one that is new, renamed, moved or deleted is noticed, and the model is fetched only then', async () => {
  const w = world(), p = await page(w), names = () => p.store.tabs().map(t => t.name).join();
  let loads = 0;
  w.server.fail = what => { if (what === 'load') loads++; return null; };
  p.store.poll(() => [1]);
  await w.clock.run(9000);
  assert.equal(loads, 0);
  w.server.tabs.set(7, { id: 7, name: 'Assembly', position: 2, revision: 1, by: 'Ben', json: JSON.stringify(C()) });
  await w.clock.run(9000);
  assert.deepEqual([names(), loads], ['Tab 1,Tab 2,Assembly', 1]);
  Object.assign(w.server.tabs.get(7), { name: 'Machine', position: -1 });
  await w.clock.run(9000);
  assert.deepEqual([names(), loads], ['Machine,Tab 1,Tab 2', 2]);
  w.server.tabs.delete(2);
  await w.clock.run(30000);
  assert.deepEqual([names(), loads], ['Machine,Tab 1', 3]);
  p.store.poll(() => []);
});

test('discard takes the state of the server', async () => {
  const w = world(), p = await page(w);
  p.edit(1, set('a', 20));
  w.server.change(1, set('a', 33));
  await w.clock.run(2000);
  p.store.discard(1);
  assert.deepEqual([depthOf(p.store.content(1), 'a'), p.store.overall().state], ['33', 'saved']);
  await w.clock.run(2000);
  assert.deepEqual([depthOf(w.server.content(1), 'a'), w.disk.waiting().length], ['33', 0]);
});

test('changes an older version of the editor left, without a base: the same state goes on, another one is a question', async () => {
  for (const moved of [false, true]) {
    const w = world(), old = w.server.content(1);
    if (moved) w.server.change(1, set('b', 5));
    old.features.push(F('c'));
    w.disk.rows.set('old', { key: 'old', page: null, studio: 1, revision: 1, base: null, content: old, at: 0 });
    const p = await page(w);
    assert.equal(ids(p.store.content(1)), 'a b c');
    assert.equal(p.store.overall().state, moved ? 'conflict' : 'waiting');
    if (moved) p.store.resolve(1, Object.fromEntries(p.store.conflict(1).conflicts.map(c => [c.key, c.id === 'c' ? 'mine' : 'theirs'])));
    await w.clock.run(2000);
    assert.deepEqual([ids(w.server.content(1)), depthOf(w.server.content(1), 'b'), w.disk.waiting().length], ['a b c', moved ? '5' : '10', 0]);
  }
});

test('any order of edits, tab changes, failures and work of others: at the end the server has everything of both', async () => {
  let seed = 11;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 60; round++) {
    const w = world({ 1: C(), 2: C() });
    let p = await page(w, 'r0'), pages = 1, mine = [], theirs = [];
    for (let i = 0; i < 25; i++) {
      const what = rnd(10), tab = 1 + rnd(2);
      if (what < 4) { p.edit(tab, add(F('m' + i))); mine.push('m' + i); }
      else if (what < 6) { w.server.change(tab, add(F('t' + i))); theirs.push('t' + i); }
      else if (what === 6) { const code = [502, 0, 429][rnd(3)]; w.server.fail = () => (rnd(3) ? failure(code || undefined) : null); }
      else if (what === 7) w.server.fail = null;
      else if (what === 8) p.store.flush([tab]);
      else { await settled(); p.close(); const fail = w.server.fail; w.server.fail = null; p = await page(w, 'r' + pages++); w.server.fail = fail; }
      await w.clock.run(rnd(3000));
    }
    w.server.fail = null;
    await play(w, p.store.retry());
    await w.clock.run(120000);
    const have = [...w.server.content(1).features, ...w.server.content(2).features].map(f => f.id).sort();
    assert.deepEqual(have, [...mine, ...theirs].sort(), 'round ' + round);
    assert.deepEqual([p.store.overall().state, w.disk.waiting().length], ['saved', 0], 'round ' + round);
  }
});
