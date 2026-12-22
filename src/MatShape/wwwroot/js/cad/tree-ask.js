/* MatShape – what the lists ask: the name of a feature, a folder or a tab, and what is to happen to features that are built on the ones that are deleted. */

import { cut, el, icon, t } from './util.js';

const ID = 'ms-delete', SHOWN = 8;

/** Asks for a name; the old one is chosen, so that typing replaces it. Resolves to the name, or null (cancelled or empty). */
export async function askName(label, title, name) {
  const asked = window.MatUi.prompt(label, { title, value: name });
  document.activeElement?.select?.();
  return cut((await asked)?.trim() || '', 120) || null;
}

/** The question before features are deleted that others are built on; nothing is chosen beforehand but to leave it.
    title, users: [{ name, icon }] everything that depends on what is deleted; count: how many features are to be deleted. Resolves to 'only', 'all' or null. */
export function askDelete({ title, users, count }) {
  return new Promise(resolve => {
    document.getElementById(ID)?.remove();
    let answer = null;
    const button = (cls, value, text) => el('button', { type: 'button', class: 'mat-btn ' + cls, 'data-answer': value, onclick: () => { answer = value; dialog.close(); } }, text);
    const dialog = el('dialog', { class: 'mat-dialog', id: ID, 'aria-labelledby': ID + '-title' },
      el('div', { class: 'mat-dialog__form' },
        el('div', { class: 'mat-dialog__head' }, icon('trash'), el('h2', { class: 'mat-dialog__title', id: ID + '-title' }, title),
          el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-dialog__close', 'data-dialog-close': true, 'aria-label': t('Tree.Cancel') }, icon('x'))),
        el('div', { class: 'mat-dialog__body' },
          el('p', null, users.length === 1 ? t('Tree.DeleteUsers1') : t('Tree.DeleteUsersN', users.length)),
          el('ul', { class: 'ms-deletelist' }, users.slice(0, SHOWN).map(u => el('li', null, icon(u.icon), el('span', null, u.name))), users.length > SHOWN ? el('li', null, t('Tree.AndMore', users.length - SHOWN)) : null)),
        el('div', { class: 'mat-dialog__foot' }, el('div', { class: 'mat-btn-row' },
          button('mat-btn--danger', 'all', t('Tree.DeleteAll', count + users.length)),
          button('mat-btn--secondary', 'only', count === 1 ? t('Tree.DeleteOnly1') : t('Tree.DeleteOnlyN', count)),
          el('button', { type: 'button', class: 'mat-btn mat-btn--ghost', 'data-dialog-close': true, autofocus: true }, t('Tree.Cancel'))))));
    dialog.addEventListener('close', () => { dialog.remove(); resolve(answer); });
    document.body.append(dialog);
    window.MatUi.dialog.open(ID);
  });
}
