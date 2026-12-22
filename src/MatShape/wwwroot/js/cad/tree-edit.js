/* MatShape – the list of the features as data: moving, deleting, the rollback bar and the folders. Every function changes the content it is given, in place.
     content.folders = [{ id, name }]        the folders; which features are in one stands with the feature: feature.folder = the id of the folder
   The features stay one flat list in their order and the kernel knows nothing of folders: a folder is the run from its first to its last feature. What somebody put in between without
   knowing of it (a new feature at the rollback bar, a merge) is in it too; a folder that is gone, and a second run of the same folder, are read as no folder. So putting features into a
   folder never changes the model, and an old model is one without folders. No DOM: tested in Node (tests/js/tree-edit.test.mjs). */

const listOf = content => (Array.isArray(content.folders) ? content.folders : []).filter(f => typeof f?.id === 'string');

/** The folder of each feature (its id or null), in the order of the list. */
export function foldersOf(content) {
  const known = new Set(listOf(content).map(f => f.id)), own = content.features.map(f => (known.has(f.folder) ? f.folder : null)), out = own.map(() => null), seen = new Set();
  for (let i = 0; i < own.length; i++) {
    const id = own[i];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    let last = i;
    for (let j = i + 1; j < own.length && (!own[j] || seen.has(own[j])); j++) if (own[j] === id) last = j;
    out.fill(id, i, last + 1);
    i = last;
  }
  return out;
}

/** Writes down what foldersOf() read, and leaves out folders nothing is in. */
export function settle(content) {
  const of = foldersOf(content), used = new Set(of);
  content.features.forEach((f, i) => { if (of[i]) f.folder = of[i]; else delete f.folder; });
  const kept = listOf(content).filter(f => used.has(f.id));
  if (kept.length) content.folders = kept; else delete content.folders;
}

/** The ids of the features in a folder. */
export const membersOf = (content, folder) => { const of = foldersOf(content); return content.features.filter((_, i) => of[i] === folder).map(f => f.id); };

/**
 * Moves features (they come together, in the order they have) to a place: before = the id of the feature they go in front of (null: the end), folder = the folder they are in then,
 * below = under the rollback bar where that is the same place, whole = folders that are moved as such (their features stay in them). False when none of them is there.
 */
export function move(content, ids, { before = null, folder = null, below = false, whole = [] } = {}) {
  settle(content);
  const set = new Set(ids), list = content.features, block = list.filter(f => set.has(f.id)), rest = list.filter(f => !set.has(f.id));
  if (!block.length) return false;
  /** Where the first feature that stays, from a place of the old list on, is among those that stay. */
  const from = i => { const next = list.slice(i).find(f => !set.has(f.id)); return next ? rest.indexOf(next) : rest.length; };
  const found = before === null ? -1 : list.findIndex(f => f.id === before), at = from(found < 0 ? list.length : found);
  if (content.rollback !== null) {
    const bar = from(content.rollback), next = at < bar || (at === bar && !below) ? bar + block.length : bar;
    content.rollback = next >= list.length ? null : next;
  }
  for (const f of block) if (!whole.includes(f.folder)) { if (folder) f.folder = folder; else delete f.folder; }
  content.features = [...rest.slice(0, at), ...block, ...rest.slice(at)];
  settle(content);
  return true;
}

/**
 * One step up (-1) or down (1), as a place for move(); null: there is no further. The rollback bar and the edge of a folder that is open are steps of their own; a folder that is closed
 * is passed as one thing, and so is every folder when a folder is moved (there are no folders in folders).
 */
export function stepOf(content, ids, way, { closed = new Set(), whole = [] } = {}) {
  const set = new Set(ids), list = content.features, of = foldersOf(content), at = way < 0 ? list.findIndex(f => set.has(f.id)) : list.findLastIndex(f => set.has(f.id));
  if (at < 0) return null;
  const next = at + way, own = whole.length ? null : of[at], other = of[next] ?? null, behind = way < 0 ? at : next;
  if (content.rollback !== null && content.rollback === behind) return { before: list[behind].id, folder: own, below: way > 0, whole };
  if (own && other !== own) return { before: list[behind]?.id ?? null, folder: null, whole };
  if (next < 0 || next >= list.length) return null;
  if (other && other !== own) {
    if (!whole.length && !closed.has(other)) return { before: list[behind].id, folder: other, whole };
    const edge = way < 0 ? of.indexOf(other) : of.lastIndexOf(other) + 1;
    return { before: list[edge]?.id ?? null, folder: null, below: way < 0 && content.rollback === edge, whole };
  }
  return { before: list[way < 0 ? next : next + 1]?.id ?? null, folder: own, below: way < 0 && content.rollback === next, whole };
}

/** Deletes features; the rollback bar stays between the same ones. */
export function remove(content, ids) {
  const set = new Set(ids);
  settle(content);
  if (content.rollback !== null) content.rollback -= content.features.slice(0, content.rollback).filter(f => set.has(f.id)).length;
  content.features = content.features.filter(f => !set.has(f.id));
  if (content.rollback !== null && content.rollback >= content.features.length) content.rollback = null;
  settle(content);
}

/** Puts the rollback bar in front of a feature (null: to the end). */
export function rollTo(content, before) {
  const at = before === null ? -1 : content.features.findIndex(f => f.id === before);
  content.rollback = at < 0 ? null : at;
}

/**
 * The features a folder made of these would hold: from the first to the last of them. What stands in between goes in too, because the order must not change by nothing but tidying up.
 * null when that is the middle of another folder, which would fall apart.
 */
export function rangeOf(content, ids) {
  const set = new Set(ids), list = content.features, of = foldersOf(content), first = list.findIndex(f => set.has(f.id)), last = list.findLastIndex(f => set.has(f.id));
  if (first < 0 || (of[first] && of[first] === of[first - 1] && of[first] === of[last + 1])) return null;
  return list.slice(first, last + 1).map(f => f.id);
}

/** Makes a folder of features ({ id, name }); true when it was made. */
export function makeFolder(content, ids, { id, name }) {
  const range = rangeOf(content, ids);
  if (!range) return false;
  settle(content);
  content.folders = [...(content.folders || []), { id, name }];
  for (const f of content.features) if (range.includes(f.id)) f.folder = id;
  settle(content);
  return true;
}

/** Takes a folder away; its features stay where they are. */
export function dissolve(content, folder) {
  settle(content);
  for (const f of content.features) if (f.folder === folder) delete f.folder;
  settle(content);
}

/**
 * Where something that is dragged over the list goes. rows: what is seen of the list, from top to bottom: { kind: 'feature' | 'folder' | 'bar', id, folder (the one it is in), open,
 * next (the id of the feature behind it, for a folder: behind all of it; null: none), first (of a folder: its first feature), barAbove, top, bottom }; whole: a folder is among what is
 * dragged. Gives a place for move() with { y (where the line is drawn), inside (the line belongs to a folder), into (the closed folder it goes into) }.
 */
export function dropPlace(rows, y, whole = false) {
  if (!rows.length) return null;
  const row = rows.find(r => y < r.bottom) || rows.at(-1), part = Math.min(1, Math.max(0, (y - row.top) / (row.bottom - row.top))), upper = part < 0.5;
  const beside = (folder, before) => {
    const own = rows.filter(r => r.folder === folder || (r.kind === 'folder' && r.id === folder)), head = own.find(r => r.kind === 'folder') || own[0];
    return before ? { before: head.first ?? row.id, folder: null, y: head.top } : { before: head.next ?? null, folder: null, y: own.at(-1).bottom };
  };
  if (row.kind === 'folder') {
    const middle = whole ? 0.5 : row.open ? 0.5 : 0.3;
    if (part < middle) return { before: row.first, folder: null, below: row.barAbove, y: row.top };
    if (!whole && row.open) return { before: row.first, folder: row.id, below: row.barAbove, y: row.bottom, inside: true };
    if (!whole && part < 0.7) return { before: row.next, folder: row.id, y: row.bottom, inside: true, into: row.id };
    return beside(row.id, false);
  }
  if (whole && row.folder) { const own = rows.filter(r => r.folder === row.folder || r.id === row.folder); return beside(row.folder, y < (own[0].top + own.at(-1).bottom) / 2); }
  if (row.kind === 'bar') return { before: row.next, folder: row.folder, below: !upper, y: upper ? row.top : row.bottom, inside: !!row.folder };
  return upper
    ? { before: row.id, folder: row.folder, below: row.barAbove, y: row.top, inside: !!row.folder }
    : { before: row.next, folder: row.folder, y: row.bottom, inside: !!row.folder };
}

/** Where the rollback bar goes that is dragged over the list: the id of the feature it stands in front of then (null: the end), and where the line is drawn. A closed folder is passed as one. */
export function barPlace(rows, y) {
  const row = rows.find(r => y < r.bottom) || rows.at(-1);
  if (!row) return null;
  const upper = y < (row.top + row.bottom) / 2;
  if (row.kind === 'bar') return { before: row.next, y: upper ? row.top : row.bottom };
  // the bar behind the name of an open folder stands in front of its first feature, like the one before it
  if (row.kind === 'folder' && row.open) return { before: row.first, y: upper ? row.top : row.bottom };
  return upper ? { before: row.kind === 'folder' ? row.first : row.id, y: row.top } : { before: row.next, y: row.bottom };
}
