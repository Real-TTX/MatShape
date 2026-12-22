/* The sheet: where the views go in both projections, scales by hand, sections, assemblies with their parts list, the files (SVG, PDF, DXF), and how the drawing tab changes the content.
   Run: node --test tests/js/drawing-sheet.test.mjs */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draw, info, sketch, feature, rect, circle, source } from './drawing-kit.mjs';

const CAD = '../../src/MatShape/wwwroot/js/cad/';
const { complete, sheetsOf } = await import(CAD + 'drawing-setup.js');
const { compose } = await import(CAD + 'drawing-compose.js');
const { toDxf, toPdf, toSvg } = await import(CAD + 'drawing-files.js');
const { DrawingEditor } = await import(CAD + 'drawingeditor.js');
const { makeTool } = await import(CAD + 'drawing-tools.js');

const plate = (w = 100, h = 60, t = 20) => [sketch('s', 'top', [rect('r', [0, 0], [w, h]), circle('c', [20, 30], 10)]), feature('e', 'extrude', { sketch: 's', depth: String(t) })];
const views = { front: true, top: true, left: true, iso: true };
const inside = (sheet, prims = sheet.prims) => prims.every(p => (p.k === 'curve' ? [p.c.a, p.c.b].filter(Boolean) : []).every(q => q[0] >= -0.01 && q[1] >= -0.01 && q[0] <= sheet.width + 0.01 && q[1] <= sheet.height + 0.01));

test('DRA-13: a scale by hand keeps the arrangement of the projection and says when it does not fit', async () => {
  for (const [angle, places] of [[1, { left: [1, 0], top: [0, 1] }], [3, { left: [-1, 0], top: [0, -1] }]]) for (const scale of ['auto', '1:2', '2:1', '5:1']) {
    const { sheet } = await draw(plate(), { views, scale, angle, sheet: 'A3' }), at = Object.fromEntries(sheet.placed.map(p => [p.key, p])), { front } = at;
    for (const [key, [x, y]] of Object.entries(places)) {
      const p = at[key], what = `${key} at ${scale}, angle ${angle}`;
      if (x) { assert.ok(Math.abs(p.cy - front.cy) < 1e-6, `${what}: level`); assert.ok(x > 0 ? p.x0 > front.x1 : p.x1 < front.x0, `${what}: beside`); }
      else { assert.ok(Math.abs(p.cx - front.cx) < 1e-6, `${what}: upright`); assert.ok(y > 0 ? p.y0 > front.y1 : p.y1 < front.y0, `${what}: ${y > 0 ? 'below' : 'above'}`); }
    }
    for (const [i, a] of sheet.placed.entries()) for (const b of sheet.placed.slice(i + 1)) if (sheet.fits) assert.ok(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, `${a.key} on ${b.key} at ${scale}`);
    assert.equal(sheet.fits, scale === 'auto' || scale === '1:2', `fits at ${scale}`);
    assert.deepEqual(sheet.best, [1, 1]);
    assert.ok(front.x0 >= 0 && front.y0 >= 0, 'the front view starts on the sheet');
    if (sheet.fits) assert.ok(inside(sheet));
  }
});

test('the line of a section ends beyond the overall dimension, whose number makes way for it', async () => {
  const { sheet } = await draw(plate(), { views, sections: [{ id: 'x', letter: 'A', host: 'top', pts: [[0, 30], [100, 30]] }] }), top = sheet.placed.find(p => p.key === 'top'), cut = sheet.prims.filter(p => p.id === 'x' && p.k === 'curve'), end = Math.min(...cut.flatMap(p => [p.c.a[0], p.c.b[0]]));
  const number = sheet.prims.filter(p => p.k === 'text' && p.text === '60').find(p => p.p[1] > top.y0 && p.p[1] < top.y1), y = top.P([0, 30])[1];
  assert.ok(top.x0 - end > 10, 'arrow beyond the dimension line');
  assert.ok(Math.abs(number.p[1] - y) > 3, 'the number beside the line');
});

test('all sheets, upright too, with zones and title block inside', async () => {
  const { d, book } = await draw(plate(), { views, zones: true, list: true });
  for (const sheet of ['A4', 'A3', 'A2', 'A1', 'A0']) for (const orient of ['landscape', 'portrait']) {
    const s = compose({ ...d, sheet, orient }, book, info(d));
    assert.ok(s.fits && inside(s), `${sheet} ${orient}`);
    assert.equal(s.width > s.height, orient === 'landscape');
  }
});

test('DRA-14: a DXF is ASCII with a code page, all handles once, circles and arcs as such, text for every program', async () => {
  const { sheet } = await draw(plate(), { views: { top: true }, notes: [{ id: 't', kind: 'text', at: [30, 200], text: 'Gehäuse Ø20 ±0,1 45° – 100 % ≤ 3' }] }, { values: { title: 'Größe', by: 'Jörg' } }), dxf = toDxf(sheet), lines = dxf.split('\r\n');
  assert.ok(/^[\x0a\x0d\x20-\x7e]*$/.test(dxf), 'only ASCII');
  const at = i => [Number(lines[i]), lines[i + 1]], pairs = Array.from({ length: (lines.length - 1) / 2 }, (_, i) => at(i * 2));
  assert.equal((lines.length - 1) % 2, 0);
  assert.equal(lines[lines.indexOf('$DWGCODEPAGE') + 2], 'ANSI_1252');
  assert.equal(lines[lines.indexOf('$INSUNITS') + 2], '4');
  assert.ok(lines.includes('Gehäuse %%c20 %%p0,1 45%%d – 100 %%% ≤ 3'.replace(/[äß–≤]/g, c => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))), lines.filter(l => l.includes('%%c')).join());
  const body = pairs.slice(pairs.findIndex(p => p[1] === 'TABLES')), handles = body.filter(([c], i) => c === 5).map(p => p[1]);
  assert.equal(new Set(handles).size, handles.length);
  for (const [c, v] of body) if ((c === 330 || c === 350) && v !== '0') assert.ok(handles.includes(v), `${c} ${v}`);
  const entities = pairs.slice(pairs.findIndex(p => p[1] === 'ENTITIES')).filter(p => p[0] === 0).map(p => p[1]);
  assert.ok(entities.includes('CIRCLE'));
  // rectangle and circle of the part are there once
  const layer = pairs.flatMap(([c, v], i) => (c === 0 && ['LINE', 'CIRCLE'].includes(v) && pairs.slice(i, i + 6).some(p => p[0] === 8 && p[1] === 'VISIBLE') ? [v] : []));
  assert.ok(layer.filter(x => x === 'CIRCLE').length <= 1);
});

test('a PDF writes umlauts, Ø, ± and ° in WinAnsi, its lengths and places are right, curves are curves', async () => {
  const notes = [{ id: 't', kind: 'text', at: [30, 200], text: 'Gehäuse Ø20 ±0,1 45° Größe – Jörg' }], { sheet } = await draw(plate(), { views, notes }), bytes = toPdf([sheet, sheet], 'Größe'), text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.'));
  assert.ok(text.includes('/WinAnsiEncoding'));
  assert.equal((text.match(/\/Type\s*\/Page\b(?!s)/g) || []).length, 2);
  const start = Number(/startxref\s+(\d+)/.exec(text)[1]);
  assert.equal(text.slice(start, start + 4), 'xref');
  const rows = text.slice(start).split(/\r?\n/).filter(l => /^\d{10} 00000 n/.test(l)).map(l => Number(l.slice(0, 10)));
  rows.forEach((o, i) => assert.ok(text.slice(o).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
  for (const m of text.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) assert.equal(text.slice(m.index + m[0].length + Number(m[1])).trimStart().slice(0, 9), 'endstream');
  // letters beyond ASCII as octal numbers of the code page
  const said = text.replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
  assert.ok(said.includes('Geh\xe4use \xd820 \xb10,1 45\xb0 Gr\xf6\xdfe \x96 J\xf6rg'));
  assert.ok(/ c(\r?\n| )/.test(text), 'Béziers');
});

test('an SVG has circles and arcs and no markup from texts', async () => {
  const { sheet } = await draw(plate(), { views: { top: true, iso: true }, notes: [{ id: 't', kind: 'text', at: [30, 200], text: '<b>&"Ø' }] }), svg = toSvg(sheet);
  assert.ok(svg.includes('&lt;b&gt;&amp;') && !svg.includes('<b>'));
  assert.ok(/ A[\d. ]+/.test(svg) || svg.includes('<circle'));
  assert.ok(svg.includes(`viewBox="0 0 ${sheet.width} ${sheet.height}"`));
});

test('an assembly: parts at their places, one row per part, the exploded view apart', async () => {
  const I = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1], inst = (id, studio, part, t) => ({ id, studio, part, name: id, fixed: id === 'a', transform: t });
  const tabs = { 1: { format: 2, features: plate(), parts: { e: { name: 'Platte', material: 'steel', density: 7.85 } } }, 2: { format: 2, features: [sketch('s', 'top', [circle('c', [0, 0], 10)]), feature('p', 'extrude', { sketch: 's', depth: '40' })], parts: { p: { name: 'Bolzen' } } },
    3: { assembly: { instances: [inst('a', 1, 'e', I(0, 0, 0)), inst('b', 2, 'p', I(20, 30, 0)), inst('c', 2, 'p', I(80, 30, 20))], mates: [] } } };
  for (const exact of [true, false]) {
    const { book, sheet } = await draw(tabs, { source: 3, views: { front: true, top: true, explode: true }, list: true, share: 1 }, { exact }), of = key => book.views.find(v => v.key === key);
    assert.deepEqual(book.rows.map(r => [r.item, r.count, r.name, r.material]), [[1, 1, 'Platte', 'steel'], [2, 2, 'Bolzen', '']]);
    assert.deepEqual([of('front').box.minX, of('front').box.maxX, of('front').box.maxY].map(v => Math.round(v * 100) / 100), [0, 100, 60]);
    // the pin in the hole is hidden in the plate and seen above it
    assert.ok(of('front').curves.some(c => c.s === 'h') && of('front').curves.some(c => c.s === 'v' && c.t === 'line' && Math.max(c.a[1], c.b[1]) > 39));
    assert.ok(sheet.prims.some(p => p.k === 'text' && p.text === 'Bolzen'));
    assert.ok(of('explode').curves.length > 8);
  }
});

test('several sheets share title and projection; an old drawing is one sheet', () => {
  const all = sheetsOf({ sheet: 'A3', title: 'T', angle: 3, views: { front: true }, sheets: [{ sheet: 'A4', views: { top: true } }] });
  assert.deepEqual(all.map(s => [s.sheet, s.title, s.angle, Object.keys(s.views)]), [['A3', 'T', 3, ['front']], ['A4', 'T', 3, ['top']]]);
  const old = complete({ sheet: 'A4', views: { front: true }, notes: [] });
  assert.deepEqual([old.section, old.zones, old.angle, sheetsOf({ sheet: 'A4' }).length], [{ plane: 'front', offset: 0 }, false, 1, 1]);
});

/** The drawing tab without a page: its logic over a finished sheet, with the content the app would keep. */
async function editor(drawing) {
  const { d, book, sheet } = await draw(plate(), drawing), content = structuredClone(d), steps = [], ed = Object.create(DrawingEditor.prototype);
  Object.assign(ed, { d: structuredClone(d), all: content, book, sheet, page: 0, memory: new Map(), host: { canEdit: () => true, person: () => 'A', name: () => 'N', change: fn => { const before = JSON.stringify(content); fn(content); if (JSON.stringify(content) !== before) steps.push(JSON.parse(before)); } } });
  return { ed, content, steps };
}
const drag = (ed, id, view, by, free = false) => { ed.startDrag(id, [0, 0], view); for (let i = 1; i <= 5; i++) ed.drag.apply(by.map(v => v * i / 5), by.map(v => v * i / 5), free); };

test('DRA-6: dragging a view changes the content once, at the end, and one step brings it back', async () => {
  const { ed, content, steps } = await editor({ views });
  drag(ed, 'iso', true, [-25, 25]);
  assert.deepEqual(content.moved, {}, 'nothing is written while it is dragged');
  assert.deepEqual(ed.d.moved, { iso: [-25, 25] });
  ed.drag.save();
  assert.deepEqual([content.moved, steps.length, steps[0].moved], [{ iso: [-25, 25] }, 1, {}]);
});

test('DRA-13: a dragged view stays in line with the front view, with Shift it goes free, the front view takes the others along', async () => {
  const moved = async (key, by, free) => { const { ed } = await editor({ views }); drag(ed, key, true, by, free); return ed.d.moved; };
  assert.deepEqual(await moved('top', [30, 12]), { top: [0, 12] });
  assert.deepEqual(await moved('left', [30, 12]), { left: [30, 0] });
  assert.deepEqual(await moved('top', [30, 12], true), { top: [30, 12] });
  assert.deepEqual(await moved('front', [5, 7]), { front: [5, 7], top: [5, 0], left: [0, 7] });
});

test('a dragged dimension is one step and keeps what it holds on to', async () => {
  const { ed, content, steps } = await editor({ views, notes: [{ id: 'n', kind: 'h', view: 'top', a: [0, 60], b: [100, 60], off: -12 }] }), ref = structuredClone(content.notes[0].ra);
  assert.ok(ref);
  drag(ed, 'n', false, [0, -10]);
  assert.equal(content.notes[0].off, -12);
  ed.drag.save();
  assert.deepEqual([content.notes[0].off, steps.length, content.notes[0].ra], [-22, 1, ref]);
});

/** The editor of a drawing with several sheets, with what would need a page switched off. */
async function sheets(drawing) {
  const { ed, content, steps } = await editor({ views, ...drawing });
  Object.assign(ed, { selected: null, books: new Map(), count: 1 + (content.sheets?.length || 0), refreshCard() {}, drawOverlay() {}, showPage(n) { this.page = n; } });
  const show = n => { ed.page = n; ed.d = structuredClone(sheetsOf(content)[n]); };
  return { ed, content, steps, show };
}

test('a sheet that is added shows the same configuration and parts in the same way, and its notes can be deleted', async () => {
  const { ed, content, show } = await sheets({ configuration: 'long', parts: ['e'], hidden: false });
  ed.addPage();
  assert.deepEqual(['configuration', 'parts', 'hidden', 'source'].map(k => content.sheets[0][k]), ['long', ['e'], false, 1]);
  show(1);
  content.sheets[0].notes = [{ id: 'n1', kind: 'text', at: [10, 10], text: 'A' }, { id: 'n2', kind: 'text', at: [20, 10], text: 'B' }];
  show(1);
  ed.remove('n1');
  assert.deepEqual(content.sheets[0].notes.map(n => n.id), ['n2']);
});

test('the second sheet takes the place of the first one with its own settings, and only those', async () => {
  const { ed, content } = await sheets({ configuration: 'long', scale: '1:2', list: true, title: 'Case', block: { number: '7' }, notes: [{ id: 'n1', kind: 'text', at: [10, 10], text: 'A' }], sheets: [{ source: 1, sheet: 'A4', views: { front: true }, notes: [], sections: [], breaks: [] }, { source: 1, views: { iso: true } }] });
  ed.removePage();
  assert.equal('configuration' in content, false, 'shows what the Part Studio shows, as before');
  assert.deepEqual([content.sheet, content.scale, content.list, content.title, content.block.number, content.notes.length, Object.keys(content.views), content.sheets.length], ['A4', 'auto', undefined, 'Case', '7', 0, ['front'], 1]);
});

test('a drawing whose source or configuration is gone says so instead of showing another part', async () => {
  const configurations = [{ id: 'long', name: 'Long', values: {}, params: { e: { depth: '40' } } }], part = { features: plate(), format: 2, configurations, configuration: null }, tabs = [{ id: 1, name: 'A', content: part }, { id: 2, name: 'B', content: { features: plate(50), format: 2 } }];
  const s = source({ 1: part }), ed = Object.create(DrawingEditor.prototype), open = drawing => { Object.assign(ed, { source: { sources: () => tabs }, all: drawing, page: 0 }).pick1(); return ed.d.source; };
  assert.deepEqual([open({ source: 9 }), open({ source: 2 }), open({})], [9, 2, 1], 'only a drawing that never had a source takes the first one');
  assert.equal((await s.load(complete({ source: 9 }))).missing, true);
  assert.deepEqual([(await s.load(complete({ source: 1, configuration: 'long' }))).gone, (await s.load(complete({ source: 1, configuration: 'short' }))).gone, (await s.load(complete({ source: 1 }))).gone], [false, true, false]);
});

test('the direction of a section may be clicked beside the view, as its preview shows it', async () => {
  const { ed, content } = await editor({ views }), { p } = ed.sheet.view('top');
  Object.assign(ed, { zoom: 1, reachOf: 9, setTool() {} });
  const cut = (mode, from, to) => { const tool = makeTool('section', ed); content.sections = []; tool.mode = mode; tool.click(p.P(from)); tool.click(to); return content.sections[0]?.pts; };
  const middle = p.P([50, 30]), right = [p.x1 + 25, middle[1]], above = [middle[0], p.y0 - 12];
  const level = cut('straight', [50, 30], right), upright = cut('straight', [50, 30], above);
  assert.ok(level && Math.abs(level[1][1] - level[0][1]) < 1e-9 && level[1][0] > level[0][0], JSON.stringify(level));
  assert.ok(upright && Math.abs(upright[1][0] - upright[0][0]) < 1e-9, JSON.stringify(upright));
  assert.ok(cut('half', [50, 30], [p.x1 + 25, p.y0 - 12]));
});

test('a file asked for right after a change waits for the new sheet, and the next change waits for the file', async () => {
  const { ed } = await editor({ views }), log = [], later = value => new Promise(done => setTimeout(done, 5, value));
  let changed = null, n = 0;
  Object.assign(ed, {
    selected: null, count: 1, books: new Map(), ui: { sheet: { classList: { add() {}, remove() {} } } }, layout() { this.sheet = this.book; }, renderPanel() {}, refreshCard() {}, hint() {}, keepUp: d => d.notes,
    source: { key: d => JSON.stringify(d.views), load: d => later({ views: [], shows: Object.keys(d.views).join() }).then(b => { log.push('made ' + b.shows); return b; }) },
    write() { const { shows } = this.sheet; log.push('file ' + shows); return later().then(() => log.push('written ' + ++n)); },
  });
  ed.host.change = fn => changed = later().then(() => { fn(ed.all); ed.pick1 = null; ed.d = complete(structuredClone(ed.all)); ed.compute(); });
  ed.edit(d => { d.views = { top: true }; });
  const file = ed.save('dxf');
  await changed; await file;
  assert.deepEqual(log, ['made top', 'file top', 'written 1']);
  const second = ed.save('dxf');
  await Promise.resolve(); await Promise.resolve();
  ed.d.views = { iso: true };
  await ed.compute(); await second;
  assert.deepEqual(log.slice(3), ['file top', 'written 2', 'made iso']);
});
