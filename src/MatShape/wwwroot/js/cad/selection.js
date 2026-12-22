/* MatShape – what is chosen in the model while no tool is open: faces, edges, corners, curves, points and regions of sketches, planes (items, as hits with names: hits.js) and whole parts
   (state.selection, also chosen in the list of the parts). A click adds or takes away, a click beside the model clears; the next tool starts with it. Like all references they are
   found again after every change of the model, and go with what they name. */

import { sameRef } from './fields.js';
import { regionAt, viewRef } from './hits.js';
import { toWorld } from './geom.js';
import { showRegions } from './view-regions.js';

/** A curve of a sketch; one that a feature made in space has a reference of its own. */
const drawn = h => h.kind === 'curve' && !h.ref;
const same = (a, b) => a.kind === b.kind && drawn(a) === drawn(b) && (drawn(a) ? a.sketch === b.sketch && a.entity === b.entity : a.kind === 'region' ? a.sketch === b.sketch && a.loop === b.loop : sameRef(a.ref, b.ref));

export function createSelection(app) {
  const { state, viewport } = app;
  let items = [];

  /** Everything chosen, as hits a field of a dialog takes (fields.js). */
  const hits = () => [...[...state.selection].map(part => ({ kind: 'part', part, ref: { part } })), ...items];

  /** Shows it, and says what it measures. */
  function draw() {
    const { result } = state;
    if (!result) return;
    viewport.setSelection(state.selection);
    viewport.setSelected(items.map(h => (h.kind === 'region' ? null : viewRef(drawn(h) ? { sketch: h.sketch, entity: h.entity } : h.ref, result))).filter(Boolean));
    showRegions(viewport, result.sketches.map(s => ({ frame: s.frame, loops: items.filter(h => h.kind === 'region' && h.sketch === s.fid).map(h => s.loops[h.loop]), chosen: [] })).filter(s => s.loops.length).map(s => ({ ...s, chosen: s.loops.map((_, i) => i) })));
    app.measure.show(hits());
    app.side.update();
  }

  /** A click on something; most: how many things may be chosen at once (measuring: two). */
  function toggle(hit, most = Infinity) {
    const i = items.findIndex(x => same(x, hit));
    if (i >= 0) items.splice(i, 1);
    else { if (items.length >= most) items = []; items.push(hit); }
    draw();
  }

  function set(list) { items = list; state.selection.clear(); draw(); app.parts.render(); }

  function clear() {
    if (!items.length && !state.selection.size) return;
    items = [];
    state.selection.clear();
    draw();
    app.parts.render();
  }

  /** The model was made again: what is no longer there is no longer chosen. */
  function refresh() {
    const { result } = state;
    items = items.filter(h => {
      if (drawn(h)) return result.sketches.some(s => s.fid === h.sketch && s.entities.some(e => e.id === h.entity));
      if (h.kind !== 'region') return !!viewRef(h.ref, result) || !!h.ref?.origin;
      const s = result.sketches.find(x => x.fid === h.sketch);
      h.loop = s ? regionAt(s, toWorld(s.frame, ...h.uv)) : -1;
      return h.loop >= 0;
    });
    draw();
  }

  /** The plane of the first chosen thing that has one (to look straight at it). */
  function frame() {
    for (const h of items) {
      const f = h.frame || (h.kind === 'plane' && (h.ref.id ? state.result.planes.find(p => p.fid === h.ref.id)?.frame : app.standard(h.ref.name))) || (h.sketch && state.result.sketches.find(s => s.fid === h.sketch)?.frame);
      if (f) return f;
    }
    return null;
  }

  return { frame, hits, toggle, set, clear, refresh, draw, get count() { return items.length + state.selection.size; } };
}
