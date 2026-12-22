/* MatShape – the table of the configurations as data: what stands in a cell, and every change of rows and columns (config-panel.js shows it, config-csv.js reads and writes it as a file).
   A row is a configuration, or null for the Part Studio itself ("Default"); a column is what columnsOf (configure.js) gives. A cell without a value of its own means the same as in Default.
   Everything here works on the content as it is stored (bare), and changes the one it is given. No DOM. */

import { columnsOf, configurationOf, configured, plain, setUse } from './configure.js';
import { configurable, fieldOf, startValue } from './config-params.js';
import { errorOf, known, valueOf } from './variables.js';

/** What a column takes: a kind of fields.js, or "flag" (a switch, also whether a feature is in it). */
export function kindOfColumn(content, col) {
  if (col.kind === 'use') return 'flag';
  if (col.kind === 'value') return 'variable';
  return fieldOf(content.features.find(f => f.id === col.feature), col.key).kind;
}

/** What Default says: a text, or true and false for a switch. */
export function defaultOf(content, col) {
  const f = content.features.find(x => x.id === col.feature);
  return col.kind === 'use' ? !f?.suppressed : f?.params?.[col.key];
}

/** What a row says itself, null when it leaves it to Default; '' for a value that may be left out and is left out here. */
export function ownOf(c, col) {
  if (col.kind === 'use') return c.off?.includes(col.feature) ? false : c.on?.includes(col.feature) ? true : null;
  const v = col.kind === 'value' ? c.values?.[col.name] : c.params?.[col.feature]?.[col.key];
  if (typeof v !== 'string' || v.trim()) return plain(v) ? v : null;
  // (a variable is never without a value)
  return col.kind === 'param' ? '' : null;
}

/** What stands in a cell: nothing when the row leaves it to Default, a dash when it says "no value". */
export const cellText = (row, value) => (value === null || value === undefined ? '' : value === '' && row !== null ? '–' : String(value));

/** The value of a text in a cell, the other way round. The row Default has nothing it could leave it to. */
export const cellValue = (row, text) => (/^[-–]$/.test(text) ? '' : text === '' && row !== null ? null : text);

/** Writes a cell. row: the id of a configuration, null for the Part Studio itself. value null: the same as in Default. */
export function setCell(content, row, col, value) {
  if (row === null) {
    const f = content.features.find(x => x.id === col.feature);
    if (!f || value === null) return;
    if (col.kind === 'use') f.suppressed = !value; else f.params[col.key] = value;
    return;
  }
  const c = configurationOf(content, row);
  if (!c) return;
  if (col.kind === 'use') { if (value === null) { c.off = (c.off || []).filter(x => x !== col.feature); c.on = (c.on || []).filter(x => x !== col.feature); } else setUse(c, col.feature, value); }
  else if (col.kind === 'value') c.values = { ...c.values, [col.name]: value };
  else c.params = { ...c.params, [col.feature]: { ...c.params?.[col.feature], [col.key]: value } };
}

/** A new column: every row has it and says the same as Default until it gets a value. */
export function addColumn(content, col) {
  if (columnsOf(content).some(x => x.id === col.id)) return;
  const f = content.features.find(x => x.id === col.feature);
  if (!f) return;
  // a field the dialog was never opened with is not in the feature yet: there would be nothing to put a value in place of
  if (col.kind === 'param' && f.params[col.key] === undefined) f.params[col.key] = startValue(fieldOf(f, col.key), f.params);
  for (const c of content.configurations || []) setCell(content, c.id, col, col.kind === 'use' ? !f.suppressed : null);
}

export function removeColumn(content, col) {
  for (const c of content.configurations || []) {
    if (col.kind === 'use') setCell(content, c.id, col, null);
    else if (col.kind === 'value') delete c.values?.[col.name];
    else if (c.params?.[col.feature]) { delete c.params[col.feature][col.key]; if (!Object.keys(c.params[col.feature]).length) delete c.params[col.feature]; }
  }
}

/** A name nobody has: "Large", "Large 2", … */
export function freeName(content, name) {
  const names = new Set((content.configurations || []).map(c => c.name)), [, base] = name.match(/^(.*?)(?: \d+)?$/);
  if (!names.has(name)) return name;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** A new row behind the one it is a copy of (from: its id; null: all as in Default, at the end). */
export function addRow(content, id, name, from = null) {
  const list = content.configurations ||= [], at = list.findIndex(c => c.id === from), source = list[at];
  const row = { id, name: freeName(content, name), values: { ...source?.values }, params: Object.fromEntries(Object.entries(source?.params || {}).map(([f, own]) => [f, { ...own }])), off: [...(source?.off || [])], on: [...(source?.on || [])] };
  const columns = columnsOf(content);
  list.splice(at < 0 ? list.length : at + 1, 0, row);
  if (!source) for (const col of columns) setCell(content, id, col, col.kind === 'use' ? defaultOf(content, col) : null);
}

export function removeRow(content, id) {
  content.configurations = content.configurations.filter(c => c.id !== id);
  if (content.configuration === id) content.configuration = null;
}

export function moveRow(content, id, by) {
  const list = content.configurations, from = list.findIndex(c => c.id === id), to = from + by;
  if (from >= 0 && list[to]) [list[from], list[to]] = [list[to], list[from]];
}

/** Everything that can become a column, by feature: [{ feature, columns: [{ …, field? }] }]; the variables come first, each in a group of its own. */
export function choices(content) {
  const out = [], names = new Set(), features = content.features;
  for (const f of features) {
    const name = f.type === 'variable' && f.params?.name;
    if (name && !names.has(name)) { names.add(name); out.push({ feature: f, columns: [{ id: `value:${name}`, kind: 'value', name, feature: f.id, key: 'value' }] }); }
  }
  for (const f of features) {
    if (f.type === 'variable') continue;
    out.push({ feature: f, columns: [{ id: `use:${f.id}`, kind: 'use', feature: f.id }, ...configurable(f).map(field => ({ id: `param:${f.id}:${field.key}`, kind: 'param', feature: f.id, key: field.key }))] });
  }
  return out;
}

/** Reads the cells: value(row, col, text) gives { value } or { error: [key, …args] } for a text in this cell (what the row says itself, when none is given), with the variables as this
    row has them. */
export function reader(content, unit = 1) {
  const rows = new Map(), format = content.format || 1;
  const variables = (row, feature) => {
    if (!rows.has(row)) rows.set(row, { content: configured(content, row || null), known: new Map() });
    const r = rows.get(row);
    if (!r.known.has(feature)) r.known.set(feature, known(r.content, feature, unit));
    return r.known.get(feature);
  };
  return (row, col, text) => {
    const kind = kindOfColumn(content, col);
    if (kind === 'flag' || kind === 'text') return { value: null };
    try { return { value: valueOf(kind, String(text ?? ''), variables(row, col.feature), unit, format) }; } catch (e) { return { error: errorOf(e) }; }
  };
}
