/* MatShape – the tools at the pointer (the key S as in OnShape; with a finger the button at the end of the toolbar): the ones that fit what is chosen or open, one click away, and below them
   the ones used last. The commands are those of commands.js; here stands only which of them fit where. */

import { offered } from './sketch-constraints.js';
import { dimensionFor } from './sketch-measure.js';
import { keyCaps } from './tips.js';
import { el, icon, t } from './util.js';

const f = (...names) => names.map(n => 'feature:' + n), s = (...names) => names.map(n => 'sketchTool:' + n), v = (...names) => names.map(n => 'view:' + n), m = (...names) => names.map(n => 'asmMate:' + n), a = (...names) => names.map(n => 'asmAction:' + n), d = (...names) => names.map(n => 'drawTool:' + n);

/** Which tools fit: by what is chosen, the most likely first. */
const FIT = {
  none: [...f('sketch', 'extrude', 'revolve', 'hole', 'fillet', 'chamfer', 'plane'), 'action:measure', 'action:section'],
  flat: [...f('sketch', 'extrude'), 'make:cut', ...f('shell', 'fillet', 'moveface', 'thicken', 'replaceface', 'draft'), ...v('face'), 'action:section', 'action:measure'],
  round: [...f('thread', 'fillet', 'chamfer', 'moveface', 'deleteface', 'draft', 'plane', 'axis', 'helix'), 'action:measure', ...v('chosen')],
  faces: [...f('fillet', 'chamfer', 'shell', 'draft', 'moveface', 'deleteface'), 'action:measure', ...v('chosen', 'isolate')],
  edge: [...f('fillet', 'chamfer', 'sweep', 'plane', 'axis', 'point'), 'action:measure', ...v('chosen', 'hide', 'isolate')],
  vertex: [...f('plane', 'point', 'axis'), 'action:measure', ...v('chosen')],
  plane: [...f('sketch', 'plane', 'mirror', 'split', 'fmirror'), 'action:section', ...v('face')],
  profile: [...f('extrude'), 'make:cut', ...f('revolve'), 'make:turn', ...f('sweep', 'loft', 'hole', 'rib'), 'action:measure'],
  // what the features Axis, Helix and Curve made: something to turn about, a path
  axis: [...f('revolve'), 'make:turn', ...f('cpattern', 'lpattern', 'transform', 'plane', 'point', 'helix'), 'action:measure', ...v('chosen')],
  space: [...f('sweep', 'curvepattern', 'plane', 'point'), 'action:measure', ...v('chosen')],
  part: [...f('transform', 'boolean'), 'make:subtract', ...f('mirror', 'lpattern', 'cpattern', 'curvepattern', 'split', 'deletepart'), ...v('chosen', 'hide', 'isolate')],
  dialog: ['action:fit', ...v('window', 'before'), 'action:section', 'action:planes', 'display:ghost', 'display:shaded'],
  sketch: [...s('line', 'rect', 'crect', 'circle', 'arc', 'spline', 'dimension', 'trim', 'offset', 'use'), 'sketchAction:construction'],
  curves: [...s('dimension'), 'sketchAction:construction', ...s('trim', 'offset', 'mirror', 'move', 'lpattern', 'cpattern'), 'sketchAction:delete'],
  assembly: [...a('insert'), ...m('fastened', 'revolute', 'slider', 'cylindrical', 'planar', 'ball'), ...a('relation', 'interference', 'bom')],
  instance: [...m('fastened', 'revolute', 'slider', 'cylindrical'), ...a('group', 'linear', 'circular'), ...v('chosen', 'hide', 'isolate')],
  drawing: [...d('dim', 'chain', 'dia', 'rad', 'angle', 'hole', 'centre', 'text', 'section', 'detail', 'balloon')],
};
const LAST = 6;

/** What the situation is called in the table above; hits: what is chosen in a Part Studio (selection.js). */
export function situation({ kind, mode, hits = [], picked = 0 }) {
  if (kind === 'drawing') return 'drawing';
  if (mode === 'sketch') return picked ? 'curves' : 'sketch';
  if (kind === 'assembly') return picked ? 'instance' : 'assembly';
  if (mode === 'dialog') return 'dialog';
  if (!hits.length) return 'none';
  const all = new Set(hits.map(h => h.kind));
  if (all.has('part')) return 'part';
  if (hits.some(h => ['region', 'curve', 'point'].includes(h.kind) && !h.ref?.kind)) return 'profile';
  if (all.has('face')) return hits.length > 1 ? 'faces' : hits[0].flat ? 'flat' : 'round';
  return all.has('edge') ? 'edge' : all.has('curve') ? (hits.some(h => h.t === 'axis') ? 'axis' : 'space') : all.has('plane') ? 'plane' : 'vertex';
}

export function createQuickbar(app) {
  const { state, viewport, $ } = app, view = $('.ms-view');
  const said = el('span'), caption = el('div', { class: 'ms-quick__say' }, said), tools = el('div', { class: 'ms-quick__row' }), last = el('div', { class: 'ms-quick__row ms-quick__row--last' });
  const bar = el('div', { class: 'ms-quick', role: 'toolbar', 'aria-label': t('Command.quick'), hidden: true }, tools, last, caption);
  view.append(bar);
  let at = null;                         // where the mouse is over the view
  viewport.canvas.addEventListener('pointermove', e => { at = e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY }; }, { passive: true });
  viewport.canvas.addEventListener('pointerleave', () => { at = null; });
  $('[data-sheet]')?.addEventListener('pointermove', e => { at = e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY }; }, { passive: true });

  /** What is chosen in the open sketch: its constraints come first. */
  function forSketch() {
    const sk = app.sketch.sketcher, items = sk.items();
    if (!items.length) return FIT.sketch;
    const fits = offered(items, sk.entities).map(k => 'sketchConstraint:' + k);
    return [...(items.length < 3 && dimensionFor(items) ? s('dimension') : []), ...fits, ...FIT.curves.filter(id => id !== 'sketchTool:dimension')];
  }

  function open() {
    if (!state.studio || document.querySelector('dialog[open]')) return;
    const list = new Map(app.commands.list().map(c => [c.id, c])), of = situation({ kind: state.kind, mode: state.mode, hits: app.selected.hits(), picked: state.mode === 'sketch' ? app.sketch.sketcher.items().length : app.assembly.selection.size });
    const ids = (state.mode === 'sketch' ? forSketch() : FIT[of]).filter(id => list.has(id)).slice(0, 12), kinds = state.mode === 'sketch' ? /^sketch/ : state.kind === 'drawing' ? /^draw/ : state.kind === 'assembly' ? /^asm/ : /^(feature|make|action|view):/;
    const lately = app.commands.recent.filter(id => kinds.test(id) && list.has(id) && !ids.includes(id)).slice(0, LAST);
    if (!ids.length) return;
    tools.replaceChildren(...ids.map(id => button(list.get(id))));
    last.replaceChildren(...lately.map(id => button(list.get(id))));
    last.hidden = !lately.length;
    say(tools.firstChild);
    bar.hidden = false;
    place();
    tools.firstChild.focus({ preventScroll: true });
  }

  function button(c) {
    const b = el('button', { type: 'button', class: 'ms-quick__tool', 'aria-label': c.name, 'aria-pressed': c.on ? 'true' : null, tabindex: '-1' }, icon(c.icon), el('span', null, c.name));
    b.tool = c;
    b.addEventListener('click', () => { close(); app.commands.run(c); });
    b.addEventListener('pointerenter', () => say(b));
    b.addEventListener('focus', () => say(b));
    return b;
  }

  /** The line below the tools: the name and the key of the one that is meant. */
  function say(b) { if (b) { said.textContent = b.tool.name; caption.replaceChildren(said, keyCaps(b.tool.key) || ''); } }

  /** Beside the pointer; without one in the middle, for a finger at the lower edge, where it hides nothing. Never outside the view. */
  function place() {
    const box = view.getBoundingClientRect(), w = bar.offsetWidth, h = bar.offsetHeight, finger = window.matchMedia('(pointer: coarse)').matches;
    const x = at ? at.x - box.left - 24 : (box.width - w) / 2, y = at ? at.y - box.top + 12 : finger ? box.height - h - 12 : (box.height - h) / 2;
    const below = at && y + h > box.height - 8 ? at.y - box.top - h - 12 : y;
    bar.style.left = Math.max(8, Math.min(box.width - w - 8, x)) + 'px';
    bar.style.top = Math.max(8, Math.min(box.height - h - 8, below)) + 'px';
  }

  function close(back = true) {
    if (bar.hidden) return;
    const mine = bar.contains(document.activeElement);
    bar.hidden = true;
    if (back && mine) viewport.canvas.focus({ preventScroll: true });
  }

  bar.addEventListener('keydown', e => {
    const all = [...bar.querySelectorAll('button')], i = all.indexOf(document.activeElement), row = document.activeElement.parentElement, n = tools.children.length;
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1, ArrowDown: row === tools ? Math.min(all.length - 1, n + Math.min(i, last.children.length - 1)) : i, ArrowUp: row === last ? Math.min(n - 1, i - n) : i }[e.key];
    if (to !== undefined) all[(to + all.length) % all.length].focus();
    else if (e.key === 'Escape' || e.key.toLowerCase() === 's') close();
    else if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Tab') return;
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Tab') e.preventDefault();
    e.stopPropagation();
  });
  // everything else ends it: another place, another key, a zoom
  document.addEventListener('pointerdown', e => { if (!bar.contains(e.target)) close(false); }, true);
  document.addEventListener('keydown', e => { if (!bar.hidden && !bar.contains(e.target)) close(false); }, true);
  viewport.canvas.addEventListener('wheel', () => close(), { passive: true });
  window.addEventListener('resize', () => close(false));

  return { open, close, get isOpen() { return !bar.hidden; } };
}
