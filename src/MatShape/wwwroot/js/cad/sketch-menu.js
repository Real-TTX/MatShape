/* MatShape – the menu of a sketch at the pointer: the right button, a long press of a finger, the menu key. It offers what fits what is selected (or lies under the pointer): the constraints it can
   have, a dimension, the tools that change it. */

import { CONSTRAINTS } from './sketchsolve.js';
import { offered } from './sketch-constraints.js';
import { dimensionFor } from './sketch-measure.js';
import { menuItem } from './sketch-toolbar.js';
import { el, icon, t } from './util.js';

/** When a finger that stayed is lifted, the browser sends a click, which would close the menu again: that one click is dropped. */
function lifted() {
  const drop = e => { e.preventDefault(); e.stopPropagation(); }, end = () => { window.removeEventListener('click', drop, true); window.removeEventListener('pointerdown', end, true); };
  window.addEventListener('click', drop, { capture: true, once: true });
  window.addEventListener('pointerdown', end, true);
}

export class SketchMenu {
  constructor(sk, home) {
    this.sk = sk;
    this.node = el('div', { class: 'mat-menu ms-menu--sketch', id: 'ms-sketch-menu', role: 'menu', hidden: true });
    // the toolkit opens a menu at a button: this one stands where the pointer is. Closed, the menu gives the focus back to it, and it belongs to the view
    this.anchor = el('button', { type: 'button', class: 'ms-menu-anchor', 'data-menu-toggle': 'ms-sketch-menu', 'data-menu-place': 'bottom', tabindex: '-1', 'aria-hidden': 'true' });
    this.anchor.addEventListener('focus', () => sk.vp.canvas.focus({ preventScroll: true }));
    this.node.addEventListener('contextmenu', e => e.preventDefault());
    home.append(this.anchor, this.node);
  }

  /** e: an event of the view (null: from the keyboard); constraint: the menu of a label. */
  open(e, { constraint } = {}) {
    const { sk } = this, box = sk.vp.canvas.getBoundingClientRect(), at = e || { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
    if (constraint) { if (!sk.selection.has('c:' + constraint)) sk.selection = new Set(['c:' + constraint]); }
    else if (e && !sk.busy) {
      // what lies under the pointer is what is meant, unless it is selected with others
      const hit = sk.hitAt(e), key = hit && sk.keyOfHit(hit);
      if (key && !sk.selection.has(key)) sk.selection = new Set([key]);
    }
    sk.renderPanel();
    sk.draw();
    this.node.replaceChildren(...this.items().map(x => x || el('div', { class: 'mat-menu__sep', role: 'separator' })));
    this.anchor.style.left = at.clientX + 'px';
    this.anchor.style.top = at.clientY - 6 + 'px';
    if (!this.node.hidden) this.anchor.click();
    this.anchor.click();
    if (e && (e.touch || e.pointerType === 'touch')) lifted();
  }

  item(ic, key, onclick, danger) { return el('button', { type: 'button', class: 'mat-menu__item' + (danger ? ' mat-menu__item--danger' : ''), role: 'menuitem', onclick }, icon(ic), el('span', null, t(key))); }

  tools(...names) { return names.map(name => menuItem(name, { onclick: () => this.sk.toolbar.run(name) })); }

  items() {
    const { sk } = this, items = sk.items(), chosen = [...sk.selection].filter(k => k.startsWith('c:')), one = chosen.length === 1 && sk.cons.find(c => 'c:' + c.id === chosen[0]);
    if (sk.busy) return [this.item('check', 'Sketch.Menu.End', () => { sk.tool.enter(); sk.draw(); }), this.item('x', 'Sketch.Menu.GiveUp', () => { sk.tool.escape(); sk.draw(); })];
    const drop = menuItem('@delete', { danger: true, text: t('Sketch.Delete'), onclick: () => sk.deleteSelected() });
    // the page would hear the action too
    drop.removeAttribute('data-sketch-action');
    if (one && !items.length) {
      const kind = CONSTRAINTS[one.type];
      return [
        kind.dimension || one.n ? this.item('edit', 'Sketch.Menu.Value', () => sk.openConstraint(one.id)) : null,
        kind.dimension && one.type !== 'cpattern' ? this.item('link', one.driven ? 'Sketch.MakeDriving' : 'Sketch.MakeDriven', () => sk.setDriven(one.id, !one.driven)) : null,
      ].filter(Boolean).concat(drop);
    }
    if (!sk.selection.size) {
      const finish = this.item('check', 'Sketch.Menu.Finish');
      finish.setAttribute('data-sketch-action', 'finish');          // the page hears it, as from the bar
      return [...this.tools('line', 'rect', 'circle', 'arc', 'dimension', 'trim'), null, this.item('zoom-fit', 'Sketch.Menu.Fit', () => sk.vp.fit()), ...this.tools('@normal'),
        ...(sk.entities.length ? [this.item('check-square', 'Sketch.Menu.All', () => sk.selectAll())] : []), null, finish];
    }
    const parts = sk.parts(), used = parts.filter(e => e.use && !e.of), curves = parts.filter(e => !e.text), text = parts.length === 1 && parts[0].text ? parts[0] : null;
    const fits = offered(items, sk.entities).map(k => '=' + k), dimension = items.length < 3 && dimensionFor(items);
    return [
      ...(text ? [this.item('text', 'Sketch.TextEdit', () => sk.editText(text)), null] : []),
      ...(dimension ? this.tools('dimension') : []), ...this.tools(...fits), ...(dimension || fits.length ? [null] : []),
      ...(curves.length ? [this.item('construction', 'Sketch.Construction', () => sk.toggleConstruction())] : []), ...(used.length ? [this.item('unlink', 'Sketch.Detach', () => sk.detach(used.map(e => e.id)))] : []),
      ...this.tools('move', 'copy', 'rotate', 'scale', 'mirror', 'lpattern', 'cpattern'), null, drop,
    ];
  }
}
