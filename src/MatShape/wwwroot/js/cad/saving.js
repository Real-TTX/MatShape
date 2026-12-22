/* MatShape – the saving of the editor as the person sees it: it gives store.js (what is saved where, all the rules) the network, the storage of the device and the clock, shows the state in
   the bar, says what has to be decided, and looks after the moments a page may go away (tab in the background, closing, no network). */

import { openDisk } from './disk.js';
import { askMerge } from './mergedialog.js';
import { FEATURES } from './model.js';
import { createNet } from './net.js';
import { createNotices } from './notices.js';
import { createStore } from './store.js';
import { sizeOf, tabFile } from './content.js';
import { cut, debounce, download, fileName, fmt, readLocal, request, t, toast, uid, writeLocal } from './util.js';

const LIMIT = 12e6;
/** States somebody has to do something about, and how loudly they are said. */
const LOUD = { conflict: 'conflict', gone: 'error', denied: 'error', invalid: 'error', large: 'error', unkept: 'error', signin: 'error', retry: 'offline', offline: 'offline' };

export function createSaving(app) {
  const { root, ui, state } = app;
  const page = uid('p');
  const disk = openDisk({ user: document.documentElement.dataset.user || '', model: app.modelId, page });
  const net = createNet({ modelId: app.modelId, query: app.linkToken, version: app.versionId });
  const notices = createNotices(ui.hud.parentElement);
  const limit = () => state.model?.limits?.content || LIMIT;
  const store = createStore({
    net, disk, page, limit,
    clock: { now: () => Date.now(), after: (ms, fn) => setTimeout(fn, ms), cancel: handle => clearTimeout(handle) },
    // while a feature or a sketch is open its Part Studio is not exchanged underneath it
    busy: id => (state.mode === 'dialog' || state.mode === 'sketch') && state.studio?.id === id,
    emit: event => { if (opened) on[event.type](event); },
  });
  let opened = false, asking = false, last = 'saved';

  // ---- opening -------------------------------------------------------------------------------------------------------------

  /** Takes the loaded model and what waits on this device for it. */
  async function open(model) {
    opened = false;
    await store.open(model, { own: !app.versionId });
    opened = true;
  }

  /** The editor stands: look for the changes of others from now on, offer what was open when the page was closed. */
  async function started() {
    status();
    // a tab of an old version the app can no longer read: the server says which and why
    const unread = state.model.studios.filter(s => s.problem);
    if (unread.length) notices.set('unread', { id: 'unread', rank: 3, tone: 'warning', icon: 'alert', text: unread.map(s => s.problem).join(' '), actions: [] });
    if (app.versionId) return;
    store.poll(watched);
    // from the second visit on the editor and this model can be opened without a network, also when this page came before the service worker
    navigator.serviceWorker?.ready.then(r => r.active.postMessage({ type: 'ms-editor', page: location.pathname + location.search, list: document.getElementById('ms-build')?.textContent || '', data: net.address }));
    if (document.hidden) store.sleep(true);
    if (store.conflict(state.studio.id)) ask(state.studio.id);
    if (!app.canEdit()) return;
    // the picture of the list shows the model as it is now (it may have been made by an older build, or never)
    thumbnail();
    offerDrafts(await disk.leftDrafts().catch(() => []));
  }

  /** The tabs whose changes matter now: the open one and everything it is made of (the source of a drawing, the instances of an assembly, the Part Studios parts are derived from). */
  function watched() {
    const found = new Set(), look = id => {
      if (!id || found.has(id) || !store.has(id)) return;
      found.add(id);
      const { drawing, assembly, features } = store.content(id) || {};
      [drawing?.source, ...(drawing?.sheets || []).map(s => s.source), ...(assembly?.instances || []).map(i => i.studio), ...(features || []).filter(f => f.type === 'derived').map(f => f.params?.source)].forEach(look);
    };
    look(state.studio?.id);
    return [...found];
  }

  // ---- what the store says -------------------------------------------------------------------------------------------------

  let told = { text: '', at: 0 };
  /** Somebody works on the same tab: said once, not with every save. */
  function tell(text) {
    if (told.text !== text || Date.now() - told.at > 6000) toast(text, 'info');
    told = { text, at: Date.now() };
  }

  const on = {
    status,
    content({ id, from, by }) {
      if (id === state.studio?.id) app.takeContent();
      // (a feature or sketch that is open makes the model again when it is closed)
      else if (!['dialog', 'sketch'].includes(state.mode) && watched().includes(id)) app.regen();
      if (from === 'server' && watched().includes(id)) tell(by ? t('Studio.UpdatedBy', by) : t('Studio.Updated'));
      if (from === 'merge') toast(by ? t('Save.MergedBy', by) : t('Save.Merged'), 'info');
    },
    conflict({ id }) { status(); if (id === state.studio?.id && state.mode === 'idle' && !document.querySelector('dialog[open]')) ask(id); },
    tabs() {
      if (store.has(state.studio.id)) { state.studio = store.tab(state.studio.id); app.tabs.render(); return; }
      toast(t('Tabs.Gone', state.studio.name), 'warning');
      openAnother();
    },
    access() {
      if (!app.canEdit()) return;
      state.model.canEdit = false;
      root.classList.add('is-readonly');
      toast(t('Save.NoRight'), 'warning');
      app.redraw();
      app.tabs.render();
      app.updateUndo();
    },
  };

  function openAnother() { const tab = store.tabs()[0]; if (tab) app.openStudio(tab.id); }

  /** The state in the bar, and a notice when somebody has to do something. */
  function status() {
    // somebody who only looks has nothing to save
    const now = { ...store.overall() }, looks = !app.canEdit() && !now.waiting;
    // a big model is not tried again at once: without a network it is kept here, not "being saved"
    if (now.state === 'waiting' && now.kept && !navigator.onLine) now.state = 'offline';
    ui.save.textContent = looks ? '' : t('Save.' + (now.state === 'waiting' ? 'saving' : now.state));
    ui.save.title = ui.save.textContent;
    ui.save.dataset.state = looks ? '' : LOUD[now.state] || now.state;
    const off = now.state === 'offline' || (!navigator.onLine && now.state !== 'signin');
    ui.offline.hidden = !off;
    root.classList.toggle('is-offline', off);
    notices.set('state', looks ? null : noticeOf(now));
    notices.set('orphan', store.orphans().length ? orphanNotice(store.orphans()[0]) : null);
    if (now.state === 'saved' && last !== 'saved') thumbnail();
    // from now on this device has work nobody else has: the browser is asked not to clear it away when its disk gets full
    if (now.state === 'offline' && last !== 'offline') navigator.storage?.persist?.().catch(() => {});
    last = now.state;
  }

  const keepCopy = (name, content) => ({ text: t('Save.Download'), run: () => download(fileName(name, 'matshape.json'), tabFile(state.model?.units, content()), 'application/json') });

  /** Lets go of work after asking. */
  async function letGo(name, run) {
    if (await window.MatUi.confirm(t('Save.Discard.Text', name), { title: t('Save.Discard'), danger: true, ok: t('Save.Discard') })) await run();
  }

  /** What is decided about a tab is about all of the work in it: a sketch or a feature that is open there is accepted first. Nothing happens when the person stays in it. */
  const ended = (id, run) => async () => { if (id !== state.studio.id || await app.leave()) await run(); };

  function noticeOf({ state: what, id, error, waiting }) {
    const tab = id !== null && store.has(id) ? store.tab(id) : null, content = tab && store.content(id);
    const { text: copyText, run: copyIt } = keepCopy(tab?.name, () => store.content(id)), copyOf = { text: copyText, run: ended(id, copyIt) }, back = { text: t('Save.BackToSaved'), run: ended(id, () => store.discard(id)) };
    const make = (rank, tone, ic, text, ...actions) => ({ id: what + id, rank, tone, icon: ic, text, actions });
    switch (what) {
      case 'conflict': return asking ? null : make(8, 'warning', 'users', t('Save.Notice.conflict', tab.name), { text: t('Merge.Open'), primary: true, run: ended(id, () => ask(id)) });
      case 'signin': return make(7, 'warning', 'login', t(waiting ? 'Save.Notice.signin' : 'Save.Notice.signinIdle'), { text: t('Save.SignIn'), primary: true, run: () => { window.open('/Account/Login', '_blank', 'noopener'); } }, { text: t('Save.Again'), run: () => store.retry() });
      case 'gone': return make(7, 'danger', 'alert', t('Save.Notice.gone', tab.name), { text: t('Save.AsNewTab'), primary: true, run: ended(id, () => asNew(id, tab.name)) }, copyOf, { text: t('Save.Discard'), run: () => letGo(tab.name, ended(id, () => store.discard(id))) });
      case 'denied': return make(7, 'danger', 'lock', t('Save.Notice.denied'), copyOf, { text: t('Save.Discard'), run: () => letGo(tab.name, ended(id, () => store.discard(id))) });
      case 'large': return make(7, 'danger', 'alert', t('Save.Notice.large', tab.name, fmt(sizeOf(content) / 1e6, 1), fmt(limit() / 1e6, 1)), copyOf, back);
      case 'invalid': return make(7, 'danger', 'alert', t('Save.Notice.invalid', error || '–'), back, copyOf);
      case 'unkept': return make(7, 'danger', 'alert', t('Save.Notice.unkept'), copyOf);
      default: return null;
    }
  }

  function orphanNotice(o) {
    const name = o.name || t('Tabs.NewStudio'), drop = { text: t('Save.Discard'), run: () => letGo(name, () => store.forget(o.key)) };
    return { id: o.key, rank: 6, tone: 'warning', icon: 'alert', text: t(app.canEdit() ? 'Save.Notice.orphan' : 'Save.Notice.orphanDenied', name), actions: [app.canEdit() ? { text: t('Save.AsNewTab'), primary: true, run: () => asNew(o.key, name) } : null, keepCopy(name, () => o.content), drop].filter(Boolean) };
  }

  /** What waits becomes a new tab, which is opened. */
  async function asNew(what, name) {
    try { await app.openStudio(await store.fork(what, cut(t('Tabs.MineName', name), 80))); } catch (error) { console.warn('MatShape: new tab failed', error); toast(t('Tabs.Failed'), 'danger'); }
  }

  // ---- questions -----------------------------------------------------------------------------------------------------------

  /** What a conflict is about, for people. */
  function nameOf(c) {
    if (c.name) return c.name;
    if (c.kind === 'setting') { const key = 'Merge.Setting.' + c.id.split('.').pop(), text = t(key); return text === key ? t('Merge.Setting') : text; }
    const key = c.kind === 'feature' ? 'Feature.' + c.type : 'Asm.Mate.' + c.type, text = t(key);
    return text === key ? t('Merge.Item') : text;
  }

  /** What a feature is on this side and not on the other one, in the words of its dialog: "Depth 12". Only numbers and expressions: ids and the entities of a
      sketch say nothing to anybody. */
  function details(c, from, other) {
    const find = content => content.features.find(f => f.id === c.id), mine = c.kind === 'feature' && find(from), theirs = mine && find(other);
    if (!theirs) return '';
    const words = Object.entries(mine.params).filter(([key, v]) => typeof v !== 'object' && /^[-\d.(#]/.test(v) && v !== theirs.params[key]).map(([key, v]) => {
      const label = 'Dialog.' + key[0].toUpperCase() + key.slice(1), text = t(label);
      return text === label ? null : `${text} ${v}`;
    });
    return [mine.name !== theirs.name ? mine.name : null, ...words].filter(Boolean).slice(0, 3).join(' · ');
  }

  async function ask(id) {
    if (asking || !store.conflict(id)) return;
    asking = true;
    notices.set('state', null);
    const { by, conflicts, theirs } = store.conflict(id), mine = store.content(id);
    const answer = await askMerge({
      title: t('Merge.Title', store.tab(id).name), who: by || '',
      conflicts: conflicts.map(c => ({
        ...c, label: nameOf(c), details: { mine: details(c, mine, theirs), theirs: details(c, theirs, mine) },
        icon: c.kind === 'feature' ? FEATURES[c.type]?.icon || 'cube' : c.kind === 'part' ? 'part' : c.kind === 'item' ? 'assembly' : 'settings',
      })),
    });
    asking = false;
    if (answer === 'new') await asNew(id, store.tab(id).name);
    else if (answer && store.conflict(id) && !store.resolve(id, answer)) { ask(id); return; }
    status();
  }

  // ---- a sketch or a dialog that is open -----------------------------------------------------------------------------------

  let drafted = false, resumed = null;

  const writeDraft = debounce(async value => {
    if (!value && !drafted && !resumed) return;
    const old = resumed;
    drafted = !!value;
    resumed = null;
    try { await disk.draft(value); if (old) await disk.dropDraft(old); } catch { /* the page still asks before it is closed */ }
  }, 600);

  /** Keeps the open sketch or dialog on this device (null: it was accepted or cancelled). */
  function draft(value) {
    writeDraft(value && { ...value, studio: state.studio.id });
    if (!value) writeDraft.flush(null);
  }

  /** What was open when a page was closed, the newest first. It stays on this device until it is discarded, or was opened again and closed. */
  function offerDrafts([d, ...rest]) {
    if (!d) { notices.set('draft', null); return; }
    const drop = () => { disk.dropDraft(d.key).catch(() => {}); offerDrafts(rest); };
    // (a copy of the model from before may not have the tab yet)
    if (!store.has(d.studio)) { if (state.model.stale) offerDrafts(rest); else drop(); return; }
    notices.set('draft', {
      id: d.key, rank: 5, tone: 'info', icon: FEATURES[d.feature.type]?.icon || 'cube', text: t('Draft.Text', d.feature.name || t('Feature.' + d.feature.type)),
      actions: [{ text: t('Draft.Continue'), primary: true, run: () => goOn(d) }, { text: t('Draft.Discard'), run: drop }],
    });
  }

  async function goOn(d) {
    if (!await app.openStudio(d.studio) || !await app.leave()) return;
    // when it cannot be opened (its plane is gone) the offer stays
    await app.dialog.reopen(d);
    if (state.dialog?.feature !== d.feature) return;
    resumed = d.key;
    notices.set('draft', null);
  }

  // ---- the page comes and goes ---------------------------------------------------------------------------------------------

  const thumbnail = debounce(async () => {
    if (!app.canEdit() || app.versionId || state.mode !== 'idle' || !(state.kind === 'assembly' ? app.assembly.parts() : state.result?.parts || []).length) return;
    try {
      const png = await app.viewport.snapshot(320, 240);
      if (png) await request('PUT', `/live/models/${app.modelId}/thumbnail`, png);
    } catch { /* the picture is a nicety */ }
  }, 4000);

  // the server has a newer build, and this page asked for a part of its own that is gone (pwa.js)
  window.addEventListener('ms-outdated', () => notices.set('update', { rank: 4, tone: 'info', icon: 'refresh', text: t('Save.Outdated'), actions: [{ text: t('Update.Reload'), primary: true, run: () => location.reload() }] }));
  window.addEventListener('online', () => { store.retry(); status(); });
  window.addEventListener('offline', status);
  window.addEventListener('focus', () => { if (store.overall().signedOut) store.retry(); });
  document.addEventListener('visibilitychange', () => { if (opened) store.sleep(document.hidden); });
  ui.offline.addEventListener('click', () => store.retry());

  window.addEventListener('beforeunload', e => {
    if (!opened) return;
    const now = store.overall();
    // without a network the changes are kept on this device and sent the next time: no reason to hold anybody back
    const safe = !now.waiting || (now.state === 'offline' && now.kept && !navigator.onLine);
    if (safe && !app.dialog.changed()) return;
    store.flush();
    e.preventDefault();
  });

  return {
    store, net, disk, notices, open, started, status, nameOf, draft,
    /** Is there room for more features in the open tab? Says so when there is none. */
    hasRoom(features) {
      const size = sizeOf(state.content) + sizeOf(features);
      if (size <= limit()) return true;
      window.MatUi.alert(t('Save.TooBig', fmt(size / 1e6, 1), fmt(limit() / 1e6, 1)), { title: t('Save.TooBig.Title'), icon: 'alert' });
      return false;
    },
    keepHidden: () => writeLocal('hidden.' + state.studio.id, state.hidden.size ? [...state.hidden] : null),
    hiddenOf: id => new Set(readLocal('hidden.' + id) || []),
  };
}
