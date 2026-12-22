/* DXF and SVG drawings as sketch geometry (sketchimport.js): small files written here, and what must come out in millimetres. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { importDxf, importSvg, readXml } from '../../src/MatShape/wwwroot/js/cad/sketchimport.js';
import { adoptSketch } from '../../src/MatShape/wwwroot/js/cad/sketchsolve.js';
import { readDrawing } from '../../src/MatShape/wwwroot/js/cad/sketch-use.js';
import { curveAt, endOf, endsOf, splineAt } from '../../src/MatShape/wwwroot/js/cad/sketchcurves.js';
import { areas, box, clean, id, near, solve } from './sketch-helpers.mjs';

/** A DXF text from [code, value, code, value …] lists, one per record. */
const dxf = (entities, { header = [9, '$INSUNITS', 70, 4], blocks = [] } = {}) => [[0, 'SECTION', 2, 'HEADER', ...header], [0, 'ENDSEC'], [0, 'SECTION', 2, 'BLOCKS'], ...blocks, [0, 'ENDSEC'], [0, 'SECTION', 2, 'ENTITIES'], ...entities, [0, 'ENDSEC'], [0, 'EOF']]
  .flat().map(v => String(v)).join('\r\n');
const svg = (body, attrs = 'width="100mm" height="100mm" viewBox="0 0 100 100"') => `<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attrs}>${body}</svg>`;
const kinds = r => r.entities.map(e => e.t).join(' ');
const DEG = Math.PI / 180, sweep = e => (e.a1 - e.a0) / DEG;
/** The largest distance of a spline from a curve given as a test of points (f = 0 on it, in millimetres). */
const off = (e, f) => Math.max(...Array.from({ length: 201 }, (_, i) => Math.abs(f(splineAt(e.pts, (e.pts.length - 1) * i / 200).p))));
/** The drawing in the editor: its ends joined, solved. */
function joined(r) {
  const made = adoptSketch(r.entities, [], { infer: true, near: 0.01, id }), s = solve(made.entities, made.cons);
  clean(s, made.cons, 'imported');
  return s;
}

test('DXF: lines, arcs, circles, ellipses and points', () => {
  const r = importDxf(dxf([
    [0, 'LINE', 8, '0', 10, 0, 20, 0, 30, 0, 11, 40, 21, 0, 31, 0], [0, 'ARC', 10, 40, 20, 10, 40, 10, 50, 270, 51, 90], [0, 'CIRCLE', 10, 5, 20, 6, 40, 2.5],
    [0, 'ELLIPSE', 10, 100, 20, 0, 11, 0, 21, 20, 40, 0.5, 41, 0, 42, 6.283185307179586], [0, 'POINT', 10, 7, 20, 8], [0, 'TEXT', 10, 0, 20, 0, 1, 'M6']]));
  assert.equal(kinds(r), 'line arc circle ellipse point');
  assert.equal(new Set(r.entities.map(e => e.id)).size, 5);
  const [l, a, c, e, p] = r.entities;
  near([...l.a, ...l.b], [0, 0, 40, 0]);
  near([...endsOf(a)[0], ...endsOf(a)[1], a.r], [40, 0, 40, 20, 10]);
  near([...c.c, c.r], [5, 6, 2.5]);
  near([e.rx, e.ry, Math.abs(Math.sin(e.rot))], [20, 10, 1]);
  near(p.p, [7, 8]);
  assert.deepEqual(r.skipped, { TEXT: 1 });
  assert.equal(r.problem, null);
});

test('DXF: a polyline with bulges is a slot, closed and with the right area', () => {
  const lw = [0, 'LWPOLYLINE', 90, 4, 70, 1, 10, 0, 20, 0, 10, 30, 20, 0, 42, 1, 10, 30, 20, 10, 10, 0, 20, 10, 42, 1];
  const old = [[0, 'POLYLINE', 66, 1, 70, 1], [0, 'VERTEX', 10, 0, 20, 0], [0, 'VERTEX', 10, 30, 20, 0, 42, 1], [0, 'VERTEX', 10, 30, 20, 10], [0, 'VERTEX', 10, 0, 20, 10, 42, 1], [0, 'SEQEND']];
  for (const list of [[lw], old]) {
    const r = importDxf(dxf(list));
    assert.equal(kinds(r), 'line arc line arc');
    const s = joined(r);
    near(box(s.entities), [-5, 0, 35, 10], 1e-3);
    near(areas(s.entities), [300 + 25 * Math.PI], 0.5);
  }
  // a negative bulge goes in, a quarter turn has the bulge tan(22.5°)
  const [, inward] = importDxf(dxf([[0, 'LWPOLYLINE', 90, 3, 70, 0, 10, 0, 20, 0, 10, 10, 20, 0, 42, -Math.tan(22.5 * DEG), 10, 20, 20, 10]])).entities;
  near([...inward.c, inward.r, sweep(inward)], [20, 0, 10, 90], 1e-9);
});

test('DXF: units', () => {
  const l = [[0, 'LINE', 10, 0, 20, 0, 11, 2, 21, 0]], length = r => r.entities[0].b[0];
  near(length(importDxf(dxf(l, { header: [9, '$INSUNITS', 70, 1] }))), 50.8);
  near(length(importDxf(dxf(l, { header: [9, '$INSUNITS', 70, 6] }))), 2000);
  near(length(importDxf(dxf(l, { header: [9, '$INSUNITS', 70, 0, 9, '$MEASUREMENT', 70, 0] }))), 50.8);
  near(length(importDxf(dxf(l, { header: [] }))), 2);
  near(length(importDxf(dxf(l), { unit: 10 })), 20);
});

test('DXF: a piece of an ellipse and a B-spline follow the curve', () => {
  const [e, ...more] = importDxf(dxf([[0, 'ELLIPSE', 10, 0, 20, 0, 11, 40, 21, 0, 40, 0.5, 41, 0, 42, Math.PI]])).entities;
  assert.equal(e.t + more.length, 'spline0');
  near([...e.pts[0], ...e.pts[e.pts.length - 1]], [40, 0, -40, 0], 1e-9);
  assert.ok(off(e, p => (Math.hypot(p[0] / 40, p[1] / 20) - 1) * 20) < 0.02);
  // a rational spline of degree 2 is a quarter circle
  const w = Math.SQRT1_2, quarter = importDxf(dxf([[0, 'SPLINE', 70, 4, 71, 2, 72, 6, 73, 3, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1, 41, 1, 41, w, 41, 1, 10, 10, 20, 0, 10, 10, 20, 10, 10, 0, 20, 10]])).entities;
  assert.equal(quarter[0].t, 'arc');
  near([...quarter[0].c, quarter[0].r, sweep(quarter[0])], [0, 0, 10, 90], 1e-6);
  // a cubic with inner knots: its ends, and no waves
  const wave = importDxf(dxf([[0, 'SPLINE', 70, 8, 71, 3, 72, 9, 73, 5, ...[0, 0, 0, 0, 0.5, 1, 1, 1, 1].flatMap(k => [40, k]), ...[[0, 0], [10, 20], [20, -20], [30, 20], [40, 0]].flatMap(p => [10, p[0], 20, p[1]])]])).entities;
  assert.equal(wave.map(x => x.t).join(), 'spline');
  near([...wave[0].pts[0], ...wave[0].pts[wave[0].pts.length - 1]], [0, 0, 40, 0], 1e-9);
  assert.ok(wave[0].pts.length < 60, wave[0].pts.length + ' points');
  // degree 1 is a polyline; without control points the fit points count
  assert.equal(importDxf(dxf([[0, 'SPLINE', 71, 1, ...[0, 0, 1, 2, 2].flatMap(k => [40, k]), 10, 0, 20, 0, 10, 10, 20, 0, 10, 10, 20, 5]])).entities.map(x => x.t).join(), 'line,line');
  assert.equal(importDxf(dxf([[0, 'SPLINE', 71, 3, 74, 3, 11, 0, 21, 0, 11, 10, 21, 5, 11, 20, 21, 0]])).entities[0].pts.length, 3);
});

test('DXF: blocks with place, turn, scale, rows and a mirrored direction', () => {
  const blocks = [[0, 'BLOCK', 2, 'HOLE', 10, 1, 20, 0], [0, 'CIRCLE', 10, 1, 20, 0, 40, 2], [0, 'LINE', 10, 1, 20, 0, 11, 4, 21, 0], [0, 'ENDBLK'], [0, 'BLOCK', 2, 'TWO', 10, 0, 20, 0], [0, 'INSERT', 2, 'HOLE', 10, 10, 20, 0], [0, 'ENDBLK']];
  const r = importDxf(dxf([[0, 'INSERT', 2, 'TWO', 10, 100, 20, 0, 41, 2, 42, 2, 50, 90]], { blocks }));
  assert.equal(kinds(r), 'circle line');
  near([...r.entities[0].c, r.entities[0].r], [100, 20, 4]);
  near(r.entities[1].b, [100, 26]);
  const rows = importDxf(dxf([[0, 'INSERT', 2, 'HOLE', 10, 0, 20, 0, 70, 3, 71, 2, 44, 10, 45, 20]], { blocks }));
  near(rows.entities.filter(e => e.t === 'circle').map(e => e.c).flat(), [0, 0, 10, 0, 20, 0, 0, 20, 10, 20, 20, 20]);
  // an uneven scale makes an ellipse of the circle; the direction 0,0,-1 mirrors at x = 0
  assert.equal(importDxf(dxf([[0, 'INSERT', 2, 'HOLE', 10, 0, 20, 0, 41, 2]], { blocks })).entities[0].t, 'ellipse');
  const back = importDxf(dxf([[0, 'ARC', 10, 10, 20, 0, 40, 5, 50, 0, 51, 90, 210, 0, 220, 0, 230, -1]])).entities[0];
  near([...endsOf(back)[0], ...endsOf(back)[1]], [-10, 5, -15, 0]);
});

test('DXF: paper space, helper points, doubled lines, other files', () => {
  const l = [0, 'LINE', 10, 0, 20, 0, 11, 5, 21, 5];
  assert.equal(importDxf(dxf([l, l, [0, 'LINE', 10, 5, 20, 5, 11, 0, 21, 0], [0, 'LINE', 67, 1, 10, 9, 20, 0, 11, 5, 21, 5], [0, 'POINT', 8, 'Defpoints', 10, 1, 20, 1]])).entities.length, 1);
  assert.equal(importDxf('AutoCAD Binary DXF\r\n\x1a').problem, 'binary');
  assert.equal(importDxf('nothing\nof\nthat').problem, 'empty');
  assert.equal(importDxf('').problem, 'empty');
  // Unix line ends and spaces before the codes, as many programs write them
  assert.equal(importDxf(dxf([l]).split('\r\n').map((s, i) => (i % 2 ? s : s.padStart(3))).join('\n')).entities.length, 1);
});

test('SVG: shapes in mm with y up', () => {
  const r = importSvg(svg('<line x1="0" y1="100" x2="10" y2="90"/><circle cx="50" cy="50" r="5"/><ellipse cx="20" cy="20" rx="8" ry="4"/><rect x="10" y="60" width="30" height="20"/><polygon points="0,0 10,0 10,10"/><polyline points="60 60 70 60 70 70"/>'));
  assert.equal(kinds(r), 'line circle ellipse line line line line line line line line line');
  near([...r.entities[0].a, ...r.entities[0].b], [0, 0, 10, 10]);
  near([...r.entities[1].c, r.entities[1].r], [50, 50, 5]);
  near([...r.entities[2].c, r.entities[2].rx, r.entities[2].ry], [20, 80, 8, 4]);
  near(box(r.entities.slice(3, 7)), [10, 20, 40, 40]);
});

test('SVG: the size of a unit', () => {
  const l = '<line x1="0" y1="0" x2="96" y2="0"/>', length = r => Math.abs(r.entities[0].b[0] - r.entities[0].a[0]);
  near(length(importSvg(svg(l, 'width="96" height="96"'))), 25.4);
  near(length(importSvg(svg(l, 'viewBox="0 0 96 96"'))), 25.4);
  near(length(importSvg(svg(l, 'width="2in" height="2in" viewBox="0 0 96 96"'))), 50.8);
  near(length(importSvg(svg(l, 'width="100%" height="100%" viewBox="0 0 96 96"'))), 25.4);
  near(length(importSvg(svg(l), { unit: 1 })), 96);
});

test('SVG: a rounded rectangle becomes lines and true arcs', () => {
  const r = importSvg(svg('<rect x="10" y="10" width="40" height="20" rx="4"/>'));
  assert.equal(kinds(r), 'line arc line arc line arc line arc');
  r.entities.filter(e => e.t === 'arc').forEach(e => near([e.r, sweep(e)], [4, 90], 1e-9));
  near(areas(joined(r).entities), [800 - 16 * (4 - Math.PI)], 0.1);
});

test('SVG: paths, absolute and relative, with every command', () => {
  const same = (a, b) => { const x = importSvg(svg(`<path d="${a}"/>`)).entities, y = importSvg(svg(`<path d="${b}"/>`)).entities; assert.deepEqual(x.map(e => e.t), y.map(e => e.t)); x.forEach((e, i) => { for (const u of [0, 0.3, 0.7, 1]) { const on = z => curveAt(z, endOf(z) * u).p; near(on(e), on(y[i]), 1e-6); } }); };
  same('M10 10H30V40L10 10Z', 'm10,10h20v30l-20-30z');
  same('M10 10C10 20 20 30 40 30S70 50 70 20', 'm10 10c0 10 10 20 30 20s30 20 30-10');
  same('M10 10Q20 40 40 10T70 10', 'm10 10q10 30 30 0t30 0');
  same('M10 50A20 10 30 0 1 40 60', 'm10 50a20 10 30 0130 10');
  same('M0 0 10 0 10 10', 'M0,0L10,0L10,10');
  same('M.5.5L1e1-5', 'M0.5 0.5 L 10 -5');
  // two outlines in one path; a relative m after z begins at the start of the outline before
  const two = importSvg(svg('<path d="M10 90h20v-20h-20z m5 -5h5v-5h-5z"/>'));
  assert.equal(two.entities.length, 8);
  near(areas(joined(two).entities), [400, 25], 1e-6);
  // a broken path is drawn up to where it breaks
  assert.equal(importSvg(svg('<path d="M0 0L10 0L10 x"/>')).entities.length, 1);
});

test('SVG: curves of drawing programs', () => {
  // a circle of four Bézier curves (Inkscape, Illustrator, Figma) is a circle again
  const k = 0.5522847498 * 20, four = `M70 50C70 ${50 + k} ${50 + k} 70 50 70C${50 - k} 70 30 ${50 + k} 30 50C30 ${50 - k} ${50 - k} 30 50 30C${50 + k} 30 70 ${50 - k} 70 50Z`;
  const [c, ...more] = importSvg(svg(`<path d="${four}"/>`)).entities;
  assert.equal(c.t + more.length, 'circle0');
  near([...c.c, c.r], [50, 50, 20], 0.01);
  // smooth curves in a row are one spline, a corner parts them
  const s = importSvg(svg('<path d="M10 50C20 20 40 20 50 50S80 80 90 50"/>')).entities;
  assert.equal(s.map(e => e.t).join(), 'spline');
  near([...s[0].pts[0], ...s[0].pts[s[0].pts.length - 1]], [10, 50, 90, 50], 1e-9);
  assert.equal(importSvg(svg('<path d="M10 50C20 20 40 20 50 50C60 20 80 20 90 50"/>')).entities.map(e => e.t).join(), 'spline,spline');
  // the spline follows the Bézier curve
  const far = off(s[0], p => { let d = Infinity; for (let i = 0; i <= 2000; i++) { const t = i / 2000, m = 1 - t; for (const [a, b, cc, e] of [[[10, 50], [20, 80], [40, 80], [50, 50]], [[50, 50], [60, 20], [80, 20], [90, 50]]]) d = Math.min(d, Math.hypot(m ** 3 * a[0] + 3 * m * m * t * b[0] + 3 * m * t * t * cc[0] + t ** 3 * e[0] - p[0], m ** 3 * a[1] + 3 * m * m * t * b[1] + 3 * m * t * t * cc[1] + t ** 3 * e[1] - p[1])); } return d; });
  assert.ok(far < 0.03, 'off by ' + far);
  // a straight "curve" is a line, a drop closes in itself
  assert.equal(importSvg(svg('<path d="M0 0C10 10 20 20 30 30"/>')).entities[0].t, 'line');
  const drop = joined(importSvg(svg('<path d="M50 10C90 60 80 90 50 90C20 90 10 60 50 10Z"/>')));
  assert.equal(areas(drop.entities).length, 1);
});

test('SVG: transforms, groups, use, hidden parts', () => {
  const r = importSvg(svg(`<!-- a > comment --><defs><circle id="hole" cx="0" cy="0" r="2"/></defs>
    <g transform="translate(50 50) rotate(90)"><g transform="scale(2)"><line x1="0" y1="0" x2="10" y2="0"/></g><circle r="3" transform="scale(2 1)"/></g>
    <use xlink:href="#hole" x="20" y="30"/><use href='#hole' transform="matrix(1 0 0 1 5 5)"/>
    <g style="display: none"><rect width="5" height="5"/></g><rect width="5" height="5" visibility="hidden"/><text x="3">A &lt; B</text>`));
  assert.equal(kinds(r), 'line ellipse circle circle');
  near([...r.entities[0].a, ...r.entities[0].b], [50, 50, 50, 30]);
  near([r.entities[1].rx, r.entities[1].ry, Math.abs(Math.sin(r.entities[1].rot))], [6, 3, 1]);
  near([...r.entities[2].c, ...r.entities[3].c], [20, 70, 5, 95]);
  assert.deepEqual(r.skipped, { text: 1 });
  // an arc in a mirrored group turns the other way
  const [a] = importSvg(svg('<path transform="translate(100) scale(-1 1)" d="M10 50A10 10 0 0 1 30 50"/>')).entities;
  near([...a.c, a.r, sweep(a)], [80, 50, 10, 180], 1e-9);
  assert.ok(curveAt(a, Math.PI / 2).p[1] > 59, 'the arc goes up, as drawn');
  // something that uses itself does not hang
  assert.equal(importSvg(svg('<g id="a"><use href="#a"/><line x2="5"/></g>')).problem, null);
});

test('the XML reader', () => {
  const t = readXml('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY b "c">]><a x="1" y=\'2 > 1\'><b:c d:e="&quot;&#65;&#x42;"/><![CDATA[<no/>]]><d>text</d></a>');
  assert.deepEqual(t.children[0].attrs, { x: '1', y: '2 > 1' });
  assert.deepEqual(t.children[0].children.map(c => c.name), ['c', 'd']);
  assert.equal(t.children[0].children[0].attrs.e, '"AB');
  assert.equal(importSvg('<html></html>').problem, 'empty');
});

test('a drawing with very many curves comes in fixed, and its outline is closed though the file has only three digits', () => {
  const at = (w, r = 100) => [r * Math.cos(w * Math.PI / 180), r * Math.sin(w * Math.PI / 180)].map(v => v.toFixed(3)), n = 250, out = ['0', 'SECTION', '2', 'ENTITIES'];
  for (let i = 0; i < n; i++) {
    const [from, mid, to] = [i, i + 0.5, i + 1].map(k => k * 360 / n), [p, q] = [at(mid), at(to)];
    out.push('0', 'ARC', '10', '0', '20', '0', '40', '100', '50', from.toFixed(3), '51', mid.toFixed(3), '0', 'LINE', '10', p[0], '20', p[1], '11', q[0], '21', q[1]);
  }
  let made = 0;
  const drawing = readDrawing('wheel.dxf', [...out, '0', 'ENDSEC', '0', 'EOF'].join('\n'), (p = 'e') => p + (++made));
  assert.equal(drawing.fixed, true);
  assert.equal(drawing.entities.length, 2 * n);
  assert.ok(drawing.entities.every(e => e.use));
  assert.equal(areas(drawing.entities).length, 1);
});
