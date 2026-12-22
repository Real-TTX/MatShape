/* MatShape – the tools that pick what is there: selecting and dragging (Onshape: a click adds, an empty click clears, a box to the right takes what is inside, to the left what it touches), and
   setting a constraint by picking the things it is for. */

import { SketchDrag, dragRefs, pointKeys, pointOfRef } from './sketchsolve.js';
import { constraintsFor } from './sketch-constraints.js';
import { entityOf } from './sketch-measure.js';
import { entityPolyline } from './geom.js';
import { settleTexts } from './sketch-text.js';
import { Tool } from './sketch-tool.js';
import { keyOf } from './sketch-snap.js';
import { el } from './util.js';

export class SelectTool extends Tool {
  /** Pressing on a point or a curve drags it as far as the constraints allow; in empty space it draws a box. */
  down(e) {
    const { sk } = this, p = sk.local(e);
    if (!p) return;
    const hit = sk.hitAt(e), refs = hit ? this.grasp(hit) : [];
    sk.vp.navigationOnly = true;
    if (!refs.length) { this.box = { a: p, b: p, from: e, to: e }; return; }
    this.held = { start: p, refs, from: refs.map(ref => (ref.k ? pointOfRef(sk.entities, ref) : null)), before: sk.snapshot() };
  }

  /** What is pulled when something is pressed: with several selected things all of them. */
  grasp(hit) {
    const { sk } = this, own = e => (e.of ? [{ e: e.of, k: 'p' }] : e.use ? [] : dragRefs(e));
    if (sk.selection.size > 1 && sk.selection.has(sk.keyOfHit(hit))) {
      const refs = sk.chosen().map(id => entityOf(sk.entities, id)).filter(e => !e.use).flatMap(e => pointKeys(e).filter(k => e.t !== 'arc' || k === 'c').map(k => ({ e: e.id, k })));
      if (refs.length) return refs;
    }
    return hit.kind === 'curve' ? own(hit.entity) : entityOf(sk.entities, hit.ref.e) ? own(entityOf(sk.entities, hit.ref.e)).length ? [hit.ref] : [] : [];
  }

  drag(e) {
    const { sk, held } = this, p = sk.local(e);
    if (!p) return;
    if (this.box) { Object.assign(this.box, { b: p, to: e }); this.drawBox(); return; }
    if (!held) return;
    const d = [p[0] - held.start[0], p[1] - held.start[1]];
    // the equations are made once for the whole drag
    held.drag ||= new SketchDrag(sk.entities, sk.cons, sk.evaluate, held.refs);
    sk.entities = settleTexts(held.drag.to(held.from.map(q => (q ? [q[0] + d[0], q[1] + d[1]] : p))));
    sk.draw();
    sk.changed();
  }

  up(e) {
    const { sk, held, box } = this;
    this.held = null;
    this.cancel();
    if (box) { this.take(box.a, box.b, e.clientX < box.from.clientX); sk.renderPanel(); sk.draw(); }
    if (held?.drag) { sk.remember(held.before); sk.solve(); sk.renderPanel(); sk.draw(); sk.changed(); }
  }

  cancel() {
    const { sk, held } = this;
    this.held = this.box = null;
    this.drawBox();
    sk.vp.navigationOnly = false;
    // a drag that is broken off (a second finger) goes back to where it began
    if (held?.drag) { sk.entities = held.before.entities; sk.draw(); sk.changed(); }
  }

  click(e) {
    this.cancel();
    const { sk } = this, hit = sk.hitAt(e), key = hit && sk.keyOfHit(hit);
    if (!key) sk.selection.clear();
    else if (this.last?.key === key && performance.now() - this.last.at < 400 && sk.openText(hit)) { this.last = null; return; }
    else if (sk.selection.has(key)) sk.selection.delete(key);
    else sk.selection.add(key);
    this.last = { key, at: performance.now() };
    sk.renderPanel();
    sk.draw();
  }

  /** Adds what the box holds to the selection: wholly inside, or touched (crossing). */
  take(a, b, crossing) {
    const { sk } = this, [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    const inside = q => q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1;
    // a piece of a curve touches the box when it lies in it or crosses it (Liang-Barsky clipping)
    const touches = (a, b) => {
      let t0 = 0, t1 = 1;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
        if (p === 0) { if (q < 0) return false; continue; }
        const r = q / p;
        if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
      }
      return true;
    };
    const texts = new Map();
    for (const e of sk.entities) {
      if (e.t === 'point') { if (!e.text && inside(e.p)) sk.selection.add(`p:${e.id}.p`); continue; }
      const line = entityPolyline(e), hit = crossing ? line.some((p, i) => i > 0 && touches(line[i - 1], p)) : line.every(inside);
      // a text is one thing: any of its curves, or all of them
      if (e.of) texts.set(e.of, crossing ? texts.get(e.of) || hit : texts.get(e.of) !== false && hit); else if (hit) sk.selection.add('e:' + e.id);
    }
    for (const [id, hit] of texts) if (hit) sk.selection.add(`p:${id}.p`);
  }

  /** The box over the view: solid to the right, dashed to the left. */
  drawBox() {
    if (!this.box) { this.node?.remove(); this.node = null; return; }
    const { from, to } = this.box, host = this.sk.vp.canvas.parentElement, r = host.getBoundingClientRect();
    if (!this.node) host.append(this.node = el('div', { class: 'ms-selbox' }));
    this.node.classList.toggle('is-crossing', to.clientX < from.clientX);
    this.node.style.left = Math.min(from.clientX, to.clientX) - r.left + 'px';
    this.node.style.top = Math.min(from.clientY, to.clientY) - r.top + 'px';
    this.node.style.width = Math.abs(to.clientX - from.clientX) + 'px';
    this.node.style.height = Math.abs(to.clientY - from.clientY) + 'px';
  }

  stop() { this.cancel(); }
}

/** A constraint tool that was chosen without a fitting selection: it waits for the picks. */
export class ConstraintTool extends Tool {
  constructor(sk, name) { super(sk, name); this.type = name.slice('constraint:'.length); this.picks = []; }

  click(e) {
    const { sk } = this, hit = sk.hitAt(e);
    if (!hit) return;
    this.picks.push(hit);
    const most = this.type === 'symmetric' || (this.type === 'midpoint' && this.picks.every(p => p.kind === 'point')) ? 3 : 2;
    if (constraintsFor(this.type, this.picks, sk.entities)) { sk.constrainItems(this.type, this.picks); this.picks = []; }
    else if (this.picks.length >= most) { this.picks = []; sk.say('Sketch.ConstraintNoFit'); }
    sk.draw();
  }

  escape() { const had = this.picks.length > 0; this.picks = []; return had; }
  marks() { return this.picks.map(p => keyOf(p.ref)); }
}
