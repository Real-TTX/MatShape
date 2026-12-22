/* MatShape – the panel at the right of the view: one column that shows one thing at a time (the properties of a part, the variables, the configurations, the named views …), opened by the
   buttons under the view tools. On a phone it lies over the lower half of the view. A module adds its own with
     app.side.add({ id, icon, title, kinds: ['studio'], render(body), closed() })
   render fills the body anew every time the model, the selection or the names changed (update()). A field that carries data-key keeps the focus, the cursor and what is typed but not taken
   over yet across that. closed (if there is one) is called when the panel is no longer to be seen: what it showed in the view goes. */

import { el, icon, readLocal, t, writeLocal } from './util.js';

export function createSidePanel(app) {
  const { root, $, state } = app;
  const panels = new Map();
  let open = null, waiting = false, shown = null;       // shown: the panel that is to be seen, open: the one that would be if the tab has it

  const title = el('h2', { class: 'ms-panel__title', id: 'ms-panel-title' }), mark = el('span', { class: 'ms-dialog__icon' }), body = el('div', { class: 'ms-panel__body' });
  const shut = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', 'aria-label': t('Panel.Close'), 'data-tip': t('Panel.Close'), 'data-tip-align': 'end' }, icon('x'));
  const box = el('section', { class: 'ms-panel', 'aria-labelledby': 'ms-panel-title', hidden: true }, el('header', { class: 'ms-panel__head' }, mark, title, shut), body);
  $('.ms-work').append(box);
  shut.addEventListener('click', () => show(null));
  box.addEventListener('keydown', e => {
    // the keys of the editor are not meant while somebody types here; Escape gives the view back
    if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); show(null); app.viewport.canvas.focus?.({ preventScroll: true }); }
  });

  const tools = $('.ms-viewtools'), line = el('div', { class: 'ms-viewtools__sep', 'aria-hidden': 'true', hidden: true });
  tools.append(line);

  function add(panel) {
    const button = el('button', { type: 'button', class: 'ms-vbtn', 'aria-pressed': 'false', 'aria-label': panel.title, 'data-tip': panel.title, 'data-tip-align': 'end', 'data-panel': panel.id }, icon(panel.icon));
    button.addEventListener('click', () => show(open === panel.id ? null : panel.id));
    panels.set(panel.id, { kinds: ['studio'], ...panel, button });
    tools.append(button);
    fit();
  }

  const fits = p => !!p && p.kinds.includes(state.kind || 'studio');

  /** The buttons of the panels the open tab has; one it does not have is closed (it comes back with the tab). */
  function fit() {
    let any = false;
    for (const p of panels.values()) { p.button.hidden = !fits(p); any ||= !p.button.hidden; }
    line.hidden = !any;
    draw();
  }

  /** Opens a panel (null: closes the one that is open). */
  function show(id) {
    open = panels.has(id) ? id : null;
    // one column at the right: the assistant or a panel
    if (open) app.helpers.closeAssistant?.();
    if (!window.matchMedia('(max-width: 720px)').matches) writeLocal('panel', open);
    else if (open) app.view.toggleSide(false);
    draw();
  }

  function draw() {
    const p = panels.get(open), on = fits(p) && !!state.studio, before = !box.hidden;
    for (const x of panels.values()) x.button.setAttribute('aria-pressed', String(on && x === p));
    box.hidden = !on;
    root.classList.toggle('is-panel', on);
    if (before !== on) app.viewport.resize();
    if (shown !== (on ? p : null)) { shown?.closed?.(); shown = on ? p : null; }
    if (!on) { body.replaceChildren(); return; }
    if (box.dataset.panel !== p.id) { box.dataset.panel = p.id; title.textContent = p.title; mark.replaceChildren(icon(p.icon)); body.replaceChildren(); body.scrollTop = 0; }
    const at = document.activeElement, field = body.contains(at) ? at.closest('[data-key]') : null;
    const kept = field && { key: field.dataset.key, typed: 'defaultValue' in field && field.value !== field.defaultValue ? field.value : null, from: caret(field, 'selectionStart'), to: caret(field, 'selectionEnd') }, scroll = body.scrollTop;
    p.render(body);
    body.scrollTop = scroll;
    const again = kept && body.querySelector(`[data-key="${CSS.escape(kept.key)}"]`);
    if (!again || again === document.activeElement) return;
    if (kept.typed !== null) again.value = kept.typed;
    again.focus({ preventScroll: true });
    if (kept.from !== null) try { again.setSelectionRange(kept.from, kept.to); } catch { /* a field without a cursor */ }
  }

  const caret = (field, name) => { try { return field[name] ?? null; } catch { return null; } };

  /** Something the open panel shows may have changed: it is filled again with the next frame (several changes in a row: once). */
  function update() {
    if (box.hidden || waiting) return;
    waiting = true;
    requestAnimationFrame(() => { waiting = false; if (!box.hidden) draw(); });
  }

  /** The panel that was open the last time on this device (not on a phone: there it would lie over the view). */
  function restore() { if (!window.matchMedia('(max-width: 720px)').matches) open = readLocal('panel') || null; draw(); }

  return { add, show, fit, update, restore, get open() { return open && fits(panels.get(open)) ? open : null; } };
}
