/* MatShape – what waits on this device: changes that are not on the server yet, the last saved state of a tab (for working offline) and a sketch or dialog that was open when the page
   was closed. It is IndexedDB, because a model with an imported file is far too big for localStorage; a write that did not work is thrown, never swallowed (store.js says it).
   Every open page has a number and writes under it: two pages with the same model do not overwrite each other, and what a page left behind is taken over only when it is closed.
   Used by the editor and, for the question at the sign-out and the changes that wait, by pwa.js and offline.js (loaded there when it is needed). */

const NAME = 'matshape';
const OLD = 'ms.pending.';

let opening = null;

const answer = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const ended = tx => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error || new Error('the storage did not take it')); });

function database() {
  opening ||= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      // tabs: key -> { user, model, units, studio, page, name, kind, revision, at, waits }; bases and contents: the big texts of the same key, written only when they change
      db.createObjectStore('tabs', { keyPath: 'key' }).createIndex('model', ['user', 'model']);
      db.createObjectStore('bases');
      db.createObjectStore('contents');
      db.createObjectStore('drafts', { keyPath: 'key' }).createIndex('model', ['user', 'model']);
    };
    request.onsuccess = () => {
      const db = request.result;
      // another page with a newer editor wants to change the storage, or the browser closed it: the next question opens it again
      db.onversionchange = () => { db.close(); opening = null; };
      db.onclose = () => { opening = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('the storage is in use by an older page'));
  });
  opening.catch(() => { opening = null; });
  return opening;
}

async function transaction(stores, mode, work) {
  const tx = (await database()).transaction(stores, mode), done = ended(tx);
  done.catch(() => {});
  const result = await work(...[stores].flat().map(s => tx.objectStore(s)));
  await done;
  return result;
}

// ---- which pages are open ------------------------------------------------------------------------------------------------------

const lockName = page => 'ms-page-' + page;

/** A page says that it is open: by a lock the browser takes back when the page is gone. Without locks (http in the local network) the pages ask each other. */
function announce(page) {
  if (navigator.locks) { navigator.locks.request(lockName(page), () => new Promise(() => {})).catch(() => {}); return; }
  if (!('BroadcastChannel' in window)) return;
  const channel = new BroadcastChannel('ms-pages');
  channel.onmessage = e => { if (e.data === 'who') channel.postMessage(page); };
}

let others = null;

async function openPages() {
  if (navigator.locks) return new Set((await navigator.locks.query()).held.map(l => l.name));
  if (!('BroadcastChannel' in window)) return new Set();
  const channel = new BroadcastChannel('ms-pages'), found = new Set();
  channel.onmessage = e => { if (e.data !== 'who') found.add(lockName(e.data)); };
  channel.postMessage('who');
  await new Promise(done => setTimeout(done, 200));
  channel.close();
  return found;
}

// ---- the editor ----------------------------------------------------------------------------------------------------------------

/** The storage for one open model (the interface store.js wants), and the drafts of open sketches and dialogs. */
export function openDisk({ user, model, page }) {
  announce(page);
  const own = key => `${user}|${key}`;

  return {
    /** Everything kept for this model, with what older versions of the editor left in localStorage. */
    async list() {
      others = null;
      const old = [];
      for (const [key, value] of leftovers()) old.push({ key, page: null, model: null, studio: Number(key.slice(OLD.length)), name: '', revision: value.revision, base: null, content: value.content, at: 0 });
      const rows = await transaction(['tabs', 'bases', 'contents'], 'readonly', async (tabs, bases, contents) => {
        const list = await answer(tabs.index('model').getAll([user, model]));
        return Promise.all(list.map(async r => ({ ...r, base: await answer(bases.get(r.key)), content: r.waits ? await answer(contents.get(r.key)) : null })));
      }).catch(error => { if (!old.length) throw error; return []; });
      return [...rows, ...old];
    },
    /** A change that waits. */
    put({ key, base, content, ...info }, withBase) {
      return transaction(['tabs', 'bases', 'contents'], 'readwrite', (tabs, bases, contents) => {
        contents.put(content, own(key));
        if (withBase) { if (base) bases.put(base, own(key)); else bases.delete(own(key)); }
        tabs.put({ ...info, key: own(key), user, model, waits: true });
      });
    },
    /** Nothing waits any more; what the server has is kept for working offline. */
    saved({ key, base, content, ...info }, withBase) {
      return transaction(['tabs', 'bases', 'contents'], 'readwrite', (tabs, bases, contents) => {
        contents.delete(own(key));
        if (withBase) bases.put(base, own(key));
        tabs.put({ ...info, key: own(key), user, model, waits: false });
      });
    },
    async drop(key) {
      if (key.startsWith(OLD)) { try { localStorage.removeItem(key); } catch { /* nothing to remove */ } return; }
      const full = key.startsWith(user + '|') ? key : own(key);
      await drop([full]);
    },
    async alive(other) { others ||= await openPages(); return other !== page && others.has(lockName(other)); },

    /** The open sketch or dialog of this page (null: there is none any more). */
    draft(value) {
      return transaction('drafts', 'readwrite', drafts => { if (value) drafts.put({ ...value, key: own(page), user, model, page, at: Date.now() }); else drafts.delete(own(page)); });
    },
    /** The drafts closed pages left for this model, the newest first. This page looks after them now (no other one offers them) until dropDraft(): one nobody decided about is there again the next time. */
    async leftDrafts() {
      const list = await transaction('drafts', 'readonly', drafts => answer(drafts.index('model').getAll([user, model])));
      const free = [];
      for (const d of list) if (!await this.alive(d.page) && d.page !== page) free.push(d);
      if (free.length) await transaction('drafts', 'readwrite', drafts => { free.forEach(d => drafts.put({ ...d, page })); });
      return free.sort((a, b) => b.at - a.at);
    },
    dropDraft: key => transaction('drafts', 'readwrite', drafts => { drafts.delete(key); }),
  };
}

/** The changes an editor before the merge kept in localStorage. */
function leftovers() {
  const found = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(OLD)) continue;
      const value = JSON.parse(localStorage.getItem(key) || 'null');
      if (value?.content) found.push([key, value]);
    }
  } catch { /* storage off, or not ours */ }
  return found;
}

// ---- the other pages -----------------------------------------------------------------------------------------------------------

/** How many tabs of how many models of a person wait on this device. */
export async function waiting(user) {
  const rows = await transaction('tabs', 'readonly', tabs => answer(tabs.getAll())).catch(() => []);
  const mine = rows.filter(r => r.waits && r.user === user);
  return { tabs: mine.length + leftovers().length, models: [...new Set(mine.map(r => r.model))] };
}

/** The tabs of a model that wait on this device with their contents: for a model that cannot be opened any more. */
export function waitingIn(user, model) {
  return transaction(['tabs', 'contents'], 'readonly', async (tabs, contents) => {
    const rows = (await answer(tabs.index('model').getAll([user, model]))).filter(r => r.waits);
    return Promise.all(rows.map(async r => ({ ...r, content: await answer(contents.get(r.key)) })));
  });
}

/** Forgets the entries with these keys. */
export function drop(keys) {
  return transaction(['tabs', 'bases', 'contents'], 'readwrite', (...stores) => { for (const s of stores) for (const key of keys) s.delete(key); });
}

/** Forgets everything this device kept for a person. */
export async function forget(user) {
  for (const [key] of leftovers()) localStorage.removeItem(key);
  await transaction(['tabs', 'bases', 'contents', 'drafts'], 'readwrite', async (...stores) => {
    for (const s of stores) for (const key of await answer(s.getAllKeys())) if (String(key).startsWith(user + '|')) s.delete(key);
  });
}
