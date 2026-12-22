/* MatShape – configurations: variants of one Part Studio (small, medium, large; with and without a handle). A configuration changes what features are asked with, never the features
   themselves: the content keeps them once, and the variant that is wanted is put in just before the kernel runs. No DOM.

     content.configurations = [{ id, name,
         values: { "<name of a #variable>": "expression" },             another value for a variable
         params: { "<feature>": { "<parameter>": "expression" } },      another value for a field of a feature (texts, numbers and switches only)
         off: ["<feature>"], on: ["<feature>"] }]                       features left out, or taken in although they are suppressed
     content.configuration = the id of the one that is shown; null: the Part Studio as it is written ("Default")
   null instead of a value: the same as in Default (the column of the table is there, the row says nothing of its own).

   The store and the server know the content as above. The editor works on it as the active configuration shows it: worn(content) puts its values into the features and notes in
   feature.base what they were, so the list, a dialog and its handles show and change the variant that is in the view; bare(content) takes it off again and gives everything that was changed
   there to the row of the configuration. app.js puts it on when a content is taken and off when it is given to the store (settled), nobody else has to know about it. */

import { isVariableName } from './expr.js';
import { renameUses } from './variables.js';

/** The configuration with an id, or null (also when it is gone). */
export const configurationOf = (content, id = content?.configuration) => (id && Array.isArray(content?.configurations) ? content.configurations.find(c => c?.id === id) || null : null);

/** What a configuration can hold: a text, a number, a switch. */
export const plain = v => ['string', 'number', 'boolean'].includes(typeof v);
const given = v => plain(v) && String(v).trim() !== '';

/** The content with a configuration put in (id null: Default): features that differ are new objects, everything else is the same. What comes out has no configurations any more, so nobody puts in the
    active one afterwards; when there is nothing to put in it is the content itself. */
export function configured(written, id = written?.configuration) {
  const content = bare(written), c = configurationOf(content, id), { configurations, configuration, ...rest } = content;
  if (!c) return configurationOf(content) ? rest : content;
  const off = new Set(c.off || []), on = new Set(c.on || []);
  const features = (content.features || []).map(f => {
    let params = f.params;
    const value = f.type === 'variable' ? c.values?.[params?.name] : undefined;
    if (given(value)) params = { ...params, value: String(value) };
    const own = c.params?.[f.id];
    // only what the feature has, and only values: a configuration never puts in references or bodies
    if (own) for (const [key, v] of Object.entries(own)) if (plain(v) && plain(params?.[key]) && typeof v === typeof params[key]) params = { ...params, [key]: v };
    const suppressed = off.has(f.id) || (!on.has(f.id) && !!f.suppressed), same = suppressed === !!f.suppressed;
    return params === f.params && same ? f : { ...f, params, ...(same ? null : { suppressed }) };
  });
  return { ...rest, features };
}

/** What the configurations differ in, the columns of their table: [{ id, kind: 'value' (of a variable) | 'use' (is the feature in it?) | 'param', name?, feature, key? }], the variables first, then
    feature by feature. What is said about things that are gone is no column. */
export function columnsOf(content) {
  const list = (Array.isArray(content?.configurations) ? content.configurations : []).filter(c => c && typeof c === 'object'), out = [], named = new Set();
  if (!list.length) return out;
  const features = content.features || [], use = new Set(list.flatMap(c => [...(c.off || []), ...(c.on || [])]));
  for (const f of features) {
    const name = f.type === 'variable' && f.params?.name;
    if (!name || named.has(name) || !list.some(c => c.values && name in c.values)) continue;
    named.add(name);
    out.push({ id: `value:${name}`, kind: 'value', name, feature: f.id, key: 'value' });
  }
  for (const f of features) {
    if (use.has(f.id)) out.push({ id: `use:${f.id}`, kind: 'use', feature: f.id });
    for (const key of new Set(list.flatMap(c => Object.keys(c.params?.[f.id] || {})))) if (plain(f.params?.[key])) out.push({ id: `param:${f.id}:${key}`, kind: 'param', feature: f.id, key });
  }
  return out;
}

// ---- the content as the active configuration shows it ----------------------------------------------------------------------------------------------------------

/**
 * The features with the values of the configuration that is shown: feature.base = { of, name (of the configuration), variable? (its name now), params: { key: [Default, shown] },
 * suppressed: [Default, shown] } tells the ones that differ. id: another configuration than the active one is shown (somebody who only looks). Without configurations it is the content itself.
 */
export function worn(written, id = written?.configuration ?? null) {
  let content = bare(written);
  if ((content.configuration ?? null) !== id) content = { ...content, configuration: id };
  const c = configurationOf(content);
  if (!c) return content;
  const marks = new Map(), mark = id2 => { if (!marks.has(id2)) marks.set(id2, { keys: new Set(), use: false }); return marks.get(id2); };
  for (const col of columnsOf(content)) {
    if (col.kind === 'value') content.features.filter(f => f.type === 'variable' && f.params?.name === col.name).forEach(f => mark(f.id).keys.add('value'));
    else if (col.kind === 'use') mark(col.feature).use = true;
    else mark(col.feature).keys.add(col.key);
  }
  const shown = configured(content).features;
  return {
    ...content,
    features: content.features.map((f, i) => {
      const m = marks.get(f.id), now = shown[i];
      if (!m) return f;
      const base = { of: c.id, name: c.name || '', params: Object.fromEntries([...m.keys].map(key => [key, [f.params[key], now.params[key]]])) };
      if (f.type === 'variable') base.variable = f.params.name;
      if (m.use) base.suppressed = [f.suppressed ?? null, !!now.suppressed];
      return { ...now, base };
    }),
  };
}

/** The content as it is stored: the features with their own values again. What was changed in a feature while a configuration showed it goes into the row of this configuration. */
export function bare(content) {
  if (!content?.features?.some(f => f?.base)) return content;
  const rows = new Map(), out = { ...content };
  const row = id => {
    if (!rows.has(id)) { const c = configurationOf(content, id); rows.set(id, c && { ...c, values: { ...c.values }, params: { ...c.params }, off: [...(c.off || [])], on: [...(c.on || [])] }); }
    return rows.get(id);
  };
  out.features = content.features.map(f => {
    if (!f?.base) return f;
    const { base, ...feature } = f, params = { ...f.params };
    for (const [key, [own, shown]] of Object.entries(base.params || {})) {
      const now = params[key], c = plain(now) && now !== shown ? row(base.of) : null;
      if (now !== undefined) params[key] = own;
      if (c && base.variable) c.values[base.variable] = now;
      else if (c) c.params[f.id] = { ...c.params[f.id], [key]: now };
    }
    feature.params = params;
    if (base.suppressed) {
      const [own, shown] = base.suppressed, c = !!f.suppressed !== shown ? row(base.of) : null;
      if (c) setUse(c, f.id, !f.suppressed);
      if (own === null) delete feature.suppressed; else feature.suppressed = own;
    }
    return feature;
  });
  if ([...rows.values()].some(Boolean)) out.configurations = content.configurations.map(c => rows.get(c?.id) || c);
  return out;
}

/** Is a feature part of a configuration? Said for this configuration, whatever Default does. */
export function setUse(c, feature, used) {
  c.off = (c.off || []).filter(x => x !== feature);
  c.on = (c.on || []).filter(x => x !== feature);
  (used ? c.on : c.off).push(feature);
}

/** The content the editor worked on, ready for the store: every value where it belongs, a variable that got another name renamed everywhere it is used, nothing about things that are
    gone. before: the content the work began with. */
export function settled(work, before) {
  const content = bare(work), old = new Map((before?.features || []).filter(f => f.type === 'variable').map(f => [f.id, f.params?.name]));
  for (const f of content.features) {
    const from = old.get(f.id), to = f.type === 'variable' ? f.params?.name : null;
    if (!from || from === to || !isVariableName(to) || content.features.some(x => x !== f && x.type === 'variable' && x.params?.name === to)) continue;
    renameVariable(content, from, to, content.features.some(x => x.type === 'variable' && x.params?.name === from));
    renameUses(content, f.id, from);
  }
  tidy(content);
  return content;
}

// ---- keeping it in order ------------------------------------------------------------------------------------------------------------------------------------------

/** What a configuration says about things that are gone is taken out of it (after features were deleted, variables renamed). True when something was. */
export function tidy(content) {
  if (!Array.isArray(content.configurations)) return false;
  const ids = new Set(content.features.map(f => f.id)), names = new Set(content.features.filter(f => f.type === 'variable').map(f => f.params?.name));
  let changed = false;
  const pick = (object, good) => { const kept = Object.entries(object || {}).filter(([k]) => good.has(k)); if (kept.length !== Object.keys(object || {}).length) changed = true; return Object.fromEntries(kept); };
  const list = (ids2, good) => { const kept = (ids2 || []).filter(x => good.has(x)); if (kept.length !== (ids2 || []).length) changed = true; return kept; };
  const next = content.configurations.map(c => ({ ...c, values: pick(c.values, names), params: pick(c.params, ids), off: list(c.off, ids), on: list(c.on, ids) }));
  if (changed) content.configurations = next;
  if (content.configuration && !content.configurations.some(c => c.id === content.configuration)) { content.configuration = null; changed = true; }
  return changed;
}

/** A variable got another name: the configurations go with it. shared: another variable still has the old one, and what they say counts for both. */
export function renameVariable(content, before, after, shared = false) {
  for (const c of content.configurations || []) if (c.values && before in c.values) { c.values[after] = c.values[before]; if (!shared) delete c.values[before]; }
}

// ---- two people changed the same configuration (merge.js) -----------------------------------------------------------------------------------------------------------

/** A configuration value by value: { name, "values:<variable>", "params:<feature>:<parameter>", "use:<feature>" }, so that two changes meet only where they are about the same cell. */
export function flat(c) {
  if (!c || typeof c !== 'object') return c;
  const { values, params, off, on, ...out } = c;
  for (const [name, v] of Object.entries(values || {})) out[`values:${name}`] = v;
  for (const [f, own] of Object.entries(params || {})) for (const [key, v] of Object.entries(own || {})) out[`params:${f}:${key}`] = v;
  for (const f of on || []) out[`use:${f}`] = true;
  for (const f of off || []) out[`use:${f}`] = false;
  return out;
}

/** The configuration of such values. */
export function unflat(cells) {
  if (!cells || typeof cells !== 'object') return cells;
  const out = { values: {}, params: {}, off: [], on: [] };
  for (const [key, v] of Object.entries(cells)) {
    const [kind, a, b] = key.split(':');
    if (a === undefined) out[key] = v;
    else if (kind === 'values') out.values[a] = v;
    else if (kind === 'params') out.params[a] = { ...out.params[a], [b]: v };
    else out[v ? 'on' : 'off'].push(a);
  }
  return out;
}
