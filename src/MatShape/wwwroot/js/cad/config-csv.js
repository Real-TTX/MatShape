/* MatShape – the table of the configurations as a CSV file, for Excel and back: one line per configuration, one column per value; a switch and "is the feature in it" are 1 or 0, an empty
   cell means the same as in Default, a dash no value at all. A file is read by the names: a line whose name is there changes that configuration, a new name is a new one, and a column
   that is not in the table yet is taken in when its name says what it is. What cannot be found is reported, nothing is guessed. No DOM. */

import { columnsOf } from './configure.js';
import { addColumn, addRow, cellText, cellValue, choices, defaultOf, kindOfColumn, ownOf, setCell } from './config-table.js';
import { cut } from './util.js';

/** The lines and cells of a CSV text; the separator is the one the first line has most of. */
export function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, ''), first = clean.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
  const mark = [';', '\t', ','].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0], lines = [[]];
  let cell = '', quoted = false;
  const put = () => { lines[lines.length - 1].push(cell); cell = ''; };
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) { if (c !== '"') cell += c; else if (clean[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === mark) put();
    else if (c === '\n') { put(); lines.push([]); }
    else if (c !== '\r') cell += c;
  }
  put();
  return lines.filter(line => line.some(x => x.trim()));
}

/** Excel takes a text that begins like a formula for one: it gets an apostrophe in front, which goes away again when the file is read. */
const write = v => { const s = String(v ?? ''); return `"${(/^[=+\-@]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
const read = s => s.trim().replace(/^'(?=[=+\-@])/, '').trim();

/** The headings of columns, each of them once: two features of the same name get their id behind it. */
function headings(columns, caption) {
  const count = new Map();
  for (const col of columns) count.set(caption(col), (count.get(caption(col)) || 0) + 1);
  return new Map(columns.map(col => [col.id, count.get(caption(col)) > 1 ? `${caption(col)} [${col.feature}]` : caption(col)]));
}

/** words: { head: "Configuration", standard: "Default", caption(col) }. */
export function toCsv(content, words) {
  const columns = columnsOf(content), names = headings(choices(content).flatMap(g => g.columns), words.caption), cell = (v, row = null) => (typeof v === 'boolean' ? (v ? '1' : '0') : cellText(row, v));
  const lines = [[words.head, ...columns.map(col => names.get(col.id) || words.caption(col))], [words.standard, ...columns.map(col => cell(defaultOf(content, col)))],
    ...content.configurations.map(c => [c.name, ...columns.map(col => cell(ownOf(c, col), c.id))])];
  return '\uFEFF' + lines.map(line => line.map(write).join(';')).join('\r\n') + '\r\n';
}

const YES = new Set(['1', 'yes', 'ja', 'true', 'wahr', 'on', 'an', 'x']), NO = new Set(['0', 'no', 'nein', 'false', 'falsch', 'off', 'aus']);
/** A text as a switch: true, false, or null when it is neither. */
export const switchOf = text => { const s = String(text).trim().toLowerCase(); return YES.has(s) ? true : NO.has(s) ? false : null; };
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Takes a file over into the content: { rows, added (new ones), unknown: [headings], wrong: [cells that cannot be a switch] }, or null when it is no such table. makeId(): an id for a row. */
export function fromCsv(content, text, words, makeId) {
  const [head, ...lines] = parseCsv(text);
  if (!head || head.length < 2 || !lines.length) return null;
  const all = [...columnsOf(content), ...choices(content).flatMap(g => g.columns)].filter((col, i, list) => list.findIndex(x => x.id === col.id) === i), names = headings(all, words.caption);
  const columns = head.slice(1).map(h => all.find(col => same(names.get(col.id), read(h))) || null), out = { rows: 0, added: 0, unknown: head.slice(1).filter((h, i) => !columns[i] && h.trim()), wrong: [] };
  if (!columns.some(Boolean)) return null;
  content.configurations ||= [];
  const rows = lines.filter(line => read(line[0] || '')).map(line => {
    const name = cut(read(line[0]), 120), there = content.configurations.find(c => same(c.name, name));
    if (there || same(name, words.standard)) return { line, id: there?.id ?? null };
    const id = makeId();
    addRow(content, id, name);
    out.added++;
    return { line, id };
  });
  columns.forEach(col => { if (col) addColumn(content, col); });
  for (const { line, id } of rows) {
    out.rows++;
    columns.forEach((col, i) => {
      if (!col) return;
      const value = read(line[i + 1] || ''), flag = kindOfColumn(content, col) === 'flag';
      if (!value) { if (id !== null && line.length > i + 1) setCell(content, id, col, null); return; }
      if (!flag) setCell(content, id, col, cellValue(id, value));
      else if (switchOf(value) !== null) setCell(content, id, col, switchOf(value));
      else out.wrong.push(value);
    });
  }
  return out;
}
