/* MatShape – the keyboard: the shortcuts of OnShape (the list a person sees: Services/KeyMap.cs, the dialog "?"; tests/js/keys.test.mjs keeps the two in step). A key does a command
   (commands.js) and does nothing where that command is not there. It belongs to what has the focus first: a button that was reached with Tab is pressed by Enter, a row of a list handles its
   own keys, an open sketch its letters (sketch-keys.js, which comes before). A tool that was clicked gives the focus back, so that Enter finishes the sketch and does not press the tool again. */

import { el, icon, t } from './util.js';

/** Command -> its key. The keys of a sketch stand with its tools (sketch-toolbar.js). A key that stands twice does the first of its commands that is there. */
export const KEYS = {
  'feature:sketch': 'Shift+S', 'feature:extrude': 'Shift+E', 'feature:revolve': 'Shift+W', 'feature:fillet': 'Shift+F', 'feature:chamfer': 'Shift+C', 'feature:hole': 'Shift+H', 'feature:plane': 'Shift+P',
  'asmAction:insert': 'I', 'asmMate:fastened': 'M', 'action:measure': 'M',
  'action:undo': 'Ctrl+Z', 'action:redo': 'Ctrl+Y', 'action:keys': '?', 'action:quick': 'S', 'action:search': 'Alt+C',
  'view:front': 'Shift+1', 'view:back': 'Shift+2', 'view:left': 'Shift+3', 'view:right': 'Shift+4', 'view:top': 'Shift+5', 'view:bottom': 'Shift+6', 'view:iso': 'Shift+7',
  'action:fit': 'F', 'drawAction:fit': 'F', 'view:chosen': 'F', 'view:window': 'W', 'view:face': 'N', 'view:behind': 'Shift+N', 'view:before': 'Alt+Z', 'view:after': 'Alt+Shift+Z',
  'action:planes': 'P', 'action:section': 'Shift+X', 'view:hide': 'Y', 'view:showall': 'Shift+Y', 'view:isolate': 'Shift+I', 'view:clear': 'Space',
};

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** What was pressed, as it stands in KEYS: 'Shift+S', 'Alt+Z', 'Space'. A letter is the one on the keyboard of the person; with Alt a Mac types a sign, then its place counts. */
export function pressed(e) {
  const key = /^Digit\d$/.test(e.code) ? e.code[5] : e.key === ' ' ? 'Space' : /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : e.altKey && /^Key[A-Z]$/.test(e.code) ? e.code[3] : e.key;
  // a sign that needs Shift says so itself
  const shift = e.shiftKey && !(key.length === 1 && !/[A-Z0-9]/.test(key));
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');
}

export function createKeys(app) {
  const { root, state, viewport } = app;
  const byKey = new Map();
  for (const [id, key] of Object.entries(KEYS)) byKey.set(key, [...(byKey.get(key) || []), id]);

  root.addEventListener('click', e => {
    if (e.detail > 0) e.target.closest('.ms-tools button:not([data-menu-toggle]), .ms-viewtools button:not([data-menu-toggle])')?.blur();
  });

  // the frame around the view is for people who come to it with Tab: a click gives it the focus by script, and then the browser would draw the frame too
  document.addEventListener('keydown', e => { if (e.key === 'Tab') root.classList.add('is-tabbing'); }, true);
  document.addEventListener('pointerdown', () => root.classList.remove('is-tabbing'), true);

  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable, ctrl = e.ctrlKey || e.metaKey, combination = pressed(e);
    // the search is reached from everywhere, also out of a field
    if (app.palette.opens(e)) { e.preventDefault(); app.palette.open(); return; }
    if (typing) return;
    if (combination === 'Ctrl+Z') { e.preventDefault(); app.undo(); return; }
    if (combination === 'Ctrl+Y' || combination === 'Ctrl+Shift+Z') { e.preventDefault(); app.redo(); return; }
    if (e.key === 'Escape') { escape(); return; }
    // the button, link or row that has the focus
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button, a[href], summary, [data-feature], [data-part], [role="menuitem"]')) return;
    if (combination === '?') { e.preventDefault(); window.MatUi?.dialog?.open('ms-keys'); return; }

    // the view: arrows turn by 15° (with Shift by 90°), Alt+← → rolls
    if (ARROWS[e.key] && !ctrl && state.kind !== 'drawing') {
      e.preventDefault();
      const [x, y] = ARROWS[e.key];
      if (e.altKey) { if (x) viewport.roll(-x * 15); return; }
      const step = e.shiftKey ? 90 : 15;
      viewport.turn(x * step, y * step);
      return;
    }

    if (state.mode === 'sketch' && sketchKey(e, combination, ctrl)) return;
    if (state.mode === 'dialog' && e.key === 'Enter') { app.dialog.accept(); return; }
    // what is chosen first, then everything
    if (combination === 'F' && state.kind !== 'drawing') { app.viewing.fit(); return; }
    if (combination === 'Z' || combination === 'Shift+Z') { if (state.kind !== 'drawing') app.viewing.zoom(e.shiftKey ? 0.8 : 1.25); return; }
    const ids = byKey.get(combination);
    if (!ids) return;
    // a key that means something here never means something else to the browser
    e.preventDefault();
    // out of a sketch right into the feature that is made of it
    if (state.mode === 'sketch' && ['feature:extrude', 'feature:revolve'].includes(ids[0])) { app.dialog.create(ids[0].split(':')[1]); return; }
    ids.some(id => app.commands.run(id));
  });

  function escape() {
    if (state.mode === 'sketch') app.sketch.sketcher.escape();
    else if (state.mode === 'dialog') app.dialog.cancel();
    else app.leave();
  }

  /** The keys of an open sketch that are none of its tools; true when the key was one of them. */
  function sketchKey(e, combination, ctrl) {
    const { sketcher } = app.sketch;
    // a value field of a dimension is open (the focus may still be on the view): keys go to it, Enter applies it
    if (sketcher.editor) {
      if (e.key === 'Enter') { e.preventDefault(); sketcher.applyEditor(); } else if (!ctrl && !e.altKey && e.key.length === 1) sketcher.focusEditor();
      return true;
    }
    if (combination === 'Ctrl+A') { e.preventDefault(); sketcher.selectAll(); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') sketcher.deleteSelected();
    else if (combination === 'Q') sketcher.toggleConstruction();
    else if (e.key === 'Enter') app.sketch.finish();
    else return ctrl;
    return true;
  }

  // ---- the list of the keys (the dialog "?"), with a field that searches it ------------------------------------------------

  const dialog = document.getElementById('ms-keys'), field = el('input', { class: 'mat-input mat-input--sm', type: 'search', autocomplete: 'off', placeholder: t('Keys.Search'), 'aria-label': t('Keys.Search') }), none = el('p', { class: 'ms-find__none', hidden: true }, t('Keys.None'));
  dialog?.querySelector('.ms-keys')?.prepend(el('label', { class: 'ms-keys__search' }, icon('search'), field), none);

  function filter() {
    const words = field.value.toLowerCase().split(/\s+/).filter(Boolean), body = field.closest('.ms-keys');
    let found = 0;
    for (const list of body.querySelectorAll('dl')) {
      const head = list.previousElementSibling, whole = words.length > 0 && words.every(w => head.textContent.toLowerCase().includes(w));
      let some = 0;
      for (const key of list.querySelectorAll('dt')) {
        const text = key.nextElementSibling, line = (key.textContent + ' ' + text.textContent).toLowerCase(), on = whole || words.every(w => line.includes(w));
        key.hidden = text.hidden = !on;
        if (on) some++;
      }
      list.hidden = head.hidden = !some;
      found += some;
    }
    none.hidden = !!found;
  }
  field.addEventListener('input', filter);
  // a search field takes the first Escape for itself
  field.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); window.MatUi.dialog.close(dialog); } });
  // the next time it starts with the whole list
  dialog?.addEventListener('close', () => { field.value = ''; filter(); });
}
