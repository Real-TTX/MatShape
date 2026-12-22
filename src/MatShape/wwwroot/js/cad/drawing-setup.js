/* MatShape – what is on a drawing: the settings with their defaults, the directions of the views, the sections and their cut lines, and what the kernel is asked for. No DOM.
   A drawing: { format, source (tab), configuration (of the Part Studio: its id, null: Default; none: the one shown there), parts (null: all | [ids]), sheet, orient, zones, scale: 'auto' | 'a:b', angle: 1 | 3, base (the side that is the front view), views: { front, top, left,
   right, bottom, back, iso, explode }, section (the quick one: { plane, offset } | null), sections: [{ id, letter, host, pts, refs, flip }], hidden, tangent, dims, centres, threads,
   breaks: [{ id, view, axis, from, to }], notes, moved: { view: [dx, dy] }, unit, places, share (of the exploded view), list, title, block: { number, revision, material, mass, by, date,
   tolerance }, sheets: [more sheets with fields of their own] }.
   Drawings without a format were made before; they open with what they had (first angle, no zones). */

import { cross, dot, norm } from './topo.js';
import { STANDARD_PLANES, offsetFrame } from './geom.js';

export const MAIN = ['front', 'top', 'left', 'right', 'bottom', 'back'];
const VIEW_KEYS = [...MAIN, 'iso', 'explode'];
const FRONT = { d: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1] };
const minus = v => v.map(x => -x + 0);

/** The six sides and the view at a slant, seen from a front view. */
function around(f) {
  const d = norm([0, 1, 2].map(i => f.d[i] - f.r[i] - 0.8 * f.u[i])), r = norm(cross(d, f.u)), iso = { d, r, u: cross(r, d) };
  return {
    front: f, top: { d: minus(f.u), r: f.r, u: f.d }, bottom: { d: f.u, r: f.r, u: minus(f.d) }, left: { d: f.r, r: minus(f.d), u: f.u }, right: { d: minus(f.r), r: f.d, u: f.u },
    back: { d: minus(f.d), r: minus(f.r), u: f.u }, iso, explode: iso,
  };
}
/** The directions of the views: d the direction one looks in, r to the right, u up. base: the side of the part the front view shows. */
export const viewsFrom = base => { const all = around(FRONT); return base && base !== 'front' && all[base] ? around(all[base]) : all; };
export const VIEWS = viewsFrom();

/** A drawing with everything it needs; what the person chose stays. A new one (no sheet yet) starts with the settings of today. */
export function complete(d) {
  const fresh = !d.sheet;
  const out = {
    ...d, format: d.format || (fresh ? 2 : 1), sheet: d.sheet || 'A3', orient: d.orient || 'landscape', scale: d.scale || 'auto', angle: d.angle === 3 ? 3 : 1, base: d.base || 'front', zones: d.zones ?? fresh,
    views: d.views || { front: true, top: true, left: true, iso: true }, section: d.section === undefined ? (fresh ? null : { plane: 'front', offset: 0 }) : d.section, sections: d.sections || [], hidden: d.hidden ?? true,
    tangent: d.tangent ?? true, dims: d.dims ?? true, centres: d.centres ?? true, threads: d.threads ?? true, breaks: d.breaks || [],
    // drawings of before called a dimension along two points "d"; now that is the one between lines
    notes: (d.notes || []).map(n => (n.kind === 'd' && !n.la ? { ...n, kind: 'a' } : n)), moved: d.moved || {}, share: d.share ?? 0.6, block: d.block || {},
  };
  return out;
}

/** The sheets of a drawing: the first one is the drawing itself (so that it opens everywhere), more of them stand in `sheets`. What is the same on all comes from the first. */
const SHARED = ['title', 'block', 'angle', 'unit', 'places', 'zones', 'format'];
export function sheetsOf(drawing) {
  const first = complete(drawing), shared = Object.fromEntries(SHARED.map(k => [k, first[k]]));
  return [first, ...(drawing.sheets || []).map(s => complete({ ...s, sheet: s.sheet || first.sheet, ...shared }))];
}

/** One sheet of a stored drawing (0: the drawing itself), ready to be changed: lists it never had are there, empty. */
export function sheetIn(drawing, page) {
  const d = page ? drawing.sheets[page - 1] : drawing;
  for (const k of ['notes', 'sections', 'breaks']) d[k] ||= [];
  for (const k of ['views', 'moved']) d[k] ||= {};
  return d;
}

/** A new sheet after d: the same part in the same variant, seen from the same side. */
export const sheetAfter = d => ({ source: d.source, ...(d.configuration === undefined ? {} : { configuration: d.configuration }), parts: d.parts || null, sheet: d.sheet, orient: d.orient, scale: 'auto', base: d.base, hidden: d.hidden, tangent: d.tangent, views: { front: true, iso: true }, section: null, notes: [], sections: [], breaks: [] });

/** Takes a sheet out of a stored drawing. The first one is the drawing itself: the second takes its place, and nothing of the old one stays but what all sheets share. */
export function dropSheet(drawing, page) {
  const [next, ...rest] = drawing.sheets;
  if (page) { drawing.sheets = drawing.sheets.filter((_, i) => i !== page - 1); return; }
  const size = next.sheet || drawing.sheet;
  for (const k of Object.keys(drawing)) if (!SHARED.includes(k)) delete drawing[k];
  Object.assign(drawing, complete({ ...drawing, ...next, sheet: size }), { sheets: rest });
}

/** Letters for sections and details that are not taken yet. */
export function nextLetter(d, from = 'ABCDEFGHJKLMNPQRSTUVWXYZ') {
  const used = new Set([d.section ? 'A' : null, ...(d.sections || []).map(s => s.letter), ...(d.notes || []).filter(n => n.kind === 'detail').map(n => n.letter)]);
  return [...from].find(l => !used.has(l)) || 'A';
}

// ---- sections ------------------------------------------------------------------------------------------------------------------------------------------------------

/** Across a cut line, into what stays: a unit vector in the plane of the view the line is drawn in. The first piece says how the line runs: the steps and the leg of a half section come after it. */
export function lookOf(pts, flip = false) {
  let best = [1, 0];
  for (let i = 1; i < pts.length; i++) { const v = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]], w = Math.hypot(...v); if (w > 1e-9) { best = [v[0] / w, v[1] / w]; break; } }
  const n = Math.abs(best[0]) > Math.abs(best[1]) ? [-best[1] * Math.sign(best[0]), Math.abs(best[0])] : [Math.abs(best[1]), -best[0] * Math.sign(best[1])];
  return (flip ? minus(n) : n).map(x => x + 0);
}

/** The directions of a section: one looks along `look`; a level cut line stays level, an upright one upright. */
function sectionView(host, look) {
  const d = norm([0, 1, 2].map(i => host.r[i] * look[0] + host.u[i] * look[1]));
  if (Math.abs(look[1]) >= Math.abs(look[0])) { const s = Math.sign(look[1]) || 1, r = [0, 1, 2].map(i => host.r[i] * look[1] * s - host.u[i] * look[0] * s); return { d, r, u: cross(r, d) }; }
  const s = Math.sign(look[0]), u = [0, 1, 2].map(i => host.u[i] * look[0] * s - host.r[i] * look[1] * s);
  return { d, r: cross(d, u), u };
}

/** A section with the directions its cut line gives it. was: the way one looked at it before (a line that turns with the model does not suddenly show its other side). */
function aimed(s, host, was = null) {
  const n = lookOf(s.pts, s.flip), look = was && n[0] * was[0] + n[1] * was[1] < 0 ? minus(n) : n;
  return { ...s, look, view: sectionView(host, look) };
}

const QUICK = { front: 'front', right: 'left', top: 'top' };

/** All sections of a sheet: [{ key, letter, host (key of the view with the cut line), view, look, pts, own (made by hand) }]. */
export function sectionsOf(d) {
  const views = viewsFrom(d.base), out = [];
  if (d.section && STANDARD_PLANES[d.section.plane]) {
    const { o } = offsetFrame(STANDARD_PLANES[d.section.plane], d.section.offset || 0, false), view = VIEWS[QUICK[d.section.plane]];
    // the cut line stands in the first view the plane is upright in (the view from above for the Front plane)
    const host = [...(d.section.plane === 'front' ? ['top'] : []), 'front', 'top', 'left'].find(k => Math.abs(dot(views[k].d, view.d)) < 1e-9), h = views[host], look = [dot(view.d, h.r), dot(view.d, h.u)], at = [dot(o, h.r), dot(o, h.u)];
    const u = Math.abs(look[1]) > 0.5 ? [1, 0] : [0, 1];
    out.push({ key: 'section', letter: 'A', host, view, look, pts: [[at[0] * u[1] - u[0], at[1] * u[0] - u[1]], [at[0] * u[1] + u[0], at[1] * u[0] + u[1]]] });
  }
  for (const s of d.sections) if (views[s.host] && s.pts?.length > 1) out.push(aimed({ key: s.id, letter: s.letter, host: s.host, pts: s.pts, refs: s.refs, flip: s.flip, own: true }, views[s.host]));
  return out;
}

/**
 * A cut line that holds on to places of the model goes through them wherever they are now: what lies between two of them stays there in proportion (the steps halfway), the ends go along with
 * the nearest one. resolve(ref) -> [x, y] in the view or null; host: the view the line is drawn in. gone: a place is lost, or they changed their order, so that the line would fold back on itself.
 */
export function heldTo(section, resolve, host = null) {
  const { pts, refs = [] } = section, now = pts.map((_, i) => (refs[i] ? resolve(refs[i]) : null)), held = pts.flatMap((_, i) => (now[i] ? [i] : [])), stepped = pts.length > 3;
  const gone = pts.some((_, i) => refs[i] && !now[i]), n = pts.length - 1, main = Math.abs(pts[n][0] - pts[0][0]) >= Math.abs(pts[n][1] - pts[0][1]) ? 0 : 1;
  if (!held.length) return { ...section, gone };
  if (stepped && held.some((b, k) => k && (now[b][main] - now[held[k - 1]][main]) * (pts[b][main] - pts[held[k - 1]][main]) <= 1e-9)) return { ...section, gone: true };
  const moved = pts.map((p, i) => {
    if (now[i]) return now[i];
    const a = held.filter(j => j < i).pop(), b = held.find(j => j > i), only = a ?? b;
    return [0, 1].map(k => {
      if (a === undefined || b === undefined) return p[k] + now[only][k] - pts[only][k];
      const l = pts[b][k] - pts[a][k];
      return now[a][k] + (Math.abs(l) < 1e-9 ? p[k] - pts[a][k] : (p[k] - pts[a][k]) / l * (now[b][k] - now[a][k]));
    });
  });
  // two places that were level and are no longer get a step between them; one that is not needed any more goes
  const line = [];
  for (const p of moved) {
    const o = line[line.length - 1], by = o && [p[0] - o[0], p[1] - o[1]];
    if (o && Math.hypot(...by) < 1e-6) continue;
    if (stepped && o && Math.abs(by[0]) > 1e-6 && Math.abs(by[1]) > 1e-6) { const m = (o[main] + p[main]) / 2; line.push(main ? [o[0], m] : [m, o[1]], main ? [p[0], m] : [m, p[1]]); }
    line.push(p);
  }
  const out = { ...section, pts: line, gone };
  return host ? aimed(out, host, section.look) : out;
}

// ---- what the kernel is asked for ------------------------------------------------------------------------------------------------------------------------------------

/** The plain views; the exploded one is asked for apart (its parts stand elsewhere). */
export function plainRequest(d) {
  const views = viewsFrom(d.base);
  return { views: VIEW_KEYS.filter(k => d.views[k] && k !== 'explode').map(key => ({ key, view: views[key], hidden: d.hidden && key !== 'iso', tangent: d.tangent })) };
}
export const explodeRequest = d => ({ views: [{ key: 'explode', view: viewsFrom(d.base).explode, hidden: false, tangent: d.tangent }] });
export function cutRequest(d, sections) {
  const views = viewsFrom(d.base);
  return { geometry: false, views: sections.map(s => ({ key: s.key, view: s.view, hidden: false, tangent: d.tangent, cut: { host: views[s.host], pts: s.pts, look: s.look } })) };
}
