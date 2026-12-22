/* MatShape – the configurations of a Part Studio for people: the panel with their table (rows: the variants, columns: what differs), and the choice of the one that is shown, under the head
   of the feature list and over the view. What a configuration is and how it is put into the features: configure.js; the table as data: config-table.js.
   Which one is shown belongs to the content, everybody sees the same model; somebody who may only look chooses for themselves, and nothing is saved. */

import { bare, columnsOf, configurationOf, configured } from './configure.js';
import { chooseColumns } from './config-columns.js';
import { fromCsv, switchOf, toCsv } from './config-csv.js';
import { fieldOf } from './config-params.js';
import { addColumn, addRow, cellText, cellValue, defaultOf, kindOfColumn, moveRow, ownOf, reader, removeColumn, removeRow, setCell } from './config-table.js';
import { menu } from './menu.js';
import { createCells } from './variables-cells.js';
import { offer } from './variables-complete.js';
import { changeBeside, showFeature } from './variables-panel.js';
import { known, shown } from './variables.js';
import { cut, download, el, fileName, fmt, icon, t, toast, uid } from './util.js';

const DEFAULT = 'default';
/** The files all configurations can be written as (files.js). */
const EXPORTS = ['step', '3mf', 'stl'];

export function createConfigurations(app) {
  const { root, $, ui, state, canEdit } = app;
  const looks = new Map();               // somebody who may only look: tab -> the configuration they chose
  let content = null, columns = [], read = null, tab = null, chosenRow = null, chosenColumn = null, wanted = null;

  /** The configuration of a tab that is shown instead of the one in its content (undefined: that one). */
  const looked = id => (canEdit() ? undefined : looks.get(id));

  const change = fn => changeBeside(app, c => { const own = bare(c); fn(own); Object.assign(c, own); });
  const caption = col => { const f = content.features.find(x => x.id === col.feature); return col.kind === 'value' ? '#' + col.name : `${f?.name || ''}: ${part(f, col)}`; };
  const part = (f, col) => { if (col.kind === 'use') return t('Config.Used'); const { label, key } = fieldOf(f, col.key); return label ? t(label) : key; };
  const words = () => ({ head: t('Config.One'), standard: t('Config.Default'), caption });
  const nameOf = id => (id === null ? t('Config.Default') : configurationOf(content, id)?.name || '');

  // ---- the one that is shown ---------------------------------------------------------------------------------------------------------------------------------------------

  /** Shows a configuration (null: Default). */
  function activate(id) {
    if ((state.content.configuration ?? null) === id) return;
    if (canEdit()) change(c => { c.configuration = id; });
    else { looks.set(state.studio.id, id); app.takeContent(); }
  }

  const pickers = ['list', 'view'].map(where => {
    const select = el('select', { class: 'mat-select mat-select--sm', 'aria-label': t('Config.Shown') });
    select.addEventListener('change', () => activate(select.value || null));
    const open = where === 'list' && el('button', { type: 'button', class: 'ms-tree__btn', 'aria-label': t('Config.Open'), 'data-tip': t('Config.Open'), 'data-tip-align': 'end', onclick: () => app.side.show(app.side.open === 'configurations' ? null : 'configurations') }, icon('table'));
    const node = el('div', { class: `ms-shown ms-shown--${where}`, hidden: true }, icon('configurations'), select, open);
    return { node, select };
  });
  app.tree.slot.append(pickers[0].node);
  $('[data-view]').append(pickers[1].node);

  // the list draws its rows anew by itself too (a folder, a message, the search): a mark is put at the features the configurations change whenever it did
  new MutationObserver(() => {
    for (const f of state.content?.features || []) {
      const row = f.base && ui.tree.querySelector(`[data-feature="${CSS.escape(f.id)}"]`);
      if (row && !row.querySelector('.ms-tree__varies')) row.querySelector('.ms-tree__name').after(el('span', { class: 'ms-tree__varies', title: t('Config.Varies', f.base.name) }, icon('configurations')));
    }
  }).observe(ui.tree, { childList: true });

  /** After every new state of the model: the choice. */
  function update() {
    const { configurations = [], configuration = null } = state.content, on = state.kind === 'studio' && configurations.length > 0;
    root.classList.toggle('is-configured', on && !!configurationOf(state.content));
    for (const { node, select } of pickers) {
      node.hidden = !on;
      if (!on || document.activeElement === select && select.options.length === configurations.length + 1 && select.value === (configuration || '')) continue;
      select.replaceChildren(el('option', { value: '' }, t('Config.Default')), ...configurations.map(c => el('option', { value: c.id }, c.name)));
      select.value = configurationOf(state.content) ? configuration : '';
    }
  }

  // ---- the table -----------------------------------------------------------------------------------------------------------------------------------------------------------

  const cells = createCells({
    wide: () => columns.length,
    block: true,
    read: input => input.value.trim().replace(/^=\s*/, ''),
    problem: (input, text) => { const { row, col } = placeOf(input); const value = cellValue(row, text); return value === null ? null : read(row, col, value).error || null; },
    write: list => change(c => { for (const [input, value] of list) { const { row, col } = placeOf(input); if (input.type !== 'checkbox') setCell(c, row, col, cellValue(row, value)); else if (switchOf(value) !== null) setCell(c, row, col, switchOf(value)); } }),
    say: input => say(input),
    close: () => app.side.show(null),
    undo: again => (again ? app.redo() : app.undo()),
  });

  /** data-key is "<row>|<column>"; the ids of columns hold no "|". */
  const placeOf = input => { const [row, id] = input.dataset.key.split('|'); return { row: row === DEFAULT ? null : row, col: columns.find(c => c.id === id) }; };

  function render(body) {
    if (tab !== state.studio.id) { tab = state.studio.id; cells.drafts.clear(); }
    content = bare(state.content);
    columns = columnsOf(content);
    read = reader(content, app.unit());
    const list = content.configurations || [], active = configurationOf(state.content)?.id ?? null, edit = canEdit();
    cells.draw(() => {
      if (!list.length) {
        body.replaceChildren(el('p', { class: 'ms-muted' }, t(edit ? 'Config.Empty' : 'Config.None')), ...(edit ? [el('div', { class: 'ms-configs__bar' }, button('plus', t('Config.New'), add, 'mat-btn--primary'), button('upload', t('Config.Import'), () => file.click()))] : []));
        return null;
      }
      const head = el('tr', null, el('th', { scope: 'col', class: 'ms-configs__corner' }, t('Config.One')), ...columns.map(heading));
      const table = el('table', { class: 'ms-configs' }, el('thead', null, head), el('tbody', null, ...[null, ...list].map(c => line(c, active))));
      const more = button('more-horizontal', null, null, 'mat-btn--ghost', { 'data-menu-toggle': 'ms-configs-menu', 'aria-haspopup': 'menu', 'aria-label': t('Config.More') });
      const status = el('p', { class: 'ms-configs__say', role: 'status' });
      body.replaceChildren(...[
        el('div', { class: 'ms-configs__bar' }, ...(edit ? [button('plus', t('Config.New'), add), button('columns', t('Config.Columns'), pickColumns)] : []), more),
        el('div', { class: 'ms-configs__scroll' }, table),
        !columns.length && el('p', { class: 'ms-muted' }, t('Config.NoColumns')), status].filter(Boolean));
      return table;
    });
    body.querySelector('.ms-configs')?.addEventListener('focusin', e => { const input = e.target.closest('.ms-cell'); if (input) say(input); });
    body.querySelector('.ms-configs')?.addEventListener('contextmenu', e => { const toggle = !e.target.closest('input') && e.target.closest('th')?.querySelector('[data-menu-toggle]'); if (toggle) { e.preventDefault(); toggle.click(); } });
    if (wanted) { const cell = cells.find(wanted); wanted = null; if (cell) setTimeout(() => { cells.focus(cell); cell.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }); }
  }

  const button = (symbol, text, run, tone = 'mat-btn--secondary', more = {}) => el('button', { type: 'button', class: `mat-btn ${tone} mat-btn--sm${text ? '' : ' mat-btn--icon'}`, onclick: run, ...more }, icon(symbol), text && el('span', null, text));

  function heading(col) {
    const f = content.features.find(x => x.id === col.feature), name = col.kind === 'value' ? t('Feature.variable') : f.name, what = col.kind === 'value' ? '#' + col.name : part(f, col);
    const text = [el('span', { class: 'ms-configs__of' }, name), el('span', { class: 'ms-configs__what' + (col.kind === 'value' ? ' mat-mono' : '') }, what)];
    const node = canEdit() ? el('button', { type: 'button', class: 'ms-configs__col', 'data-menu-toggle': 'ms-column-menu', 'aria-haspopup': 'menu', onclick: () => { chosenColumn = col; } }, ...text) : el('span', { class: 'ms-configs__col' }, ...text);
    return el('th', { scope: 'col', title: `${name} · ${what}` }, node);
  }

  function line(c, active) {
    const id = c?.id ?? null, name = nameOf(id), on = active === id;
    const pick = el('button', { type: 'button', class: 'ms-configs__row', 'aria-pressed': String(on), title: on ? t('Config.IsShown', name) : t('Config.Show', name), onclick: () => activate(id), ondblclick: () => c && rename(id) }, el('span', { class: 'ms-configs__dot', 'aria-hidden': 'true' }), el('span', { class: 'ms-configs__name' }, name));
    const more = c && canEdit() ? el('button', { type: 'button', class: 'ms-tree__btn', 'data-menu-toggle': 'ms-config-menu', 'aria-haspopup': 'menu', 'aria-label': t('Tree.Actions', name), onclick: () => { chosenRow = id; prepare(); } }, icon('more-horizontal')) : null;
    return el('tr', { class: on ? 'is-active' : null, 'data-row': id ?? DEFAULT }, el('th', { scope: 'row' }, el('div', null, pick, more)), ...columns.map(col => el('td', null, cell(c, col, name))));
  }

  function cell(c, col, name) {
    const id = c?.id ?? null, base = defaultOf(content, col), own = c ? ownOf(c, col) : base, label = `${name}, ${caption(col)}`, key = `${id ?? DEFAULT}|${col.id}`;
    if (kindOfColumn(content, col) === 'flag') {
      const box = el('input', { type: 'checkbox', class: 'ms-cell' + (own === null ? ' is-inherited' : ''), 'data-key': key, 'aria-label': label, checked: own ?? base, disabled: !canEdit() });
      box.addEventListener('change', () => { const { checked } = box; change(b => setCell(b, id, col, checked)); });
      return box;
    }
    const input = cells.field({ class: 'mat-mono', value: cellText(id, own), placeholder: c ? String(base) || '–' : null, 'data-key': key, 'aria-label': label, readonly: !canEdit(), maxlength: 1000 });
    const { error } = own === null && c ? read(id, col, base) : read(id, col, own);
    if (error && (c && own !== null || base !== '')) { input.setAttribute('aria-invalid', 'true'); input.title = t(...error); }
    if (kindOfColumn(content, col) !== 'text') offer(input, () => known(configured(content, id), col.feature, app.unit()));
    return input;
  }

  /** Below the table: what the cell with the cursor is worth, or what is wrong with it. */
  function say(input) {
    const out = input.closest('.ms-panel__body')?.querySelector('.ms-configs__say'), { row, col } = placeOf(input);
    if (!out || !col) return;
    const draft = cells.drafts.get(input.dataset.key), text = input.type === 'checkbox' ? '' : (draft ? draft.text : input.value).trim() || (row === null ? '' : String(defaultOf(content, col))), { value, error } = text ? read(row, col, cellValue(row, text)) : { error: draft?.error };
    const worth = shown(value, text, { units: app.units(), unit: app.unit(), fmt });
    out.textContent = error ? t(...error) : `${nameOf(row)} · ${caption(col)}${worth ? ' = ' + worth : ''}`;
    out.classList.toggle('is-error', !!error);
  }

  // ---- rows and columns ----------------------------------------------------------------------------------------------------------------------------------------------------

  /** A new row at the end; the first one needs to know what it is about. */
  async function add() {
    const id = uid('c'), first = !columnsOf(bare(state.content)).length;
    wanted = columns.length ? `${id}|${columns[0].id}` : null;
    await change(c => addRow(c, id, `${t('Config.One')} ${(c.configurations?.length || 0) + 1}`));
    if (first && configurationOf(bare(state.content), id)) pickColumns();
  }

  async function pickColumns() {
    content = bare(state.content);
    const picked = await chooseColumns(content, columnsOf(content), { part, variable: t('Var.Title') });
    if (!picked || !(picked.added.length + picked.removed.length)) return;
    const row = configurationOf(content)?.id ?? content.configurations.at(-1).id;
    if (picked.added.length) wanted = `${row}|${picked.added[0].id}`;
    change(c => { picked.removed.forEach(col => removeColumn(c, col)); picked.added.forEach(col => addColumn(c, col)); });
  }

  /** Makes a value a column (from a dialog or the table of the variables) and goes there; without any configuration the first one is made. */
  async function vary(feature, key) {
    const own = bare(state.content), f = own.features.find(x => x.id === feature);
    if (!f) return;
    const col = f.type === 'variable' ? { id: `value:${f.params.name}`, kind: 'value', name: f.params.name, feature, key } : { id: `param:${feature}:${key}`, kind: 'param', feature, key }, id = uid('c');
    let row = null;
    const done = await change(c => {
      if (!c.configurations?.length) addRow(c, id, `${t('Config.One')} 1`);
      addColumn(c, col);
      row = configurationOf(c)?.id ?? c.configurations[0].id;
    });
    if (!row && !done) return;
    wanted = `${row}|${col.id}`;
    app.side.show('configurations');
  }
  ui.dialogForm.addEventListener('ms-vary', e => (e.detail ? vary(e.detail.feature, e.detail.key) : app.side.show('configurations')));

  const rowMenu = menu('ms-config-menu', [
    ['rename', 'type', t('Tree.Rename')],
    ['copy', 'copy', t('Config.Duplicate')],
    ['up', 'arrow-up', t('Tree.MoveUp')],
    ['down', 'arrow-down', t('Tree.MoveDown')],
    null,
    ['delete', 'trash', t('Tree.Delete'), true],
  ], action => {
    const id = chosenRow, c = configurationOf(bare(state.content), id);
    if (!c) return;
    if (action === 'rename') rename(id);
    else if (action === 'copy') change(b => addRow(b, uid('c'), c.name, id));
    else if (action === 'delete') remove(c);
    else change(b => moveRow(b, id, action === 'up' ? -1 : 1));
  });
  menu('ms-column-menu', [['show', 'list', t('Var.Show')], null, ['remove', 'trash', t('Config.RemoveColumn'), true]], action => {
    if (action === 'show') showFeature(app, chosenColumn.feature); else { const col = chosenColumn; change(c => removeColumn(c, col)); }
  });

  function prepare() {
    const at = content.configurations.findIndex(c => c.id === chosenRow);
    rowMenu.querySelector('[data-item="up"]').disabled = at === 0;
    rowMenu.querySelector('[data-item="down"]').disabled = at === content.configurations.length - 1;
  }

  async function rename(id) {
    const c = configurationOf(state.content, id);
    if (!canEdit() || !c) return;
    const name = cut((await window.MatUi.prompt(t('Config.Name'), { title: t('Config.Rename'), value: c.name || '' }))?.trim() || '', 120);
    if (!name || name === c.name) return;
    if (state.content.configurations.some(x => x.id !== id && x.name === name)) { toast(t('Config.Twice', name), 'warning'); return; }
    change(b => { const x = configurationOf(b, id); if (x) x.name = name; });
  }

  /** An assembly or a Derived feature that uses a configuration would get another one: that is asked first. */
  async function remove(c) {
    const uses = (tab, configuration) => tab === state.studio.id && configuration === c.id;
    const users = app.saving.store.tabs().filter(({ content: x }) => x?.assembly?.instances?.some(i => uses(i.studio, i.configuration)) || x?.features?.some(f => f.type === 'derived' && uses(f.params?.source, f.params?.configuration))).map(s => s.name);
    if (users.length && !await window.MatUi.confirm(t('Config.DeleteUsed', users.join(', ')), { title: t('Config.Delete', c.name), danger: true, ok: t('Tree.Delete') })) return;
    change(b => removeRow(b, c.id));
  }

  // ---- as a file --------------------------------------------------------------------------------------------------------------------------------------------------------------

  const file = el('input', { type: 'file', accept: '.csv,.txt,.tsv', class: 'mat-sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  root.append(file);
  file.addEventListener('change', async () => {
    const [source] = file.files;
    file.value = '';
    if (!source || !canEdit()) return;
    const bytes = new Uint8Array(await source.arrayBuffer());
    let text;
    // Excel writes CSV in the code page of Windows as long as nobody asks for UTF-8
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
    let result = null;
    await change(c => { content = c; result = fromCsv(c, text, words(), () => uid('c')); });
    if (!result) { toast(t('Config.ImportNothing'), 'warning'); return; }
    const notes = [t('Config.Imported', result.rows, result.added), result.unknown.length && t('Config.ImportUnknown', result.unknown.join(', ')), result.wrong.length && t('Config.ImportWrong', result.wrong.join(', '))].filter(Boolean);
    toast(notes.join(' '), notes.length > 1 ? 'warning' : 'success');
    app.side.show('configurations');
  });

  const moreMenu = menu('ms-configs-menu', [
    ['import', 'upload', t('Config.Import')],
    ['csv', 'download', t('Config.Export')],
    null,
    ...EXPORTS.map(kind => [kind, 'part', t('Config.ExportAll', kind.toUpperCase())]),
  ], action => {
    if (action === 'import') file.click();
    else if (action === 'csv') { content = bare(state.content); download(fileName(`${state.studio.name} ${t('Config.Title')}`, 'csv'), toCsv(content, words()), 'text/csv'); }
    else app.files.exportConfigurations(action);
  });

  app.side.add({ id: 'configurations', icon: 'configurations', title: t('Config.Title'), kinds: ['studio'], render: body => { render(body); moreMenu.querySelector('[data-item="import"]').hidden = !canEdit(); } });
  return { looked, update, activate, vary, show: () => app.side.show('configurations') };
}
