/* MatShape – what the tabs of a model hold, and how it gets to the server and back without anybody losing work. Everything outside is passed in (the network, the storage of the
   device, the clock), so every order of events can be tested in Node (tests/js/store.test.mjs). No DOM.

   A tab (doc) has two contents: `base` is what the server has at `revision`, `content` is what the person sees. The two are the same object when nothing waits. Both are versions that
   are never changed (content.js: share): the editor works on a copy of its own and hands it in with commit().
   - Every change goes to the storage of the device at once and to the server after a short pause, one save after the other per tab. A change made while a save is under way is sent
     after it, whichever tab is open by then.
   - A save that meets a newer state (409), and a newer state somebody else saved, are merged by feature (merge.js). Only what both changed is a question: the tab is then in the state
     'conflict', keeps showing what the person made, and resolve() goes on with the answers.
   - No connection, 429 and 5xx: tried again after 2, 5, 15, 30, 60 seconds and as soon as retry() is called. 401: nothing is sent until retry() (the person signed in again).
     404: the tab is 'gone' or may no longer be changed ('denied'); 413 and 422: 'large' and 'invalid' until the content is another one. Nothing of this ever drops a change: that is
     only done by discard(), and fork() makes a new tab out of it.
   - Undo takes back the own step, not the work somebody else did after it: a step keeps the versions before and after it, and is merged into what is there now. */

import { copy, equal, kindOf, normalize, problemOf, share, sizeOf } from './content.js';
import { merge } from './merge.js';

/** The pauses between attempts, in ms; the last one repeats. */
const PAUSES = [2000, 5000, 15000, 30000, 60000];
const SAVE_PAUSE = 700;
const SAVE_PAUSE_MAX = 10000;
const POLL_PAUSE = 8000;
const UNDO_STEPS = 200;
const UNDO_BYTES = 64e6;

/** The worst first: what is said about the model when its tabs are in different states. */
const ORDER = ['conflict', 'signin', 'gone', 'denied', 'invalid', 'large', 'unkept', 'retry', 'offline', 'saving', 'waiting', 'saved'];

/** States that do not end by waiting: the person has to do something. */
const HELD = new Set(['conflict', 'gone', 'denied', 'invalid', 'large']);

/**
 * net: { load() -> the model (stale: true for a copy of the service worker), save(id, revision, content) -> { revision }, revision(id) -> { revision, by, tabs? (all of the model: [{ id, name }] in their order) }, create(name, kind) -> a tab };
 *        an answer that is an error is thrown with .status and .body (and .after: the pause in ms the server asks for), no answer at all without a status.
 * disk: { list() -> records, put(record, withBase), saved(record), drop(key), alive(page) -> boolean } (disk.js).
 * clock: { now(), after(ms, fn) -> handle, cancel(handle) }.
 * busy(id): the tab is in the middle of something (a sketch, a dialog), its content may not be exchanged now; settle() says that it is over.
 * emit({ type }): 'status'; 'content' { id, from: 'server' | 'merge' | 'device' | 'discard', by }; 'conflict' { id };
 *        'tabs' { gone: [ids] }; 'access' (the person may no longer change or no longer see the model).
 */
export function createStore({ net, disk, clock, page = 'page', limit = () => Infinity, busy = () => false, emit = () => {} }) {
  const docs = new Map();
  /** Changes on this device for tabs that are no longer there. */
  let orphans = [];
  /** What is becoming a new tab -> the promise of its id. */
  const forks = new Map();
  let units = null, signedOut = false, polling = null, pollTimer = null, pollMisses = 0, loading = null, awake = true;

  // ---- the tabs ------------------------------------------------------------------------------------------------------------

  function add(studio) {
    const content = share(null, normalize(copy(studio.content)));
    const doc = {
      id: studio.id, name: studio.name, position: studio.position ?? docs.size, revision: studio.revision, base: content, content, state: 'saved', error: null, conflict: null, incoming: null, unsure: [],
      undo: [], redo: [], running: null, timer: null, attempts: 0, took: 0, key: `${studio.id}|${page}`, kept: true, onDisk: false, baseOnDisk: null, writing: null, again: false,
    };
    docs.set(doc.id, doc);
    return doc;
  }

  const waits = doc => doc.content !== doc.base;
  const sorted = () => [...docs.values()].sort((a, b) => a.position - b.position || a.id - b.id);

  function remove(doc) {
    clock.cancel(doc.timer);
    docs.delete(doc.id);
    if (doc.onDisk) disk.drop(doc.key).catch(() => {});
  }

  /** Takes a loaded model and what waits on this device for it. Records of a page that is still open are left to it. */
  async function open(model, { own = true } = {}) {
    units = model.units;
    for (const studio of model.studios) add(studio);
    if (!own) return;
    let records = [];
    try { records = await disk.list(); } catch { /* no storage: nothing can wait in it */ }
    const free = [];
    for (const r of records) if (!r.page || !(await disk.alive(r.page))) free.push(r);
    const done = [];
    // the model may be a copy this device kept for working offline: what was saved after it was made is newer, and so may be a tab
    if (model.stale) {
      for (const r of free) {
        const doc = docs.get(r.studio) || (r.base && add({ id: r.studio, name: r.name, revision: r.revision, content: r.base }));
        if (doc && r.base && r.revision > doc.revision && !waits(doc)) { doc.revision = r.revision; doc.base = doc.content = share(doc.content, normalize(copy(r.base))); }
      }
    }
    for (const r of free.sort((a, b) => (a.at || 0) - (b.at || 0))) {
      if (!r.content) { if (!model.stale) done.push(r); continue; }
      const doc = docs.get(r.studio);
      // an entry of an older editor does not say which model it belongs to: the page of the right one takes it
      if (!doc && r.model === null) continue;
      if (!doc || !model.canEdit) { orphans.push(r); continue; }
      const mine = share(doc.content, normalize(copy(r.content)));
      const base = r.revision === doc.revision ? doc.base : r.base ? share(doc.base, normalize(copy(r.base))) : null;
      if (waits(doc)) {
        // two pages left something for the same tab: the later one on top of the earlier one
        const both = doc.conflict ? null : merge(base, mine, doc.content);
        if (!both || both.conflicts.length) { orphans.push(r); continue; }
        doc.content = share(doc.base, both.content);
      } else if (r.revision > doc.revision) {
        // an old copy of the model and a change that began with something newer, which is not here: the server will say what it has
        Object.assign(doc, { base: null, content: mine, revision: r.revision });
      } else {
        const theirs = doc.base, revision = doc.revision;
        Object.assign(doc, { base, content: mine, revision: r.revision });
        reconcile(doc, theirs, revision, null, 'device');
      }
      keep(doc);
      done.push(r);
    }
    await written();
    // the record of the page that is gone goes only when this page has written its own
    for (const r of done) { const doc = docs.get(r.studio); if (!doc || !waits(doc) || doc.kept) await disk.drop(r.key).catch(() => {}); }
    for (const doc of docs.values()) if (waits(doc)) schedule(doc);
    status();
  }

  // ---- changes and the history ---------------------------------------------------------------------------------------------

  /** Takes the worked-on content as the next version. Returns what is wrong with it ('ids': two features with the same id; then nothing is taken), or null. */
  function commit(id, work) {
    const doc = docs.get(id), before = doc.content;
    const next = share(before, normalize(share(null, work)));
    if (next === before) return null;
    const problem = problemOf(next);
    if (problem) return problem;
    step(doc, before, next);
    doc.redo = [];
    set(doc, next);
    return null;
  }

  function step(doc, before, after) {
    doc.undo.push({ before, after, weight: weight(before, after) });
    let sum = 0, from = doc.undo.length;
    while (from > 0 && doc.undo.length - from < UNDO_STEPS && (sum += doc.undo[from - 1].weight) <= UNDO_BYTES) from--;
    // the last step can always be taken back, however big it is
    doc.undo.splice(0, Math.min(from, doc.undo.length - 1));
  }

  function set(doc, content) {
    // back to what the server has: nothing to send
    doc.content = share(doc.base, content);
    if (doc.state === 'invalid' || doc.state === 'large') { doc.state = 'saved'; doc.error = null; }
    keep(doc);
    schedule(doc);
    status();
  }

  /** Takes back the last own step (or does it again). Steps that somebody else has built on since need a choice: without one nothing happens and the questions are returned. */
  function back(id, from, to, choose) {
    const doc = docs.get(id), entry = doc[from].at(-1);
    if (!entry || doc.conflict) return { done: false, conflicts: [] };
    const [here, there] = from === 'undo' ? [entry.after, entry.before] : [entry.before, entry.after];
    const before = doc.content, merged = merge(here, there, before, choose);
    if (merged.conflicts.length) return { done: false, conflicts: merged.conflicts };
    doc[from].pop();
    const next = share(before, merged.content);
    doc[to].push(from === 'undo' ? { before: next, after: before, weight: entry.weight } : { before, after: next, weight: entry.weight });
    set(doc, next);
    return { done: true, conflicts: [] };
  }

  const undo = (id, choose) => back(id, 'undo', 'redo', choose);
  const redo = (id, choose) => back(id, 'redo', 'undo', choose);

  /** Takes back one change by what was before and after it, wherever it is in the history (the work of the assistant). */
  function revert(id, before, after, choose) {
    const doc = docs.get(id), merged = merge(after, before, doc.content, choose);
    if (merged.conflicts.length) return { done: false, conflicts: merged.conflicts };
    commit(id, merged.content);
    return { done: true, conflicts: [] };
  }

  // ---- the storage of the device -------------------------------------------------------------------------------------------

  /** Writes the state of a tab to the device: one write after the other, always the newest state. */
  function keep(doc) {
    doc.again = true;
    doc.writing ||= (async () => {
      while (doc.again && docs.get(doc.id) === doc) {
        doc.again = false;
        const record = { key: doc.key, page, units, studio: doc.id, name: doc.name, kind: kindOf(doc.content), revision: doc.revision, base: doc.base, content: doc.content, at: clock.now() };
        try {
          if (waits(doc)) await disk.put(record, doc.baseOnDisk !== doc.base || !doc.base);
          else await disk.saved(record, doc.baseOnDisk !== doc.base);
          doc.baseOnDisk = record.base;
          doc.onDisk = true;
          doc.kept = true;
        } catch {
          doc.kept = false;
          // what is written there from before is on the server by now: left behind, it would bring back at the next visit what was taken away since
          if (!waits(doc) && doc.onDisk) await disk.drop(doc.key).then(() => { doc.onDisk = false; doc.baseOnDisk = null; }).catch(() => {});
        }
      }
      doc.writing = null;
      status();
    })();
  }

  const written = () => Promise.all([...docs.values()].map(d => d.writing));

  // ---- to the server -------------------------------------------------------------------------------------------------------

  /** The next save of a tab: soon, later the bigger the content and the slower the last save was. */
  function schedule(doc, ms = null) {
    // after a save that did not work the next attempt has its time already
    if (ms === null && doc.timer && (doc.state === 'offline' || doc.state === 'retry')) return;
    ms ??= Math.min(SAVE_PAUSE_MAX, Math.max(SAVE_PAUSE, sizeOf(doc.content) / 1000, doc.took * 2));
    clock.cancel(doc.timer);
    doc.timer = null;
    if (!waits(doc) || doc.running || HELD.has(doc.state) || signedOut || doc.incoming) return;
    doc.timer = clock.after(ms, () => { doc.timer = null; run(doc); });
  }

  /** Saves a tab until the server has what the person sees; one run at a time. */
  function run(doc) {
    clock.cancel(doc.timer);
    doc.timer = null;
    doc.running ||= (async () => {
      // the promise has to be in its place before this can end (also when there is nothing to send): one that stayed there would keep the tab from being saved ever again
      await null;
      while (docs.get(doc.id) === doc && waits(doc) && !HELD.has(doc.state) && !signedOut && !doc.incoming) {
        const sent = doc.content, start = clock.now();
        if (sizeOf(sent) > limit()) { hold(doc, 'large'); break; }
        doc.state = 'saving';
        status();
        try {
          const answer = await net.save(doc.id, doc.revision, sent);
          Object.assign(doc, { revision: answer.revision, base: sent, state: 'saved', error: null, attempts: 0, unsure: [], took: clock.now() - start });
          // a step back to the older content meanwhile is a change again
          doc.content = share(doc.base, doc.content);
          keep(doc);
        } catch (error) {
          if (!await failed(doc, sent, error)) break;
        }
      }
      doc.running = null;
      status();
    })();
    return doc.running;
  }

  function hold(doc, state, error = null) {
    doc.state = state;
    doc.error = error;
  }

  /** A save that did not work. True: go on at once (with what it was merged into). */
  async function failed(doc, sent, error) {
    if (error.status === 409 && error.body) {
      const theirs = normalize(copy(error.body.content)), revision = error.body.revision;
      doc.state = 'waiting';
      doc.unsure.push(sent);
      return arrive(doc, theirs, revision, error.body.by || null);
    }
    if (error.status === 401) { signedOut = true; doc.state = 'waiting'; return false; }
    if (error.status === 404) return lost(doc);
    if (error.status === 413) { hold(doc, 'large'); return false; }
    if (error.status === 422) { hold(doc, 'invalid', error.body?.error || null); return false; }
    if (!error.status) doc.unsure = [...doc.unsure.slice(-4), sent];
    later(doc, error.status ? 'retry' : 'offline', error.after);
    return false;
  }

  function later(doc, state, after = 0) {
    doc.state = state;
    // there may be room on the device again
    if (!doc.kept) keep(doc);
    const ms = Math.max(PAUSES[Math.min(doc.attempts, PAUSES.length - 1)], after || 0);
    doc.attempts++;
    clock.cancel(doc.timer);
    doc.timer = clock.after(ms, () => { doc.timer = null; run(doc); });
  }

  /** The server does not know the tab (any more), or not for this person: which of the two? */
  async function lost(doc) {
    let model;
    try { model = await net.load(); } catch (error) {
      if (error.status === 401) { signedOut = true; doc.state = 'waiting'; } else if (error.status === 404) deny(); else later(doc, error.status ? 'retry' : 'offline');
      return false;
    }
    if (model.stale) { later(doc, 'offline'); return false; }
    if (!model.canEdit) { deny(); return false; }
    if (model.studios.some(s => s.id === doc.id)) { later(doc, 'retry'); return false; }
    take(model);
    return false;
  }

  /** The person may no longer change this model: what waits stays here. */
  function deny() {
    for (const doc of docs.values()) if (waits(doc)) hold(doc, 'denied');
    emit({ type: 'access' });
  }

  // ---- from the server -----------------------------------------------------------------------------------------------------

  /** A newer state of a tab. True: something of the own work is still to be sent, and nothing stands in the way. */
  function arrive(doc, theirs, revision, by) {
    // the answer to an attempt got lost, the content did not: that is the own work, also when it was taken back since
    const arrived = doc.unsure.find(c => equal(c, theirs));
    doc.unsure = [];
    if (arrived) {
      Object.assign(doc, { base: arrived, revision });
      doc.content = share(doc.base, doc.content);
      doc.state = waits(doc) ? 'waiting' : 'saved';
      keep(doc);
      return waits(doc);
    }
    if (busy(doc.id)) { doc.incoming = { theirs, revision, by }; return false; }
    doc.incoming = null;
    if (waits(doc)) return reconcile(doc, theirs, revision, by, 'merge');
    doc.revision = revision;
    const content = share(doc.content, theirs);
    if (content === doc.content) return false;
    doc.base = doc.content = content;
    if (doc.onDisk) keep(doc);
    emit({ type: 'content', id: doc.id, from: 'server', by });
    return false;
  }

  /** The own work and a newer state become one, or a question. */
  function reconcile(doc, theirs, revision, by, from, choose) {
    const base = share(doc.base, theirs), merged = merge(doc.base, doc.content, base, choose), before = doc.content;
    if (merged.conflicts.length) {
      doc.conflict = { theirs: base, revision, by, conflicts: merged.conflicts };
      doc.state = 'conflict';
      status();
      emit({ type: 'conflict', id: doc.id });
      return false;
    }
    Object.assign(doc, { base, revision, conflict: null, state: 'waiting' });
    doc.content = share(base, merged.content);
    keep(doc);
    if (doc.content !== before) emit({ type: 'content', id: doc.id, from, by });
    if (!waits(doc)) doc.state = 'saved';
    return waits(doc);
  }

  /** The answers to the questions of a conflict: { key: 'mine' | 'theirs' }. False when there are new questions. */
  function resolve(id, choices) {
    const doc = docs.get(id), c = doc?.conflict;
    if (!c) return true;
    doc.conflict = null;
    reconcile(doc, c.theirs, c.revision, c.by, 'merge', key => choices[key]);
    schedule(doc, 0);
    status();
    return !doc.conflict;
  }

  /** Nobody is in the middle of something any more: what arrived meanwhile comes in. */
  function settle() {
    for (const doc of docs.values()) {
      if (busy(doc.id)) continue;
      if (doc.state === 'gone' && !waits(doc)) { remove(doc); emit({ type: 'tabs', gone: [doc.id] }); continue; }
      if (!doc.incoming) continue;
      const { theirs, revision, by } = doc.incoming;
      arrive(doc, theirs, revision, by);
      schedule(doc, 0);
    }
    status();
  }

  /** A model that was loaded anew: tabs that came, went and got another name, contents that are newer. */
  function take(model, by = {}) {
    const there = new Set(model.studios.map(s => s.id)), gone = [];
    let tabs = false;
    for (const doc of sorted()) {
      if (there.has(doc.id)) continue;
      tabs = true;
      // a sketch or a feature that is open in it is work too (settle() takes it away when nothing came of it)
      if (waits(doc) || busy(doc.id)) { hold(doc, 'gone'); doc.incoming = null; } else { gone.push(doc.id); remove(doc); }
    }
    for (const studio of model.studios) {
      const doc = docs.get(studio.id);
      if (!doc) { add(studio); tabs = true; continue; }
      if (doc.name !== studio.name || doc.position !== studio.position) { doc.name = studio.name; doc.position = studio.position; tabs = true; }
      if (studio.revision <= (doc.incoming || doc.conflict || doc).revision || doc.running) continue;
      if (doc.conflict) { doc.conflict = null; doc.state = 'waiting'; }
      arrive(doc, normalize(copy(studio.content)), studio.revision, by[studio.id] || null);
      schedule(doc);
    }
    if (tabs) emit({ type: 'tabs', gone });
    status();
  }

  /** Are these ({ id, name }, in their order) the tabs that are here? */
  function sameTabs(list) {
    const own = sorted().filter(doc => doc.state !== 'gone');
    return own.length === list.length && own.every((doc, i) => doc.id === list[i].id && doc.name === list[i].name);
  }

  /** Asks the server whether the tabs given are newer there (and whether there are other tabs by now), and fetches the model when it is so. */
  async function refresh(ids) {
    const newer = {};
    let miss = false, others = false;
    for (const id of ids) {
      const doc = docs.get(id);
      if (!doc || doc.state === 'gone' || doc.state === 'denied') continue;
      try {
        const info = await net.revision(id);
        if (info.revision > (doc.incoming || doc.conflict || doc).revision && !doc.running) newer[id] = info.by || null;
        if (info.tabs && !sameTabs(info.tabs)) others = true;
        pollMisses = 0;
        // the server can be reached again, or the person has signed in on another page: do not wait for the end of a pause
        const again = signedOut;
        signedOut = false;
        for (const d of docs.values()) if (d.state === 'offline' || again) run(d);
      } catch (error) {
        if (error.status === 404) others = true;
        else if (error.status === 401) { signedOut = true; break; } else { miss = true; break; }
      }
    }
    if (miss) pollMisses++;
    if (!miss && !signedOut && (others || Object.keys(newer).length)) {
      loading ||= net.load().finally(() => { loading = null; });
      try {
        const model = await loading;
        if (!model.stale) { if (!model.canEdit) deny(); take(model, newer); }
      } catch (error) {
        if (error.status === 404) { deny(); emit({ type: 'tabs', gone: ids, model: true }); } else if (error.status === 401) signedOut = true;
      }
    }
    status();
  }

  /** Looks for changes of others now and then; ids() names the tabs that matter now. */
  function poll(ids) {
    polling = ids;
    clock.cancel(pollTimer);
    if (!awake) return;
    pollTimer = clock.after(POLL_PAUSE * Math.min(8, 2 ** pollMisses), async () => { await refresh(polling()); poll(polling); });
  }

  /** The page went into the background (nothing is asked, everything is sent) or came back. */
  async function sleep(on) {
    awake = !on;
    clock.cancel(pollTimer);
    if (on) { await flush(); return; }
    await retry();
    if (polling) { await refresh(polling()); poll(polling); }
  }

  // ---- what the person can do about it -------------------------------------------------------------------------------------

  /** Sends what waits without a pause; the promise ends when the saves that can be done are done. */
  function flush(ids = [...docs.keys()]) {
    return Promise.all(ids.map(id => docs.get(id)).filter(doc => doc && (doc.running || (waits(doc) && !HELD.has(doc.state) && !signedOut && !doc.incoming))).map(doc => run(doc)));
  }

  /** The connection is back, the person signed in again: try everything now. */
  async function retry() {
    if (signedOut) {
      // asked with a small question first: the state must not flicker while the person is still signed out
      try { await net.revision([...docs.keys()][0]); } catch (error) { if (error.status === 401) return; }
      signedOut = false;
    }
    for (const doc of docs.values()) if (waits(doc) && !HELD.has(doc.state)) { doc.attempts = 0; run(doc); }
    status();
  }

  /** Makes a new tab out of what waits for a tab (one that is gone, one in conflict), out of an orphan, or out of { content } from a file; the old tab then shows what the server has. */
  function fork(what, name) {
    // asked for twice (a second click while the server is slow): one tab
    if (!forks.has(what)) forks.set(what, moved(what, name).finally(() => forks.delete(what)));
    return forks.get(what);
  }

  async function moved(what, name) {
    const doc = docs.get(what), from = doc || what.content ? null : orphans.find(r => r.key === what), content = doc?.content || normalize(copy((from || what).content));
    const fresh = add(await net.create(name, kindOf(content)));
    // the work goes on in the old tab while the new one is made: the newest is taken, until nothing is newer
    for (let taken = null; taken !== (doc?.content || content);) {
      taken = doc?.content || content;
      fresh.content = share(fresh.base, taken);
      keep(fresh);
      await fresh.writing;
    }
    schedule(fresh, 0);
    emit({ type: 'tabs', gone: [] });
    if (doc) discard(doc.id); else if (from) await forget(what);
    return fresh.id;
  }

  /** Lets go of what waits for a tab: it shows what the server has (one step back brings the own work back). */
  function discard(id) {
    const doc = docs.get(id);
    if (!doc) return;
    if (doc.state === 'gone') { remove(doc); emit({ type: 'tabs', gone: [id] }); status(); return; }
    const before = doc.content, server = doc.conflict || doc.incoming;
    if (server) { doc.base = share(doc.base, server.theirs); doc.revision = server.revision; }
    Object.assign(doc, { content: doc.base, conflict: null, incoming: null, state: 'saved', error: null, attempts: 0 });
    if (doc.content !== before) step(doc, before, doc.content);
    doc.redo = [];
    keep(doc);
    emit({ type: 'content', id, from: 'discard', by: null });
    status();
  }

  /** Lets go of changes for a tab that is no longer there. */
  async function forget(key) {
    orphans = orphans.filter(r => r.key !== key);
    await disk.drop(key).catch(() => {});
    status();
  }

  // ---- what is said about it -----------------------------------------------------------------------------------------------

  function stateOf(doc) {
    if (HELD.has(doc.state)) return doc.state;
    if (!waits(doc)) return doc.state === 'saving' ? 'saving' : 'saved';
    if (signedOut) return 'signin';
    // it is neither on this device nor about to be on the server: only this page has it
    if (!doc.kept && (doc.state === 'offline' || doc.state === 'retry' || doc.incoming)) return 'unkept';
    return doc.state === 'saved' ? 'waiting' : doc.state;
  }

  let said = '';
  function status() {
    const now = JSON.stringify([overall(), docs.size, orphans.length]);
    if (now === said) return;
    said = now;
    emit({ type: 'status' });
  }

  /** The state of the whole model: the worst state of a tab and which tab that is, how many tabs wait, whether everything that waits is kept on this device. */
  function overall() {
    const list = sorted().map(doc => ({ doc, state: stateOf(doc) })).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
    const worst = list[0], waiting = list.filter(x => waits(x.doc));
    return {
      state: !worst || worst.state === 'saved' ? (signedOut ? 'signin' : 'saved') : worst.state, id: worst?.doc.id ?? null, error: worst?.doc.error ?? null,
      waiting: waiting.length, kept: waiting.every(x => x.doc.kept && !x.doc.writing), signedOut,
    };
  }

  return {
    open, commit, undo, redo, revert, flush, retry, resolve, settle, refresh, poll, sleep, fork, discard, forget, written, overall,
    /** Is there a step to take back, to do again? */
    canUndo: id => !!docs.get(id)?.undo.length && !docs.get(id).conflict,
    canRedo: id => !!docs.get(id)?.redo.length && !docs.get(id).conflict,
    /** The version the person sees; never change it, take a copy. */
    content: id => docs.get(id)?.content,
    tabs: () => sorted().map(d => ({ id: d.id, name: d.name, content: d.content, state: stateOf(d) })),
    has: id => docs.has(id),
    tab: id => { const d = docs.get(id); return d && { id: d.id, name: d.name }; },
    conflict: id => docs.get(id)?.conflict || null,
    waiting: id => !!docs.get(id) && waits(docs.get(id)),
    orphans: () => orphans,
    /** Tabs this page made, took away or gave another name (the server has already done it). */
    add: studio => { add(studio); status(); },
    remove: id => { if (docs.has(id)) { remove(docs.get(id)); status(); } },
    rename: (id, name) => { docs.get(id).name = name; },
    order: ids => ids.forEach((id, i) => { if (docs.has(id)) docs.get(id).position = i; }),
  };
}

/** About how much of the memory a step holds on its own: what of the version before it is not in the one after it (long texts that are in both are one text). */
function weight(before, after) {
  const texts = new Set(), collect = v => {
    if (typeof v === 'string') { if (v.length > 4096) texts.add(v); } else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  const same = new Set(after.features);
  after.features.forEach(collect);
  const own = v => (typeof v === 'string' ? (texts.has(v) ? 8 : v.length + 8) : v && typeof v === 'object' ? Object.values(v).reduce((n, x) => n + own(x), 32) : 8);
  return before.features.reduce((n, f) => n + (same.has(f) ? 8 : own(f)), 64);
}
