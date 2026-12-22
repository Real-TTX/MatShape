/* MatShape – two people changed the same tab: a three-way merge by the ids of the things in it. merge(base, mine, theirs) takes what both started from and gives a content with the
   changes of both; it asks (conflicts) only where both changed the same thing. Used when a save meets a newer state on the server, when a change of somebody else arrives, for
   changes that waited on the device, and to undo a step after somebody else went on working (base = after the step, mine = before it, theirs = now).
   - Features, instances, mates and notes are matched by id. A feature is one thing: its values belong together (a sketch and its constraints), only its name, its visibility and
     whether it is suppressed count for themselves. Of a part, an instance, a mate and a setting every value counts for itself, of a configuration every cell of its row.
   - Something one side deleted and the other changed – or used in something new – is a question too.
   - Moved and added things go behind the thing they were put behind; what the other side added at the same place comes first.
   Nothing that is passed in is changed. No DOM: tested in Node (tests/js/merge.test.mjs). */

import { flat, unflat } from './configure.js';
import { byId, equal, isIdList, normalize } from './content.js';

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * base may be null (not known: then every difference is a question). choose(key) -> 'mine' | 'theirs' | undefined decides the questions; an open one keeps mine in the content.
 * Returns { content, conflicts: [{ key, kind: 'feature' | 'part' | 'item' | 'setting', id, name, type, mine, theirs }] }, where mine and theirs say what that side did:
 * 'changed' | 'deleted' | 'added' | 'moved' | 'used'.
 */
export function merge(base, mine, theirs, choose = () => undefined) {
  if (base && equal(base, mine)) return { content: theirs, conflicts: [] };
  if ((base && equal(base, theirs)) || equal(mine, theirs)) return { content: mine, conflicts: [] };
  const conflicts = [];
  /** A question: which side wins? */
  const ask = (key, info) => {
    const answer = choose(key);
    if (answer !== 'mine' && answer !== 'theirs' && !conflicts.some(c => c.key === key)) conflicts.push({ key, ...info });
    return answer === 'theirs' ? 'theirs' : 'mine';
  };
  const known = !!base;
  const b = base || {}, out = {};
  // what a side newly put in or changed may need a thing the other side deleted
  // (that a feature stands in a folder is nothing new when it did before)
  const old = lazy(() => thingsOf(b)), used = side => lazy(() => roots([...thingsOf(side)].filter(([key, x]) => !equal(old().get(key), x)).map(([key, x]) => (x.folder && x.folder === old().get(key)?.folder ? { ...x, folder: null } : x))));
  const how = { ask, known, usedByMine: used(mine), usedByTheirs: used(theirs) };
  for (const key of keysOf(theirs, mine)) {
    if (key === 'features' || key === 'rollback' || key === 'parts' || key === 'configuration') continue;
    const value = tabValue(b[key], mine[key], theirs[key], key, how);
    if (value !== undefined) out[key] = value;
  }
  out.features = mergeList(b.features, mine.features, theirs.features, {
    ...how, prefix: 'feature',
    info: f => ({ kind: 'feature', id: f.id, name: f.name || '', type: f.type }),
    each: (x, m, t, decide) => mergeFields(x, m, t, { known, groups: { type: 'params' }, decide }),
  });
  out.parts = {};
  for (const id of keysOf(theirs.parts, mine.parts)) {
    const value = mergeFields(b.parts?.[id] || {}, mine.parts?.[id] || {}, theirs.parts?.[id] || {}, {
      known, decide: () => ask('part:' + id, { kind: 'part', id, name: mine.parts?.[id]?.name || theirs.parts?.[id]?.name || '', type: 'part', mine: 'changed', theirs: 'changed' }),
    });
    if (Object.keys(value || {}).length) out.parts[id] = value;
  }
  out.rollback = mergeRollback(base, mine, theirs, out.features);
  // which configuration is shown is no work of anybody either: when both chose one, mine stays; one that is gone is not shown
  if ('configuration' in mine || 'configuration' in theirs) {
    const shown = pick(b.configuration, mine.configuration, theirs.configuration, known, () => 'mine');
    out.configuration = out.configurations?.some?.(c => c.id === shown) ? shown : null;
  }
  return { content: normalize(out), conflicts };
}

const keysOf = (...objects) => [...new Set(objects.flatMap(o => Object.keys(o || {})))];

/** One value both may have changed: the one that did wins; undefined = nobody has it any more. */
function pick(b, m, t, known, decide) {
  if (equal(m, t)) return t;
  if (known && equal(b, m)) return t;
  if (known && equal(b, t)) return m;
  return decide() === 'theirs' ? t : m;
}

/** A thing value by value; the keys of `groups` go with the value they name (the type of a feature with its parameters). */
function mergeFields(b, m, t, { known, groups = {}, decide }) {
  if (!isPlain(m) || !isPlain(t)) return pick(b, m, t, known, decide);
  if (equal(m, t)) return t;
  const out = {}, old = isPlain(b) ? b : {};
  let answer = null;
  const once = () => (answer ||= decide());
  for (const key of keysOf(t, m)) {
    if (groups[key]) continue;
    const group = [key, ...Object.keys(groups).filter(k => groups[k] === key)], of = x => group.map(k => x[k]);
    const value = pick(of(old), of(m), of(t), known, once);
    group.forEach((k, i) => { if (value[i] !== undefined) out[k] = value[i]; });
  }
  return out;
}

/** A row of the table of configurations cell by cell; one that only one side changed stays as that side wrote it. */
function mergeCells(b, m, t, known, decide) {
  if (equal(m, t) || (known && equal(b, m))) return t;
  return known && equal(b, t) ? m : unflat(mergeFields(flat(b), flat(m), flat(t), { known, decide }));
}

/** A value of a drawing or an assembly (or of the content itself): lists of things by id, settings key by key, everything else as one. */
function tabValue(b, m, t, path, how) {
  const { ask, known } = how;
  const setting = () => ask('setting:' + path, { kind: 'setting', id: path, name: path, type: 'setting', mine: 'changed', theirs: 'changed' });
  if (equal(m, t)) return t;
  const lists = [b, m, t].filter(v => v !== undefined);
  if (lists.every(Array.isArray) && lists.some(isIdList) && lists.every(v => !v.length || isIdList(v))) {
    return mergeList(b, m, t, {
      ...how, prefix: path,
      info: x => ({ kind: 'item', id: x.id, name: x.name || '', type: x.type || x.kind || path }),
      each: (x, mm, tt, decide) => (path === 'configurations' ? mergeCells(x, mm, tt, known, decide) : mergeFields(x, mm, tt, { known, decide })),
    });
  }
  // the further sheets of a drawing have no ids: while nobody added or deleted one, each is itself
  if (path === 'drawing.sheets' && lists.length === 3 && lists.every(v => Array.isArray(v) && v.length === t.length && v.every(isPlain))) return t.map((sheet, i) => tabValue(b[i], m[i], sheet, `${path}.${i}`, how));
  if (isPlain(m) && isPlain(t)) {
    const out = {};
    for (const key of keysOf(t, m)) {
      const value = tabValue(b?.[key], m[key], t[key], path + '.' + key, how);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  return pick(b, m, t, known, setting);
}

/** A list of things with ids: which of them stay, what each of them is now, in which order they stand. */
function mergeList(base, mine, theirs, { ask, known, usedByMine, usedByTheirs, prefix, info, each }) {
  const B = byId(base), M = byId(mine), T = byId(theirs), kept = new Map();
  const question = (x, m, t) => ask(prefix + ':' + x.id, { ...info(x), mine: m, theirs: t });
  for (const id of new Set([...T.keys(), ...M.keys()])) {
    const b = B.get(id), m = M.get(id), t = T.get(id);
    if (m && t) { kept.set(id, each(b, m, t, () => question(m, b ? 'changed' : 'added', b ? 'changed' : 'added'))); continue; }
    if (m) {
      if (known && !b) kept.set(id, m);                                                                     // I added it
      else if (!known || !equal(b, m)) { if (question(m, known ? 'changed' : 'added', 'deleted') === 'mine') kept.set(id, m); }
      else if (usedByMine().has(id) && question(m, 'used', 'deleted') === 'mine') kept.set(id, m);
      continue;
    }
    if (known && !b) kept.set(id, t);                                                                       // they added it
    else if (!known || !equal(b, t)) { if (question(t, 'deleted', known ? 'changed' : 'added') === 'theirs') kept.set(id, t); }
    else if (usedByTheirs().has(id) && question(t, 'deleted', 'used') === 'theirs') kept.set(id, t);
  }
  const ids = list => (list || []).map(x => x.id).filter(id => kept.has(id));
  return order(ids(base), ids(mine), ids(theirs), id => question(kept.get(id), 'moved', 'moved')).map(id => kept.get(id));
}

/** The order of the things: theirs, then what I moved goes to its place and what I added behind the thing it stands behind (and behind what they added there). */
function order(base, mine, theirs, question) {
  const inMine = new Set(mine), inTheirs = new Set(theirs), inBase = new Set(base);
  const common = base.filter(id => inMine.has(id) && inTheirs.has(id)), both = new Set(common);
  const movedByMe = moved(common, mine.filter(id => both.has(id))), movedByThem = moved(common, theirs.filter(id => both.has(id)));
  const out = [...theirs], front = list => new Map(list.map((id, i) => [id, i ? list[i - 1] : null]));
  const before = front(mine), beforeTheirs = front(theirs);
  const placeOf = id => {
    // behind the nearest of my things before it that is there already
    let p = before.get(id);
    while (p !== null && !out.includes(p)) p = before.get(p);
    return p === null ? 0 : out.indexOf(p) + 1;
  };
  for (const id of mine) {
    if (movedByMe.has(id)) {
      if (movedByThem.has(id) && before.get(id) !== beforeTheirs.get(id) && question(id) === 'theirs') continue;
      out.splice(out.indexOf(id), 1);
      out.splice(placeOf(id), 0, id);
    } else if (!inTheirs.has(id)) {
      let at = placeOf(id);
      while (at < out.length && !inBase.has(out[at]) && !inMine.has(out[at])) at++;
      out.splice(at, 0, id);
    }
  }
  return out;
}

/** The ids that have to move to get from one order to another: all but the longest run that keeps its order. */
function moved(from, to) {
  const at = new Map(from.map((id, i) => [id, i])), seq = to.map(id => at.get(id));
  const tails = [], prev = new Array(seq.length).fill(-1);
  seq.forEach((v, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (seq[tails[mid]] < v) lo = mid + 1; else hi = mid; }
    if (lo) prev[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const stay = new Set();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) stay.add(to[i]);
  return new Set(to.filter(id => !stay.has(id)));
}

/** The rollback bar stands before a feature, not at a number. It is no work of anybody: when both moved it, mine stays. */
function mergeRollback(base, mine, theirs, features) {
  const anchor = c => (Number.isInteger(c?.rollback) ? c.features[c.rollback]?.id ?? null : null);
  const m = anchor(mine), t = anchor(theirs), from = base && m === anchor(base) ? theirs : mine, id = from === theirs ? t : m;
  if (id === null) return null;
  const at = new Map(features.map((f, i) => [f.id, i]));
  // the feature behind the bar is gone: the next one that is still there
  for (let i = from.features.findIndex(f => f.id === id); i < from.features.length; i++) if (at.has(from.features[i].id)) return at.get(from.features[i].id);
  return null;
}

const lazy = make => { let value = null; return () => (value ||= make()); };

/** Everything with an id in a content, under the name of its list and its id. */
function thingsOf(content) {
  const found = new Map((content.features || []).map(f => ['features:' + f.id, f]));
  for (const tab of [content.drawing, content.assembly]) for (const key of Object.keys(tab || {})) if (isIdList(tab[key])) tab[key].forEach(x => found.set(key + ':' + x.id, x));
  return found;
}

/** The ids that things point to: every short text in them up to the first ":", "." or "~" (a sketch "f1", a part "f1.2" or "f1~f3", a face "f1:end"). */
function roots(things) {
  const found = new Set();
  const walk = v => {
    if (typeof v === 'string') { if (v.length < 200) found.add(v.split(/[:.~]/)[0]); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  for (const { id, name, type, ...rest } of things) walk(rest);
  return found;
}

/** The ids of the features a feature is built on (its sketch, its plane, the features that made its parts and faces), out of the ids given. */
export const usesOf = (feature, ids) => [...roots([feature])].filter(id => id !== feature.id && ids.has(id));
