/* MatShape – what stands above the list of the features: the search line, the first problem in words, the relations of a feature, and how many rows are chosen while a finger chooses
   several. It only shows; what is meant with a click is in tree.js (the functions of `does`). */

import { menu, fillMenu } from './menu.js';
import { debounce, el, icon, t } from './util.js';

const FILTERS = ['problem', 'suppressed', 'sketch', 'variable'];

const small = (name, label, more = {}) => el('button', { type: 'button', class: 'ms-tree__btn', 'aria-label': label, 'data-tip': label, 'data-tip-align': 'end', 'data-tip-place': 'below', ...more }, icon(name));

/** does: { search(filter or null), jump(id), nextProblem(), relations(null), many(null), menu() -> items, pick(action) }. */
export function createTreeHead(list, does) {
  const head = list.closest('.ms-side__part').querySelector('.ms-side__head'), box = el('div', { class: 'ms-treehead' });

  // ---- beside the title: search, and a menu for the whole list -------------------------------------------------------------

  const more = menu('ms-tree-menu', [], () => {});
  const find = small('search', t('Tree.Find'), { 'aria-expanded': 'false', 'data-tree-find': true, onclick: () => (line.hidden ? open() : close()) });
  const all = small('more-horizontal', t('Tree.More'), { 'data-menu-toggle': 'ms-tree-menu', 'aria-haspopup': 'menu', onclick: () => fillMenu(more, does.menu(), does.pick) });
  head.replaceWith(box);
  box.append(head, find, all);

  // ---- the search line -----------------------------------------------------------------------------------------------------

  const field = el('input', { type: 'search', class: 'mat-input', 'aria-label': t('Tree.Find'), placeholder: t('Tree.FindField'), autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const count = el('span', { class: 'ms-treefind__count', role: 'status' }), chips = el('div', { class: 'ms-treefind__chips', role: 'group', 'aria-label': t('Tree.Filter') });
  const line = el('div', { class: 'ms-treefind', role: 'search', hidden: true }, el('div', { class: 'ms-treefind__line' }, field, count, small('x', t('Tree.FindClose'), { onclick: () => close() })), chips);
  let kind = null;
  const search = () => does.search({ text: field.value.trim(), kind });
  const typed = debounce(search, 80);
  field.addEventListener('input', typed);
  field.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    // on to the first row that was found
    if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); typed.flush(); does.jump(null); }
  });

  function open() { line.hidden = false; find.setAttribute('aria-expanded', 'true'); search(); field.focus({ preventScroll: true }); field.select(); }

  function close() {
    if (line.hidden) return;
    typed.cancel();
    const inside = line.contains(document.activeElement);
    line.hidden = true;
    field.value = '';
    kind = null;
    find.setAttribute('aria-expanded', 'false');
    does.search(null);
    if (inside) does.jump(undefined);
  }

  /** The switches below the field: only for what is there (counts: { problem: 2, … }). */
  function drawChips(counts) {
    if (kind && !counts[kind]) kind = null;
    chips.replaceChildren(...FILTERS.filter(k => counts[k]).map(k => el('button', { type: 'button', class: 'ms-treechip', 'aria-pressed': String(kind === k), 'data-filter': k, onclick: () => { kind = kind === k ? null : k; search(); chips.querySelector(`[data-filter="${k}"]`)?.focus({ preventScroll: true }); } },
      t('Tree.Filter.' + k), el('span', null, String(counts[k])))));
    chips.hidden = !chips.childElementCount;
  }

  // ---- the lines below it --------------------------------------------------------------------------------------------------

  const slot = el('div', { class: 'ms-treeslot' }), problem = el('div', { class: 'ms-treeproblem', hidden: true }), many = el('div', { class: 'ms-treemany', hidden: true }), relations = el('div', { class: 'ms-treerelations', hidden: true }), voice = el('p', { class: 'mat-sr-only', role: 'status' });
  box.after(slot, line, many, problem, relations, voice);

  /** The first problem of the list in words, and how many there are: { errors, warnings }; a click goes to the next one. */
  function drawProblems({ errors, warnings }) {
    const n = errors || warnings;
    problem.hidden = !n;
    problem.classList.toggle('is-warn', !errors);
    if (!n) { problem.replaceChildren(); return; }
    const text = n === 1 ? t(errors ? 'Tree.Errors1' : 'Tree.Warnings1') : t(errors ? 'Tree.ErrorsN' : 'Tree.WarningsN', n);
    if (problem.textContent === text) return;
    problem.replaceChildren(el('button', { type: 'button', class: 'ms-treeproblem__btn', 'data-tree-problems': true, onclick: () => does.nextProblem() }, icon('alert'), el('span', null, text), icon('chevron-down')));
  }

  /** How many rows a finger has chosen (null: it does not choose several). */
  function drawMany(n) {
    many.hidden = n === null;
    if (n === null) { many.replaceChildren(); return; }
    if (!many.childElementCount) {
      many.append(el('span', null), el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', 'data-menu-toggle': 'ms-feature-menu', 'aria-haspopup': 'menu', onclick: () => does.prepare() }, icon('more-horizontal'), el('span', null, t('Tree.ManyActions'))),
        small('x', t('Tree.ManyEnd'), { onclick: () => does.many(null) }));
    }
    many.firstChild.textContent = t('Tree.ManyCount', n);
    many.children[1].disabled = !n;
  }

  /** What a feature uses and what uses it: { title, uses: [{ id, name, icon }], usedBy, farUses, farUsedBy (numbers of what is only behind those) }; null: closed. */
  function drawRelations(r) {
    relations.hidden = !r;
    if (!r) { relations.replaceChildren(); return; }
    const row = (label, items, far, cls) => el('div', { class: 'ms-treerelations__row ' + cls }, el('span', { class: 'ms-treerelations__label' }, label),
      items.length ? items.map(x => el('button', { type: 'button', class: 'ms-treechip', title: x.name, onclick: () => does.jump(x.id) }, icon(x.icon), el('span', null, x.name))) : el('span', { class: 'ms-treerelations__none' }, t('Tree.RelationsNone')),
      far ? el('span', { class: 'ms-treerelations__none' }, t('Tree.RelationsFar', far)) : null);
    relations.replaceChildren(
      el('div', { class: 'ms-treerelations__head' }, icon('link'), el('span', null, r.title), small('x', t('Tree.RelationsClose'), { onclick: () => does.relations(null) })),
      row(t('Tree.Uses'), r.uses, r.farUses, 'is-uses'), row(t('Tree.UsedBy'), r.usedBy, r.farUsedBy, 'is-usedby'));
  }

  return {
    /** Room for a line of somebody else between the title and the list (which configuration is shown). */
    slot,
    open, close, drawProblems, drawMany, drawRelations, drawChips,
    /** Says something to a screen reader (what was moved, and where to). */
    say: text => { voice.textContent = text; },
    found: (n, of) => { count.textContent = n === null ? '' : t('Tree.Found', n, of); },
    get isOpen() { return !line.hidden; },
  };
}
