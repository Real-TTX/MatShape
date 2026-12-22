/* MatShape – menus of the toolkit made by the editor: opened by buttons with data-menu-toggle="id", or at a place of the window (the right button, a finger that stays down).
   items: [name, icon, text, danger] or null for a line between them; a fifth value { checked, disabled, key } for a mark, one that cannot be used now, and the shortcut that does the same. */

import { el, icon } from './util.js';

export function menu(id, items, onPick) {
  const m = el('div', { class: 'mat-menu', id, role: 'menu', hidden: true });
  fillMenu(m, items, onPick);
  document.body.append(m);
  return m;
}

/** Puts other items into a menu (a menu that depends on what is chosen is filled just before it opens). A line at an end or beside another one is left out. */
export function fillMenu(m, items, onPick) {
  const list = items.filter((item, i) => item || (items.slice(0, i).some(Boolean) && items[i + 1]));
  m.replaceChildren(...list.map(item => {
    if (!item) return el('div', { class: 'mat-menu__sep', role: 'separator' });
    const [name, ic, text, danger, { checked, disabled, key } = {}] = item;
    const b = el('button', {
      type: 'button', class: 'mat-menu__item' + (danger ? ' mat-menu__item--danger' : ''), role: checked === undefined ? 'menuitem' : 'menuitemradio', 'data-item': name,
      'aria-checked': checked === undefined ? null : String(checked), disabled,
    }, icon(ic), el('span', null, text), key ? el('kbd', { class: 'ms-menu__key' }, key) : null);
    b.addEventListener('click', () => { m.hidden = true; onPick(name); });
    return b;
  }));
}

/** Opens a menu at a place of the window; home() gives what has the focus after it was closed. */
export function openMenuAt(m, x, y, home) {
  // the toolkit opens menus beside a button: this one stands where the pointer is, and nobody sees it
  m.anchor ||= (() => {
    const b = el('button', { type: 'button', class: 'ms-menuanchor', 'data-menu-toggle': m.id, tabindex: '-1', 'aria-hidden': 'true' });
    b.addEventListener('focus', () => m.home?.()?.focus({ preventScroll: true }));
    document.body.append(b);
    return b;
  })();
  m.home = home;
  m.anchor.style.left = x + 'px';
  m.anchor.style.top = y + 'px';
  m.anchor.click();
}
