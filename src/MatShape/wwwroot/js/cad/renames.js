/* MatShape – names that change when an older sketch is opened: a rectangle or a polygon becomes single lines (adoptSketch in sketchsolve.js), so a region is called after other curves and a
   side face after another line. Everything that refers to them is told the new names here, or a fillet would lose its edge by nothing but opening the sketch. No DOM (tests/geometry). */

import { sketchLoops } from './geom.js';
import { findRegions, insideOf } from './regions.js';

/** What a sketch is called now: before and after are its entities at the moment it was opened (the same shape), replaced = { oldId: [newIds] }. null: nothing changed its name. */
export function renaming(before, after, replaced) {
  if (!replaced || !Object.keys(replaced).length) return null;
  const old = sketchLoops(before), now = sketchLoops(after), regions = new Map();
  for (const loop of old) {
    const at = insideOf(loop), hit = at && findRegions(now, [{ key: '', at }]).loops[0];
    if (hit) { regions.set(loop.sig, hit.sig); if (!regions.has(loop.key)) regions.set(loop.key, hit.sig); }
  }
  return { replaced, regions };
}

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Gives everything in a content that refers to the sketch the new names (the content is changed). */
export function renameIn(content, sketch, names) {
  if (!names) return;
  const { replaced, regions } = names;
  const sideOf = (id, k) => replaced[id]?.[k] ?? null;
  const uses = v => (Array.isArray(v) ? v.some(uses) : v === sketch || v?.sketch === sketch);
  const users = content.features.filter(f => ['sketch', 'path', 'sketches', 'curves', 'curve', 'circle', 'ref', 'points'].some(key => uses(f.params?.[key]))).map(f => f.id);
  const ids = Object.keys(replaced), side = users.length ? new RegExp(`(^|[/:])(${users.map(escaped).join('|')}):(side:)?(${ids.map(escaped).join('|')})\\.(\\d+)(?![\\w])`, 'g') : null;
  const face = name => (side && typeof name === 'string' ? name.replace(side, (all, start, fid, kind, id, k) => { const line = sideOf(id, Number(k)); return line ? `${start}${fid}:${kind || ''}${line}` : all; }) : name);

  const walk = value => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    if (typeof value.face === 'string') value.face = face(value.face);
    if (Array.isArray(value.faces)) value.faces = value.faces.map(face);
    // a side of a rectangle of the sketch itself: { sketch, entity, k }
    if (value.sketch === sketch && typeof value.entity === 'string' && replaced[value.entity]) {
      const line = sideOf(value.entity, value.k ?? 0);
      if (line) { value.entity = line; delete value.k; }
    }
    Object.values(value).forEach(walk);
  };
  for (const f of content.features) {
    if (f.id === sketch || !f.params) continue;
    if (f.params.sketch === sketch && Array.isArray(f.params.profiles)) {
      f.params.profiles = f.params.profiles.map(p => (typeof p === 'string' ? regions.get(p) ?? p : { ...p, key: regions.get(p.key) ?? p.key }));
    }
    // the entities and meshes of other features have no names of faces, and they are long
    for (const [key, value] of Object.entries(f.params)) if (!['entities', 'cons', 'bodies', 'image', 'profiles'].includes(key)) walk(value);
    if (Array.isArray(f.params.faces)) f.params.faces = f.params.faces.map(x => (typeof x === 'string' ? face(x) : x));
  }
  for (const look of Object.values(content.parts || {})) if (look?.faces && !Array.isArray(look.faces)) look.faces = Object.fromEntries(Object.entries(look.faces).map(([name, v]) => [face(name), v]));
}
