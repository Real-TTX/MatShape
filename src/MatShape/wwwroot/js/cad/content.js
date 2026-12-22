/* MatShape – the content of a tab as data (a Part Studio, a drawing, an assembly; the shape: CLAUDE.md, "The content of a Part Studio"): copies, comparisons, versions that share
   what did not change. Two kinds of content are around in the editor: the one that is worked on (state.content: changed in place by the modules) and the versions the store keeps
   (what the server has, the steps of the history). A version is never changed; the next one takes over every feature that stayed as it was, and texts (the bodies of imported files,
   pictures) are never copied at all, so a history of 200 steps costs little more than the changes. No DOM: tested in Node (tests/js). */

import { configured } from './configure.js';

const isObject = v => v !== null && typeof v === 'object';
const hasId = v => isObject(v) && typeof v.id === 'string';

/** Is this a list of things with ids (features, instances, mates, notes)? */
export const isIdList = v => Array.isArray(v) && v.length > 0 && v.every(hasId);

/** Things by their id. */
export const byId = list => new Map((list || []).filter(hasId).map(x => [x.id, x]));

/** A deep copy as JSON would give it back (no undefined, no NaN), but with the same texts. */
export function copy(value) {
  if (Array.isArray(value)) return value.map(v => (v === undefined ? null : copy(v)));
  if (isObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) if (value[key] !== undefined) out[key] = copy(value[key]);
    return out;
  }
  return typeof value === 'number' && !Number.isFinite(value) ? null : value;
}

/** The same data? The order of the keys does not count (the database gives them back in an order of its own), a key without a value is no key. */
export function equal(a, b) {
  if (a === b) return true;
  if (!isObject(a) || !isObject(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  let n = 0;
  for (const key of Object.keys(a)) if (a[key] !== undefined) { n++; if (!equal(a[key], b[key])) return false; }
  for (const key of Object.keys(b)) if (b[key] !== undefined) n--;
  return n === 0;
}

/** A version of `next` that takes over from `prev` everything that is still the same; `prev` itself when nothing changed. Neither of the two is changed. */
export function share(prev, next) {
  if (prev === next || !isObject(next)) return typeof next === 'number' && !Number.isFinite(next) ? null : next;
  if (Array.isArray(next)) {
    const old = Array.isArray(prev) ? prev : [];
    const ids = isIdList(next) && isIdList(old) ? byId(old) : null;
    const out = next.map((x, i) => share(ids ? ids.get(x.id) : old[i], x === undefined ? null : x));
    return Array.isArray(prev) && prev.length === out.length && out.every((x, i) => x === prev[i]) ? prev : out;
  }
  const old = isObject(prev) && !Array.isArray(prev) ? prev : null, out = {};
  let same = !!old, n = 0;
  for (const key of Object.keys(next)) {
    if (next[key] === undefined) continue;
    out[key] = share(old?.[key], next[key]);
    if (!old || out[key] !== old[key]) same = false;
    n++;
  }
  return same && Object.keys(old).filter(key => old[key] !== undefined).length === n ? prev : out;
}

/** The content as the editor works with it: always with its lists, the bar only where it can stand. */
export function normalize(content) {
  const c = isObject(content) && !Array.isArray(content) ? content : {};
  c.features = Array.isArray(c.features) ? c.features : [];
  c.parts = isObject(c.parts) && !Array.isArray(c.parts) ? c.parts : {};
  if (!Number.isInteger(c.rollback) || c.rollback >= c.features.length || c.rollback < 0) c.rollback = null;
  return c;
}

/** What a tab holds. */
export const kindOf = content => (content?.drawing ? 'drawing' : content?.assembly ? 'assembly' : 'studio');

/** What stands in the file of a tab (the name is that of the first ones, which can still be read; a drawing and an assembly have the same). */
const FILE = 'MatShape Part Studio 1';

/** A tab as a file (*.matshape.json): the way to keep work that cannot be saved, and to take a tab over into another model. */
export const tabFile = (units, content) => JSON.stringify({ format: FILE, units, content }, null, 2);

/** What is in such a file: { units, content }; throws when it is something else. */
export function readTabFile(text) {
  const { format, units, content } = JSON.parse(text) || {};
  if (format !== FILE || !Array.isArray(content?.features) || problemOf(content)) throw new Error('no tab of MatShape');
  return { units, content: normalize(content) };
}

/** What a change means for the view: '' (nothing), 'look' (names, colours, what is shown: no geometry), 'shape' (it has to be made again; everything this does not know counts as that). */
export function changeKind(a, b) {
  if (equal(a, b)) return '';
  // of the configurations only the one that is shown counts, in the features it changes
  const rest = c => { const { features, parts, rollback, format, views, folders, configurations, configuration, ...more } = c; return more; }, before = configured(a).features, after = configured(b).features;
  if (!equal(rest(a), rest(b))) return 'shape';
  if ((a.rollback ?? null) !== (b.rollback ?? null) || (a.format || 1) !== (b.format || 1) || a.features.length !== b.features.length) return 'shape';
  const same = before.every((f, i) => {
    const g = after[i];
    return f === g || (f.id === g.id && f.type === g.type && !f.suppressed === !g.suppressed && equal(f.params, g.params));
  });
  return same ? 'look' : 'shape';
}

/** Where a thing that stood behind `before` (ids, first to last) stands in a list now: behind the last of them that is still there. */
export function placeAfter(list, before) {
  for (let i = before.length - 1; i >= 0; i--) {
    const at = list.findIndex(x => x.id === before[i]);
    if (at >= 0) return at + 1;
  }
  return 0;
}

/** About how many bytes a content takes as JSON (umlauts count double): quick, for limits and pauses, not to the byte. */
export function sizeOf(value) {
  if (typeof value === 'string') return value.length + 2 + (value.length < 4096 ? (value.match(/[^\x00-\x7f]/g) || []).length : 0);
  if (Array.isArray(value)) return value.reduce((n, v) => n + sizeOf(v) + 1, 2);
  if (isObject(value)) return Object.keys(value).reduce((n, key) => n + (value[key] === undefined ? 0 : key.length + 4 + sizeOf(value[key])), 2);
  return value === null || value === undefined ? 4 : String(value).length;
}

/** What is wrong with a content the server would refuse, before it is taken (null: fine). The server has the last word (StudioContent.cs). */
export function problemOf(content, limit = Infinity) {
  const ids = new Set();
  for (const f of content.features) {
    if (typeof f?.id !== 'string' || !f.id || ids.has(f.id)) return 'ids';
    ids.add(f.id);
  }
  return limit < Infinity && sizeOf(content) > limit ? 'large' : null;
}
