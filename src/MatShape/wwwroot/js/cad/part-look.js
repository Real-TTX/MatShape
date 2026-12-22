/* MatShape – what a Part Studio says about its parts, content.parts["<part>"] = { name, n, color, material, density, opacity, metalness, roughness, faces }: read (lookOf, colourOf, numbersOf),
   and changed (dress, paint, keepNumbers). The kernel (model.js) and the page use the same rules, so a change of the looks is in the view without asking the kernel. No DOM
   (tests/js/part-look.test.mjs).
     n          the number a part without a name is shown with ("Part 3")
     material   a key of MATERIALS (mass.js), or one of one's own { name, density }; '' = none, although the part it was cut from has one
     density    g/cm³, instead of that of the material
     faces      { "<name of a face>": "#rrggbb" }: by the name, so a colour stays on its face when the model changes
   A part nobody gave a look of its own takes over the one it comes from: a body "<feature>.<n>" that of its feature, a cut off piece "<part>~<feature>" that of the part. All of it or
   nothing: as soon as it has one entry of LOOK of its own, only its own entries count. */

import { densityOf, materialOf } from './mass.js';

const LOOK = ['color', 'material', 'density', 'opacity', 'metalness', 'roughness', 'faces'];
/** How a surface looks apart from its colour. */
export const SURFACE = ['opacity', 'metalness', 'roughness'];
/** The colours of parts that have none, by their number. */
export const PART_COLORS = ['#9fb3c8', '#c8a882', '#9cc49a', '#d39a9a', '#ab9fd8', '#8ec6c8', '#d6c27a', '#b8b8b8'];
/** With more parts than this the numbers are not kept: they would fill the content for nothing. */
const MOST_NUMBERS = 2000;

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const partsOf = content => (isObject(content?.parts) ? content.parts : {});
const said = entry => isObject(entry) && LOOK.some(key => entry[key] !== undefined);

/** The feature a part comes from. */
export const featureOf = id => String(id).split(/[.~]/)[0];

/** The ids a part takes its look over from, the nearest first. In format 1 only the feature counted. */
function above(content, id) {
  const root = featureOf(id), list = [];
  if (!((content?.format || 1) > 1)) return root === id ? [] : [root];
  for (let up = String(id); up !== root;) { up = up.slice(0, Math.max(up.lastIndexOf('.'), up.lastIndexOf('~'))); list.push(up); }
  return list;
}

/** Whose entry says how a part looks (null: nobody said anything). */
const sourceOf = (content, id) => [id, ...above(content, id)].find(x => said(partsOf(content)[x])) ?? null;

/** The entry that counts for the look of a part. */
const entryOf = (content, id) => partsOf(content)[sourceOf(content, id)] || {};

/**
 * What a part is made of and how it looks: { material (key, { name, density } or null), density (g/cm³ or null: nobody said), appearance ({ opacity, metalness, roughness }, those that are
 * said by the part or by its material; null: none), faceColors ({ name of a face: colour } or null) }. The colour of the part itself is colourOf().
 */
export function lookOf(content, id) {
  const e = entryOf(content, id), material = materialOf(e.material), appearance = {}, faces = isObject(e.faces) ? Object.entries(e.faces).filter(([, c]) => typeof c === 'string') : [];
  for (const key of SURFACE) { const v = Number.isFinite(e[key]) ? Math.min(1, Math.max(0, e[key])) : material?.[key]; if (v !== undefined) appearance[key] = v; }
  return { material: material ? material.key || { name: material.name, density: material.density } : null, density: densityOf(e), appearance: Object.keys(appearance).length ? appearance : null, faceColors: faces.length ? Object.fromEntries(faces) : null };
}

/** The colour of a part: its own, the one its feature gave it (made: a group of a figure), the one it takes over, that of its material, or the next one of the list. */
export function colourOf(content, id, number, made = null) {
  const from = sourceOf(content, id), e = entryOf(content, id), own = typeof e.color === 'string' && e.color ? e.color : null;
  return (from === id && own) || made || own || materialOf(e.material)?.color || PART_COLORS[(Math.max(1, number) - 1) % PART_COLORS.length];
}

// ---- numbers --------------------------------------------------------------------------------------------------------------------------------------------------

const numberOf = entry => (Number.isInteger(entry?.n) && entry.n > 0 ? entry.n : null);

/**
 * The numbers of the parts of a result, id -> number. list: [{ id, created }], created = the how many-th part it was when the features ran. That is its number too, until a feature is put in
 * above: from then on the content has the numbers of the parts that were there (keepNumbers), and a new part gets one that no other has.
 */
export function numbersOf(list, content) {
  const parts = partsOf(content), out = new Map(), taken = new Set(Object.values(parts).map(numberOf).filter(Boolean)), given = new Set();
  // two people may have made a part at the same time: the first one keeps the number
  for (const { id } of list) { const n = numberOf(parts[id]); if (n && !given.has(n)) { given.add(n); out.set(id, n); } }
  let top = 0;
  for (const n of taken) top = Math.max(top, n);
  for (const { id, created } of [...list].sort((a, b) => a.created - b.created)) {
    if (out.has(id)) continue;
    const n = taken.has(created) ? top + 1 : created;
    taken.add(n);
    top = Math.max(top, n);
    out.set(id, n);
  }
  return out;
}

/** Writes the numbers parts are shown with (Map id -> number) into a content that is about to change, so that they keep them; numbers of features that are gone go. True when it did. */
export function keepNumbers(content, numbers) {
  const there = new Set(content.features.map(f => f.id)), { parts } = content;
  let changed = false;
  for (const [id, own] of Object.entries(parts)) if (own && Object.keys(own).every(key => key === 'n') && !there.has(featureOf(id))) { delete parts[id]; changed = true; }
  // a part with a name and a colour shows its number nowhere
  const open = [...numbers].filter(([id]) => there.has(featureOf(id)) && !numberOf(parts[id]) && !(parts[id]?.name && parts[id]?.color));
  if (Object.keys(parts).length + open.length > MOST_NUMBERS) return changed;
  for (const [id, n] of open) parts[id] = { ...parts[id], n };
  return changed || open.length > 0;
}

// ---- changes --------------------------------------------------------------------------------------------------------------------------------------------------

const looksOf = entry => Object.fromEntries(LOOK.filter(key => entry?.[key] !== undefined).map(key => [key, entry[key]]));

/**
 * Gives parts something of a look: patch = { color, material, … } or a function of the look a part has now; undefined takes a value away. Only these parts change: the ones that take over
 * from them (all: the ids there are) get what they show now as their own. The content is changed.
 */
export function dress(content, ids, patch, all = []) {
  const chosen = new Set(ids), { parts } = content, before = new Map();
  for (const id of all) {
    if (chosen.has(id) || said(parts[id])) continue;
    const next = above(content, id).find(x => chosen.has(x) || said(parts[x]));
    if (chosen.has(next)) before.set(id, looksOf(entryOf(content, id)));
  }
  for (const id of chosen) before.set(id, looksOf(entryOf(content, id)));
  for (const [id, look] of before) {
    const next = chosen.has(id) ? { ...look, ...(typeof patch === 'function' ? patch(look, id) : patch) } : look, rest = { ...parts[id] };
    for (const key of LOOK) delete rest[key];
    for (const key of LOOK) if (next[key] !== undefined && next[key] !== null) rest[key] = next[key];
    parts[id] = rest;
  }
  // no look at all, but there is one it would take over: it has to say so
  for (const id of before.keys()) if (parts[id].material === '') delete parts[id].material;
  for (const id of before.keys()) if (sourceOf(content, id) !== null && !said(parts[id])) parts[id].material = '';
  for (const id of before.keys()) if (!Object.keys(parts[id]).length) delete parts[id];
}

/** Gives faces a colour (null: that of the part again): faces = Map part -> names of faces, or null for all faces of the part. */
export function paint(content, faces, colour, all = []) {
  dress(content, [...faces.keys()], (look, id) => {
    const now = isObject(look.faces) ? { ...look.faces } : {};
    for (const name of faces.get(id) || Object.keys(now)) if (colour) now[name] = colour; else delete now[name];
    return { faces: Object.keys(now).length ? now : undefined };
  }, all);
}
