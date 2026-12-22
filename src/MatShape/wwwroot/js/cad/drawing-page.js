/* MatShape – what a drawing in the page needs besides its sheet: the words and values of the title block and of the parts list in the language of the page, the files, and the lines of a
   note or a preview as elements over the sheet. Used by the drawing tab (drawingeditor.js) and the dialog (drawingdialog.js). */

import { compose, emptySheet } from './drawing-compose.js';
import { contourDxf, pathOf, toDxf, toPdf, toSvg } from './drawing-files.js';
import { dimensionUnit, numbers } from './drawing-text.js';
import { faceKey } from './model.js';
import { download, fileName, t } from './util.js';

const SVGNS = 'http://www.w3.org/2000/svg';
export const language = () => document.documentElement.lang || 'en';
/** Today as it is kept in a drawing. */
export const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(v => String(v).padStart(2, '0')).join('-'); };
const dateText = s => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(language(), { day: '2-digit', month: '2-digit', year: 'numeric' }) : s || ''; };
export const massText = g => (g === null || g === undefined ? '' : g >= 1000 ? `${numbers({ lang: language() }).raw(g / 1000, 2)} kg` : `${numbers({ lang: language() }).raw(g, 1)} g`);

/** The name under a view. */
export const viewName = (d, key) => {
  const s = (d.sections || []).find(x => x.id === key);
  return s ? t('Drawing.View.SectionOf', s.letter) : t('Drawing.View.' + key);
};

/** What drawing-compose.js wants to know. host: { name(), modelName(), person(), units() }; page: [number, of]. */
export function infoOf(d, book, host, page = [1, 1]) {
  const b = d.block || {}, unit = dimensionUnit(d.unit, host.units());
  return {
    lang: language(), unit, page, label: key => viewName(d, key),
    labels: Object.fromEntries(['Title', 'Number', 'Revision', 'Material', 'Mass', 'Scale', 'Units', 'Sheet', 'By', 'Date', 'Model', 'Tolerance', 'Projection'].map(k => [k[0].toLowerCase() + k.slice(1), t('Drawing.Block.' + k)])),
    values: { title: d.title || host.name(), number: b.number || '', revision: b.revision || '', material: b.material || book?.material || '', mass: b.mass || massText(book?.mass), units: unit, by: b.by ?? host.person(), date: dateText(b.date || today()), model: host.modelName(), tolerance: b.tolerance || '' },
  };
}

/** A sheet ready to be shown: with its parts list, or empty with a sentence. */
export function sheetOf(d, book, host, page) {
  const info = infoOf(d, book, host, page);
  if (!book?.parts) return { sheet: emptySheet(d, info, t(book?.missing ? 'Drawing.SourceGone' : 'Drawing.Empty')), empty: true };
  if (!book.views.some(v => v.box)) return { sheet: emptySheet(d, info, t('Drawing.NoViews')), empty: true };
  const list = { head: ['Item', 'Count', 'Name', 'Material', 'Mass'].map(k => t('Drawing.List.' + k)), rows: book.rows.map(r => [String(r.item), String(r.count), r.name, r.material, massText(r.mass)]) };
  const sheet = compose(d, { ...book, list }, info);
  return sheet ? { sheet } : { sheet: emptySheet(d, info, t('Drawing.TooBig')), empty: true };
}

/** Saves sheets as a file: a PDF has them all, the others the one that is shown. */
export function saveSheets(kind, sheets, name, shown = 0) {
  if (kind === 'pdf') download(fileName(name, kind), toPdf(sheets, name), 'application/pdf');
  else if (kind === 'svg') download(fileName(name, kind), toSvg(sheets[shown]), 'image/svg+xml');
  else if (kind === 'dxf') download(fileName(name, kind), toDxf(sheets[shown]), 'application/dxf');
}

/**
 * The outline of a flat face at 1:1 as a DXF for a laser or water jet: the text of the file, or null when the face is not flat. kernel: the KernelClient, part: of a result, face: the
 * number of the face in the mesh of the part (as a pick gives it), at: a point on it.
 */
export async function faceDxf(kernel, part, face, at = null) {
  const { border } = await kernel.views([part], { border: { part: 0, face: part.exact ? faceKey(kernel, face) : face, at } });
  return border?.length ? contourDxf(border) : null;
}

/** The sheet as an element. */
export function svgOf(sheet) { return document.importNode(new DOMParser().parseFromString(toSvg(sheet), 'image/svg+xml').documentElement, true); }

/** Puts lines and lettering of a sheet into a group, all in one colour: a preview, the chosen note. */
export function showPrims(group, prims, colour, width = 0.3) {
  const add = (name, attrs, text) => { const n = document.createElementNS(SVGNS, name); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text !== undefined) n.textContent = text; group.append(n); };
  for (const p of prims) {
    if (p.k === 'curve') add('path', { d: pathOf(p.c), fill: 'none', stroke: colour, 'stroke-width': p.style === 'visible' ? Math.max(width, 0.5) : width, 'stroke-linecap': 'round' });
    else if (p.k === 'tri') add('path', { d: `M${p.pts.map(q => q.map(v => v.toFixed(3)).join(' ')).join('L')}Z`, fill: colour });
    else add('text', { x: p.p[0], y: p.p[1], 'font-size': p.size, 'text-anchor': p.anchor, fill: colour, 'font-family': 'Helvetica, Arial, sans-serif', ...(p.bold ? { 'font-weight': 'bold' } : {}), ...(p.rot ? { transform: `rotate(${-p.rot} ${p.p[0]} ${p.p[1]})` } : {}) }, p.text);
  }
}
