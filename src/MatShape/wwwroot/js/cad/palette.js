/* MatShape – the search for commands (Alt+C as in OnShape, Ctrl+K, the magnifier at the end of the toolbar): one field, below it what fits, the best first; the arrows choose, Enter does it.
   With nothing typed it shows what was used last and then everything there is, in groups. What can be found: commands.js; how: commandsearch.js. */

import { search } from './commandsearch.js';
import { pressed } from './keys.js';
import { keyCaps } from './tips.js';
import { el, icon, t } from './util.js';

const MOST = 60;                         // rows of a search; more nobody reads

export function createPalette(app) {
  const { root } = app;
  let commands = [], rows = [], at = 0, cache = new Map();

  const input = el('input', { class: 'ms-find__input', type: 'search', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'ms-find-list', 'aria-autocomplete': 'list', 'aria-label': t('Find.Title'), placeholder: t('Find.Placeholder') });
  const list = el('div', { class: 'ms-find__list', id: 'ms-find-list', role: 'listbox', 'aria-label': t('Find.Title') }), help = el('div', { class: 'ms-find__help', 'aria-live': 'polite' });
  const dialog = el('dialog', { class: 'mat-dialog ms-find', id: 'ms-find', 'aria-label': t('Find.Title') },
    el('div', { class: 'ms-find__head' }, icon('search'), input, el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', 'data-dialog-close': '', 'aria-label': t('Find.Close') }, icon('x'))),
    el('div', { class: 'ms-find__body' }, list, help));
  document.body.append(dialog);

  function open() {
    if (dialog.open) { input.select(); return; }
    // a dialog of the page that is open has its own business
    if (document.querySelector('dialog[open]') || !app.state.studio) return;
    commands = app.commands.list();
    cache = new Map();
    input.value = '';
    fill();
    window.MatUi.dialog.open(dialog);
  }

  // ---- the rows ------------------------------------------------------------------------------------------------------------

  function fill() {
    const query = input.value.trim();
    let parts;
    if (query) {
      const found = search(query, commands, app.commands.recent, cache).slice(0, MOST);
      parts = [[null, found]];
    } else {
      const last = app.commands.recent.map(id => commands.find(c => c.id === id)).filter(Boolean).slice(0, 5), groups = new Map();
      for (const c of commands) { const name = /^(open|part):/.test(c.id) ? t('Command.Group.' + (c.id.startsWith('open') ? 'open' : 'part')) : c.group; if (!groups.has(name)) groups.set(name, []); groups.get(name).push(c); }
      parts = [[t('Find.Last'), last], ...groups].filter(([, l]) => l.length).map(([name, l]) => [name, l.map(command => ({ command, marks: [] }))]);
    }
    rows = [];
    list.replaceChildren(...parts.flatMap(([name, found]) => [name && el('p', { class: 'ms-find__group', role: 'presentation' }, name), ...found.map(x => row(x, !name || name === t('Find.Last')))]).filter(Boolean));
    if (!rows.length) list.append(el('p', { class: 'ms-find__none' }, t('Find.None', query)));
    list.scrollTop = 0;
    choose(0, false);
  }

  /** said: the group stands beside the name (under a heading it would only be said again). */
  function row({ command: c, marks }, said) {
    const name = el('span', { class: 'ms-find__name' });
    let from = 0;
    for (const [a, b] of marks) { if (a < from) continue; name.append(c.name.slice(from, a), el('mark', null, c.name.slice(a, b))); from = b; }
    name.append(c.name.slice(from));
    const i = rows.length, node = el('div', { class: 'ms-find__row', role: 'option', id: 'ms-find-' + i, 'aria-selected': 'false' }, icon(c.icon), name, el('span', { class: 'ms-find__of' }, c.on ? icon('check') : null, said ? c.group : null), keyCaps(c.key),
      c.more ? el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm ms-find__more', tabindex: '-1', 'aria-label': c.more.name, title: c.more.name, onclick: e => { e.stopPropagation(); take(i, 'more'); } }, icon(c.more.icon)) : null);
    // only a pointer that moves chooses: the list also moves below one that rests
    node.addEventListener('pointermove', e => { if (at !== i && (e.movementX || e.movementY)) choose(i, false); });
    node.addEventListener('click', () => take(i));
    rows.push({ c, node });
    return node;
  }

  function choose(i, scroll = true) {
    rows[at]?.node.setAttribute('aria-selected', 'false');
    at = Math.max(0, Math.min(rows.length - 1, i));
    const now = rows[at];
    if (!now) { input.removeAttribute('aria-activedescendant'); help.replaceChildren(); return; }
    now.node.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', now.node.id);
    if (scroll) now.node.scrollIntoView({ block: 'nearest' });
    const { c } = now;
    help.replaceChildren(el('div', { class: 'ms-find__icon' }, icon(c.icon)), el('strong', null, c.name), c.key ? el('p', { class: 'ms-find__keys' }, keyCaps(c.key)) : '', el('p', null, c.help || c.group), ...(c.more ? [el('p', { class: 'ms-find__keys' }, keyCaps('Shift+Enter'), c.more.name)] : []));
  }

  /** Does what a row stands for; the dialog is gone before, so that the command finds the view as it was. */
  function take(i, how) {
    const c = rows[i]?.c;
    if (!c) return;
    window.MatUi.dialog.close(dialog);
    app.viewport.canvas.focus({ preventScroll: true });
    app.commands.run(c, how);
  }

  input.addEventListener('input', fill);
  dialog.addEventListener('keydown', e => {
    if (e.isComposing) return;
    const page = Math.max(1, Math.floor(list.clientHeight / 36) - 1), step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key];
    if (step) { e.preventDefault(); choose(step === 1 && at === rows.length - 1 ? 0 : step === -1 && at === 0 ? rows.length - 1 : at + step); }
    else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); take(at, e.shiftKey ? 'more' : undefined); }
    // the keys that open it close it again; a search field would take Escape for itself
    else if (opens(e) || e.key === 'Escape') { e.preventDefault(); window.MatUi.dialog.close(dialog); }
    e.stopPropagation();
  });

  /** Is it the key of the search? Alt+C as in OnShape, Ctrl+K as nearly everywhere. */
  const opens = e => ['Alt+C', 'Ctrl+K'].includes(pressed(e));

  /** Shows a feature in the list at the left. */
  function reveal(fid) {
    if (root.classList.contains('is-side-closed')) app.view.toggleSide(true);
    app.tree.jump(fid);
  }

  return { open, opens, reveal };
}
