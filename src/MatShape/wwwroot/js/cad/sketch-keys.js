/* MatShape – the keys of an open sketch. They come before the keys of the editor (keys.js), which leaves alone what was taken here: a letter chooses a tool, a digit goes into the size beside the
   pointer, Enter sets the point or ends the curve. */

import { CONSTRAINT_KEYS, TOOLS } from './sketch-toolbar.js';

const KEYS = new Map([...Object.entries(TOOLS).filter(([, x]) => x.key).map(([id, x]) => [x.key, sk => sk.setTool(id)]), ...Object.entries(CONSTRAINT_KEYS).map(([id, key]) => [key, sk => sk.constrain(id)])]);

export function sketchKeys(sk) {
  document.addEventListener('keydown', e => {
    if (!sk.active || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    // Esc closes an open menu and nothing else: the editor would clear the selection with the same key
    const menu = e.key === 'Escape' && document.querySelector('.ms-menu--sketch:not([hidden]), .ms-menu--tools:not([hidden])');
    if (menu) {
      document.querySelector(`[data-menu-toggle="${menu.id}"]`).click();
      sk.vp.canvas.focus({ preventScroll: true });
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.target.closest?.('.mat-menu')) return;
    if (e.ctrlKey || e.metaKey || e.altKey || sk.editor) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (sk.fields.open) {
      // the character itself goes into the field: it has the focus before the key does its work
      if (/^[\d.,\-#(]$/.test(e.key)) { sk.fields.focus(); e.stopPropagation(); return; }
      if (e.key === 'Tab') { sk.fields.focus(e.shiftKey ? -1 : 1); done(); return; }
    }
    if (e.target.closest?.('button, a[href], summary') && (e.key === 'Enter' || e.key === ' ')) return;
    if (e.key === 'Enter') { if (sk.tool.enter()) done(); return; }
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { sk.menu.open(null); done(); return; }
    const run = KEYS.get((e.shiftKey ? 'shift+' : '') + e.key.toLowerCase());
    if (run) { run(sk); done(); }
  }, true);
}
