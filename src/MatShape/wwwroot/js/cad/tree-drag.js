/* MatShape – dragging things of a list with the mouse, a pen or a finger (the features, the rollback bar, the tabs at the foot). With pointer events, because the drag and drop of the
   browser does not know fingers. A mouse begins after a few pixels; a finger scrolls the list as always and begins to drag after it has rested a moment. A finger that rested and is lifted
   without having moved is what the right button is with a mouse. Escape, a second finger or a lost pointer end it without a result; near the ends of the scroller the list goes on. */

import { el } from './util.js';

const SLOP = 5, REST = 380, EDGE = 36;

/**
 * list: the element that gets the events (its children may be drawn anew meanwhile). start(e) -> null (not here) or what to do:
 *   { begin(), move(x, y), drop(), end() }     begin: it is lifted; drop: let go at the last place; end: always, whether it was dropped or not.
 * options: axis 'x' | 'y' (of the list), scroller() the element that scrolls, rest(e) for a finger that only rested.
 */
export function draggable(list, start, { axis = 'y', scroller, rest }) {
  let run = null;                       // { id, x, y, touch, what, on, moved, timer }

  function begin() {
    const r = run;
    clearTimeout(r.timer);
    r.on = true;
    try { list.setPointerCapture(r.id); } catch { /* the pointer is gone already: its end comes next */ }
    r.what?.begin();
    if (r.what) requestAnimationFrame(scroll);
  }

  function finish(dropped) {
    const r = run;
    if (!r) return;
    run = null;
    clearTimeout(r.timer);
    for (const [name, fn] of Object.entries(windowEvents)) window.removeEventListener(name, fn, true);
    if (!r.on) return;
    // the click that follows is not meant for what is under the pointer now
    const stop = e => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => {
      window.removeEventListener('click', stop, true);
      if (dropped && !r.moved && r.touch) rest?.(r.first);
    }, 60);
    if (dropped && r.moved) r.what?.drop();
    r.what?.end();
  }

  /** Near an end of the scroller it scrolls, the faster the nearer; the place under the pointer changes with it. */
  function scroll() {
    const r = run, box = scroller?.();
    if (!r?.on || !r.what) return;
    if (box && r.moved) {
      const b = box.getBoundingClientRect(), [at, lo, hi] = axis === 'y' ? [r.at[1], b.top, b.bottom] : [r.at[0], b.left, b.right];
      const by = at < lo + EDGE ? -(lo + EDGE - at) : at > hi - EDGE ? at - (hi - EDGE) : 0, key = axis === 'y' ? 'scrollTop' : 'scrollLeft', before = box[key];
      if (by) box[key] += Math.max(-14, Math.min(14, by / 3));
      if (box[key] !== before) r.what.move(...r.at);
    }
    requestAnimationFrame(scroll);
  }

  const windowEvents = {
    pointermove(e) {
      const r = run;
      if (!r || e.pointerId !== r.id) return;
      const far = Math.hypot(e.clientX - r.x, e.clientY - r.y) > SLOP;
      if (!r.on) {
        if (!far) return;
        // a finger that moves at once scrolls
        if (r.touch) { finish(false); return; }
        begin();
      }
      if (far) r.moved = true;
      if (!r.moved) return;
      e.preventDefault();
      r.at = [e.clientX, e.clientY];
      r.what?.move(e.clientX, e.clientY);
    },
    pointerup(e) { if (e.pointerId === run?.id) finish(true); },
    pointercancel(e) { if (e.pointerId === run?.id) finish(false); },
    pointerdown(e) { if (run && e.pointerId !== run.id) finish(false); },
    keydown(e) { if (e.key === 'Escape' && run?.on) { e.preventDefault(); e.stopPropagation(); finish(false); } },
    // (a row that loses the focus says so here too)
    blur(e) { if (e.target === window) finish(false); },
  };

  list.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary || run) return;
    const touch = e.pointerType === 'touch', what = start(e);
    if (!what && !(touch && rest)) return;
    run = { id: e.pointerId, x: e.clientX, y: e.clientY, at: [e.clientX, e.clientY], touch, what, on: false, moved: false, first: e, timer: 0 };
    if (touch) run.timer = setTimeout(begin, REST);
    for (const [name, fn] of Object.entries(windowEvents)) window.addEventListener(name, fn, true);
  });
  // once it is lifted the finger moves the thing and not the list; the browser asks at the first move, so this has to listen from the start
  list.addEventListener('touchmove', e => { if (run?.on && e.cancelable) e.preventDefault(); }, { passive: false });
  // the browser has a menu of its own for a finger that rests
  list.addEventListener('contextmenu', e => { if (run?.touch || e.pointerType === 'touch') e.preventDefault(); });

  return { get active() { return !!run?.on; } };
}

/** The small label beside the pointer that says what is moved and what comes of it. */
export function dragLabel() {
  const box = el('div', { class: 'ms-draglabel', role: 'status' });
  document.body.append(box);
  return {
    show(x, y, text, tone = '') {
      box.textContent = text;
      box.className = 'ms-draglabel' + (tone ? ' is-' + tone : '');
      const w = box.offsetWidth, h = box.offsetHeight;
      box.style.left = Math.max(4, Math.min(x + 16, window.innerWidth - w - 4)) + 'px';
      box.style.top = Math.max(4, Math.min(y + 14, window.innerHeight - h - 4)) + 'px';
    },
    remove() { box.remove(); },
  };
}
