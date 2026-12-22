/* MatShape – the questions of the editor to its server (/live/...), as store.js wants them. The form token of the page belongs to the session: when the server refuses it (it ran out, or
   the person has signed in again on another page), a fresh one is fetched once and the question asked again. Somebody else signed in meanwhile: that is said as "signed out", because
   the changes that wait here are not theirs. To somebody who is not signed in the server says 404, as to somebody who may not see the model: a 404 is looked into before it is passed on. */

import { request, setToken } from './util.js';

const KEEPALIVE_MAX = 60000;

export function createNet({ modelId, query = '', version = '' }) {
  const user = document.documentElement.dataset.user || '';
  const link = (query ? '?t=' + encodeURIComponent(query) : ''), more = version ? (link ? '&' : '?') + 'v=' + encodeURIComponent(version) : '';

  /** A fresh form token out of the page itself. */
  async function renew() {
    const response = await fetch(location.pathname + location.search, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw Object.assign(new Error('HTTP ' + response.status), { status: response.status });
    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    const token = page.querySelector('[data-page-token] input[name="__RequestVerificationToken"]')?.value;
    if (!token || (page.documentElement.dataset.user || '') !== user) throw Object.assign(new Error('signed out'), { status: 401 });
    setToken(token);
  }

  async function ask(method, url, body, options) {
    try { return await request(method, url, body, options); } catch (error) {
      if (error.status !== 400 || method === 'GET' || error.body) throw error;
      await renew();
      return request(method, url, body, options);
    }
  }

  async function read(url, options) {
    try { return await request('GET', url, undefined, options); } catch (error) {
      // (through a link nobody has to be signed in)
      if (error.status === 404 && user && !link) await renew();
      throw error;
    }
  }

  const address = `/live/models/${modelId}${link}${more}`;

  return {
    ask,
    /** Where the model is loaded from. */
    address,
    /** The model with all its tabs; stale: the copy the service worker kept, because there is no connection. */
    async load() {
      let stale = false;
      const model = await read(address, { seen: r => { stale = r.headers.has('x-ms-copy'); } });
      // whoever comes through a link looks at the model, also when the person could edit it
      return { ...model, canEdit: model.canEdit && !link, ...(stale ? { stale } : {}) };
    },
    revision: id => read(`/live/studios/${id}/revision${link}`),
    // a small change still gets out when the page is closed at this moment (the browser allows 64 KB for that)
    save: (id, revision, content) => {
      const json = JSON.stringify({ revision, content });
      return ask('PUT', `/live/studios/${id}`, json, { keepalive: document.visibilityState === 'hidden' && json.length < KEEPALIVE_MAX });
    },
    create: (name, kind) => ask('POST', `/live/models/${modelId}/studios`, { name, kind: kind === 'studio' ? null : kind }),
  };
}
