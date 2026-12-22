/* Drawings in Node for the tests: parts from features, their views with the exact kernel or as meshes, finished sheets. */
import { manifold, occ, sketch, feature, rect, circle, point } from '../geometry/setup.mjs';

const CAD = '../../src/MatShape/wwwroot/js/cad/';
const { KernelServer } = await import(CAD + 'kernel/server.js');
const { KernelClient } = await import(CAD + 'kernel/client.js');
const { DrawingSource } = await import(CAD + 'drawing-source.js');
const { complete } = await import(CAD + 'drawing-setup.js');
const { compose } = await import(CAD + 'drawing-compose.js');
const { dimensionUnit } = await import(CAD + 'drawing-text.js');
const { renewed } = await import(CAD + 'drawing-notes.js');

export { sketch, feature, rect, circle, point };
export const onFace = z => ({ kind: 'face', frame: { o: [0, 0, z], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] } });
export const partName = p => p.name || `Part ${p.number}`;

/** A kernel client that works in this thread. exact: with OpenCascade. */
export function client(exact = true) { const c = new KernelClient(); c.server = new KernelServer(manifold, exact ? occ : null); c.exact = exact; return c; }

const LABELS = { front: 'Front', top: 'Top', left: 'Left', right: 'Right', bottom: 'Bottom', back: 'Back', iso: 'Iso', explode: 'Exploded', section: 'Section A–A' };
export const info = (d, units = 'mm', values = {}) => ({
  lang: 'en', unit: dimensionUnit(d.unit, units), page: [1, 1], label: key => LABELS[key] || key, labels: { title: 'Title', scale: 'Scale', sheet: 'Sheet', units: 'Units' }, values: { title: 'Test', units: dimensionUnit(d.unit, units), date: '22.12.2026', ...values },
});

/** The source of drawings over tabs: { id: content }. */
export function source(tabs, { exact = true, units = 'mm' } = {}) {
  const c = client(exact), studios = Object.entries(tabs).map(([id, content]) => ({ id: Number(id), name: 'Tab ' + id, content }));
  return new DrawingSource({ kernel: () => c, studios: () => studios, units: () => units, partName });
}

/** The sheet of a drawing of features, as the drawing tab makes it: { d, book, sheet, notes (with their places of now) }. */
export async function draw(features, drawing = {}, options = {}) {
  const tabs = Array.isArray(features) ? { 1: { features, format: 2, parts: options.parts } } : features, s = source(tabs, options), d = complete({ source: 1, format: 2, sheet: 'A3', section: null, ...drawing }), book = await s.load(d);
  d.notes = d.notes.map(n => { const v = book.views.find(x => x.key === n.view); return v?.box ? renewed(n, v) : n; });
  if (d.list) book.list = { head: ['Item', 'Count', 'Name', 'Material', 'Mass'], rows: book.rows.map(r => [String(r.item), String(r.count), r.name, r.material, '']) };
  return { d, book, sheet: compose(d, book, info(d, options.units, options.values)), notes: d.notes };
}

/** The lettering of a note on a sheet. */
export const textOf = (sheet, id) => sheet.prims.filter(p => p.k === 'text' && p.id === id).map(p => p.text).join(' ');
