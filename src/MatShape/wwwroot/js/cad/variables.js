/* MatShape – the variables of a Part Studio as data. A variable is a feature of the list (type "variable": params.name, params.value, and a description beside its name), known from where it
   stands: what comes after it may use it, and a second one of the same name replaces it from there on. So the order counts, and every question here is about a place in the list: what a
   variable is worth, who uses it, where a new one belongs. The configurations (configure.js) have expressions of their own, which stand where their feature stands. No DOM. */

import { ExprError, errorKey, evalAngle, evalLength, evalNumber, evalVariable, isVariableName } from './expr.js';

/** Texts of a feature that are no expressions: a "#" in them is a colour or a word. */
const WORDS = new Set(['name', 'color', 'text', 'src', 'file', 'font', 'image', 'bodies', 'id']);
const isVariable = f => f?.type === 'variable';

/** The names a text uses: "#w / 2 + #h" -> w, h. */
export const namesIn = text => (typeof text === 'string' ? [...text.matchAll(/#([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]) : []);
const uses = (text, name) => typeof text === 'string' && text.includes('#') && namesIn(text).includes(name);

/** Visits every expression of the parameters of a feature: fn(object, key, text). */
function expressions(value, fn) {
  if (value === null || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    const v = value[key];
    if (typeof v === 'string') { if (!WORDS.has(key) && v.includes('#')) fn(value, key, v); } else if (Array.isArray(value) || !WORDS.has(key)) expressions(v, fn);
  }
}

// ---- values ---------------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * Every variable of the list with its value where it stands: [{ id, index, name, text, description, off (suppressed), v, d } or { …, error: [key, …args] }]. content: with the
 * configuration put in (configured, worn). unit: of the model in mm.
 */
export function variablesOf(content, unit = 1) {
  const known = {}, format = content.format || 1, out = [], names = new Set();
  (content.features || []).forEach((f, index) => {
    if (!isVariable(f)) return;
    const name = f.params?.name || '', text = String(f.params?.value ?? ''), row = { id: f.id, index, name, text, description: f.description || '', off: !!f.suppressed, twice: names.has(name) };
    names.add(name);
    out.push(row);
    try {
      const value = evalVariable(text, known, unit, format);
      Object.assign(row, value);
      if (!isVariableName(name)) row.error = ['Feature.VariableName']; else if (!row.off) known[name] = value;
    } catch (e) { row.error = errorOf(e); }
  });
  return out;
}

/** What the variables are worth in front of a feature: { name: { v, d } } (the end of the list for an id that is not in it). */
export function known(content, id, unit = 1) {
  const at = content.features.findIndex(f => f.id === id), out = {};
  for (const x of variablesOf(at < 0 ? content : { ...content, features: content.features.slice(0, at) }, unit)) if (!x.error && !x.off) out[x.name] = { v: x.v, d: x.d };
  return out;
}

/** The text key of what is wrong with an expression, with its arguments. */
export const errorOf = e => { if (!(e instanceof ExprError)) throw e; return errorKey(e); };

/** The value of an expression of a kind: variable, length, angle, count or number (with "?" it may be empty): { v, d } with lengths in mm; throws ExprError. */
export function valueOf(kind, text, variables, unit = 1, format = 2) {
  const type = kind.replace('?', '');
  if (kind.endsWith('?') && !String(text ?? '').trim()) return null;
  if (type === 'variable') return evalVariable(text, variables, unit, format);
  if (type === 'length') return { v: evalLength(text, variables, unit, format), d: 1 };
  if (type === 'angle') return { v: evalAngle(text, variables, unit, format), d: 0, angle: true };
  const v = evalNumber(text, variables, unit, format);
  return { v: type === 'count' ? Math.round(v) : v, d: 0 };
}

const POWERS = { 2: '²', 3: '³' };
/** A value for people: "25 mm", "4", "30°", "12 mm²". text: the expression it comes from (a number written in degrees is an angle). */
export function shown(value, text, { units, unit, fmt }) {
  if (!value) return '';
  if (value.angle || (value.d === 0 && /(\d|\))\s*(deg|rad)\b/.test(text || ''))) return fmt(value.v) + '°';
  if (!value.d) return fmt(value.v);
  return `${fmt(value.v / unit ** value.d)} ${units}${value.d === 1 ? '' : POWERS[value.d] || '^' + fmt(value.d)}`;
}

// ---- who uses it ------------------------------------------------------------------------------------------------------------------------------------------------------

/** The places in the list where a name means the variable at `index`: everything behind it, up to and with the next variable of this name (which may count on: "#n + 1"). */
function reach(features, index, name) {
  const next = features.findIndex((f, i) => i > index && isVariable(f) && f.params?.name === name);
  return i => i > index && (next < 0 || i <= next);
}

/** The expressions of the configurations at such places: [{ row, object, key, text }]. */
function cells(content, within) {
  const at = new Map(content.features.map((f, i) => [f.id, i])), out = [], add = (row, object, key) => { if (typeof object[key] === 'string') out.push({ row, object, key, text: object[key] }); };
  for (const c of content.configurations || []) {
    for (const name of Object.keys(c?.values || {})) if (content.features.some((f, i) => isVariable(f) && f.params?.name === name && within(i))) add(c, c.values, name);
    for (const f of Object.keys(c?.params || {})) if (at.has(f) && within(at.get(f))) for (const key of Object.keys(c.params[f] || {})) add(c, c.params[f], key);
  }
  return out;
}

/** Where a variable is used: [{ kind: 'feature' | 'configuration', id, name, type? }]. content: as it is stored. */
export function usersOf(content, id) {
  const { features } = content, index = features.findIndex(f => f.id === id), name = features[index]?.params?.name, out = [];
  if (!name) return out;
  const within = reach(features, index, name);
  features.forEach((f, i) => {
    if (!within(i)) return;
    let found = false;
    expressions(f.params, (_, key, text) => { found ||= uses(text, name); });
    if (found) out.push({ kind: 'feature', id: f.id, name: f.name || '', type: f.type });
  });
  for (const c of content.configurations || []) if (cells(content, within).some(x => x.row === c && uses(x.text, name))) out.push({ kind: 'configuration', id: c.id, name: c.name || '' });
  return out;
}

/** The variable has its new name already: everything that uses it by the old one learns it (the content is changed). */
export function renameUses(content, id, from) {
  const { features } = content, index = features.findIndex(f => f.id === id), to = features[index].params.name, within = reach(features, index, from);
  const token = new RegExp(`#${from}(?![A-Za-z0-9_])`, 'g'), put = (object, key, text) => { object[key] = text.replace(token, () => '#' + to); };
  features.forEach((f, i) => { if (within(i)) expressions(f.params, put); });
  cells(content, within).forEach(x => put(x.object, x.key, x.text));
}

// ---- where it stands ---------------------------------------------------------------------------------------------------------------------------------------------------

/** Where a new variable belongs: before the first feature that is no variable, so that everything can use it; behind the variables its own expression needs. */
export function placeFor(content, text = '') {
  const { features } = content, first = features.findIndex(f => !isVariable(f)), needs = new Set(namesIn(text));
  const after = features.reduce((at, f, i) => (isVariable(f) && needs.has(f.params?.name) ? i + 1 : at), 0);
  return Math.max(first < 0 ? features.length : first, after);
}

/** Puts a feature into the list; one that comes to stand at the rollback bar or above it is made. */
export function insertAt(content, index, feature) {
  content.features.splice(index, 0, feature);
  if (content.rollback !== null && content.rollback !== undefined && index <= content.rollback) content.rollback++;
}

/** Moves a variable in front of the variable before it (by: -1) or behind the next one (1). The rollback bar stays before the feature it stands before. False: there is none. */
export function moveVariable(content, id, by) {
  const { features } = content, from = features.findIndex(f => f.id === id);
  let to = from + by;
  while (features[to] && !isVariable(features[to])) to += by;
  if (from < 0 || !features[to]) return false;
  const bar = Number.isInteger(content.rollback) ? features[content.rollback]?.id === id ? features[content.rollback + 1]?.id : features[content.rollback]?.id : null;
  const [f] = features.splice(from, 1);
  features.splice(to, 0, f);
  if (Number.isInteger(content.rollback)) { const at = features.findIndex(x => x.id === bar); content.rollback = at < 0 ? null : at; }
  return true;
}

/** What is wrong with a name for a variable (the text key with its arguments), or null. id: the variable that is to have it. */
export function nameProblem(content, name, id = null) {
  if (!isVariableName(name)) return ['Feature.VariableName'];
  return content.features.some(f => isVariable(f) && f.id !== id && f.params?.name === name) ? ['Var.Twice', name] : null;
}
