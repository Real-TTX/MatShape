/* The service worker (wwwroot/sw.js) without a browser: a page only ever gets the files of its own build, works without a network, and nothing that is needed is thrown away. */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const SOURCE = fs.readFileSync(new URL('../../src/MatShape/wwwroot/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://shape.test';
const sha = text => createHash('sha256').update(text).digest('base64url');
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(done => setImmediate(done)); };

/** The part of the Cache API the worker uses. */
class Caches {
  constructor() { this.all = new Map(); this.full = false; }
  static url(request) { return new URL(typeof request === 'string' ? request : request.url, ORIGIN).href; }
  async open(name) {
    if (!this.all.has(name)) this.all.set(name, new Map());
    const map = this.all.get(name);
    return {
      put: async (request, response) => { if (this.full) throw new DOMException('Quota exceeded', 'QuotaExceededError'); const url = Caches.url(request), body = await response.text(); map.delete(url); map.set(url, { body, status: response.status, headers: [...response.headers] }); },
      match: async request => Caches.answer(map.get(Caches.url(request))),
      keys: async () => [...map.keys()].map(url => new Request(url)),
      delete: async request => map.delete(Caches.url(request)),
      addAll: async list => { for (const request of list) map.set(Caches.url(request), { body: 'shell', status: 200, headers: [] }); },
    };
  }
  static answer(kept) { return kept && new Response(kept.body, { status: kept.status, headers: kept.headers }); }
  async match(request) { for (const map of this.all.values()) if (map.has(Caches.url(request))) return Caches.answer(map.get(Caches.url(request))); }
  async keys() { return [...this.all.keys()]; }
  async delete(name) { return this.all.delete(name); }
}

/** A server with its files, the worker, and the pages that are open. */
class World {
  constructor() {
    this.caches = new Caches();
    this.files = { '/js/cad/app.js': 'app 1', '/js/cad/util.js': 'util 1', '/lib/kernel.wasm': 'kernel 1', '/lib/occt/old.wasm': 'iges' };
    this.models = { 7: { revision: 1 } };
    this.online = true;
    this.broken = 0;                 // the status every question is answered with
    this.asked = [];
    this.clients = new Map();        // id -> messages
    this.addresses = new Map();      // id -> where the page is, when it is not the editor of model 7
    this.start();
  }

  /** A new worker, as after the browser stopped the old one: only what is in the caches is left. */
  start() {
    this.on = {};
    const world = this;
    vm.runInNewContext(SOURCE, {
      self: {
        location: new URL(ORIGIN + '/sw.js'), addEventListener: (type, fn) => { world.on[type] = fn; }, skipWaiting: async () => {},
        clients: { claim: async () => {}, get: async id => world.clients.has(id) ? { id, type: 'window', url: ORIGIN + (world.addresses.get(id) || '/Models/Studio/7') } : undefined, matchAll: async () => [...world.clients].map(([id, messages]) => ({ id, postMessage: m => messages.push(m) })) },
      },
      caches: this.caches, fetch: request => this.fetch(request), crypto: globalThis.crypto, console: { warn() {} },
      Response, Request: class extends Request { constructor(url, init) { super(new URL(url, ORIGIN), { ...init, cache: 'default' }); } }, Headers, URL, TextEncoder, btoa, Date, setTimeout,
    });
  }

  page() {
    const list = Object.fromEntries(Object.entries(this.files).map(([path, text]) => [path, sha(text)]));
    return `<html><script type="application/json" id="ms-build">${JSON.stringify(list)}</script><script type="module" src="/js/cad/app.js?v=${sha(this.files['/js/cad/app.js'])}"></script></html>`;
  }

  async fetch(request) {
    const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN), path = url.pathname;
    this.asked.push(path);
    if (!this.online) throw new TypeError('Failed to fetch');
    if (this.broken) return new Response('proxy', { status: this.broken });
    if (path.startsWith('/Models/Studio/')) return new Response(this.page(), { headers: { 'content-type': 'text/html' } });
    if (path.startsWith('/live/models/')) return Response.json(this.models[path.split('/').pop()]);
    return path in this.files ? new Response(this.files[path], { headers: { 'content-encoding': 'br', 'x-policy': 'strict' } }) : new Response('', { status: 404 });
  }

  /** A question of a page or a worker; { client, destination, starts (the id of the page or worker that comes out of it) }. */
  async ask(path, { client = '', starts = '', destination = '', mode = 'cors' } = {}) {
    let answer = null;
    const waits = [];
    this.on.fetch({ request: { method: 'GET', url: ORIGIN + path, mode, destination }, clientId: client, resultingClientId: starts, respondWith: p => { answer = p; }, waitUntil: p => waits.push(p) });
    if (!answer) return null;
    const response = await answer;
    return { status: response.status, type: response.type, headers: response.headers, text: await response.clone().text(), done: Promise.all(waits) };
  }

  /** Opens the editor of a model in a page with this id. */
  async open(id, model = 7) {
    this.clients.set(id, []);
    const page = await this.ask('/Models/Studio/' + model, { starts: id, mode: 'navigate', destination: 'document' });
    await page.done;
    await settle();
    return page;
  }

  /** What saving.js says as soon as the editor stands. */
  async stands(id, html) {
    let done = null;
    const list = /ms-build">([^<]*)</.exec(html)[1];
    this.on.message({ data: { type: 'ms-editor', page: '/Models/Studio/7', list, data: '/live/models/7' }, source: { id }, waitUntil: p => { done = p; } });
    await done;
  }

  kept(name) { return [...(this.caches.all.get(name)?.keys() || [])].map(url => url.replace(ORIGIN, '')); }
}

test('everything the page needs is kept, and the next page asks the server for none of it', async () => {
  const w = new World();
  await w.open('a');
  assert.deepEqual(w.kept('ms-files').map(k => k.split('?')[0]).sort(), ['/js/cad/app.js', '/js/cad/util.js', '/lib/kernel.wasm'], 'the import of old files is loaded only when it is asked for');
  w.asked = [];
  await w.open('b');
  const file = await w.ask('/js/cad/util.js', { client: 'b' });
  assert.equal(file.text, 'util 1');
  assert.equal(file.headers.get('x-policy'), 'strict', 'the headers of the server stay (the worker of the kernel has a policy of its own)');
  assert.equal(file.headers.get('content-encoding'), null);
  assert.deepEqual(w.asked, ['/Models/Studio/7']);
});

test('without a network the page, its files and its data come from the device', async () => {
  const w = new World();
  await w.open('a');
  await w.ask('/live/models/7', { client: 'a' });
  w.online = false;
  w.start();
  assert.match((await w.open('b')).text, /ms-build/);
  assert.equal((await w.ask('/lib/kernel.wasm?v=5.28.0', { client: 'b' })).text, 'kernel 1');
  const data = await w.ask('/live/models/7', { client: 'b' });
  assert.equal(data.headers.get('x-ms-copy'), '1');
  assert.deepEqual(JSON.parse(data.text), { revision: 1 });
});

test('another page without a network: the offline page', async () => {
  const w = new World();
  let done = null;
  w.on.install({ waitUntil: p => { done = p; } });
  await done;
  w.online = false;
  assert.equal((await w.ask('/Models', { mode: 'navigate' })).text, 'shell');
  assert.equal((await w.open('a')).text, 'shell', 'also an editor page that was never opened');
});

test('a server that is being restarted does not replace the good copies', async () => {
  const w = new World();
  await w.open('a');
  await w.ask('/live/models/7', { client: 'a' });
  w.broken = 502;
  assert.match((await w.open('b')).text, /ms-build/);
  assert.equal((await w.ask('/live/models/7', { client: 'b' })).headers.get('x-ms-copy'), '1');
  w.broken = 0;
  assert.equal((await w.ask('/live/models/7', { client: 'b' })).headers.get('x-ms-copy'), null);
});

test('a page never gets a file of another build: it gets none and is told', async () => {
  const w = new World();
  // the server is updated after the page came and before its modules were loaded
  const slow = w.fetch.bind(w);
  w.fetch = async request => {
    const answer = await slow(request);
    if (new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname.startsWith('/Models/')) w.files = { ...w.files, '/js/cad/util.js': 'util 2' };
    return answer;
  };
  await w.open('a');
  assert.equal((await w.ask('/js/cad/app.js?v=' + sha('app 1'), { client: 'a' })).text, 'app 1');
  const util = await w.ask('/js/cad/util.js', { client: 'a' });
  assert.equal(util.type, 'error');
  assert.deepEqual(w.clients.get('a'), ['ms-outdated']);
  // loaded again it has the new build as a whole
  await w.open('b');
  assert.equal((await w.ask('/js/cad/util.js', { client: 'b' })).text, 'util 2');
  assert.deepEqual(w.clients.get('b'), []);
});

test('an open page of the old build and its worker keep their files while a new page has the new ones', async () => {
  const w = new World();
  await w.open('old');
  w.files = { ...w.files, '/js/cad/util.js': 'util 2', '/lib/kernel.wasm': 'kernel 2' };
  await w.open('new');
  assert.equal((await w.ask('/js/cad/util.js', { client: 'old' })).text, 'util 1');
  assert.equal((await w.ask('/js/cad/util.js', { client: 'new' })).text, 'util 2');
  // the worker of the kernel, started by the old page: also after the browser stopped the service worker in between
  await w.ask('/js/cad/app.js', { client: 'old', destination: 'worker', starts: 'worker of old' });
  w.start();
  assert.equal((await w.ask('/lib/kernel.wasm', { client: 'worker of old' })).text, 'kernel 1');
});

test('files no kept or open page needs any more go, all others stay', async () => {
  const w = new World(), now = Date.now;
  try {
    await w.open('old');
    w.clients.delete('old');
    w.files = { ...w.files, '/js/cad/util.js': 'util 2' };
    // the page was closed more than an hour ago, and the copy of the page is the new one now
    Date.now = () => now() + 2 * 3600e3;
    await w.open('new');
    const kept = w.kept('ms-files');
    assert.ok(!kept.includes('/js/cad/util.js?sha=' + sha('util 1')));
    assert.ok(kept.includes('/js/cad/util.js?sha=' + sha('util 2')) && kept.includes('/lib/kernel.wasm?sha=' + sha('kernel 1')));
    assert.equal(w.kept('ms-state').filter(k => k.startsWith('/build/')).length, 1);
  } finally { Date.now = now; }
});

test('a page that is just coming in, and is not among the open ones yet, keeps its files', async () => {
  const w = new World();
  await w.open('coming');
  w.clients.delete('coming');
  w.files = { ...w.files, '/js/cad/util.js': 'util 2' };
  await w.open('new');
  assert.equal((await w.ask('/js/cad/util.js', { client: 'coming' })).text, 'util 1');
});

test('a kept page of an older build still opens without a network, with the files of its own build', async () => {
  const w = new World(), now = Date.now;
  try {
    await w.open('a', 7);
    w.clients.delete('a');
    w.files = { ...w.files, '/js/cad/util.js': 'util 2' };
    Date.now = () => now() + 2 * 3600e3;
    await w.open('b', 8);
    w.online = false;
    await w.open('c', 7);
    assert.equal((await w.ask('/js/cad/util.js', { client: 'c' })).text, 'util 1');
    assert.equal((await w.ask('/js/cad/util.js', { client: 'b' })).text, 'util 2');
    // the server goes back to the build before: the files of the newer one go, although they came last
    w.clients.clear();
    w.online = true;
    w.files = { ...w.files, '/js/cad/util.js': 'util 1' };
    Date.now = () => now() + 4 * 3600e3;
    await w.open('d', 8);
    assert.deepEqual(w.kept('ms-files').filter(k => k.startsWith('/js/cad/util.js')), ['/js/cad/util.js?sha=' + sha('util 1')]);
  } finally { Date.now = now; }
});

test('a page that came before the service worker is kept when the editor says so', async () => {
  const w = new World();
  w.clients.set('first', []);
  await w.stands('first', w.page());
  assert.equal(w.kept('ms-files').length, 3);
  assert.deepEqual(w.kept('ms-models'), ['/live/models/7']);
  w.online = false;
  assert.match((await w.open('b')).text, /ms-build/);
  assert.equal((await w.ask('/js/cad/util.js', { client: 'first' })).text, 'util 1');
  // it stays with its build when a page of a newer one is opened
  w.online = true;
  w.files = { ...w.files, '/js/cad/util.js': 'util 2' };
  await w.open('c');
  assert.equal((await w.ask('/js/cad/util.js', { client: 'first' })).text, 'util 1');
});

test('a page that came before the service worker, and the server was updated since: it is not taken for one of the new build', async () => {
  const w = new World(), before = w.page();
  w.clients.set('first', []);
  w.files = { ...w.files, '/js/cad/util.js': 'util 2' };
  await w.stands('first', before);
  assert.ok(!w.kept('ms-state').includes('/client/first'));
  w.online = false;
  await w.open('b');
  assert.equal((await w.ask('/js/cad/util.js', { client: 'b' })).text, 'util 2');
});

test('an older version runs again: its editor gets its own files, not those of the build that was here', async () => {
  const w = new World();
  await w.open('a');
  w.files = { ...w.files, '/js/cad/app.js': 'app 0', '/js/cad/util.js': 'util 0' };
  w.clients.set('old', []);
  w.addresses.set('old', '/Documents/Studio/7');
  assert.equal((await w.ask('/js/cad/app.js?v=' + sha('app 0'), { client: 'old' })).text, 'app 0');
  assert.equal((await w.ask('/js/cad/util.js', { client: 'old' })).text, 'util 0');
});

test('signing out clears pages and models, not the files of the app', async () => {
  const w = new World();
  await w.open('a');
  await w.ask('/live/models/7', { client: 'a' });
  let done = null;
  w.on.message({ data: 'ms-clear', waitUntil: p => { done = p; } });
  await done;
  assert.deepEqual([w.kept('ms-pages-2'), w.kept('ms-models')], [[], []]);
  assert.equal(w.kept('ms-files').length, 3);
});

test('a server without the list of files (or an old one): modules come from the network, the last copy without one', async () => {
  const w = new World();
  w.page = () => '<html></html>';
  await w.open('a');
  assert.equal((await w.ask('/js/cad/util.js', { client: 'a' })).text, 'util 1');
  w.files['/js/cad/util.js'] = 'util 2';
  assert.equal((await w.ask('/js/cad/util.js', { client: 'a' })).text, 'util 2');
  w.online = false;
  assert.equal((await w.ask('/js/cad/util.js', { client: 'a' })).text, 'util 2');
});

test('the storage of the device is full: the editor, its files and the model still come from the network', async () => {
  const w = new World();
  w.caches.full = true;
  const page = await w.open('a');
  assert.equal(page.status, 200);
  w.files['/js/folders.js'] = 'folders 1';
  for (const path of ['/js/cad/app.js', '/lib/kernel.wasm', '/js/folders.js', '/live/models/7']) {
    const answer = await w.ask(path, { client: 'a' });
    assert.deepEqual([path, answer.status, answer.text.length > 0], [path, 200, true]);
  }
});

test('changes, the other APIs and the health check are never touched', async () => {
  const w = new World();
  for (const path of ['/live/studios/3/revision', '/api/health', '/health', '/sw.js']) assert.equal(await w.ask(path), null, path);
});
