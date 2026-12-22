// The questions of the editor to its server (js/cad/net.js), against a server and a page made of stubs: node --test tests/js/net.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNet } from '../../src/MatShape/wwwroot/js/cad/net.js';

/** A server that knows who is signed in and which form token belongs to that. A page is its text here: "user token". */
class Server {
  constructor(options = {}) {
    Object.assign(this, { user: '7', token: 't1', model: true, link: false, seen: [] }, options);
    const field = { value: 't1' };
    globalThis.location = { pathname: '/Models/Studio/5', search: '' };
    globalThis.document = { documentElement: { dataset: { user: this.link ? '' : '7' } }, visibilityState: 'visible', querySelector: () => field };
    globalThis.DOMParser = class { parseFromString(text) { const [user, token] = text.split(' '); return { documentElement: { dataset: { user } }, querySelector: () => (token ? { value: token } : null) }; } };
    globalThis.fetch = async (url, { method = 'GET', headers = {} } = {}) => this.answer(method, url, headers.RequestVerificationToken);
    this.net = createNet({ modelId: 5, query: this.link ? 'secret' : '' });
  }
  answer(method, url, token) {
    this.seen.push(`${method} ${url}`);
    const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }), may = this.model && (this.user === '7' || (this.link && url.includes('t=secret')));
    // the page: somebody who is not signed in gets the one to sign in
    if (url.startsWith('/Models/')) return !this.user ? new Response(' ') : this.model ? new Response(`${this.user} ${this.token}`) : json(404);
    if (method === 'GET') return may ? json(200, { revision: 3, canEdit: true, studios: [] }) : json(404);
    if (!this.user) return json(401);
    return token !== this.token ? json(400) : may ? json(200, { revision: 4 }) : json(404);
  }
}
const status = async promise => { try { await promise; return 200; } catch (error) { return error.status; } };

test('a 404 of somebody whose session has ended is "signed out", not "gone"', async () => {
  const s = new Server();
  assert.equal((await s.net.revision(1)).revision, 3);
  s.user = '';
  assert.deepEqual([await status(s.net.revision(1)), await status(s.net.load()), await status(s.net.save(1, 3, {}))], [401, 401, 401]);
});

test('a 404 of somebody who is signed in stays one: the model was deleted or is no longer shared', async () => {
  const s = new Server({ model: false });
  assert.deepEqual([await status(s.net.revision(1)), await status(s.net.load()), await status(s.net.save(1, 3, {}))], [404, 404, 404]);
});

test('through a link nobody has to be signed in: the 404 is passed on without another question', async () => {
  const s = new Server({ link: true, user: '' });
  assert.equal((await s.net.load()).canEdit, false);
  s.link = false;
  assert.equal(await status(s.net.revision(1)), 404);
  assert.deepEqual(s.seen, ['GET /live/models/5?t=secret', 'GET /live/studios/1/revision?t=secret']);
});

test('a form token that ran out is fetched again, once, and the save goes through', async () => {
  const s = new Server();
  s.token = 't2';
  assert.equal((await s.net.save(1, 3, {})).revision, 4);
  assert.deepEqual(s.seen, ['PUT /live/studios/1', 'GET /Models/Studio/5', 'PUT /live/studios/1']);
  assert.equal((await s.net.save(1, 4, {})).revision, 4);
  assert.equal(s.seen.length, 4);
});

test('somebody else signed in on this computer: the changes of the person before are not sent in their name', async () => {
  const s = new Server({ user: '8', token: 't8' });
  assert.equal(await status(s.net.save(1, 3, {})), 401);
  assert.deepEqual(s.seen, ['PUT /live/studios/1', 'GET /Models/Studio/5']);
});
