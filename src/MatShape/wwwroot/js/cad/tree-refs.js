/* MatShape – what a feature is built on: every way in which the parameters of a feature name another one. The list of the features moves, deletes and explains with it (tree.js).
     sketch, path, sketches, features, parts, targets, tools, scope …     the id of a feature, or of a part
     { kind: 'plane', id }, { sketch, entity }, { part, face }, { part, faces: [a, b] }, { part, vertex, faces }      planes, curves and points, faces, edges, corners
     "f3", "f3.2", "f3.e7-2", "f1~f4.1"      a part is called after the feature that made it, and after a "~" the one that split it
     "f3:end", "f9:in:f3:side:e2", "p2/f3:end/1"     a face is called after the feature that made it, with the ones that shelled or copied it before it
     "#width / 2"                                    a variable: the last one of that name before the feature counts
   Kinds of features this does not know are read the same way. What a feature without a list of parts does to all parts (scope: null) is no reference: it works with whatever is there.
   A dialog keeps what was chosen before another way of working was taken (the face an extrusion ended at, when it has a depth now): the kernel does not look at it, so it is no reference.
   The rows of the configurations name variables too, whichever of them is shown: linksIn(content) counts them all.
   No DOM: tested in Node (tests/js/tree-refs.test.mjs) for every kind of FEATURES. */

/** Parameters that hold no reference: words and numbers, regions of the own sketch, pictures and bodies (they are long). */
const WORDS = new Set(['op', 'kind', 'end', 'end2', 'mode', 'keep', 'name', 'file', 'detail', 'thinSide', 'standard', 'size', 'unit', 'image', 'bodies', 'profiles', 'at', 'near', 'frame', 'key', 'entity', 'k', 't']);

/** Parameters of a sketch: its curves and what holds them name each other; only the plane, what was taken from the model and the values of the dimensions lead out of it. */
const SKETCH = { plane: (v, read) => read(v, 'plane'), entities: (v, read) => (v || []).forEach(e => e?.from && read(e.from, 'from')), cons: (v, read, formula) => (v || []).forEach(c => formula(c?.value)), dims: (v, read, formula) => (v || []).forEach(c => formula(c?.value)) };

/** Parameters whose text is an axis of the model ("z"), a thing of the own sketch or a value; as an object they are a reference like any other. */
const OWN = new Set(['axis', 'dir', 'dir2', 'points', 'value']);

import { counts } from './config-params.js';
import { bare } from './configure.js';

const changes = p => (p.op || 'new') !== 'new', second = p => !!p.second, kind = (first, ...of) => p => of.includes(p.kind || first), by = (...of) => p => of.includes(p.by || 'plane');
/** When a reference counts, by the kind of feature and the parameter; what is not here always does. */
const WHEN = {
  extrude: { endFace: p => p.end === 'face', endFace2: p => !!p.second && p.end2 === 'face', faces: p => !p.thin, scope: changes },
  revolve: { scope: changes }, thicken: { scope: changes }, loft: { scope: changes },
  sweep: { scope: changes, path: p => !p.curves?.length },
  plane: { base: kind('offset', 'offset', 'mid', 'angle', 'parallel', 'tangent'), base2: kind('offset', 'mid'), axis: kind('offset', 'angle'), points: kind('offset', 'points'), point: kind('offset', 'parallel'), face: kind('offset', 'tangent'), curve: kind('offset', 'normal') },
  axis: { ref: kind('line', 'line'), points: kind('line', 'points'), base: kind('line', 'planes', 'normal'), base2: kind('line', 'planes'), point: kind('line', 'normal') },
  point: { point: kind('point', 'point'), ref: kind('point', 'centre'), points: kind('point', 'between'), curve: kind('point', 'curve'), axis: kind('point', 'cross'), base: kind('point', 'cross') },
  helix: { face: kind('face', 'face'), circle: kind('face', 'circle'), axis: kind('face', 'axis') },
  curve: { points: kind('points', 'points'), curves: kind('points', 'path'), sketch: kind('points', 'projected'), faces: kind('points', 'projected') },
  split: { plane: by('plane'), face: by('face'), sketch: by('sketch') },
  lpattern: { dir2: second, distance2: second, count2: second },
  fpattern: { dir: kind('linear', 'linear'), dir2: p => second(p) && kind('linear', 'linear')(p), axis: kind('linear', 'circular'), curves: kind('linear', 'curve') },
};

const VARIABLE = /#([A-Za-z_][A-Za-z0-9_]*)/g;

/** The features in the name of a part: the one that made it and the ones that split it. */
const ofPart = id => String(id).split('~').map(x => x.split('.')[0]);

/** The features in the name of a face: everything that stands before a ":". */
const ofFace = name => String(name).split(':').slice(0, -1).flatMap(x => x.split('/')).flatMap(ofPart);

/** What one feature names: { features: Set of ids (not checked: ask whether they are in the list), variables: Set of names }. */
export function referencesOf(feature) {
  const features = new Set(), variables = new Set();
  const add = ids => ids.forEach(id => { if (id && id !== feature.id) features.add(id); });
  const formula = text => { if (typeof text === 'string') for (const m of text.matchAll(VARIABLE)) variables.add(m[1]); };

  function read(value, key) {
    if (typeof value === 'string') {
      if (value.includes('#')) formula(value);
      else if (key === 'face' || key === 'faces') add(ofFace(value));
      // a number is a value, never an id
      else if (!OWN.has(key) && !/^[-+.\d]/.test(value)) add(ofPart(value));
    } else if (Array.isArray(value)) value.forEach(x => read(x, key));
    // things of another tab have ids of their own, which may be the same (a tab that was duplicated)
    else if (value && typeof value === 'object' && value.studio === undefined) for (const [k, v] of Object.entries(value)) if (!WORDS.has(k)) read(v, k);
  }

  const params = feature.params || {};
  if (feature.type === 'sketch') for (const [key, value] of Object.entries(params)) SKETCH[key]?.(value, read, formula);
  // a figure is made of blocks of its own
  else if (feature.type === 'figure') formula(params.scale);
  else for (const [key, value] of Object.entries(params)) {
    // "at" is the place where something was picked, and of a plane or a point the way along a curve
    if ((!WORDS.has(key) || (key === 'at' && typeof value === 'string')) && (WHEN[feature.type]?.[key]?.(params) ?? counts(feature.type, key, params))) read(value, key);
  }
  return { features, variables };
}

/** linksOf() for a content as it is worked on: the values of the features themselves and those of every configuration. */
export function linksIn(content) { const { features, configurations } = bare(content); return linksOf(features, configurations); }

/** Which feature uses which: Map(id -> { uses: [ids], usedBy: [ids] }) in the order of the list. A variable that is there twice counts from where it stands. */
export function linksOf(features, configurations = []) {
  const at = new Map(features.map((f, i) => [f.id, i])), links = new Map(features.map(f => [f.id, { uses: [], usedBy: [] }]));
  const named = new Map();
  features.forEach((f, i) => { if (f.type === 'variable' && f.params?.name) named.set(f.params.name, [...(named.get(f.params.name) || []), i]); });
  /** A feature as each of the configurations has it. */
  const variants = f => [f, ...(configurations || []).flatMap(c => {
    const own = f.type === 'variable' ? { value: c?.values?.[f.params?.name] } : c?.params?.[f.id], given = Object.entries(own || {}).filter(([, v]) => v !== null && v !== undefined);
    return given.length ? [{ ...f, params: { ...f.params, ...Object.fromEntries(given) } }] : [];
  })];
  features.forEach((f, i) => {
    const found = variants(f).map(referencesOf), uses = new Set(found.flatMap(x => [...x.features]).filter(id => at.has(id)));
    for (const name of new Set(found.flatMap(x => [...x.variables]))) {
      const all = named.get(name) || [], on = all.filter(j => !features[j].suppressed), from = on.length ? on : all, j = from.filter(x => x < i).at(-1) ?? from.find(x => x > i);
      if (j !== undefined) uses.add(features[j].id);
    }
    links.get(f.id).uses = [...uses].sort((a, b) => at.get(a) - at.get(b));
  });
  for (const f of features) for (const id of links.get(f.id).uses) links.get(id).usedBy.push(f.id);
  return links;
}

/** Everything these features lead to in one direction ('uses' or 'usedBy'), over any number of steps; without themselves. */
export function reach(links, ids, way) {
  const found = new Set(), queue = [...ids];
  while (queue.length) for (const id of links.get(queue.pop())?.[way] || []) if (!found.has(id)) { found.add(id); queue.push(id); }
  ids.forEach(id => found.delete(id));
  return found;
}

/** Features that would stand before something they use, in an order of ids: [{ id, uses: [ids that come too late] }]. */
export function tooEarly(order, links) {
  const at = new Map(order.map((id, i) => [id, i]));
  return order.map(id => ({ id, uses: (links.get(id)?.uses || []).filter(x => at.get(x) > at.get(id)) })).filter(x => x.uses.length);
}
