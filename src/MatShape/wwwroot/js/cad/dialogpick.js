/* MatShape – the 3D view while a feature dialog is open: which field gets the clicks, what lights up under the pointer, what is marked as chosen. The fields say what they take
   (fields.js), the view says what is there (viewport.js), hits.js translates between the two. */

import { nameHit, regionAt, spaceHit, viewRef } from './hits.js';
import { toLocal } from './geom.js';
import { hoverRegion, showRegions } from './view-regions.js';
import { showPlaces } from './feature-view.js';

const ORIGIN_PX = 9;
const PLACE_PX = 11;

export class DialogPick {
  /**
   * host: { input: the result before the feature, params(): the parameters of the feature, sketches(): ids of the sketches that can be seen, planesShown(): are the planes drawn anyway,
   *         places(): where the pattern that is open puts its copies ([{ key, at, skipped }], result.places), say(text): the line that tells what to do, hidden: ids of parts that are not shown, free: takes what is shown (the selection), not the parts of input }
   */
  constructor(viewport, host) {
    Object.assign(this, { viewport, host });
    this.field = null;                // the one that takes the clicks
    this.home = null;                 // the one that takes them when no other does
    this.planes = false;              // does the active field take planes? They are drawn then
    if (!host.free) viewport.setPickParts(host.input.parts.filter(p => !host.hidden?.has(p.id)));
  }

  /** The form was built (again): first is the field that starts with the clicks. */
  begin(first) {
    this.home = first;
    this.field = null;
    this.use(first);
  }

  /** Gives the clicks to a field; null: back to the first one. */
  use(field) {
    const next = field || this.home;
    if (next !== this.field) { this.field?.activate(false); this.field = next; }
    next?.activate(true);
    this.host.say(next?.hint || '');
    this.planes = !!next?.wants({ kind: 'plane', ref: { kind: 'std', name: 'top' } });
    this.viewport.setPlanes(this.host.input.planes, this.planes || this.host.planesShown());
    this.hover(null);
    this.mark();
  }

  /** Marks what the active field holds; several: the fields of a form that are lists of their own stay quiet. */
  mark() {
    const { viewport, field } = this, { input } = this.host;
    viewport.setSelected(this.seen(field?.marks() || []));
    // the copies of a pattern: a click on one leaves it out or takes it in again, whatever field is active
    this.places = this.home?.beside ? this.host.places?.() || [] : [];
    showPlaces(viewport, this.places);
    showRegions(viewport, this.regionSketches().map(s => ({ frame: s.frame, loops: s.loops, chosen: field.chosen?.()?.sketch === s.fid ? field.chosen().loops : this.host.params().sketches?.includes(s.fid) ? s.loops.map((_, i) => i) : [] })));
  }

  /** References as the view marks them; a whole sketch: all its curves. */
  seen(refs) {
    const { input } = this.host;
    return refs.flatMap(r => (r?.sketch && !r.entity ? (input.sketches.find(s => s.fid === r.sketch)?.entities || []).filter(e => e.t !== 'point' && !e.cons).map(e => ({ sketch: r.sketch, curve: e.id })) : [viewRef(r, input)])).filter(Boolean);
  }

  /** The sketches whose regions can be clicked: the one of the feature and those that are shown. */
  regionSketches() {
    if (!this.field?.regions) return [];
    const p = this.host.params(), seen = new Set([p.sketch, ...(p.sketches || []), ...this.host.sketches()]);
    return this.host.input.sketches.filter(s => s.loops.length && seen.has(s.fid)).sort((a, b) => (b.fid === p.sketch) - (a.fid === p.sketch));
  }

  /** Lights something up that is named in the form (references as in the parameters, or { sketch, loop }); null: nothing. */
  point(refs) {
    const region = refs?.find(r => r.loop !== undefined), sketch = region && this.host.input.sketches.find(s => s.fid === region.sketch);
    hoverRegion(this.viewport, sketch?.frame, sketch?.loops[region?.loop]);
    this.viewport.setHover(this.seen((refs || []).filter(r => r.loop === undefined)));
  }

  /** What the active field would take at the place of the pointer: { hit, view: what lights up }. */
  at(e) {
    const { viewport, field } = this, { input } = this.host;
    if (!field) return null;
    const px = p => { const s = viewport.project(p.at); return Math.hypot(s.x - e.x, s.y - e.y); }, place = this.places?.length && this.places.reduce((b, p) => (px(p) < px(b) ? p : b));
    if (place && px(place) < PLACE_PX * (e.touch ? 1.6 : 1)) return { place };
    const raw = viewport.hitsAt(e.ndc, { touch: e.touch }).filter(h => h.visible), front = raw.find(h => h.kind === 'face');
    const named = [];
    if (field.wants({ kind: 'point', ref: { origin: true } })) {
      const o = viewport.project([0, 0, 0]);
      if (Math.hypot(o.x - e.x, o.y - e.y) < ORIGIN_PX * (e.touch ? 2 : 1)) named.push({ hit: { kind: 'point', ref: { origin: true } }, view: null });
    }
    // a region lies under the lines and corners and over the faces; one of another sketch only when nothing stands before it
    const regions = this.regionSketches().map(s => {
      const point = viewport.rayOnPlane(e.ndc, s.frame), loop = point ? regionAt(s, point) : -1;
      return loop < 0 || (s.fid !== this.host.params().sketch && front && depth(e.ray, point) > front.depth + 1e-4 * viewport.viewHeight) ? null : { hit: { kind: 'region', sketch: s.fid, loop, at: point, uv: toLocal(s.frame, point).slice(0, 2) }, region: [s.frame, s.loops[loop]] };
    }).filter(Boolean);
    const lines = raw.filter(h => h.kind !== 'face' && h.kind !== 'plane'), rest = raw.filter(h => h.kind === 'face' || h.kind === 'plane');
    const view = h => ({ hit: nameHit(h, input), view: h });
    return [...named, ...lines.map(view), ...regions, ...rest.map(view)].find(x => x.hit && field.wants(x.hit)) || null;
  }

  hover(e) {
    const found = e && this.at(e);
    hoverRegion(this.viewport, ...(found?.region || [null, null]));
    if (this.places?.length) showPlaces(this.viewport, this.places, found?.place);
    this.viewport.setHover(found?.hit?.kind === 'part' ? { part: found.hit.part } : this.field?.byPart && found?.view ? { part: found.view.partId } : found?.view || null);
    if (e) this.viewport.canvas.style.cursor = found ? 'pointer' : '';
  }

  /** A click: true when the field took something. */
  click(e) {
    const found = this.at(e);
    if (!found) return false;
    if (found.place) { this.home.beside.toggle(found.place.key); return true; }
    this.offer(found.hit);
    if (this.field) this.hover(e);
    return true;
  }

  /** Gives the active field something from anywhere (the lists beside the view): true when it takes it. */
  offer(hit) {
    const { field } = this;
    // a row of the list of the features: an axis, a point, a coil stand for what they made
    if (hit.kind === 'feature' && !field?.wants(hit)) hit = spaceHit(hit.feature, this.host.input) || hit;
    if (!field?.wants(hit)) return false;
    field.take(hit);
    // a field for a single thing is done with it (the form may have been built again meanwhile)
    if (field === this.field && field.once) this.use(null);
    return true;
  }

  close() {
    const { viewport, host } = this;
    this.field?.activate(false);
    this.field = this.home = null;
    this.places = [];
    showPlaces(viewport, []);
    showRegions(viewport, []);
    hoverRegion(viewport, null, null);
    viewport.setSelected([]);
    viewport.setHover(null);
    viewport.setPickParts(null);
    viewport.setPlanes(host.input.planes, host.planesShown());
    viewport.canvas.style.cursor = '';
  }
}

const depth = (ray, p) => (p[0] - ray.o[0]) * ray.d[0] + (p[1] - ray.o[1]) * ray.d[1] + (p[2] - ray.o[2]) * ray.d[2];
