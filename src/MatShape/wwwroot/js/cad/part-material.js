/* MatShape – the field for the material of parts: a list to search in, by groups, with the materials of this model that people made themselves, and the form for another one of those.
   It is part of a panel that is filled anew all the time (part-props.js), so what is open and typed is kept here and not in the page. */

import { MATERIALS } from './mass.js';
import { densityUnit, digits, materialName, typed } from './part-numbers.js';
import { el, icon, swatch, t, uid } from './util.js';

const GROUPS = ['metal', 'plastic', 'wood', 'other'];

export function createMaterialField(app) {
  const id = uid('m');
  let open = null;            // while the list is open: { text, at (number of the row with the keys), own: { name, density } while a new one is described }
  let root = null, given = null;

  const lang = () => document.documentElement.lang, unit = () => densityUnit(app.units());
  const density = d => (Number.isFinite(d) ? `${digits(d / unit().of, 4, { lang: lang() })} ${unit().unit}` : '');
  const nameOf = materialName, same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  /** The own materials the tabs of this model use. */
  function ownOnes() {
    const found = new Map();
    const look = parts => Object.values(parts || {}).forEach(p => { const m = p?.material; if (m && typeof m === 'object' && m.name) found.set(JSON.stringify(m), m); });
    app.saving.store.tabs().forEach(tab => look(tab.content?.parts));
    look(app.state.content.parts);
    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The rows of the list: { group } or { material (null: none), name, density, colour }. */
  function rows() {
    const words = open.text.toLowerCase().split(/\s+/).filter(Boolean), fits = (...texts) => { const all = texts.join(' ').toLowerCase(); return words.every(w => all.includes(w)); };
    const list = [], put = (title, items) => { const some = items.filter(x => fits(x.name, title)); if (some.length) list.push({ group: title }, ...some); };
    if (!words.length) list.push({ material: null, name: t('Props.Material.None') });
    put(t('Material.Group.own'), ownOnes().map(m => ({ material: m, name: m.name, density: m.density })));
    for (const g of GROUPS) put(t('Material.Group.' + g), MATERIALS.filter(m => m.group === g).map(m => ({ material: m.key, name: t('Material.' + m.key), density: m.density, colour: m.color })));
    return list;
  }

  function choose(material) {
    const { apply } = given;
    shut(true);
    apply(material);
  }

  function shut(focus) {
    open = null;
    draw();
    if (focus) root.querySelector('button')?.focus({ preventScroll: true });
  }

  function start(own = null) {
    open = { text: '', at: -1, own };
    draw();
    root.querySelector('input')?.focus({ preventScroll: true });
    root.lastChild.scrollIntoView({ block: 'nearest' });
  }

  /** Builds the field again in its place. */
  function draw() {
    if (!root) return;
    const { value, mixed, can } = given, name = mixed ? t('Props.Different') : value ? nameOf(value) : t('Props.Material.None');
    if (!can) { root.replaceChildren(el('input', { class: 'mat-input mat-input--sm', id, value: name, readonly: true })); return; }
    const button = el('button', { type: 'button', class: 'mat-input mat-input--sm ms-matpick__button' + (mixed || !value ? ' is-empty' : ''), id, 'aria-haspopup': 'listbox', 'aria-expanded': String(!!open), 'data-key': 'material' },
      el('span', { class: 'ms-matpick__name' }, name), icon('chevron-down'));
    button.addEventListener('click', () => (open ? shut(false) : start()));
    button.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); start(); } });
    root.replaceChildren(button, ...(open ? [open.own ? form() : list()] : []));
  }

  function list() {
    const search = el('input', { type: 'search', class: 'mat-input mat-input--sm', value: open.text, placeholder: t('Props.Material.Search'), 'aria-label': t('Props.Material.Search'), autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': id + '-list', 'data-key': 'material-search' });
    const ul = el('ul', { class: 'ms-matpick__list', id: id + '-list', role: 'listbox', 'aria-label': t('Props.Material') });
    const other = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm' }, icon('plus'), el('span', null, t('Props.Material.Own')));
    let items = [];
    const mark = at => {
      open.at = at;
      items.forEach((li, i) => li.classList.toggle('is-active', i === at));
      if (items[at]) { search.setAttribute('aria-activedescendant', items[at].id); items[at].scrollIntoView({ block: 'nearest' }); } else search.removeAttribute('aria-activedescendant');
    };
    const fill = () => {
      items = [];
      const all = rows();
      ul.replaceChildren(...(all.length ? all : [{ none: true }]).map(r => {
        if (r.none) return el('li', { class: 'ms-matpick__none', role: 'presentation' }, t('Props.Material.NotFound'));
        if (r.group) return el('li', { class: 'ms-matpick__group', role: 'presentation' }, r.group);
        const now = !given.mixed && same(r.material, given.value), li = el('li', { class: 'ms-matpick__item', role: 'option', id: `${id}-${items.length}`, 'aria-selected': String(now) },
          r.colour ? swatch(r.colour, 'ms-swatch') : el('span', { class: 'ms-matpick__nodot', 'aria-hidden': 'true' }), el('span', { class: 'ms-matpick__name' }, r.name), el('span', { class: 'ms-matpick__density' }, density(r.density)), now ? icon('check') : null);
        li.addEventListener('click', () => choose(r.material));
        li.row = r;
        items.push(li);
        return li;
      }));
      mark(open.text ? 0 : items.findIndex(li => li.getAttribute('aria-selected') === 'true'));
    };
    search.addEventListener('input', () => { open.text = search.value.trim(); fill(); });
    search.addEventListener('keydown', e => {
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
      if (step) mark(Math.max(0, Math.min(items.length - 1, open.at + step)));
      else if (e.key === 'Enter') { if (items[open.at]) choose(items[open.at].row.material); }
      else if (e.key === 'Tab') { open = null; draw(); return; }
      else return;
      e.preventDefault();
    });
    other.addEventListener('click', () => start({ name: open.text, density: '' }));
    fill();
    // the chosen one is in sight as soon as the list stands in the page
    requestAnimationFrame(() => items[open?.at]?.scrollIntoView({ block: 'nearest' }));
    return el('div', { class: 'ms-matpick__pop' }, search, ul, other);
  }

  /** A material of one's own: a name and a density. */
  function form() {
    const { own } = open, field = (caption, key, more) => {
      const input = el('input', { class: 'mat-input mat-input--sm', id: `${id}-${key}`, value: own[key], autocomplete: 'off', spellcheck: 'false', 'data-key': 'material-' + key, ...more });
      input.addEventListener('input', () => { own[key] = input.value; input.closest('.mat-field').classList.remove('is-invalid'); });
      return { input, node: el('div', { class: 'mat-field ms-field-sm' }, el('label', { class: 'mat-label', for: input.id }, caption), input) };
    };
    const name = field(t('Props.Material.Name'), 'name', { maxlength: 80 }), weight = field(`${t('Props.Density')} (${unit().unit})`, 'density', { inputmode: 'decimal' });
    const take = () => {
      const d = typed(own.density), called = own.name.trim();
      name.node.classList.toggle('is-invalid', !called);
      weight.node.classList.toggle('is-invalid', !(d > 0));
      const wrong = !called ? name.input : !(d > 0) ? weight.input : null;
      if (wrong) wrong.focus(); else choose({ name: called, density: Number((d * unit().of).toPrecision(8)) });
    };
    const ok = el('button', { type: 'button', class: 'mat-btn mat-btn--primary mat-btn--sm' }, t('Props.Material.Take')), no = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm' }, t('Props.Cancel'));
    ok.addEventListener('click', take);
    no.addEventListener('click', () => start());
    const box = el('div', { class: 'ms-matpick__pop ms-matpick__pop--form' }, name.node, weight.node, el('div', { class: 'ms-matpick__foot' }, ok, no));
    box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); take(); } });
    return box;
  }

  document.addEventListener('pointerdown', e => { if (open && !root?.contains(e.target)) shut(false); }, true);

  /** The field. value: the material (key, own one or null), mixed: several, can: may it be changed, apply(material). */
  return function render(now) {
    // other parts: the list was opened for the ones before
    if (given && given.about !== now.about) open = null;
    given = now;
    root = el('div', { class: 'ms-matpick' });
    root.addEventListener('keydown', e => { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); if (open.own) start(); else shut(true); } });
    draw();
    return { node: root, id };
  };
}
