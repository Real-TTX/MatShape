/* MatShape – the list of the features: open, rename, suppress, move, roll back, delete, put into folders, search, and see what is built on what. This module holds the list together:
   what is chosen, which folders are closed (this device), the keys, the menu. The rest:
     tree-rows.js    how a row looks               tree-head.js   the lines above the list (search, the first problem, relations)
     tree-move.js    dragging and moving           tree-drag.js   the gesture (mouse and finger)
     tree-edit.js    the changes of the content    tree-refs.js   what a feature is built on        tree-ask.js   the questions
   Every action finds its features by their ids at the moment it changes something: a dialog, a sketch or somebody else may have changed the list since the menu was opened. While a
   feature or sketch is open, names and the eyes of other sketches can be changed beside it; everything else first ends what is open (app.leave: accepted when it is fine). */

import { faceKey } from './model.js';
import { fillMenu, menu, openMenuAt } from './menu.js';
import { spaceHit, viewRef } from './hits.js';
import { meshIndex } from './picking.js';
import { askDelete, askName } from './tree-ask.js';
import { dissolve, foldersOf, makeFolder, membersOf, move, rangeOf, remove as removeFrom, rollTo } from './tree-edit.js';
import { createTreeHead } from './tree-head.js';
import { createTreeMove } from './tree-move.js';
import { linksIn, reach } from './tree-refs.js';
import { barRow, canHide, defaultRows, featureRow, folderRow, iconOf, messageOf, nameOf } from './tree-rows.js';
import { shown as worth, variablesOf } from './variables.js';
import { el, fmt, readLocal, t, toast, uid, writeLocal } from './util.js';

const FOLDER = 'folder:', BAR = 'bar', ORIGIN = 'origin';
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export function createTree(app) {
  const { ui, state, viewport, canEdit } = app, list = ui.tree;
  list.setAttribute('role', 'tree');
  // it is called what stands above it; the page names the whole panel here
  list.setAttribute('aria-label', list.closest('.ms-side__part').querySelector('.ms-side__head span').textContent);
  list.setAttribute('aria-multiselectable', 'true');

  // a row is called by its key: the id of a feature, "folder:<id>", "plane:top", "origin", "bar"
  const chosen = new Set();             // the keys of the chosen rows (features and folders)
  let current = null, anchor = null;    // the row the keyboard is on, the one Shift counts from
  let tab = null, closed = new Set();   // the open tab, its closed folders
  let origin = false;                   // the planes of the origin are seen
  let filter = null, related = null, many = false;
  let rows = [];                        // what is seen, from top to bottom: { key, node, kind: 'feature' | 'folder' | 'bar' | 'plain', … } (dropPlace in tree-edit.js)
  let firstError = null;                // the row whose message is always written out
  let drawn = [state.content, null], held = false, waiting = false, back = false;

  const find = id => state.content.features.find(f => f.id === id);
  const folder = id => (state.content.folders || []).find(f => f?.id === id);
  const rowOf = key => rows.find(r => r.key === key);

  // ---- the list ------------------------------------------------------------------------------------------------------------

  /** made: how many features the view shows (the model at the feature that is open); else all up to the rollback bar. */
  function render(content = state.content, made = null) {
    drawn = [content, made];
    // the rows stay as they are while one of them is in the hand
    if (held) { waiting = true; return; }
    if (tab !== state.studio?.id) start();
    const { features } = content, of = foldersOf(content), status = statusNow(), rollback = content.rollback ?? features.length;
    const sketches = new Map((state.result?.sketches || []).map(s => [s.fid, s])), names = new Map((content.folders || []).map(f => [f?.id, f]));
    // what a variable is worth where it stands: further down another one of its name may count
    const values = new Map(variablesOf(content, app.unit()).filter(x => !x.off && !x.error).map(x => [x.id, worth(x, x.text, { units: app.units(), unit: app.unit(), fmt })]));
    const old = rows, at = old.findIndex(r => r.key === current), focus = list.contains(document.activeElement) ? document.activeElement.dataset.partOf || 'row' : back && document.activeElement === document.body ? 'row' : null;
    const seen = matching(content, status), links = related && linksIn(content);
    const relatives = links && relations(content, links);
    const next = i => features[i]?.id ?? null;
    firstError = features.find(f => status[f.id]?.state === 'error')?.id;
    // the folder the bar stands in is open: the bar would be nowhere
    const unfolded = id => !!filter || !closed.has(id) || (rollback < features.length && of[rollback] === id && of[rollback - 1] === id);
    rows = [];

    if (!filter) {
      const d = defaultRows({ open: origin, toggle: () => toggle(ORIGIN) });
      rows.push({ key: ORIGIN, node: d.head, kind: 'plain', open: origin }, ...d.planes.map(node => ({ key: 'plane:' + node.dataset.plane, node, kind: 'plain', parent: ORIGIN })));
    }
    const bar = i => {
      const inside = i < features.length && of[i] && of[i] === of[i - 1] ? of[i] : null;
      rows.push({ key: BAR, kind: 'bar', folder: inside, next: next(i), node: barRow({ moved: content.rollback !== null, inside: !!inside, canEdit: canEdit(), behind: i ? nameOf(features[i - 1]) : '', toEnd: () => ended(() => app.change(c => rollTo(c, null))) }) });
    };
    features.forEach((f, i) => {
      const id = of[i], barAbove = i === rollback;
      if (barAbove && !filter) bar(i);
      if (id && id !== of[i - 1]) {
        const last = of.lastIndexOf(id) + 1, members = features.slice(i, last);
        if (!seen || members.some(m => seen.has(m.id))) rows.push({
          key: FOLDER + id, kind: 'folder', id, folder: null, open: unfolded(id), first: f.id, next: next(last), barAbove,
          node: folderRow(names.get(id), {
            open: unfolded(id), count: members.length, errors: unfolded(id) ? 0 : members.filter(m => status[m.id]?.state === 'error').length, suppressed: members.every(m => m.suppressed), rolled: i >= Math.min(rollback, made ?? Infinity),
            canMenu: canEdit(), menu: () => prepare(FOLDER + id), toggle: () => toggle(FOLDER + id),
          }),
        });
      }
      if ((id && !unfolded(id)) || (seen && !seen.has(f.id))) return;
      const shown = state.result ? visible(f.id, content) : true, node = featureRow(f, {
        status: status[f.id], suppressed: !!f.suppressed, rolled: i >= Math.min(rollback, made ?? Infinity), editing: state.dialog?.feature.id === f.id, inside: !!id,
        message: f.id === firstError || chosen.has(f.id), sketch: sketches.get(f.id), shown, worth: i < Math.min(rollback, made ?? Infinity) ? values.get(f.id) : null,
        canMenu: canEdit(), eye: () => showOrHide([f.id]), menu: () => prepare(f.id),
      });
      if (relatives) for (const [cls, ids] of relatives) if (ids.has(f.id)) node.classList.add(cls);
      rows.push({ key: f.id, kind: 'feature', id: f.id, folder: id, parent: id ? FOLDER + id : null, next: next(i + 1), barAbove, node });
    });
    if (rollback >= features.length && !filter) bar(features.length);

    for (const r of rows) r.node.dataset.key = r.key;
    for (const key of [...chosen]) if (key.startsWith(FOLDER) ? !of.includes(key.slice(FOLDER.length)) : !features.some(f => f.id === key)) chosen.delete(key);
    list.classList.toggle('is-related', !!relatives);
    list.replaceChildren(...rows.map(r => r.node), ...(filter && !rows.length ? [el('li', { class: 'ms-tree__none', role: 'none' }, t('Tree.FoundNone'))] : []));
    // the row that had the keyboard is gone: the next one that is still there
    if (current && !rowOf(current)) current = (old.slice(at + 1).find(r => rowOf(r.key)) || old.slice(0, Math.max(0, at)).findLast(r => rowOf(r.key)) || rows[0])?.key ?? null;
    mark();
    ui.featureCount.textContent = String(features.length);
    head.drawProblems({ errors: features.filter(f => status[f.id]?.state === 'error').length, warnings: features.filter(f => status[f.id]?.state === 'warn').length });
    head.drawMany(many ? picked().ids.length : null);
    if (focus && current) { const { node } = rowOf(current); (node.querySelector(`[data-part-of="${focus}"]`) || node).focus({ preventScroll: true }); back = false; }
  }

  /** The states of the features. A new one that was only opened and has nothing yet has no error (its dialog says what it needs). */
  function statusNow() {
    const status = state.result?.status || {}, open = state.dialog;
    return open?.isNew && status[open.feature.id] && !app.dialog.changed() ? { ...status, [open.feature.id]: undefined } : status;
  }

  const redraw = () => render(...drawn);

  /** The keyboard goes back to the row it was on, also when the row is drawn anew: the button of the menu, or what a question gives the focus back to, is gone by then. */
  function home() {
    back = true;
    setTimeout(() => { if (back && document.activeElement === document.body && !held && rowOf(current)) rowOf(current).node.focus({ preventScroll: true }); }, 30);
  }
  // whoever does something else meanwhile has it there
  for (const event of ['pointerdown', 'keydown']) window.addEventListener(event, () => { back = false; }, true);

  /** Another tab: what was chosen or searched belongs to the one before. */
  function start() {
    tab = state.studio?.id;
    closed = new Set(readLocal('folders.' + tab) || []);
    chosen.clear();
    current = anchor = related = null;
    many = false;
    head.close();
    head.drawRelations(null);
  }

  /** Shows what is chosen, and which row the Tab key comes to. */
  function mark() {
    const whole = new Set([...chosen].filter(k => k.startsWith(FOLDER)).map(k => k.slice(FOLDER.length))), entry = rowOf(current) || rows.find(r => r.kind === 'feature') || rows[0];
    for (const r of rows) {
      const on = chosen.has(r.key) || (r.kind === 'feature' && whole.has(r.folder));
      r.node.classList.toggle('is-current', on);
      if (r.kind === 'feature' || r.kind === 'folder') r.node.setAttribute('aria-selected', String(on));
      r.node.tabIndex = r === entry ? 0 : -1;
    }
  }

  // ---- choosing ------------------------------------------------------------------------------------------------------------

  /** What an action on a row means: every chosen row when it is one of them, else that row alone. { ids of features (in the order of the list), whole: ids of folders chosen as such }. */
  let there = 0;                       // how many features there were at the last choice

  function picked(keys = chosen) {
    const whole = [...keys].filter(k => k.startsWith(FOLDER)).map(k => k.slice(FOLDER.length)), set = new Set([...keys, ...whole.flatMap(id => membersOf(state.content, id))]);
    return { ids: state.content.features.filter(f => set.has(f.id)).map(f => f.id), whole };
  }

  function choose(keys, at = keys.at(-1)) {
    chosen.clear();
    keys.forEach(k => chosen.add(k));
    current = at ?? current;
    anchor = current;
    after();
  }

  /** The message of a problem is written into the rows that are chosen, so they are drawn anew when one of these has one. */
  function after() {
    there = state.content.features.length;
    const status = statusNow(), speaks = rows.some(r => r.kind === 'feature' && messageOf(status[r.id]) && (chosen.has(r.key) || r.id === firstError) !== !!r.node.querySelector('.ms-tree__message'));
    if (speaks) redraw(); else mark();
    if (many) head.drawMany(picked().ids.length);
  }

  function flip(key) {
    const own = rowOf(key);
    // one feature out of a folder that is chosen: the others of it stay
    if (own?.folder && chosen.delete(FOLDER + own.folder)) membersOf(state.content, own.folder).forEach(id => chosen.add(id));
    if (!chosen.delete(key)) chosen.add(key);
    current = anchor = key;
    after();
  }

  /** From the row Shift counts from to this one. A folder is meant as a whole only when all of it that is seen is in between. */
  function range(key) {
    const able = rows.filter(r => r.kind === 'feature' || r.kind === 'folder'), a = able.findIndex(r => r.key === (rowOf(anchor) ? anchor : key)), b = able.findIndex(r => r.key === key);
    if (a < 0 || b < 0) return;
    const some = able.slice(Math.min(a, b), Math.max(a, b) + 1), from = anchor;
    chosen.clear();
    for (const r of some) if (r.kind === 'feature' || !r.open || able.filter(x => x.folder === r.id).every(x => some.includes(x))) chosen.add(r.key);
    current = key;
    anchor = rowOf(from) ? from : key;
    after();
  }

  /** What a feature made that has a place in space, as a hit of the view: a plane, an axis, a point, a curve; null: it made something else. */
  const placeOf = (f, input) => (f.type === 'plane' ? { kind: 'plane', ref: { kind: 'plane', id: f.id } } : input && spaceHit(f.id, input));
  /** A feature as the hit of its row. */
  const hitOf = (f, input) => placeOf(f, input) || (f.type === 'sketch' ? { kind: 'sketch', sketch: f.id } : { kind: 'feature', feature: f.id });
  /** A click on the row of a plane, an axis … : for the open dialog, or for what is measured. */
  const offer = (hit, more) => { if (state.picker) state.picker.offer(hit); else if (state.mode === 'measure') app.selected.toggle(hit, more ? Infinity : 2); };

  list.addEventListener('click', e => {
    const row = rowOf(e.target.closest('[data-key]')?.dataset.key);
    if (!row || e.target.closest('button')) return;
    if (row.node.dataset.plane) { offer({ kind: 'plane', ref: { kind: 'std', name: row.node.dataset.plane } }, e.shiftKey); current = row.key; mark(); return; }
    if (row.kind === 'plain') { toggle(row.key); return; }
    if (row.kind === 'bar') { current = BAR; mark(); return; }
    // an open dialog may want the sketch, the plane or the feature itself
    if (state.picker) {
      const f = row.kind === 'feature' && find(row.id);
      if (f) offer(hitOf(f, state.dialog?.input || state.result));
      return;
    }
    if (state.mode === 'measure') {
      const f = row.kind === 'feature' && find(row.id), hit = f && placeOf(f, state.result);
      if (hit) { offer(hit, e.shiftKey); current = row.key; mark(); return; }
    }
    if (e.shiftKey) range(row.key);
    else if (e.ctrlKey || e.metaKey || many) flip(row.key);
    else choose([row.key]);
  });
  list.addEventListener('dblclick', e => {
    const row = rowOf(e.target.closest('[data-key]')?.dataset.key);
    if (!row || many || e.target.closest('button, .ms-tree__twist')) return;
    if (row.kind === 'feature') app.dialog.edit(row.id); else if (row.kind === 'folder') toggle(row.key);
  });
  // a click with Shift chooses rows and not their text
  list.addEventListener('mousedown', e => { if (e.shiftKey) e.preventDefault(); });
  list.addEventListener('focusin', e => { const key = e.target.closest('[data-key]')?.dataset.key; if (key && key !== current) { current = key; mark(); } });

  // what a feature made lights up in the view while the pointer is on its row
  const made = new WeakMap();
  /** The faces of a result by the feature that made them. */
  function facesOf(result) {
    if (!made.has(result)) {
      const by = new Map();
      for (const part of result.parts) for (const face of meshIndex(part.mesh).faces.keys()) {
        const maker = String(faceKey(result, face)).split(/[:/]/)[0];
        if (!by.has(maker)) by.set(maker, []);
        by.get(maker).push({ part: part.id, face });
      }
      made.set(result, by);
    }
    return made.get(result);
  }
  function light(row) {
    if (row.node.dataset.plane) return { plane: row.node.dataset.plane };
    const f = row.kind === 'feature' && find(row.id), { result } = state;
    if (!f || !result) return null;
    if (f.type === 'plane') return { plane: f.id };
    if (f.type === 'sketch') return visible(f.id, state.content) ? result.sketches.find(s => s.fid === f.id)?.entities.map(x => ({ sketch: f.id, curve: x.id })) : null;
    const made = spaceHit(f.id, result);
    if (made) return visible(f.id, state.content) ? viewRef(made.ref, result) : null;
    return facesOf(result).get(f.id) || null;
  }
  let lit = null;
  list.addEventListener('pointerover', e => {
    const row = e.pointerType === 'mouse' && !held && state.mode === 'idle' ? rowOf(e.target.closest('[data-key]')?.dataset.key) : null;
    if ((row?.key ?? null) === lit) return;
    lit = row?.key ?? null;
    viewport.setHover(row && light(row));
  });
  list.addEventListener('pointerleave', () => { if (lit !== null) { lit = null; viewport.setHover(null); } });

  // ---- the keys of a row: they belong to the list, not to the view behind it -----------------------------------------------

  list.addEventListener('keydown', e => {
    const row = rowOf(e.target.closest('[data-key]')?.dataset.key), ctrl = e.ctrlKey || e.metaKey, feature = row?.kind === 'feature' || row?.kind === 'folder';
    if (!row) return;
    const onRow = e.target === row.node, at = rows.indexOf(row), go = to => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (!next) return;
      const able = next.kind === 'feature' || next.kind === 'folder';
      if (e.shiftKey && able) range(next.key); else if (ctrl || !able) { current = next.key; mark(); } else choose([next.key]);
      rowOf(next.key)?.node.focus();
      rowOf(next.key)?.node.scrollIntoView({ block: 'nearest' });
    };
    const mine = () => { if (chosen.has(row.key) || (row.folder && chosen.has(FOLDER + row.folder))) return picked(); return picked([row.key]); };
    const keys = {
      ArrowUp: () => (e.altKey ? shift(row, mine, -1) : go(at - 1)),
      ArrowDown: () => (e.altKey ? shift(row, mine, 1) : go(at + 1)),
      Home: () => go(0),
      End: () => go(rows.length - 1),
      ArrowRight: () => { if (row.open === false) toggle(row.key); else if (row.open) go(at + 1); },
      ArrowLeft: () => { if (row.open && (row.kind === 'folder' || row.key === ORIGIN)) toggle(row.key); else if (row.parent) go(rows.findIndex(r => r.key === row.parent)); },
      Enter: () => { if (!onRow) return false; if (row.kind === 'feature') app.dialog.edit(row.id); else if (row.open !== undefined) toggle(row.key); else if (row.node.dataset.plane) row.node.click(); },
      F2: () => { if (feature) rename(row.key); },
      Delete: () => { if (feature) { const { ids, whole } = mine(); remove(ids, whole); } },
      ' ': () => {
        if (!onRow) return false;
        if (row.kind === 'plain') { if (row.open !== undefined) toggle(row.key); else row.node.click(); return true; }
        if (!feature) return true;
        if (ctrl) { flip(row.key); return true; }
        const { ids } = mine();
        if (ids.every(id => canHide(find(id)))) showOrHide(ids); else suppressAll(ids);
      },
      Escape: () => { if (!chosen.size && !related && !filter && !many) return false; clear(); },
      ContextMenu: () => { if (feature) rowMenu(row, box(row)); },
    };
    if (e.shiftKey && e.key === 'F10') keys.F10 = keys.ContextMenu;
    if (ctrl && e.key.toLowerCase() === 'a') keys[e.key] = () => { anchor = null; choose(rows.filter(r => r.kind === 'feature').map(r => r.key), row.key); };
    // the dialog or sketch that is open has the other keys
    if (!Object.hasOwn(keys, e.key) || (e.key === 'Escape' && state.mode !== 'idle') || keys[e.key]() === false) return;
    e.preventDefault();
    e.stopPropagation();
  });

  const box = row => { const b = row.node.getBoundingClientRect(); return [b.left + 24, b.bottom - 6]; };

  /** Alt with an arrow: the row, or the rollback bar. */
  function shift(row, mine, way) {
    if (!canEdit() || filter) return;
    home();
    if (row.kind === 'bar') moves.stepBar(way); else if (row.kind !== 'plain') moves.step(mine(), way);
  }

  function clear() {
    chosen.clear();
    many = false;
    if (related) showRelations(null);
    if (filter) head.close(); else redraw();
  }

  // ---- folders that are open -----------------------------------------------------------------------------------------------

  function toggle(key) {
    if (key === ORIGIN) origin = !origin;
    else if (key.startsWith(FOLDER)) { const id = key.slice(FOLDER.length); if (!closed.delete(id)) closed.add(id); keepClosed(); }
    redraw();
  }
  function keepClosed() {
    for (const id of closed) if (!folder(id)) closed.delete(id);
    writeLocal('folders.' + tab, closed.size ? [...closed] : null);
  }

  /** Goes to a row, wherever it is: its folder is opened, a search that hides it is ended. */
  function jump(id) {
    const f = find(id), own = f && foldersOf(state.content)[state.content.features.indexOf(f)];
    if (!f) return;
    if (own && closed.delete(own)) keepClosed();
    if (filter && !rowOf(id)) head.close();
    choose([id]);
    redraw();
    const { node } = rowOf(id);
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'nearest' });
    node.classList.add('is-found');
    node.addEventListener('animationend', () => node.classList.remove('is-found'), { once: true });
  }

  // ---- search --------------------------------------------------------------------------------------------------------------

  /** The ids of the features the search finds; null: there is none. A word is looked for in the name, the kind and the name of a variable. */
  function matching(content, status) {
    if (!filter) return null;
    const is = {
      problem: f => ['error', 'warn'].includes(status[f.id]?.state), suppressed: f => !!f.suppressed, sketch: f => f.type === 'sketch', variable: f => f.type === 'variable',
    };
    const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean), { features } = content;
    head.drawChips(Object.fromEntries(Object.entries(is).map(([k, fn]) => [k, features.filter(fn).length])));
    const found = features.filter(f => (!filter.kind || is[filter.kind](f)) && words.every(w => `${nameOf(f)} ${t('Feature.' + f.type)} ${f.type === 'variable' ? '#' + f.params?.name : ''}`.toLowerCase().includes(w)));
    head.found(filter.kind || words.length ? found.length : null, features.length);
    return new Set(found.map(f => f.id));
  }

  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f' || state.kind !== 'studio' || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    app.view.toggleSide(true);
    head.open();
  });

  // ---- relations -----------------------------------------------------------------------------------------------------------

  /** The marks of the rows a feature is built on, and of those that are built on it: [[class, ids]]; fills the lines above the list. */
  function relations(content, links) {
    related = related.filter(id => links.has(id));
    if (!related.length) { related = null; head.drawRelations(null); return null; }
    const direct = way => new Set(related.flatMap(id => links.get(id)[way]).filter(id => !related.includes(id)));
    const [uses, usedBy, allUses, allUsedBy] = [direct('uses'), direct('usedBy'), reach(links, related, 'uses'), reach(links, related, 'usedBy')];
    const chips = ids => content.features.filter(f => ids.has(f.id)).map(f => ({ id: f.id, name: nameOf(f), icon: iconOf(f) }));
    const only = related.length === 1 && content.features.find(f => f.id === related[0]);
    head.drawRelations({ title: only ? t('Tree.RelationsOf', nameOf(only)) : t('Tree.RelationsOfMany', related.length), uses: chips(uses), usedBy: chips(usedBy), farUses: allUses.size - uses.size, farUsedBy: allUsedBy.size - usedBy.size });
    return [['is-subject', new Set(related)], ['is-uses', allUses], ['is-usedby', allUsedBy], ['is-far', new Set([...allUses, ...allUsedBy].filter(id => !uses.has(id) && !usedBy.has(id)))]];
  }

  function showRelations(ids) {
    related = ids?.length ? ids : null;
    if (!related) head.drawRelations(null);
    redraw();
  }

  // ---- the menu ------------------------------------------------------------------------------------------------------------

  const rowMenuBox = menu('ms-feature-menu', [], () => {});
  let target = null;                    // { key, ids, whole }: what the open menu is about
  const others = [];                    // items of other modules for the menu of the whole list

  /** Fills the menu for a row (without one: for what is chosen). */
  function prepare(key = null) {
    // (marked, not drawn anew: the button that opens the menu has to stay where it is)
    if (key && !chosen.has(key)) { chosen.clear(); chosen.add(key); current = anchor = key; mark(); }
    target = { key: key ?? (chosen.size === 1 ? [...chosen][0] : null), ...picked() };
    // the dialog may show a feature that is in no content yet
    if (key && !target.ids.length) target.ids = [key];
    fillMenu(rowMenuBox, itemsOf(target), act);
  }

  function itemsOf({ key, ids, whole }) {
    const some = ids.map(find).filter(Boolean), n = ids.length, one = n === 1 && !whole.length ? some[0] : null, own = whole.length === 1 && key?.startsWith(FOLDER) && membersOf(state.content, whole[0]).length === n;
    const gone = ['delete', 'trash', n === 1 ? t('Tree.Delete') : t('Tree.DeleteN', n), true, { key: t('Tree.KeyDelete') }];
    if (!some.length) return canEdit() ? [gone] : [];
    const drawn = some.filter(canHide), only = drawn.every(f => f.type === 'sketch'), off = isOff(some), text = (name, single) => (n === 1 ? t(single) : t(name, n)), seen = drawn.some(f => visible(f.id, state.content));
    const viewText = drawn.length === 1 ? (only ? t(seen ? 'Tree.HideSketch' : 'Tree.ShowSketch') : t(seen ? 'Tree.Hide' : 'Tree.Show')) : only ? t(seen ? 'Tree.HideSketches' : 'Tree.ShowSketches', drawn.length) : t(seen ? 'Tree.HideN' : 'Tree.ShowN', drawn.length);
    const view = drawn.length ? ['view', seen ? 'eye-off' : 'eye', viewText, false, { key: some.length === drawn.length ? t('Tree.KeySpace') : null }] : null;
    const relation = ['relations', 'link', t('Tree.Relations')];
    if (!canEdit()) return [view, relation].filter(Boolean);
    const inside = loose(state.content, ids, whole).length > 0, can = way => !filter && moves.can({ ids, whole }, way);
    return [
      one ? ['edit', 'edit', t('Tree.Edit'), false, { key: t('Tree.KeyEnter') }] : own ? ['toggle', closed.has(whole[0]) ? 'folder-open' : 'folder', t(closed.has(whole[0]) ? 'Tree.OpenFolder' : 'Tree.CloseFolder')] : undefined,
      one || own ? ['rename', 'type', t('Tree.Rename'), false, { key: 'F2' }] : undefined,
      null,
      ['suppress', 'suppress', off ? text('Tree.UnsuppressN', 'Tree.Unsuppress') : text('Tree.SuppressN', 'Tree.Suppress'), false, { key: some.length === drawn.length ? null : t('Tree.KeySpace') }],
      view || undefined,
      one || own ? ['rollback', 'rollback', t('Tree.RollbackHere')] : undefined,
      relation,
      null,
      ['up', 'arrow-up', t('Tree.MoveUp'), false, { disabled: !can(-1), key: isMac ? '⌥↑' : 'Alt+↑' }],
      ['down', 'arrow-down', t('Tree.MoveDown'), false, { disabled: !can(1), key: isMac ? '⌥↓' : 'Alt+↓' }],
      own ? ['dissolve', 'folder-open', t('Tree.Dissolve')] : rangeOf(state.content, ids) ? ['folder', 'folder', n === 1 ? t('Tree.NewFolder1') : t('Tree.NewFolderN', n)] : undefined,
      inside ? ['out', 'arrow-right', t('Tree.OutOfFolder')] : undefined,
      many || !matchMedia('(pointer: coarse)').matches ? undefined : ['many', 'list-checks', t('Tree.Many')],
      null,
      gone,
    ].filter(x => x !== undefined);
  }

  function act(action) {
    const { key, ids, whole } = target;
    home();
    const run = {
      edit: () => app.dialog.edit(ids[0]), rename: () => rename(key), toggle: () => toggle(key), view: () => showOrHide(ids.filter(id => find(id) && canHide(find(id)))), relations: () => showRelations(ids),
      suppress: () => suppressAll(ids), up: () => moves.step({ ids, whole }, -1), down: () => moves.step({ ids, whole }, 1), folder: () => newFolder(ids), delete: () => remove(ids, whole),
      dissolve: () => ended(() => app.change(c => dissolve(c, whole[0]))), out: () => ended(() => app.change(c => takeOut(c, ids, whole))), many: () => { many = true; redraw(); },
      rollback: () => ended(() => app.change(c => { const at = c.features.findIndex(f => f.id === ids.at(-1)); if (at >= 0) rollTo(c, c.features[at + 1]?.id ?? null); })),
    };
    run[action]?.();
  }

  const headItems = () => [
    ['find', 'search', t('Tree.FindShort'), false, { key: isMac ? '⌘F' : t('Tree.KeyFind') }],
    (state.content.folders || []).length ? ['open', 'folder-open', t('Tree.OpenAll')] : undefined,
    (state.content.folders || []).length ? ['close', 'folder', t('Tree.CloseAll')] : undefined,
    canEdit() && state.content.rollback !== null ? ['end', 'arrow-down', t('Tree.RollToEnd')] : undefined,
    canEdit() && state.content.features.some(f => f.suppressed) ? ['unsuppress', 'eye', t('Tree.UnsuppressAll')] : undefined,
    null,
    ...others.filter(x => !x.when || x.when()).map(x => [x.id, x.icon, x.text]),
  ].filter(x => x !== undefined);

  function headAct(action) {
    if (action === 'find') head.open();
    else if (action === 'open') { closed.clear(); keepClosed(); redraw(); }
    else if (action === 'close') { closed = new Set(state.content.folders.map(f => f.id)); keepClosed(); redraw(); }
    else if (action === 'end') ended(() => app.change(c => rollTo(c, null)));
    else if (action === 'unsuppress') ended(() => app.change(c => suppress(c, c.features.map(f => f.id), false)));
    else others.find(x => x.id === action)?.run();
  }

  let opened = 0;
  /** Opens the menu of a row at a place of the window. */
  function rowMenu(row, [x, y]) {
    // the key for the menu comes twice, as a key and as the event of the browser
    if ((row.kind !== 'feature' && row.kind !== 'folder') || performance.now() - opened < 250) return;
    opened = performance.now();
    prepare(row.key);
    if (rowMenuBox.childElementCount) openMenuAt(rowMenuBox, x, y, () => rowOf(row.key)?.node);
  }
  list.addEventListener('contextmenu', e => {
    const row = rowOf(e.target.closest('[data-key]')?.dataset.key);
    if (!row) return;
    e.preventDefault();
    if (e.pointerType !== 'touch') rowMenu(row, e.button === 2 ? [e.clientX, e.clientY] : box(row));
  });

  // ---- the actions ---------------------------------------------------------------------------------------------------------

  /** Is it the feature whose dialog or sketch is open? */
  const isOpen = id => state.dialog?.feature.id === id;

  /** Does something after what is open was ended; not when the person goes on with it. */
  async function ended(run) { if (canEdit() && await app.leave()) await run(); }

  const isOff = features => features.every(f => f.suppressed);
  // a feature that is it already stays untouched: nobody else's change is overwritten, and the history names only what is new
  const suppress = (content, ids, on) => { for (const f of content.features) if (ids.includes(f.id) && !!f.suppressed !== on) f.suppressed = on; };

  /** All of them are suppressed; if they are already, none is. */
  function suppressAll(ids) {
    ended(() => {
      const some = ids.map(find).filter(Boolean), on = !isOff(some);
      if (some.length) return app.change(c => suppress(c, ids, on));
    });
  }

  async function rename(key) {
    if (!canEdit()) return;
    if (key.startsWith(FOLDER)) {
      const own = folder(key.slice(FOLDER.length)), name = own && await askName(t('Tree.FolderLabelName'), t('Tree.RenameFolder'), own.name || '');
      home();
      if (name) app.change(c => { const f = (c.folders || []).find(x => x.id === own.id); if (f) f.name = name; });
      return;
    }
    if (isOpen(key) && !await app.leave()) return;
    const f = find(key);
    if (!f) return;
    const name = await askName(t('Tree.RenameLabel'), t('Tree.Rename'), f.name || '');
    home();
    if (name) app.change(c => { const g = c.features.find(x => x.id === key); if (g) g.name = name; });
  }

  async function newFolder(ids) {
    if (!await app.leave() || !rangeOf(state.content, ids)) return;
    const names = new Set((state.content.folders || []).map(f => f.name));
    let n = 1;
    while (names.has(t('Tree.FolderName', n))) n++;
    const name = await askName(t('Tree.FolderLabelName'), t('Tree.NewFolder'), t('Tree.FolderName', n)), id = uid('k'), range = rangeOf(state.content, ids);
    home();
    if (!name || !range) return;
    await app.change(c => makeFolder(c, ids, { id, name }));
    many = false;
    if (range.length > ids.length) toast(t('Tree.FolderBetween', range.length - ids.length));
    choose([FOLDER + id]);
    home();
  }

  /** The folders that hold some of these features without being meant themselves. */
  const loose = (c, ids, whole) => [...new Set(foldersOf(c).filter((of, i) => of && !whole.includes(of) && ids.includes(c.features[i].id)))];

  /** Out of their folders, to the place behind the folder. */
  function takeOut(c, ids, whole) {
    for (const id of loose(c, ids, whole)) {
      const all = membersOf(c, id), after = c.features[c.features.findIndex(f => f.id === all.at(-1)) + 1]?.id ?? null;
      move(c, all.filter(x => ids.includes(x)), { before: after });
    }
  }

  async function remove(ids, whole = []) {
    if (!canEdit()) return;
    // a new feature that was not accepted yet is in no content: deleting it is cancelling it
    if (ids.length === 1 && isOpen(ids[0]) && !find(ids[0])) { app.dialog.cancel(); app.sketch.cancel(); return; }
    const some = ids.map(find).filter(Boolean);
    if (!some.length) return;
    const depend = reach(linksIn(state.content), some.map(f => f.id), 'usedBy'), users = state.content.features.filter(f => depend.has(f.id));
    const title = whole.length === 1 && membersOf(state.content, whole[0]).length === some.length ? t('Tree.DeleteFolder', folder(whole[0]).name, some.length) : some.length === 1 ? t('Tree.DeleteConfirm', nameOf(some[0])) : t('Tree.DeleteConfirmN', some.length);
    const answer = users.length ? await askDelete({ title, count: some.length, users: users.map(f => ({ name: nameOf(f), icon: iconOf(f) })) }) : await window.MatUi.confirm(title, { danger: true, ok: t('Tree.Delete') }) && 'only';
    home();
    if (!answer) return;
    const gone = [...some, ...(answer === 'all' ? users : [])].map(f => f.id);
    // its own dialog goes with it; another one is ended first
    if (gone.some(isOpen)) { app.dialog.cancel(); app.sketch.cancel(); }
    ended(() => app.change(c => removeFrom(c, gone)));
  }

  const visible = (id, content) => app.sketchVisible({ fid: id, used: ['sketches', 'curves'].some(k => state.result?.[k]?.find(x => x.fid === id)?.used) }, content);

  /** Hides these sketches, axes, points and curves when one of them is seen, else shows them all. */
  async function showOrHide(ids) {
    // the sketch that is being drawn is always seen; its eye counts when it is done
    if (ids.some(isOpen) && !await app.leave()) return;
    const some = ids.map(find).filter(Boolean), view = some.some(f => visible(f.id, state.content)) ? 'hide' : 'show', set = () => some.forEach(f => { f.view = view; });
    if (canEdit()) app.change(set);
    // somebody who only looks may look at everything; it is not kept
    else { set(); app.redraw(); }
  }

  // ---- what stands above the list, and moving ------------------------------------------------------------------------------

  let problem = null;
  const head = createTreeHead(list, {
    search: next => { filter = next; if (state.content) redraw(); },
    // null: the first that was found; undefined: back to where the keyboard was
    jump: id => { if (id) jump(id); else { const row = id === null ? rows.find(r => r.kind === 'feature') : rowOf(current); if (row && id === null) choose([row.key]); row?.node.focus(); } },
    nextProblem: () => {
      const status = statusNow(), of = what => state.content.features.filter(f => status[f.id]?.state === what), errors = of('error'), all = errors.length ? errors : of('warn');
      if (!all.length) return;
      problem = all[(all.findIndex(f => f.id === problem) + 1) % all.length].id;
      jump(problem);
    },
    relations: showRelations, many: () => { many = false; chosen.clear(); redraw(); }, menu: headItems, pick: headAct, prepare: () => prepare(),
  });

  const moves = createTreeMove(app, {
    list, ended, say: head.say, rows: () => rows, closed: () => closed,
    rowOf: node => rowOf(node.closest('[data-key]')?.dataset.key),
    pick: row => { if (!chosen.has(row.key) && !(row.folder && chosen.has(FOLDER + row.folder))) choose([row.key]); return picked(); },
    movable: () => canEdit() && !filter && state.mode !== 'pickplane',
    busy: on => { held = on; viewport.setHover(null); if (!on && waiting) { waiting = false; redraw(); } },
    rest: e => { const row = rowOf(e.target.closest('[data-key]')?.dataset.key); if (row) rowMenu(row, [e.clientX, e.clientY]); },
  });

  return {
    render, jump,
    /** What is chosen in the list, for the next tool; nothing any more when a feature was made since: the tool goes on with that one. */
    hits: () => (there === state.content.features.length ? picked().ids.map(id => hitOf(find(id), state.result)) : []),
    /** Room for a line of another module between the title and the list. */
    slot: head.slot,
    /** Another entry for the menu of the whole list: { id, icon, text, when() (is it shown now?), run() }. */
    addToMenu: item => { others.push(item); },
  };
}
