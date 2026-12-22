/* MatShape – the panel "Variables": the variables of the Part Studio as a table that is worked on like a spreadsheet (variables-cells.js); the last row is empty and becomes a new variable.
   A variable is a feature (variables.js), so every change here is a change of the list of features: one step to undo. When the configuration that is shown has a value of its own for a
   variable, this value stands in the cell and is the one that changes (configure.js). */

import { bare } from './configure.js';
import { menu } from './menu.js';
import { FEATURES } from './model.js';
import { createCells } from './variables-cells.js';
import { offer } from './variables-complete.js';
import { errorOf, insertAt, known, moveVariable, nameProblem, placeFor, shown, usersOf, valueOf, variablesOf } from './variables.js';
import { el, fmt, icon, t, uid } from './util.js';

const CELLS = ['name', 'text', 'note'], NEW = 'new';

/** Shows a feature in the list at the left. */
export function showFeature(app, id) {
  if (window.matchMedia('(max-width: 720px)').matches) app.side.show(null);
  app.view.toggleSide(true);
  app.tree.jump(id);
}

/** A change from a table at the right: a feature or sketch that is open is accepted first (when it has an error and the person stays in it, nothing is changed). */
export async function changeBeside(app, fn) {
  if (!app.canEdit() || (['dialog', 'sketch', 'pickplane'].includes(app.state.mode) && !await app.leave())) return false;
  return app.change(fn);
}

export function createVariables(app) {
  const { state, canEdit } = app;
  let table = null, rows = [], tab = null;
  let users = null, chosen = null;       // the variable whose users are listed; the one the menu is open for

  const actions = menu('ms-variable-menu', [
    ['show', 'list', t('Var.Show')],
    ['users', 'search', t('Var.Unused')],
    ['configure', 'configurations', t('Config.Vary')],
    null,
    ['up', 'arrow-up', t('Tree.MoveUp')],
    ['down', 'arrow-down', t('Tree.MoveDown')],
    null,
    ['delete', 'trash', t('Tree.Delete'), true],
  ], act);

  const feature = id => state.content.features.find(f => f.id === id);
  const placeOf = input => { const [id, what] = input.dataset.key.split(':'); return { id, what }; };
  const cell = (id, what) => cells.find(`${id}:${what}`);
  const rowOf = input => rows.find(r => r.id === placeOf(input).id) || { id: NEW, name: '', text: '', description: '' };
  const knownAt = id => known(state.content, id, app.unit());

  const cells = createCells({
    wide: () => CELLS.length,
    read: input => input.value.trim().replace(placeOf(input).what === 'name' ? /^#/ : placeOf(input).what === 'text' ? /^=\s*/ : '', ''),
    problem: (input, text) => problem(placeOf(input), text),
    write: ([[input, text]]) => write(placeOf(input), text),
    say: input => say(input.closest('.ms-var'), rowOf(input)),
    // the last row is a variable once it is left with a name and a value
    leave: (input, to) => placeOf(input).id === NEW && (to?.closest?.(`[data-variable="${NEW}"]`) || make(false), true),
    holds: input => placeOf(input).id === NEW,
    step: (input, { across, enter }) => {
      const { id, what } = placeOf(input);
      if (id !== NEW || !(enter || (across > 0 && what === 'note'))) return false;
      const made = make(enter);
      if (made) cells.focus(cell(NEW, 'name'));
      return enter || made;
    },
    key: (e, input) => {
      if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return false;
      const { id } = placeOf(input);
      if (id !== NEW && canEdit() && cells.take(input)) move(id, e.key === 'ArrowUp' ? -1 : 1);
      return true;
    },
    close: () => app.side.show(null),
    undo: again => (again ? app.redo() : app.undo()),
  });

  // ---- the table -------------------------------------------------------------------------------------------------------------------------------------------------------

  function render(body) {
    if (tab !== state.studio.id) { tab = state.studio.id; cells.drafts.clear(); users = null; }
    rows = variablesOf(state.content, app.unit());
    const none = !rows.length && t(canEdit() ? 'Var.Empty' : 'Var.None');
    cells.draw(() => {
      table = rows.length || canEdit() ? el('div', { class: 'ms-vars', role: 'table', 'aria-label': t('Var.Title') },
        el('div', { class: 'ms-vars__head', role: 'row' }, ...[t('Var.Name'), t('Var.Expression'), t('Var.Value'), t('Var.Note')].map(text => el('span', { role: 'columnheader' }, text))),
        ...rows.map(line), canEdit() ? line({ id: NEW, name: '', text: '', description: '' }) : null) : null;
      body.replaceChildren(...[none && el('p', { class: 'ms-muted ms-vars__hint' }, none), table].filter(Boolean));
      return table;
    });
    table?.addEventListener('contextmenu', e => { const more = !e.target.closest('input') && e.target.closest('.ms-var')?.querySelector('[data-menu-toggle]'); if (more) { e.preventDefault(); more.click(); } });
  }

  function line(v) {
    const fresh = v.id === NEW, base = !fresh && feature(v.id).base, varies = base?.params?.value;
    const input = (what, value, caption, more) => cells.field({ value, 'data-key': `${v.id}:${what}`, 'aria-label': v.name ? `${caption} #${v.name}` : caption, readonly: !canEdit(), ...more });
    const text = input('text', v.text, t('Var.Expression'), { class: varies ? 'mat-mono is-configured' : 'mat-mono', title: varies ? t('Config.OnlyIn', base.name) : null, placeholder: fresh ? '25 mm' : null, maxlength: 1000 });
    offer(text, () => knownAt(v.id));
    const row = el('div', { class: 'ms-var' + (v.off ? ' is-off' : '') + (fresh ? ' is-new' : ''), role: 'row', 'data-variable': v.id },
      el('span', { class: 'ms-var__name', role: 'cell' }, el('span', { class: 'ms-var__mark mat-mono', 'aria-hidden': 'true' }, '#'), input('name', v.name, t('Var.Name'), { class: 'mat-mono', placeholder: fresh ? t('Var.NewName') : null, maxlength: 33 })),
      el('span', { class: 'ms-var__text', role: 'cell' }, text),
      el('span', { class: 'ms-var__value mat-mono', role: 'cell' }),
      el('span', { class: 'ms-var__note', role: 'cell' }, input('note', v.description, t('Var.Note'), { placeholder: canEdit() ? t('Var.Note') : null, maxlength: 400 })));
    if (!fresh && canEdit()) {
      const more = el('button', { type: 'button', class: 'ms-tree__btn ms-var__more', 'data-menu-toggle': 'ms-variable-menu', 'aria-haspopup': 'menu', 'aria-label': t('Tree.Actions', '#' + v.name) }, icon('more-horizontal'));
      more.addEventListener('click', () => { chosen = v.id; prepare(v); });
      row.append(more);
    }
    say(row, v);
    if (users === v.id) row.append(usersList(v));
    return row;
  }

  /** The value of a row, or why there is none: of what is typed, or of the variable as it is. The reason is said when the person is done with the cell, not while they type. */
  function say(row, v) {
    const { drafts } = cells, draft = drafts.get(`${v.id}:text`), out = row.querySelector('.ms-var__value'), text = draft ? draft.text : v.text;
    let value = v.error || !v.text ? null : v, error = v.error;
    if (draft) { error = null; try { value = valueOf('variable', text, knownAt(v.id), app.unit(), state.content.format || 1); } catch (e) { error = errorOf(e); value = null; } }
    out.textContent = value ? shown(value, text, { units: app.units(), unit: app.unit(), fmt }) : error ? '–' : '';
    out.title = out.textContent;
    const reason = CELLS.map(what => drafts.get(`${v.id}:${what}`)?.error).find(Boolean) || (draft ? null : v.error) || (v.twice ? ['Var.Again'] : null);
    row.querySelector('.ms-var__say')?.remove();
    if (reason) row.append(el('p', { class: 'ms-var__say' + (reason[0] === 'Var.Again' ? '' : ' is-error'), role: 'status' }, t(...reason)));
  }

  /** Who uses the variable, to go there. */
  function usersList(v) {
    return el('ul', { class: 'ms-var__users', 'aria-label': t('Var.UsedBy', '#' + v.name) }, ...usersOf(bare(state.content), v.id).map(u => {
      const go = el('button', { type: 'button', class: 'ms-var__user' }, icon(u.kind === 'feature' ? FEATURES[u.type]?.icon || 'cube' : 'configurations'), el('span', null, u.name));
      go.addEventListener('click', () => (u.kind === 'feature' ? showFeature(app, u.id) : app.side.show('configurations')));
      return el('li', null, go);
    }));
  }

  // ---- changes -----------------------------------------------------------------------------------------------------------------------------------------------------------

  function problem({ id, what }, text) {
    if (what === 'note') return null;
    if (what === 'name') return id === NEW && !text ? null : nameProblem(state.content, text, id);
    if (id === NEW && !text) return null;
    try { valueOf('variable', text, knownAt(id), app.unit(), state.content.format || 1); return null; } catch (e) { return errorOf(e); }
  }

  function write({ id, what }, text) {
    changeBeside(app, c => {
      const f = c.features.find(x => x.id === id);
      if (!f) return;
      if (what !== 'note') f.params[what === 'name' ? 'name' : 'value'] = text; else if (text) f.description = text; else delete f.description;
    });
  }

  /** The last row as a new variable. tell: go to what is missing or wrong. True when there is one. */
  function make(tell) {
    const [name, text, note] = CELLS.map(what => cell(NEW, what)), values = [name.value.trim().replace(/^#/, ''), text.value.trim().replace(/^=\s*/, ''), note.value.trim()];
    if (!values[0] && !values[1]) return false;
    const missing = !values[0] ? name : !values[1] ? text : null;
    if (missing) { if (tell) cells.focus(missing); return false; }
    for (const [input, value] of [[name, values[0]], [text, values[1]]]) {
      const error = problem(placeOf(input), value);
      if (error) { cells.refuse(input, error); if (tell) cells.focus(input); return false; }
    }
    for (const input of [name, text, note]) { cells.drafts.delete(input.dataset.key); input.value = input.defaultValue = ''; }
    changeBeside(app, c => {
      const names = new Set(c.features.map(f => f.name)), word = t('Feature.variable');
      let n = c.features.filter(f => f.type === 'variable').length + 1;
      while (names.has(`${word} ${n}`)) n++;
      insertAt(c, placeFor(c, values[1]), { id: uid('f'), type: 'variable', name: `${word} ${n}`, params: { name: values[0], value: values[1] }, ...(values[2] ? { description: values[2] } : {}) });
    });
    return true;
  }

  function prepare(v) {
    const item = name => actions.querySelector(`[data-item="${name}"]`), count = usersOf(bare(state.content), v.id).length, at = rows.findIndex(r => r.id === v.id);
    item('users').querySelector('span').textContent = count > 1 ? t('Var.Uses', count) : t(count ? 'Var.UsesOne' : 'Var.Unused');
    item('users').disabled = !count;
    item('configure').hidden = !!feature(v.id)?.base?.params?.value;
    item('up').disabled = at === 0;
    item('down').disabled = at === rows.length - 1;
  }

  function act(action) {
    const v = rows.find(r => r.id === chosen);
    if (!v) return;
    if (action === 'show') showFeature(app, v.id);
    else if (action === 'users') { users = users === v.id ? null : v.id; app.side.update(); }
    else if (action === 'configure') app.configs.vary(v.id, 'value');
    else if (action === 'delete') remove(v);
    else move(v.id, action === 'up' ? -1 : 1);
  }

  const move = (id, by) => changeBeside(app, c => { moveVariable(c, id, by); });

  async function remove(v) {
    const list = usersOf(bare(state.content), v.id);
    // nobody misses one that is not used, and there is "Undo"
    if (list.length && !await window.MatUi.confirm(t('Var.DeleteUsed', list.map(u => u.name).join(', ')), { title: t('Var.Delete', '#' + v.name), danger: true, ok: t('Tree.Delete') })) return;
    changeBeside(app, c => {
      const at = c.features.findIndex(f => f.id === v.id);
      if (at < 0) return;
      c.features.splice(at, 1);
      if (c.rollback !== null && at < c.rollback) c.rollback--;
      if (c.rollback !== null && c.rollback >= c.features.length) c.rollback = null;
    });
  }

  app.side.add({ id: 'variables', icon: 'variable', title: t('Var.Title'), kinds: ['studio'], render });
  return { show: () => app.side.show('variables') };
}
