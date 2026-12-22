/* MatShape – views with a name, in the panel at the right: where one looked from and, if wanted, the section view, the hidden parts and the display mode of that moment. They belong to the
   tab (content.views, a change of the look only), so everybody sees them, also behind a link; one can be the view the tab opens with. The pictures in the list are drawn on the device and
   never saved.
     { id, name, camera: { q, target, height, perspective, aspect }, section?: [planes, see section.js], hidden?: [ids of parts, in an assembly of instances], display?: mode, home?: true }
   What a view does not say stays as it is when somebody goes there; an empty list says "no section" and "nothing hidden". */

import { v3 } from './geom.js';
import { menu, openMenuAt } from './menu.js';
import { cleanPlanes } from './section.js';
import { changeBeside } from './variables-panel.js';
import { sameView } from './viewing.js';
import { DISPLAY_MODES } from './viewport.js';
import { cut, el, icon, t, uid } from './util.js';

const STANDARD = [['front', 'look-front'], ['back', 'look-back'], ['left', 'look-left'], ['right', 'look-right'], ['top', 'look-top'], ['bottom', 'look-bottom'], ['iso', 'view-iso']];
const WIDTH = 176, HEIGHT = 112, PICTURES = 40;

/** A view as it was stored, without what cannot be right (an older or a broken content); null: it says nothing. */
export function cleanView(v) {
  const c = v?.camera, numbers = (list, n) => Array.isArray(list) && list.length === n && list.every(Number.isFinite);
  if (typeof v?.id !== 'string' || !c || !numbers(c.q, 4) || !Math.hypot(...c.q) || !numbers(c.target, 3) || !(c.height > 0)) return null;
  return {
    id: v.id, name: typeof v.name === 'string' && v.name.trim() ? cut(v.name.trim(), 120) : '–',
    camera: { q: c.q, target: c.target, height: c.height, perspective: c.perspective === true, ...(c.aspect > 0 ? { aspect: c.aspect } : {}) },
    ...(Array.isArray(v.section) ? { section: cleanPlanes(v.section) } : {}), ...(Array.isArray(v.hidden) ? { hidden: v.hidden.filter(x => typeof x === 'string') } : {}),
    ...(DISPLAY_MODES.includes(v.display) ? { display: v.display } : {}), ...(v.home === true ? { home: true } : {}),
  };
}

/** How much a view has to show from top to bottom in a window of another shape: on a narrow one so much that nothing is cut off at the sides, but never more than the parts need. */
export function heightFor(camera, aspect, points) {
  if (!camera.aspect || aspect >= camera.aspect) return camera.height;
  const [x, y, z, w] = camera.q, r = [-x, -y, -z];
  let whole = 0;
  for (const p of points) {
    // the place as the camera sees it: turned back by q
    const d = v3.sub(p, camera.target), c = v3.scale(v3.cross(r, d), 2), [a, b] = v3.add(v3.add(d, v3.scale(c, w)), v3.cross(r, c));
    whole = Math.max(whole, 2.1 * Math.abs(b), 2.1 * Math.abs(a) / aspect);
  }
  const wide = camera.height * camera.aspect / aspect;
  return Math.max(camera.height, points.length ? Math.min(wide, whole) : wide);
}

/** "View 3": the first name of that kind nobody has. */
export function nextName(views, word) { for (let n = 1; ; n++) { const name = word.replace('{0}', n); if (!views.some(v => v.name === name)) return name; } }

export function createViews(app) {
  const { state, viewport, canEdit } = app;
  let renaming = null, about = null, shape = 0, filling = false;

  const list = () => (state.kind === 'drawing' || !Array.isArray(state.content?.views) ? [] : state.content.views.map(cleanView).filter(Boolean));
  const find = id => list().find(v => v.id === id);
  const parts = () => (state.kind === 'assembly' ? [...app.assembly.layout?.leaves.keys() || []] : (state.result?.parts || []).map(p => p.id));
  const aspect = () => viewport.view.width / viewport.view.pixels;

  // ---- as it is now --------------------------------------------------------------------------------------------------------

  const camera = () => { const c = viewport.saveView(), short = (v, n) => Number(v.toPrecision(n)); return { q: c.q.map(x => short(x, 9)), target: c.target.map(x => short(x, 9)), height: short(c.height, 7), perspective: !!c.perspective, aspect: short(aspect(), 4) }; };
  const NOW = { section: () => app.section.now() || [], hidden: () => [...app.viewing.hidden()], display: () => state.display };

  const change = fn => changeBeside(app, c => { c.views = Array.isArray(c.views) ? c.views : []; fn(c.views, id => c.views.find(v => v.id === id)); }).then(done => { app.side.update(); return done; });

  /** Keeps the view of now: with the section and the hidden parts, which are what it was made for; the display mode only when the person asks for it. */
  function add() {
    const view = { id: uid('v'), name: nextName(list(), t('Views.Name')), camera: camera(), section: NOW.section(), hidden: NOW.hidden() };
    renaming = view.id;
    app.side.show('views');
    return change(views => { views.push(view); });
  }

  const update = id => change((_, view) => { const v = view(id); if (!v) return; v.camera = camera(); for (const what of Object.keys(NOW)) if (v[what] !== undefined) v[what] = NOW[what](); });

  // ---- going there ---------------------------------------------------------------------------------------------------------

  const goal = v => ({ ...v.camera, height: heightFor(v.camera, aspect(), viewport.pointsOf(parts())) });

  /** Everything but the camera. While something is drawn or a form is open only the cut: the rest would change what can be clicked. */
  function dress(v) {
    if (state.mode === 'sketch') return;
    if (v.section) app.section.set(v.section);
    if (state.mode === 'dialog') return;
    if (v.hidden && (v.hidden.length || app.viewing.anyHidden())) app.viewing.setHidden(v.hidden);
    if (v.display) app.view.setDisplay(v.display);
  }

  function go(id) {
    const v = find(id);
    if (!v) return;
    dress(v);
    viewport.restoreView(goal(v));
    app.view.mark();
  }

  const home = () => { const v = list().find(x => x.home); if (v) go(v.id); };

  let started = null;                   // the tab that has opened with its home view

  /** A tab opens: its home view, if it has one (viewing.js). True when it did. */
  function start(animate) {
    const v = list().find(x => x.home), id = state.studio?.id;
    if (!v) return false;
    viewport.restoreView(goal(v), animate);
    // the rest when the page has finished showing the parts; what somebody has hidden on this device stays hidden
    if (started !== id) { started = id; setTimeout(() => { if (state.studio?.id !== id) return; dress(app.viewing.anyHidden() ? { ...v, hidden: undefined } : v); app.view.mark(); }); }
    return true;
  }

  // ---- the pictures --------------------------------------------------------------------------------------------------------

  const pictures = new Map();           // what a view shows -> its canvas
  let drawing = 0;
  const keyOf = v => JSON.stringify([shape, state.studio?.id, viewport.themeName, document.documentElement.dataset.theme, v.camera, v.section, v.hidden, v.display]);

  async function draw() {
    drawing = 0;
    if (app.side.open !== 'views' || !['idle', 'measure'].includes(state.mode) || !parts().length) return;
    if (viewport.view.run) { later(); return; }
    const v = list().slice(0, PICTURES).find(x => !pictures.has(keyOf(x)));
    if (!v) return;
    const key = keyOf(v), gone = new Set(state.kind === 'assembly' ? (v.hidden || []).flatMap(id => app.assembly.layout?.units.get(id)?.leaves || []) : v.hidden || []);
    const canvas = await viewport.picture(WIDTH, HEIGHT, { view: { ...v.camera, height: heightFor(v.camera, WIDTH / HEIGHT, viewport.pointsOf(parts())) }, frames: app.section.framesOf(v.section || []), hidden: gone, mode: v.display || 'shaded' });
    if (pictures.size > 3 * PICTURES) pictures.clear();
    pictures.set(key, canvas);
    app.side.update();
    later();
  }
  // one after the other, when nothing else has to be done
  function later(ms = 60) { clearTimeout(drawing); drawing = setTimeout(() => (window.requestIdleCallback ? window.requestIdleCallback(draw, { timeout: 800 }) : draw()), ms); }
  for (const what of ['parts', 'dragend']) viewport.on(what, () => { shape++; if (app.side.open === 'views') { app.side.update(); later(500); } });

  // ---- the panel -----------------------------------------------------------------------------------------------------------

  const small = (name, ic, onclick, more) => el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', 'aria-label': name, 'data-tip': name, 'data-tip-align': 'end', onclick, ...more }, icon(ic));

  const rowMenu = menu('ms-view-menu', [
    ['update', 'view-save', t('Views.Update')], ['rename', 'type', t('Views.Rename')], ['home', 'home', t('Views.MakeHome')], ['nohome', 'home', t('Views.NoHome')], null,
    ['up', 'arrow-up', t('Tree.MoveUp')], ['down', 'arrow-down', t('Tree.MoveDown')], null, ['delete', 'trash', t('Views.Delete'), true],
  ], action => act(action, about));

  function act(action, id) {
    const all = list(), i = all.findIndex(v => v.id === id);
    if (i < 0) return;
    if (action === 'update') update(id);
    else if (action === 'rename') { renaming = id; app.side.update(); }
    else if (action === 'home' || action === 'nohome') change(views => { for (const v of views) if (action === 'home' && v.id === id) v.home = true; else delete v.home; });
    else if (action === 'delete') change(views => { views.splice(views.findIndex(v => v.id === id), 1); });
    else { const to = all[i + (action === 'up' ? -1 : 1)]; if (to) change(views => { const from = views.findIndex(v => v.id === id), at = views.findIndex(v => v.id === to.id); views.splice(at, 0, ...views.splice(from, 1)); }).then(() => document.querySelector(`[data-key="view:${CSS.escape(id)}"]`)?.focus()); }
  }

  /** Fills the menu for a view: only what can be done with it. */
  function prepare(id) {
    about = id;
    const all = list(), i = all.findIndex(v => v.id === id), on = { home: !all[i].home, nohome: !!all[i].home, up: i > 0, down: i < all.length - 1 };
    rowMenu.querySelectorAll('[data-item]').forEach(b => { b.hidden = on[b.dataset.item] === false; });
  }

  /** What a view brings with it: three switches; one that is switched on takes it as it is now. */
  const KEPT = [['section', 'section', 'Views.Section'], ['hidden', 'eye-off', 'Views.Hidden'], ['display', 'cube', 'Views.Display']];
  function kept(v) {
    return el('span', { class: 'ms-views__kept' }, KEPT.map(([what, ic, text]) => {
      const on = v[what] !== undefined, say = t(on ? 'Views.Keeps' : 'Views.KeepsNot', t(text));
      if (!canEdit()) return on && (what === 'display' || v[what].length) ? el('span', { class: 'ms-views__chip', title: t(text) }, icon(ic)) : null;
      return el('button', { type: 'button', class: 'ms-views__chip', 'aria-pressed': String(on), 'aria-label': t(text), title: say, 'data-key': `view-${what}:${v.id}`, onclick: () => change((_, view) => { const x = view(v.id); if (on) delete x[what]; else x[what] = NOW[what](); }) }, icon(ic));
    }));
  }

  /** Goes there; on a phone the panel lies over half of the view, so it makes room for what was asked for. */
  function look(go) { go(); if (window.matchMedia('(max-width: 720px)').matches) app.side.show(null); }

  function row(v) {
    const picture = pictures.get(keyOf(v)), thumb = el('span', { class: 'ms-views__picture' }, picture || icon('views'), v.home ? el('span', { class: 'ms-views__home', title: t('Views.IsHome') }, icon('home')) : null);
    const name = renaming === v.id && canEdit() ? field(v) : el('button', { type: 'button', class: 'ms-views__name', 'data-key': 'view:' + v.id, title: v.name, onclick: () => look(() => go(v.id)) }, v.name);
    const node = el('li', { class: 'ms-views__row', 'data-view-id': v.id }, el('button', { type: 'button', class: 'ms-views__go', tabindex: '-1', 'aria-hidden': 'true', onclick: () => look(() => go(v.id)) }, thumb), el('div', { class: 'ms-views__text' }, name, kept(v)),
      canEdit() ? small(t('Views.More'), 'more-horizontal', () => prepare(v.id), { 'data-menu-toggle': 'ms-view-menu', 'aria-haspopup': 'menu' }) : null);
    if (canEdit()) {
      node.addEventListener('contextmenu', e => { e.preventDefault(); prepare(v.id); openMenuAt(rowMenu, e.clientX, e.clientY, () => document.querySelector(`[data-key="view:${CSS.escape(v.id)}"]`)); });
      node.addEventListener('keydown', e => { if (e.target.matches('input')) return; if (e.key === 'F2') { e.preventDefault(); act('rename', v.id); } else if (e.key === 'Delete') { e.preventDefault(); act('delete', v.id); } });
    }
    return node;
  }

  function field(v) {
    const input = el('input', { class: 'mat-input mat-input--sm', value: v.name, maxlength: '120', 'aria-label': t('Views.Rename'), 'data-key': 'name:' + v.id });
    const end = keep => {
      if (renaming !== v.id) return;
      renaming = null;
      const text = input.value.trim();
      if (keep && text && text !== v.name) change((_, view) => { const x = view(v.id); if (x) x.name = text; }); else app.side.update();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(e.key === 'Enter'); requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(`[data-key="view:${CSS.escape(v.id)}"]`)?.focus())); } });
    // the panel that is filled again takes the field away for a moment: that is no end
    input.addEventListener('blur', () => { if (!filling) end(true); });
    return input;
  }

  function render(body) {
    const all = list(), fresh = renaming && !body.querySelector(`[data-key="name:${CSS.escape(renaming)}"]`), history = app.viewing.history;
    filling = true;
    body.replaceChildren(
      el('div', { class: 'ms-views__standard', role: 'group', 'aria-label': t('Views.Standard') }, STANDARD.map(([name, ic]) => el('button', { type: 'button', class: 'ms-views__std', 'data-key': 'std:' + name, onclick: () => look(() => viewport.setView(name)) }, icon(ic), el('span', null, t(name === 'iso' ? 'Views.Iso' : 'View.Cube.' + name)))),
        el('button', { type: 'button', class: 'ms-views__std', 'data-key': 'std:before', title: t('Command.view.before'), onclick: () => look(() => history.back()) }, icon('view-previous'), el('span', null, t('Views.Before')))),
      ...(canEdit() ? [el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm ms-views__add', 'data-key': 'add', onclick: () => add() }, icon('view-save'), el('span', null, t('Views.Save')))] : []),
      all.length ? el('ul', { class: 'ms-views__list' }, all.map(row)) : el('p', { class: 'ms-views__none' }, t(canEdit() ? 'Views.None' : 'Views.NoneHere')));
    filling = false;
    mark();
    // after the panel has given the focus back to what had it
    if (fresh) queueMicrotask(() => { const input = body.querySelector('.ms-views__text input'); input?.focus(); input?.select(); input?.scrollIntoView({ block: 'nearest' }); });
    if (all.some(v => !pictures.has(keyOf(v)))) later();
  }

  /** Marks the view one is looking from. */
  function mark() {
    const now = viewport.saveView();
    for (const node of document.querySelectorAll('.ms-views__row')) { const v = find(node.dataset.viewId), on = !!v && sameView(now, { ...v.camera, height: goal(v).height }); if (on) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current'); }
  }
  let marking = 0;
  viewport.on('render', () => { if (app.side.open !== 'views') return; clearTimeout(marking); marking = setTimeout(mark, 160); });

  app.side.add({ id: 'views', icon: 'views', title: t('Views.Title'), kinds: ['studio', 'assembly'], render, closed: () => { renaming = null; } });

  return { list, add, go, home, start };
}
