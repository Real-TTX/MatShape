/* MatShape – the dialog "Columns" of the configurations: every variable, every feature and its values with a tick at what is a column of the table. */

import { choices } from './config-table.js';
import { FEATURES } from './model.js';
import { el, icon, t } from './util.js';

const ID = 'ms-config-columns';

/** Asks which values differ: { added: [column], removed: [column] }, or null. now: the columns there are; part(feature, col): the name of a value; variable: the heading of the variables. */
export function chooseColumns(content, now, { part, variable }) {
  return new Promise(resolve => {
    const before = new Set(now.map(c => c.id)), boxes = [], groups = [];
    const option = (col, text, mono) => {
      const box = el('input', { type: 'checkbox', checked: before.has(col.id) });
      boxes.push({ col, box });
      return el('label', { class: 'mat-check ms-choose__item' }, box, el('span', { class: mono ? 'mat-mono' : null }, text));
    };
    const group = (symbol, name, items) => { const node = el('section', { class: 'ms-choose__group' }, el('h3', null, icon(symbol), el('span', null, name)), el('div', null, ...items)); groups.push({ node, name: name.toLowerCase() }); return node; };
    const all = choices(content), variables = all.filter(g => g.feature.type === 'variable');
    const list = el('div', { class: 'ms-choose' },
      variables.length ? group('variable', variable, variables.map(g => option(g.columns[0], '#' + g.columns[0].name, true))) : null,
      ...all.filter(g => g.feature.type !== 'variable').map(g => group(FEATURES[g.feature.type]?.icon || 'cube', g.feature.name || t('Feature.' + g.feature.type), g.columns.map(col => option(col, part(g.feature, col))))));
    const search = el('input', { type: 'search', class: 'mat-input mat-input--sm', placeholder: t('Config.Search'), 'aria-label': t('Config.Search') });
    // the name of a feature shows all of it, the name of a value only this one
    search.addEventListener('input', () => {
      const text = search.value.trim().toLowerCase();
      for (const { node, name } of groups) {
        const whole = name.includes(text), items = [...node.querySelectorAll('.ms-choose__item')];
        items.forEach(x => { x.hidden = !whole && !x.textContent.toLowerCase().includes(text); });
        node.hidden = items.every(x => x.hidden);
      }
    });
    const ok = el('button', { type: 'submit', class: 'mat-btn mat-btn--primary' }, t('Config.Apply')), cancel = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost', 'data-dialog-close': true }, t('Config.Cancel'));
    const form = el('form', { class: 'mat-dialog__form', method: 'dialog' },
      el('div', { class: 'mat-dialog__head' }, icon('columns'), el('h2', { class: 'mat-dialog__title', id: ID + '-title' }, t('Config.ChooseColumns')), el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-dialog__close', 'data-dialog-close': true, 'aria-label': t('Config.Cancel') }, icon('x'))),
      el('div', { class: 'mat-dialog__body' }, search, list),
      el('div', { class: 'mat-dialog__foot' }, el('div', { class: 'mat-btn-row' }, ok, cancel)));
    const dialog = el('dialog', { class: 'mat-dialog', id: ID, 'aria-labelledby': ID + '-title' }, form);
    let answer = null;
    form.addEventListener('submit', e => {
      e.preventDefault();
      answer = { added: boxes.filter(x => x.box.checked && !before.has(x.col.id)).map(x => x.col), removed: now.filter(c => boxes.some(x => x.col.id === c.id && !x.box.checked)) };
      dialog.close();
    });
    dialog.addEventListener('close', () => { dialog.remove(); resolve(answer); }, { once: true });
    document.body.append(dialog);
    if (window.MatUi?.dialog?.open) window.MatUi.dialog.open(ID); else dialog.showModal();
    search.focus();
  });
}
