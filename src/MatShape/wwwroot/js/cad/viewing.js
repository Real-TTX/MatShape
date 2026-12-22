/* MatShape – what one looks at, the same way in a Part Studio, an assembly and a sketch: zooming to what is chosen, looking straight at it, hiding and showing, and the views one came from
   (Alt+Z goes back to them). Every tab keeps the view it was left with; one that is opened for the first time starts with its home view (views.js) or shows everything. */

import { entityPolyline, toWorld, v3 } from './geom.js';
import { viewRef } from './hits.js';
import { el, icon, t, toast } from './util.js';

/** Are two views (view-camera.js, save) the same for the eye? */
export function sameView(a, b) {
  if (!a || !b || !!a.perspective !== !!b.perspective) return false;
  const turn = Math.abs(a.q.reduce((s, x, i) => s + x * b.q[i], 0));
  return turn > 1 - 1e-7 && Math.abs(a.height / b.height - 1) < 2e-3 && v3.dist(a.target, b.target) < 2e-3 * Math.max(a.height, b.height);
}

/** The views one came from, like the pages of a browser: put() after every move, back() and forward() give the view to go to. */
export class Trail {
  constructor(most = 50) { Object.assign(this, { most, list: [], at: -1 }); }
  get now() { return this.list[this.at] || null; }
  put(view) {
    if (sameView(view, this.now)) return;
    this.list.splice(this.at + 1, Infinity, view);
    if (this.list.length > this.most) this.list.shift();
    this.at = this.list.length - 1;
  }
  back() { return this.at > 0 ? this.list[--this.at] : null; }
  forward() { return this.at < this.list.length - 1 ? this.list[++this.at] : null; }
}

const REST = 350;                       // ms without a move: that is a view one looked at

export function createViewing(app) {
  const { state, viewport } = app;
  const assembly = () => state.kind === 'assembly';
  let under = null;                     // where the pointer is over the view
  viewport.on('hover', e => { under = e; });
  viewport.on('leave', () => { under = null; });

  // ---- what is chosen ------------------------------------------------------------------------------------------------------

  /** The points what is chosen reaches to: in the open form what its active field holds, in a sketch its curves. */
  function chosen() {
    const { result } = state;
    if (!result) return [];
    if (state.mode === 'sketch') { const sk = app.sketch.sketcher; return sk.parts().flatMap(e => entityPolyline(e).map(p => toWorld(sk.frame, p[0], p[1]))); }
    if (assembly()) return viewport.pointsOf([...app.assembly.selection].flatMap(id => app.assembly.layout?.units.get(id)?.leaves || []));
    if (state.mode === 'dialog') return viewport.pointsOf((state.picker?.field?.marks() || []).map(r => viewRef(r, state.dialog.input)).filter(r => r && !r.plane));
    return app.selected.hits().flatMap(h => {
      if (h.kind === 'region') { const s = result.sketches.find(x => x.fid === h.sketch); return s?.loops[h.loop]?.points.map(p => toWorld(s.frame, ...p)) || []; }
      if (h.kind === 'plane') { const f = planeOf(h), r = viewport.planeSize / 2; return f ? [[-r, -r], [r, -r], [r, r], [-r, r]].map(([u, v]) => toWorld(f, u, v)) : []; }
      const ref = h.kind === 'curve' ? { sketch: h.sketch, curve: h.entity } : viewRef(h.ref, result);
      return ref ? viewport.pointsOf([ref]) : [];
    });
  }

  const planeOf = h => (h.ref.id ? state.result.planes.find(p => p.fid === h.ref.id)?.frame : app.standard(h.ref.name));

  function fitChosen() {
    const points = chosen();
    if (!points.length) { viewport.fit(); return; }
    const to = viewport.view.around(points, 1.6);
    // a corner or a hole of two millimetres: near enough to see what stands around it
    viewport.view.go({ ...to, height: Math.max(to.height, viewport.sceneSize * 0.04) });
  }

  /** F: what is chosen; nothing chosen, or already there: everything. */
  function fit() {
    const points = chosen();
    if (!points.length) { viewport.fit(); return; }
    const before = viewport.saveView();
    fitChosen();
    if (sameView(before, now())) viewport.fit();
  }

  const zoom = factor => { const { height } = viewport.view.goal; viewport.view.go({ height: height * factor }, true, 160); };

  /** The plane to look straight at: of the open sketch, of what is chosen, of the flat face under the pointer. */
  function straight() {
    if (state.mode === 'sketch') return app.sketch.sketcher.frame;
    const f = assembly() ? null : app.selected.frame();
    if (f || !under) return f;
    const pick = viewport.pick(under.ndc), n = pick && viewport.faceNormal(pick.partId, pick.faceId);
    return n ? { o: pick.point, n } : pick ? null : viewport.pickPlane(under.ndc)?.frame || null;
  }

  /** N looks straight at it, Shift+N from its back. */
  function straightAt(behind = false) {
    const f = straight();
    if (!f) { toast(t('Command.view.face.None'), 'info'); return; }
    if (state.mode === 'sketch') viewport.setView(null, true, behind ? v3.scale(f.n, -1) : f.n, f.y);
    else viewport.lookAt({ o: f.o, n: behind ? v3.scale(f.n, -1) : f.n });
  }

  // ---- hiding and showing --------------------------------------------------------------------------------------------------

  /** The chosen parts (of a chosen face or edge the part), in an assembly the chosen instances. */
  const parts = () => (assembly() ? [...app.assembly.selection] : [...new Set(app.selected.hits().map(h => h.part).filter(Boolean))]);
  const all = () => (assembly() ? [...app.assembly.layout?.units.keys() || []] : (state.result?.parts || []).map(p => p.id));
  const hidden = () => (assembly() ? app.assembly.hidden : state.hidden);

  /** Hides exactly these. */
  function setHidden(ids) {
    const there = new Set(all()), next = new Set([...ids].filter(id => there.has(id)));
    if (assembly()) { ended(false); hideInstances(next); return; }
    app.parts.setHidden(next);
  }

  function hideInstances(ids) {
    app.assembly.hidden = new Set(ids);
    app.assembly.show();
    app.assembly.panel.render();
    if (state.section) app.section.update();
  }

  /** An assembly while some of its parts are looked at alone: what was hidden before. A Part Studio does that itself (parts.js), with the same line over the view. */
  let before = null;
  const pill = el('div', { class: 'ms-alone', role: 'status', hidden: true }), said = el('span', { class: 'ms-alone__text' }), back = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm' }, t('Part.Alone.End'));
  pill.append(icon('isolate'), said, back);
  back.addEventListener('click', () => ended(true));
  app.root.querySelector('.ms-view').append(pill);

  /** No longer alone; what was hidden before is hidden again when it is wanted back. */
  function ended(restore) {
    const was = before;
    before = null;
    pill.hidden = true;
    if (was && restore) hideInstances(was);
  }

  function hide() {
    if (!parts().length) return;
    if (!assembly()) { app.parts.hideSelected(); return; }
    const next = [...app.assembly.hidden, ...parts()];
    app.assembly.select([]);
    hideInstances(next);
  }

  /** Only what is chosen is shown; with nothing chosen everything is as before again. */
  function isolate() {
    const ids = parts();
    if (!assembly()) { if (ids.length) app.parts.isolate(ids); else app.parts.endAlone(); return; }
    if (!ids.length) { ended(true); return; }
    before ||= app.assembly.hidden;
    const unit = app.assembly.layout.units.get(ids[0]);
    said.textContent = ids.length === 1 ? t('Part.Alone', unit.inst.name || unit.name) : t('Part.Alone.Count', ids.length);
    pill.hidden = false;
    hideInstances(all().filter(id => !ids.includes(id)));
  }

  /** Is only a part of it looked at? Then "isolate" with nothing chosen brings the rest back. */
  const alone = () => (assembly() ? !!before : app.parts.isAlone());

  function showAll() { if (assembly()) setHidden([]); else app.parts.showAll(); }

  function clear() {
    if (state.mode === 'sketch') { const sk = app.sketch.sketcher; sk.selection.clear(); sk.renderPanel(); sk.draw(); } else if (assembly()) app.assembly.select([]); else app.selected.clear();
  }

  // ---- the views one came from ---------------------------------------------------------------------------------------------

  const trails = new Map();             // tab -> Trail
  let tab = null, timer = 0;
  let still = null;                     // the view of the last picture that was not on its way to another
  const trail = () => { if (!trails.has(tab)) trails.set(tab, new Trail()); return trails.get(tab); };
  /** The view of now, or the one it is on its way to. */
  const now = () => { const { q, target, height } = viewport.view.goal; return { q: q.toArray(), target: target.toArray(), height, perspective: viewport.perspective }; };
  const here = () => tab !== null && tab === state.studio?.id && state.kind !== 'drawing';
  const settle = () => { clearTimeout(timer); timer = 0; if (here() && !viewport.view.run) trail().put(viewport.saveView()); };
  viewport.on('render', () => {
    if (tab === null) return;
    clearTimeout(timer);
    timer = setTimeout(settle, REST);
    if (!here()) return;
    // sent off to another view (a key, the cube): the one it leaves counts, however short one looked at it
    if (!viewport.view.run) still = viewport.saveView();
    else if (still) { trail().put(still); still = null; }
  });

  function step(way) {
    // a turn that is still on its way counts as the view it leads to
    clearTimeout(timer);
    if (here()) trail().put(now());
    still = null;
    const view = trail()[way]();
    if (view) viewport.restoreView(view);
  }
  const history = { back: () => step('back'), forward: () => step('forward'), canBack: () => trail().at > 0 || (!!trail().now && !sameView(viewport.saveView(), trail().now)), canForward: () => trail().at < trail().list.length - 1 };

  // ---- opening a tab -------------------------------------------------------------------------------------------------------

  /** Where a tab starts: the view it was left with, or its home view. While nobody has touched the view, "show everything" goes there. */
  function start(animate) {
    if (state.mode !== 'idle') return false;
    const last = trail().now;
    if (last) { viewport.restoreView(last, animate); return true; }
    return app.views?.start(animate) || false;
  }
  viewport.on('parts', () => {
    const id = state.studio?.id ?? null;
    if (id === tab || state.kind === 'drawing') return;
    clearTimeout(timer);
    // the tab before is left with the view of now
    if (tab !== null) trail().put(now());
    tab = id;
    still = null;
    // looking at some parts alone ends with the tab (the instances of an assembly have ids of their own, so nothing has to be drawn anew)
    if (before) app.assembly.hidden = before;
    ended(false);
    viewport.opening = start;
    viewport.fit(false);
  });
  for (const name of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(name, () => { viewport.opening = null; }, { capture: true, passive: true });

  return { chosen, fit, fitChosen, zoom, straight, straightAt, parts, all, hidden, setHidden, anyHidden: () => hidden().size > 0, hide, isolate, alone, showAll, clear, history };
}
