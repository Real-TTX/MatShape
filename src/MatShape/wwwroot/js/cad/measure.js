/* MatShape – what the selection measures, below the view: the length of an edge, the radius of a hole, the area of a face, how near and how far two things are, their angle. The numbers are
   those of the kernel (exact where the part is exact); where the shortest distance lies, the longest one and everything between parts of an assembly come from the meshes (gauge.js, "≈" when
   something round is only near). Every value can be copied; the unit is chosen here for reading and changes nothing in the model. The tool "Measure" is the same with two things at a time,
   and it works in an assembly too, where a click otherwise chooses an instance. */

import { entityPolyline, toWorld, v3 } from './geom.js';
import { SCALES, entityLength, farthest, moved, nearest, regionArea, shapeOf, shapeOfLine, shapeOfPoint, squareOn, toPlane, turned } from './gauge.js';
import { nameHit, viewRef } from './hits.js';
import { el, fmt, icon, readLocal, t, writeLocal } from './util.js';

const DEG = 180 / Math.PI, PARALLEL = 1 - 1e-9;
/** What has a direction an angle can be measured from; the one of a plane is its normal. */
const FLAT = ['line', 'plane', 'cylinder', 'cone', 'circle'];
const ROUND = ['cylinder', 'cone', 'sphere', 'circle', 'torus'];
/** So far an axis reaches when something is measured to it (mm). */
const ENDLESS = 1e5;
const PLACES = { mm: 4, cm: 5, m: 7, in: 5, ft: 6 };

export function createMeasure(app) {
  const { ui, state, viewport } = app;
  let asked = 0, own = readLocal('measure.unit'), again = null;

  // ---- the panel -----------------------------------------------------------------------------------------------------------

  const unit = () => (SCALES[own] ? own : state.model.units), mm = () => SCALES[unit()];
  const len = v => `${fmt(v / mm(), PLACES[unit()])} ${unit()}`;
  // an area in metres is a small number: as many places as it needs
  const power = (v, n) => { const x = v / mm() ** n; return `${fmt(x, Math.min(12, Math.max(3, 5 - Math.ceil(Math.log10(Math.abs(x) || 1)))))} ${unit()}${n === 2 ? '²' : '³'}`; };
  const degrees = v => fmt(v, 3) + '°', place = p => p.map(x => fmt(x / mm(), PLACES[unit()])).join(' · ') + ' ' + unit();
  const about = (round, text) => (round ? '≈ ' : '') + text;

  const units = el('select', { class: 'mat-select mat-select--sm mat-input--sm ms-measure__unit', 'aria-label': t('Measure.Unit'), title: t('Measure.Unit') }, Object.keys(SCALES).map(u => el('option', { value: u }, u)));
  units.addEventListener('change', () => { own = units.value === state.model.units ? null : units.value; writeLocal('measure.unit', own); again?.(); });
  const title = el('span', { class: 'ms-measure__title' }), rows = el('div', { class: 'ms-measure__rows' }), label = el('div', { class: 'ms-measure__label mat-mono', hidden: true });
  ui.measure.append(el('div', { class: 'ms-measure__head' }, title, units), rows);
  viewport.canvas.after(label);

  /** A value: a button that copies it. mark: [from, to], drawn in the view while the pointer is on it. */
  function row({ name, say, mark, main }) {
    const text = say(), b = el('button', { type: 'button', class: 'ms-measure__row' + (main ? ' is-main' : ''), 'data-copy': text.replace(/^≈ /, ''), 'aria-label': `${name} ${text} – ${t('Measure.Copy')}` }, el('span', null, name), el('span', { class: 'mat-mono' }, text), icon('copy'));
    if (mark) for (const [on, off] of [['pointerenter', 'pointerleave'], ['focus', 'blur']]) { b.addEventListener(on, () => draw(mark, text)); b.addEventListener(off, () => draw(shown?.mark, shown?.text)); }
    return b;
  }

  let shown = null;                     // the distance that is drawn while the pointer is on no other
  let at = null;                        // where its label is

  function draw(mark, text) {
    const line = mark && v3.dist(...mark) > 1e-6;
    viewport.setMarkers(mark ? (line ? mark : [mark[0]]) : null);
    at = line ? v3.scale(v3.add(...mark), 0.5) : null;
    label.hidden = !at;
    if (at) { label.textContent = text; follow(); }
  }
  function follow() { if (!at) return; const p = viewport.project(at); label.style.left = p.x + 'px'; label.style.top = p.y + 'px'; }
  viewport.on('render', follow);

  function fill(head, list) {
    again = () => fill(head, list);
    units.value = unit();
    title.textContent = head || t('Measure.Title');
    rows.replaceChildren(...list.map(row));
    const main = list.find(r => r.main && r.mark);
    shown = main ? { mark: main.mark, text: main.say() } : null;
    draw(shown?.mark, shown?.text);
    ui.measure.hidden = false;
  }

  function hide() { asked++; again = shown = null; ui.measure.hidden = true; draw(null); }

  // ---- what is measured ----------------------------------------------------------------------------------------------------

  /** Shows what the chosen things measure (hits with names); nothing chosen: nothing. */
  function show(hits) { return state.kind === 'assembly' ? undefined : say(hits.map(hit => ({ hit, result: state.result }))); }

  async function say(things) {
    const number = ++asked;
    if (!things.length || !things[0].result) { hide(); return; }
    const infos = await Promise.all(things.slice(0, 300).map(infoOf));
    if (number !== asked) return;
    const list = infos.filter(Boolean);
    if (!list.length) { hide(); return; }
    if (list.length === 1) { fill(list[0].title, list[0].rows); return; }
    const pair = list.length === 2 ? await between(...list) : [];
    if (number !== asked) return;
    const sum = (key, name, text) => { const all = list.filter(x => x[key] !== undefined); return all.length > 1 ? [{ name: t(name), say: () => text(all.reduce((s, x) => s + x[key], 0)) }] : []; };
    const sums = [...sum('length', 'Measure.TotalLength', len), ...sum('area', 'Measure.TotalArea', v => power(v, 2)), ...sum('volume', 'Measure.TotalVolume', v => power(v, 3))];
    // with more than two things the sum is what one wants to know
    if (list.length > 2 && sums[0]) sums[0].main = true;
    fill(t('Measure.Count', things.length), [...pair, ...sums]);
  }

  /**
   * What a thing is, in numbers: { title, rows, length, area, volume, kind, o, dir, r, plane (an endless one), shape() (gauge.js), side (what kernel.distance wants) }.
   * place: the matrix of an instance, null in a Part Studio.
   */
  async function infoOf({ hit: h, result, place: m = null, name }) {
    const put = p => (m ? moved(m, p) : p), way = d => (m && d ? turned(m, d) : d);
    if (h.kind === 'part') {
      const p = result.parts.find(x => x.id === h.part);
      return p && { title: name || app.parts.name(p), rows: partRows(p), area: p.area, volume: p.volume, shape: () => shapeOf(p.mesh, {}, m) };
    }
    const made = { axis: result?.axes, point: result?.points, curve: result?.curves }[h.ref?.kind]?.find(x => x.fid === h.ref.id);
    if (made) return spaceInfo(h.ref, made);
    if (h.kind === 'curve' || h.kind === 'region' || (h.kind === 'point' && !h.ref.origin)) return sketchInfo(h, result);
    if (h.kind === 'point') return pointInfo(t('Dialog.Origin'), [0, 0, 0]);
    if (h.kind === 'plane') { const f = result?.planes.find(p => p.fid === h.ref.id)?.frame || app.standard(h.ref.name); return f && { title: h.ref.id ? app.featureName(h.ref.id) : t('Plane.' + h.ref.name), kind: 'plane', plane: true, dir: f.n, o: f.o, rows: [] }; }
    const [found] = await state.kernel.resolve([h.ref], result), here = viewRef(h.ref, result), part = result.parts.find(p => p.id === h.ref.part);
    if (!found || !here) return null;
    if (found.type === 'vertex') return { ...pointInfo(t('Select.vertex'), put(found.o)), side: { point: found.o }, place: m };
    const base = { kind: found.kind, dir: way(found.n), o: put(found.o), r: found.r, place: m };
    if (found.type === 'edge') {
      const size = found.length, segments = here.segments, number = part.mesh.edges.edge?.[segments?.[0]], circle = found.kind === 'circle';
      return { ...base, title: t(found.kind === 'line' ? 'Measure.Line' : circle ? (found.closed ? 'Measure.Circle' : 'Measure.Arc') : 'Select.edge'), length: size, side: number === undefined ? null : { part, edge: number }, shape: () => shapeOf(part.mesh, { segments }, m),
        rows: [...(circle ? round(found.r, base.o) : []), ...(circle && !found.closed ? [{ name: t('Measure.ArcAngle'), say: () => degrees(size / found.r * DEG) }] : []), { name: t('Measure.Length'), say: () => len(size), main: !circle }] };
    }
    return { ...base, title: t(['plane', 'cylinder', 'cone', 'sphere', 'torus'].includes(found.kind) ? 'Measure.' + found.kind : 'Select.face'), area: found.area, side: { part, face: here.face }, shape: () => shapeOf(part.mesh, { face: here.face }, m),
      rows: [...(found.r && found.kind !== 'cone' ? round(found.r) : []), ...(found.kind === 'cylinder' && found.length ? [{ name: t('Measure.Height'), say: () => len(found.length) }] : []),
        ...(found.half ? [{ name: t('Measure.ConeAngle'), say: () => degrees(found.half * 2 * DEG) }] : []), { name: t('Measure.Area'), say: () => power(found.area, 2), main: !found.r }, ...(found.perimeter ? [{ name: t('Measure.Perimeter'), say: () => len(found.perimeter) }] : [])] };
  }

  const round = (r, centre) => [{ name: t('Measure.Diameter'), say: () => len(r * 2), main: true }, { name: t('Dialog.Radius'), say: () => len(r) }, ...(centre ? [{ name: t('Measure.Centre'), say: () => place(centre) }] : [])];
  const pointInfo = (name, p) => ({ title: name, kind: 'point', o: p, shape: () => shapeOfPoint(p), side: { point: p }, place: null, rows: [{ name: 'X · Y · Z', say: () => place(p) }] });

  /** What a feature made in space: an axis (it has no ends), a point, a curve. */
  function spaceInfo({ kind, id }, x) {
    const title = app.featureName(id);
    if (kind === 'point') return pointInfo(title, x.o);
    if (kind === 'axis') return { title, kind: 'line', endless: true, o: x.o, dir: x.d, place: null, shape: () => shapeOfLine([-ENDLESS, ENDLESS].map(s => v3.add(x.o, v3.scale(x.d, s)))), rows: [{ name: t('Measure.Direction'), say: () => x.d.map(v => fmt(v, 4)).join(' · '), main: true }, { name: 'X · Y · Z', say: () => place(x.o) }] };
    const line = x.closed && x.points.length ? [...x.points, x.points[0]] : x.points, size = line.slice(1).reduce((sum, p, i) => sum + v3.dist(p, line[i]), 0);
    return { title, kind: 'curve', length: size, place: null, shape: () => shapeOfLine(line), rows: [{ name: t('Measure.Length'), say: () => about(true, len(size)), main: true }] };
  }

  function sketchInfo(h, result) {
    const s = result.sketches.find(x => x.fid === (h.sketch || h.ref.sketch));
    if (!s) return null;
    if (h.kind === 'region') {
      const size = regionArea(s.entities, s.loops[h.loop]);
      return { title: t('Select.region'), area: size, kind: 'plane', plane: true, dir: s.frame.n, o: s.frame.o, rows: [{ name: t('Measure.Area'), say: () => power(size, 2), main: true }] };
    }
    const e = s.entities.find(x => x.id === (h.entity || h.ref.entity));
    if (h.kind === 'point') { const p = viewportPoint(viewRef(h.ref, result)); return p && pointInfo(t('Select.point'), p); }
    const line = entityPolyline(e).map(q => toWorld(s.frame, q[0], q[1])), size = entityLength(e);
    return { title: t('Select.curve'), length: size, place: null, shape: () => shapeOfLine(line), ...(e.t === 'line' ? { kind: 'line', o: line[0], dir: v3.norm(v3.sub(line[1], line[0])) } : e.r ? { kind: 'circle', r: e.r, o: toWorld(s.frame, ...e.c), dir: s.frame.n } : { kind: 'curve' }),
      rows: [...(e.r ? round(e.r) : []), { name: t('Measure.Length'), say: () => len(size), main: !e.r }] };
  }

  const viewportPoint = ref => { const p = ref && viewport.sketches.find(ref); return p?.length === 3 ? Array.from(p) : null; };

  /** Volume, area and size of a part. */
  function partRows(p) {
    const size = [0, 1, 2].map(i => p.box.max[i] - p.box.min[i]);
    return [{ name: t('Part.Volume'), say: () => power(p.volume, 3), main: true }, { name: t('Part.Area'), say: () => power(p.area, 2) }, { name: t('Part.Size'), say: () => size.map(x => fmt(x / mm(), PLACES[unit()] - 1)).join(' × ') + ' ' + unit() }];
  }

  // ---- two things ----------------------------------------------------------------------------------------------------------

  /** How near, how far, from centre to centre, which angle. */
  async function between(a, b) {
    const out = [], near = await nearestOf(a, b), curved = [a, b].some(x => ROUND.includes(x.kind) || ['curve', 'other', undefined].includes(x.kind));
    if (near) {
      const { from, to } = near, d = v3.sub(to, from);
      out.push({ name: t('Measure.Distance'), say: () => about(!near.exact && curved, len(near.d)), mark: [from, to], main: true });
      if (near.d > 1e-6 && d.filter(x => Math.abs(x) > 1e-4).length > 1) out.push({ name: 'ΔX · ΔY · ΔZ', say: () => about(curved, place(d.map(Math.abs))) });
    }
    // the step between two faces that do not lie over each other, the thickness square to a slanted wall
    const square = squareOn(a, b);
    if (square && !(near && Math.abs(near.d - square.d) < 1e-6 * Math.max(1, square.d))) out.push({ name: t('Measure.Square'), say: () => len(square.d), mark: [square.from, square.to] });
    if (a.shape && b.shape && !a.endless && !b.endless && !(a.kind === 'point' && b.kind === 'point')) { const far = farthest(a.shape(), b.shape()); out.push({ name: t('Measure.Longest'), say: () => about(!far.exact, len(far.d)), mark: [far.from, far.to] }); }
    return [...out, ...centres(a, b), ...angles(a, b)];
  }

  /** The shortest distance and where it is; exact: { d } is the number of the kernel. */
  async function nearestOf(a, b) {
    if (a.plane && b.plane) { if (Math.abs(v3.dot(a.dir, b.dir)) < PARALLEL) return null; const d = v3.dot(v3.sub(b.o, a.o), a.dir); return { d: Math.abs(d), from: a.o, to: v3.add(a.o, v3.scale(a.dir, d)), exact: true }; }
    if (a.plane) { const r = await nearestOf(b, a); return r && { ...r, from: r.to, to: r.from }; }
    if (b.plane) return toPlane(a.shape(), { o: b.o, n: b.dir });
    const near = nearest(a.shape(), b.shape());
    // the kernel measures parts where they were made: two things of one instance, or of a Part Studio
    if (near && a.side && b.side && a.place === b.place) { const exact = (await state.kernel.distance(a.side, b.side))?.distance; if (exact !== undefined && Math.abs(exact - near.d) < Math.max(0.01, near.d * 0.02)) return { ...near, d: exact, exact: true }; }
    return near;
  }

  /** From the centre of something round: to the other centre, how far two parallel axes are apart, to a straight edge or a flat face – what holes are drawn with. */
  function centres(a, b) {
    const round = x => x.r && ROUND.includes(x.kind), axis = x => ['cylinder', 'cone'].includes(x.kind);
    const line = (key, from, to) => ({ name: t(key), say: () => len(v3.dist(from, to)), mark: [from, to] }), foot = (p, x) => { const along = v3.dot(v3.sub(p, x.o), x.dir); return x.kind === 'plane' ? v3.sub(p, v3.scale(x.dir, along)) : v3.add(x.o, v3.scale(x.dir, along)); };
    if (round(a) && round(b)) {
      const out = [], parallel = a.dir && b.dir && Math.abs(v3.dot(a.dir, b.dir)) > PARALLEL;
      if (parallel) out.push(line('Measure.AxisDistance', foot(b.o, { kind: 'line', o: a.o, dir: a.dir }), b.o));
      // circles in one plane: the same number again
      if (!axis(a) && !axis(b) && !(parallel && Math.abs(v3.dot(v3.sub(b.o, a.o), a.dir)) < 1e-6)) out.push(line('Measure.CentreDistance', a.o, b.o));
      return out;
    }
    const [x, y] = round(a) ? [a, b] : [b, a];
    if (!round(x)) return [];
    if (y.kind === 'point') return [line('Measure.FromCentre', axis(x) ? foot(y.o, { kind: 'line', o: x.o, dir: x.dir }) : x.o, y.o)];
    if (!['line', 'plane'].includes(y.kind)) return [];
    // an axis that is not parallel has no one distance
    const lean = x.dir ? Math.abs(v3.dot(x.dir, y.dir)) : 0;
    if (axis(x) && (y.kind === 'plane' ? lean > 1e-9 : lean < PARALLEL)) return [];
    return [line('Measure.FromCentre', x.o, foot(x.o, y))];
  }

  function angles(a, b) {
    if (!FLAT.includes(a.kind) || !FLAT.includes(b.kind)) return [];
    const angle = Math.acos(Math.min(1, Math.abs(v3.dot(a.dir, b.dir)))) * DEG, turn = (a.kind === 'plane') === (b.kind === 'plane') ? angle : 90 - angle;
    return [{ name: t('Dialog.Angle'), say: () => degrees(turn) }];
  }

  // ---- the tool ------------------------------------------------------------------------------------------------------------

  let picked = [];                      // in an assembly: what was clicked, { hit, result, place, name, ref (as the view marks it) }

  async function toggle(on = state.mode !== 'measure') {
    if (on && !await app.leave()) return;
    if (on && !['studio', 'assembly'].includes(state.kind)) return;
    app.root.querySelectorAll('[data-action="measure"]').forEach(b => b.setAttribute('aria-pressed', String(on)));
    if (on) {
      app.setMode('measure');
      app.showHud(t('Measure.Hint'));
      if (state.kind === 'assembly') { app.assembly.cancel(); app.assembly.select([]); listen(); } else app.selected.draw();
      return;
    }
    if (state.mode === 'measure') app.setMode('idle');
    if (picked.length) { picked = []; viewport.setSelected([]); }
    app.selected.clear();
    app.showHud('');
    hide();
  }

  /** What lies under the pointer on a part of an assembly: a corner, an edge or a face, named as in its Part Studio. */
  function under(e) {
    const { layout } = app.assembly;
    for (const h of viewport.hitsAt(e.ndc, { kinds: ['vertex', 'edge', 'face'], touch: e.touch })) {
      const leaf = h.visible && layout?.leaves.get(h.partId), hit = leaf && nameHit({ ...h, partId: leaf.part.id }, leaf.cache.result);
      if (hit) return { hit, result: leaf.cache.result, place: layout.matrix(leaf), name: leaf.name, ref: h.ref, leaf };
    }
    return null;
  }

  const inAssembly = () => state.mode === 'measure' && state.kind === 'assembly';
  let listening = false;

  /** After the pointer of the page (pointer.js), which lights up whole faces only. */
  function listen() {
    if (listening) return;
    listening = true;
    viewport.on('hover', e => { if (inAssembly()) viewport.setHover(under(e)?.ref || null); });
    viewport.on('click', e => {
      if (!inAssembly()) return;
      const x = under(e), same = x && picked.findIndex(p => p.leaf.id === x.leaf.id && JSON.stringify(p.ref) === JSON.stringify(x.ref));
      if (!x) { if (!e.shift && !e.ctrl) picked = []; } else if (same >= 0) picked.splice(same, 1); else { if (picked.length >= 2 && !e.shift) picked = []; picked.push(x); }
      viewport.setSelected(picked.map(p => p.ref));
      say(picked);
    });
  }

  // another tab: nothing of the old one is measured
  viewport.on('parts', () => { if (picked.length) { picked = []; hide(); } });

  return { toggle, show, hide };
}
