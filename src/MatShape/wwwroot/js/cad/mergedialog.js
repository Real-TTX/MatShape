/* MatShape – the question when two people changed the same thing (merge.js: conflicts): one row per thing with what each side did, and a choice for each. Nothing is chosen beforehand, and
   the dialog can be closed: then the work goes on, and a notice brings the question back. */

import { el, icon, t } from './util.js';

const ID = 'ms-merge';

/** Asks. conflicts: [{ key, label, icon, mine, theirs (what each did), details: { mine, theirs } (what it is there now, in words) }], who: the name of the other person ('' = not known). Resolves to { key: 'mine' | 'theirs' }, 'new' (keep mine as a new tab) or null. */
export function askMerge({ title, who, conflicts }) {
  return new Promise(resolve => {
    document.getElementById(ID)?.remove();
    const choices = {}, rows = new Map();
    let result = null;
    const update = () => {
      for (const [key, buttons] of rows) buttons.forEach(b => b.setAttribute('aria-pressed', String(choices[key] === b.dataset.side)));
      apply.disabled = conflicts.some(c => !choices[c.key]);
    };
    // (German asks for two forms of "somebody else")
    const theirs = who || t('Merge.They'), ofThem = who || t('Merge.OfThem');
    const side = (c, name) => {
      const b = el('button', { type: 'button', class: 'ms-merge__side', 'data-side': name, 'aria-pressed': 'false' }, el('strong', null, name === 'mine' ? t('Merge.You') : theirs), el('span', null, t('Merge.Did.' + c[name]) + (c.details[name] ? ': ' + c.details[name] : '')));
      b.addEventListener('click', () => { choices[c.key] = name; update(); });
      return b;
    };
    const list = el('ul', { class: 'ms-merge' }, conflicts.map(c => {
      const buttons = [side(c, 'mine'), side(c, 'theirs')];
      rows.set(c.key, buttons);
      return el('li', { class: 'ms-merge__row' }, el('span', { class: 'ms-merge__name' }, icon(c.icon), el('span', null, c.label)), el('span', { class: 'ms-merge__sides', role: 'group', 'aria-label': c.label }, buttons));
    }));
    const all = name => el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm', onclick: () => { conflicts.forEach(c => { choices[c.key] = name; }); update(); } }, name === 'mine' ? t('Merge.AllMine') : t('Merge.AllTheirs', ofThem));
    const apply = el('button', { type: 'button', class: 'mat-btn mat-btn--primary', disabled: true, onclick: () => { result = choices; dialog.close(); } }, t('Merge.Apply'));
    const dialog = el('dialog', { class: 'mat-dialog', id: ID, 'aria-labelledby': ID + '-title' },
      el('div', { class: 'mat-dialog__form' },
        el('div', { class: 'mat-dialog__head' }, icon('users'), el('h2', { class: 'mat-dialog__title', id: ID + '-title' }, title),
          el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-dialog__close', 'data-dialog-close': true, 'aria-label': t('Merge.Later') }, icon('x'))),
        el('div', { class: 'mat-dialog__body' }, el('p', null, t('Merge.Text', ofThem)), conflicts.length > 1 ? el('div', { class: 'ms-merge__all' }, all('mine'), all('theirs')) : null, list),
        el('div', { class: 'mat-dialog__foot' }, el('div', { class: 'mat-btn-row' }, apply,
          el('button', { type: 'button', class: 'mat-btn mat-btn--secondary', onclick: () => { result = 'new'; dialog.close(); } }, t('Merge.NewTab')),
          el('button', { type: 'button', class: 'mat-btn mat-btn--ghost', 'data-dialog-close': true }, t('Merge.Later'))))));
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
    document.body.append(dialog);
    window.MatUi.dialog.open(ID);
  });
}
