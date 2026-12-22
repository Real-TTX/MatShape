/* MatShape – notices over the 3D view that stay until something was done: signed out, a tab that is gone, a sketch that was open when the page was closed. Toasts go by themselves; these
   are for things somebody has to decide. One is shown at a time, the most important first. */

import { el, icon } from './util.js';

/**
 * A place for notices in `host`. set(key, notice | null): { id, rank (the highest is shown), tone: 'info' | 'warning' | 'danger', icon, text, actions: [{ text, primary, run }] }.
 */
export function createNotices(host) {
  const all = new Map();
  const box = el('div', { class: 'ms-notice', role: 'status', hidden: true });
  host.append(box);
  let shown = null;

  function render() {
    const next = [...all.values()].sort((a, b) => b.rank - a.rank)[0] || null;
    if (next === shown) return;
    shown = next;
    box.hidden = !next;
    if (!next) { box.replaceChildren(); return; }
    // while an action runs its button cannot be pressed twice
    const button = a => {
      const b = el('button', { type: 'button', class: 'mat-btn mat-btn--sm ' + (a.primary ? 'mat-btn--primary' : 'mat-btn--secondary') }, a.text);
      b.addEventListener('click', async () => { b.disabled = true; try { await a.run(); } finally { b.disabled = false; } });
      return b;
    };
    box.replaceChildren(el('div', { class: `mat-alert mat-alert--${next.tone}` }, icon(next.icon),
      el('div', { class: 'mat-alert__body' }, el('span', null, next.text), next.actions.length ? el('div', { class: 'mat-alert__actions' }, next.actions.map(button)) : null)));
  }

  return {
    set(key, notice) {
      const old = all.get(key);
      // the same notice again: leave the buttons alone (somebody may be about to press one)
      if (notice && old && old.text === notice.text && old.id === notice.id) return;
      if (notice) all.set(key, notice); else all.delete(key);
      render();
    },
  };
}
