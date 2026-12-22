/* MatShape – the list of the parts at the left: colour, name, mass (when a material is known), eye and menu. Many parts get a field to search in. F2 or a double click renames in place, the
   right button opens the menu; it is about all chosen parts when the row is one of them. What it does is in parts.js. */

import { KEYS } from './keys.js';
import { fillMenu, menu, openMenuAt } from './menu.js';
import { digits, massUnit, materialName } from './part-numbers.js';
import { el, icon, swatch, t } from './util.js';

/** With more parts than this there is a field to search. */
const SEARCH_FROM = 12;

export function createPartList(app, parts) {
  const { ui, state, viewport, canEdit } = app;
  const box = ui.parts.closest('[data-parts-section]'), partsNow = () => state.result?.parts || [];
  let query = '', anchor = null, renaming = null;

  // ---- above the list: search, and what is hidden ---------------------------------------------------------------------------

  const search = el('input', { type: 'search', class: 'mat-input mat-input--sm', placeholder: t('Part.Search'), 'aria-label': t('Part.Search'), autocomplete: 'off', spellcheck: 'false' });
  const finder = el('div', { class: 'ms-parts__find', hidden: true }, search);
  const shown = el('button', { type: 'button', class: 'ms-parts__hidden', 'data-tip': t('Context.ShowAll'), hidden: true }, icon('eye-off'), el('span'));
  ui.parts.before(finder);
  ui.partCount.before(shown);
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); render(); });
  search.addEventListener('keydown', e => {
    if (e.key === 'Escape' && search.value) { e.stopPropagation(); e.preventDefault(); search.value = query = ''; render(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); ui.parts.querySelector('[data-part]')?.focus(); }
  });
  shown.addEventListener('click', () => parts.showAll());

  // ---- the rows ------------------------------------------------------------------------------------------------------------

  const rows = () => [...ui.parts.querySelectorAll('[data-part]')];

  function render() {
    // the field of a name that is typed stays; the list is made when it is done
    if (renaming) return;
    const list = partsNow(), focused = document.activeElement?.closest?.('[data-part]')?.dataset.part;
    finder.hidden = list.length <= SEARCH_FROM && !query;
    const found = query ? list.filter(p => `${parts.name(p)} ${materialName(p.material)}`.toLowerCase().includes(query)) : list;
    ui.parts.replaceChildren(...(found.length ? found.map(row) : [el('li', { class: 'ms-parts__none' }, t(list.length ? 'Part.NotFound' : 'Part.None'))]));
    ui.partCount.textContent = query ? `${found.length} / ${list.length}` : String(list.length);
    const away = list.filter(p => state.hidden.has(p.id)).length;
    shown.hidden = !away;
    shown.lastChild.textContent = t('Part.Hidden', away);
    shown.setAttribute('aria-label', `${t('Part.Hidden', away)}: ${t('Context.ShowAll')}`);
    if (focused) rows().find(r => r.dataset.part === focused)?.focus({ preventScroll: true });
  }

  function row(part) {
    const hidden = state.hidden.has(part.id), called = parts.name(part), chosen = state.selection.has(part.id);
    const item = el('li', { class: 'ms-parts__item' + (chosen ? ' is-selected' : '') + (hidden ? ' is-hidden' : ''), 'data-part': part.id, tabindex: '0' });
    // the colour square: a click colours the part (editors), like "Appearance" in OnShape
    const dot = swatch(part.color, 'ms-swatch');
    if (canEdit()) {
      const paint = el('button', { type: 'button', class: 'ms-swatch-btn', 'aria-label': t('Part.Color') + ': ' + called, 'data-tip': t('Part.Color') }, dot);
      paint.addEventListener('click', ev => { ev.stopPropagation(); pickColor(meant(part.id)); });
      item.append(paint);
    } else item.append(dot);
    item.append(el('span', { class: 'ms-parts__name', title: called }, called));
    if (part.density) { const grams = part.volume / 1000 * part.density, { unit, of } = massUnit(grams, app.units()); item.append(el('span', { class: 'ms-parts__mass', title: materialName(part.material) || null }, `${digits(grams / of, 3, { lang: document.documentElement.lang })} ${unit}`)); }
    const eye = el('button', { type: 'button', class: 'ms-tree__btn', 'aria-label': `${t(hidden ? 'Part.Show' : 'Part.Hide')}: ${called}`, 'data-tip': t(hidden ? 'Part.Show' : 'Part.Hide') }, icon(hidden ? 'eye-off' : 'eye'));
    eye.addEventListener('click', ev => { ev.stopPropagation(); parts.toggleHidden(part.id); });
    const more = el('button', { type: 'button', class: 'ms-tree__btn', 'data-menu-toggle': 'ms-part-menu', 'aria-haspopup': 'menu', 'aria-label': t('Part.Actions', called) }, icon('more-horizontal'));
    more.addEventListener('click', () => prepare(part));
    item.append(eye, more);
    item.addEventListener('click', ev => { if (!ev.target.closest('button, input')) click(part.id, ev); });
    item.addEventListener('dblclick', ev => { if (!ev.target.closest('button, input') && state.mode !== 'dialog') { parts.selectAll([part.id]); edit(part.id); } });
    item.addEventListener('contextmenu', ev => { if (ev.target.closest('input')) return; ev.preventDefault(); prepare(part); openMenuAt(partMenu, ev.clientX, ev.clientY, () => rows().find(r => r.dataset.part === part.id)); });
    item.addEventListener('keydown', ev => { if (ev.target === item) key(part, item, ev); });
    item.addEventListener('pointerenter', ev => { if (ev.pointerType === 'mouse') viewport.setHover({ part: part.id }); });
    item.addEventListener('pointerleave', () => viewport.setHover(null));
    return item;
  }

  /** A click chooses the part, with Ctrl it is added, with Shift everything from the one that was clicked before. */
  function click(id, ev) {
    const ids = rows().map(r => r.dataset.part), from = ids.indexOf(anchor), to = ids.indexOf(id);
    if (ev.shiftKey && from >= 0 && state.mode !== 'dialog') { parts.selectAll(ids.slice(Math.min(from, to), Math.max(from, to) + 1)); return; }
    anchor = id;
    parts.select(id, ev.shiftKey || ev.ctrlKey || ev.metaKey);
  }

  function key(part, item, ev) {
    const { key: k } = ev, step = k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0;
    if (step) {
      const list = rows(), next = list[list.indexOf(item) + step];
      if (next) next.focus(); else if (step < 0 && !finder.hidden) search.focus();
      if (next && ev.shiftKey && state.mode !== 'dialog') { anchor ??= part.id; if (!state.selection.has(part.id)) parts.select(part.id, true); click(next.dataset.part, ev); }
    } else if (k === 'Enter' || k === ' ') click(part.id, ev);
    else if (k === 'F2' && canEdit()) edit(part.id);
    else if (k === 'Delete' && canEdit()) act('delete', meant(part.id), part);
    else return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  /** The parts a row stands for: all chosen ones when it is one of them. */
  const meant = id => (state.selection.has(id) ? partsNow().map(p => p.id).filter(x => state.selection.has(x)) : [id]);

  // ---- a name in its place --------------------------------------------------------------------------------------------------

  /** The name of a part becomes a field: Enter or a click elsewhere takes it, Escape does not, an empty one is the number again. */
  function edit(id) {
    const part = parts.find(id);
    if (!part || !canEdit() || renaming) return;
    if (!rows().some(r => r.dataset.part === id)) { search.value = query = ''; render(); }
    const item = rows().find(r => r.dataset.part === id), label = item?.querySelector('.ms-parts__name');
    if (!label) return;
    const input = el('input', { class: 'mat-input mat-input--sm ms-parts__edit', value: part.name || '', placeholder: t('Part.Default', part.number), maxlength: '120', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('Part.RenameLabel') });
    const mine = renaming = {};
    const end = keep => {
      if (renaming !== mine) return;
      renaming = null;
      const text = input.value.trim(), back = document.activeElement === input;
      if (keep && text !== (part.name || '')) parts.rename(id, text);
      render();
      if (back) rows().find(r => r.dataset.part === id)?.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' && ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      end(ev.key === 'Enter');
    });
    input.addEventListener('blur', () => end(true));
    label.replaceWith(input);
    input.focus();
    input.select();
    item.scrollIntoView({ block: 'nearest' });
  }

  // F2 anywhere: the chosen part (a feature that has the focus takes the key itself)
  document.addEventListener('keydown', e => {
    if (e.key !== 'F2' || e.defaultPrevented || state.kind !== 'studio' || state.mode !== 'idle' || state.selection.size !== 1 || !canEdit()) return;
    if (document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    e.preventDefault();
    if (app.root.classList.contains('is-side-closed')) app.view.toggleSide(true);
    edit([...state.selection][0]);
  });

  // ---- the menu ------------------------------------------------------------------------------------------------------------

  const partMenu = menu('ms-part-menu', [], () => {});

  /** The menu of a row, with what makes sense for it. */
  function prepare(part) {
    const ids = meant(part.id), edits = canEdit(), several = partsNow().length > 1;
    fillMenu(partMenu, [
      edits && ids.length === 1 && ['rename', 'type', t('Part.Rename'), false, { key: 'F2' }],
      edits && ['color', 'palette', t('Part.Color')],
      ['properties', 'info', t('Props.Open')],
      null,
      several && ['isolate', 'isolate', t('Part.Isolate'), false, { key: ids.every(id => state.selection.has(id)) ? KEYS['view:isolate'] : null }],
      several && ['others', 'eye-off', t('Part.HideOthers')],
      state.hidden.size > 0 && ['all', 'eye', t('Context.ShowAll'), false, { key: KEYS['view:showall'] }],
      null,
      several && !!part.material && ['material', 'list-checks', t('Part.SameMaterial')],
      several && ['same', 'list-checks', t('Part.SameColor')],
      null,
      edits && ['delete', 'trash', t('Part.Delete'), true, { key: t('Tree.KeyDelete') }],
    ].filter(x => x !== false), action => {
      act(action, ids, part);
      // the list was drawn anew meanwhile: the button the menu gives the keyboard back to is gone
      setTimeout(() => { if (document.activeElement === document.body) rows().find(r => r.dataset.part === part.id)?.focus({ preventScroll: true }); }, 30);
    });
  }

  /** Is it the same material for people: the same of the list, or an own one with the same name and density. */
  const materialKey = p => JSON.stringify(p.material);

  /** Does something with parts; first: the one whose row it was. */
  function act(action, ids, first) {
    // the toolkit closes the menu first and gives the focus back to its button: the field would be done at once
    if (action === 'rename') setTimeout(() => edit(first.id), 30);
    else if (action === 'color') pickColor(ids);
    else if (action === 'properties') parts.properties(ids);
    else if (action === 'isolate') parts.isolate(ids);
    else if (action === 'others') parts.hideOthers(ids);
    else if (action === 'all') parts.showAll();
    else if (action === 'material') parts.selectAll(partsNow().filter(p => materialKey(p) === materialKey(first)).map(p => p.id));
    else if (action === 'same') parts.selectAll(partsNow().filter(p => p.color.toLowerCase() === first.color.toLowerCase()).map(p => p.id));
    else if (action === 'delete') app.dialog.create('deletepart', { parts: [...ids] });
  }

  // ---- the colour from the list ----------------------------------------------------------------------------------------------

  const colorInput = el('input', { type: 'color', class: 'ms-colorinput', tabindex: '-1', 'aria-hidden': 'true' });
  document.body.append(colorInput);

  /** The colour picker of the browser for parts: seen while it is open, kept when it is closed. */
  function pickColor(ids) {
    const tab = state.studio.id, here = () => state.studio.id === tab;
    colorInput.value = parts.find(ids[0]).color;
    // (the picker can stay open while another tab is opened)
    colorInput.oninput = () => here() && parts.tryOn(ids, { color: colorInput.value });
    colorInput.onchange = () => here() && parts.dressed(ids, { color: colorInput.value });
    colorInput.click();
  }

  return { render, edit, forget() { query = search.value = ''; anchor = null; renaming = null; } };
}
