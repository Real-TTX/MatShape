/* MatShape – one row of the list of the features: a feature, a folder, the planes of the origin, the rollback bar. The list is a tree for a screen reader: every row says in one sentence
   what it is and how it is (aria-label), and only one of them is in the order of the Tab key; its buttons are reached with the mouse, a finger or the keys of the row (tree.js). */

import { FEATURES } from './model.js';
import { el, fmt, icon, t } from './util.js';

/** Features that take longer than this to make say so. */
const SLOW = 300;

export const nameOf = f => f.name || t('Feature.' + f.type);
export const iconOf = f => FEATURES[f.type]?.icon || 'cube';
/** Has a feature something of its own in the view that can be hidden: a sketch, an axis, a point, a curve? */
export const canHide = f => ['sketch', 'axis', 'point', 'helix', 'curve'].includes(f.type);

const button = (part, ic, label, more) => el('button', { type: 'button', class: 'ms-tree__btn', 'data-part-of': part, tabindex: '-1', 'aria-label': label, ...more }, icon(ic));
const moreButton = (name, onclick) => button('more', 'more-horizontal', t('Tree.Actions', name), { 'data-menu-toggle': 'ms-feature-menu', 'aria-haspopup': 'menu', onclick });

/** The message of an error or a warning. */
export const messageOf = s => (s?.state === 'error' || s?.state === 'warn' ? t(s.key, ...(s.args || [])) : '');

/**
 * A feature. x: { status (of it), suppressed, rolled, editing, message (it is written into the row, not only into the tip), inside (a folder), sketch (of the result), shown (what it
 * draws is seen: canHide), worth (of a variable: its value where it stands, for people), canMenu, eye(), menu() }.
 */
export function featureRow(f, x) {
  const { status: s = {} } = x, name = nameOf(f), message = messageOf(s), row = el('li', {
    class: ['ms-tree__item', s.state === 'error' && 'is-error', s.state === 'warn' && 'is-warn', x.suppressed && 'is-suppressed', x.rolled && 'is-rolled', x.editing && 'is-editing', x.inside && 'is-inside'].filter(Boolean).join(' '),
    'data-feature': f.id, role: 'treeitem', 'aria-level': x.inside ? '2' : '1', title: message,
  });
  row.append(icon(iconOf(f), 'ms-tree__icon'), el('span', { class: 'ms-tree__name' }, name));
  let value = '';
  if (f.type === 'variable' && f.params.name) {
    // a feature that is called like its variable says the name once
    value = (name === f.params.name || name === '#' + f.params.name ? '' : '#' + f.params.name + ' ') + (x.worth ? '= ' + x.worth : '');
    row.append(el('span', { class: 'ms-tree__value mat-mono' }, value));
  }
  const free = x.sketch?.free && s.state !== 'warn' && s.state !== 'error' && !x.suppressed;
  if (free) row.append(el('span', { class: 'ms-tree__free', title: t('Tree.SketchFree') }));
  const time = s.ms >= SLOW ? t('Tree.Seconds', fmt(s.ms / 1000, 1)) : '';
  if (time) row.append(el('span', { class: 'ms-tree__time', title: t('Tree.Slow', time) }, icon('clock'), time));
  if (message) row.append(icon('alert', 'ms-tree__warn'));
  if (canHide(f)) {
    const label = f.type === 'sketch' ? t(x.shown ? 'Tree.HideSketch' : 'Tree.ShowSketch') : t(x.shown ? 'Tree.Hide' : 'Tree.Show');
    row.append(button('eye', x.shown ? 'eye' : 'eye-off', label, { 'data-tip': label, 'data-tip-align': 'end', onclick: e => { e.stopPropagation(); x.eye(); } }));
  }
  if (x.canMenu) row.append(moreButton(name, x.menu));
  if (message && x.message) row.append(el('span', { class: 'ms-tree__message' }, message));
  row.setAttribute('aria-label', [name, value.trim(), message, x.suppressed && t('Tree.Is.Suppressed'), x.rolled && t('Tree.Is.Rolled'), free && t('Tree.SketchFree'), canHide(f) && !x.shown && t('Tree.Is.Hidden'), time && t('Tree.Slow', time)].filter(Boolean).join(', '));
  return row;
}

/** A folder. x: { open, count, errors, suppressed (all of it), rolled, canMenu, menu(), toggle() }. */
export function folderRow(folder, x) {
  const name = folder.name || t('Tree.Folder'), row = el('li', {
    class: ['ms-tree__item', 'ms-tree__folder', x.errors && 'is-error', x.suppressed && 'is-suppressed', x.rolled && 'is-rolled'].filter(Boolean).join(' '),
    'data-folder': folder.id, role: 'treeitem', 'aria-level': '1', 'aria-expanded': String(x.open),
  });
  row.append(twist(x.toggle), icon(x.open ? 'folder-open' : 'folder', 'ms-tree__icon'), el('span', { class: 'ms-tree__name' }, name), el('span', { class: 'ms-tree__count' }, String(x.count)));
  if (x.errors) row.append(icon('alert', 'ms-tree__warn'));
  if (x.canMenu) row.append(moreButton(name, x.menu));
  row.setAttribute('aria-label', [t('Tree.FolderLabel', name, x.count), x.errors && (x.errors === 1 ? t('Tree.Errors1') : t('Tree.ErrorsN', x.errors)), x.suppressed && t('Tree.Is.Suppressed'), x.rolled && t('Tree.Is.Rolled')].filter(Boolean).join(', '));
  return row;
}

const twist = toggle => el('span', { class: 'ms-tree__twist', onclick: e => { e.stopPropagation(); toggle(); } }, icon('chevron-right'));

/** The origin with its planes: the row that opens it, and the planes. */
export function defaultRows({ open, toggle }) {
  const head = el('li', { class: 'ms-tree__item ms-tree__folder ms-tree__defaults', role: 'treeitem', 'aria-level': '1', 'aria-expanded': String(open) }, twist(toggle), icon('origin'), el('span', { class: 'ms-tree__name' }, t('Tree.Defaults')));
  const planes = open ? ['top', 'front', 'right'].map(name => el('li', { class: 'ms-tree__item ms-tree__item--plain is-inside', role: 'treeitem', 'aria-level': '2', 'data-plane': name }, icon('plane'), el('span', { class: 'ms-tree__name' }, t('Plane.' + name)))) : [];
  return { head, planes };
}

/** The rollback bar. x: { moved (it is not at the end), inside, canEdit, behind (the name of the feature in front of it), toEnd() }. */
export function barRow(x) {
  const bar = el('li', { class: ['ms-tree__rollback', x.moved && 'is-moved', x.inside && 'is-inside', x.canEdit && 'is-grab'].filter(Boolean).join(' '), role: 'treeitem', 'aria-level': x.inside ? '2' : '1', 'aria-label': x.moved ? t('Tree.RollbackAt', x.behind || t('Tree.Defaults')) : t('Tree.RollbackBar'), title: x.canEdit ? t('Tree.RollbackDrag') : null });
  bar.append(el('span', { class: 'ms-tree__rollback-line' }));
  if (x.moved && x.canEdit) bar.append(el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm', tabindex: '-1', onclick: x.toEnd }, icon('arrow-down'), el('span', null, t('Tree.RollToEnd'))));
  return bar;
}
