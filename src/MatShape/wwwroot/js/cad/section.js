/* MatShape – the section view (like OnShape): up to three planes cut the parts, the side their normals point to is not drawn, the cut faces are hatched. A plane is one of the model or a
   flat face, which it goes with when the model changes. It cuts the view only, never the model; every tab has its own, and a named view can keep it (views.js).
   state.section = { planes: [{ plane: 'std:front' | 'plane:<id>' | 'face', ref? (the face), frame? (where it was seen last), offset (mm), flip }] } or null. */

import { DialogPick } from './dialogpick.js';
import { STANDARD_PLANES, offsetFrame } from './geom.js';
import { planeOf, viewRef } from './hits.js';
import { meshIndex } from './picking.js';
import { el, fmt, icon, t } from './util.js';

const MOST = 3, STD = ['front', 'right', 'top'];

/** The planes of a stored section, without what cannot be one (an older or a broken content). */
export function cleanPlanes(list) {
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite), frame = f => f && ['o', 'x', 'y', 'n'].every(k => vector(f[k]));
  return (Array.isArray(list) ? list : []).filter(p => p && typeof p === 'object' && (/^(std:(front|right|top)|plane:.+)$/.test(p.plane) || (p.plane === 'face' && frame(p.frame)))).slice(0, MOST)
    .map(p => ({ plane: p.plane, ...(p.plane === 'face' ? { frame: p.frame, ...(p.ref?.part && p.ref.face ? { ref: p.ref } : {}) } : {}), offset: Number.isFinite(p.offset) ? p.offset : 0, flip: p.flip === true }));
}

export function createSection(app) {
  const { $, state, viewport, root } = app, panel = $('[data-section-panel]');
  const kept = new Map();               // tab -> its planes
  let tab = null, rows = [];

  // ---- where the planes are ------------------------------------------------------------------------------------------------

  /** The plane something is cut by, before it is moved; its normal points to the side that is cut away. null: it is gone. */
  function baseOf(p) {
    if (p.plane.startsWith('std:')) return STANDARD_PLANES[p.plane.slice(4)];
    if (p.plane.startsWith('plane:')) return state.result?.planes.find(x => 'plane:' + x.fid === p.plane)?.frame || null;
    const at = p.ref && state.result && viewRef(p.ref, state.result), mesh = at && state.result.parts.find(x => x.id === at.part).mesh, n = at?.face !== undefined && meshIndex(mesh).flat(at.face);
    if (n) p.frame = planeOf(meshIndex(mesh).triangle(meshIndex(mesh).faces.get(at.face)[0])[0], n);
    return p.frame || null;
  }

  const framesOf = planes => planes.map(p => { const base = baseOf(p); return base && offsetFrame(base, p.offset, p.flip); }).filter(Boolean);

  /** A new cut that would show nothing (it only touches the parts, or misses them) starts in their middle. */
  function begin(p) {
    const base = baseOf(p), [lo, hi] = (base && viewport.span(base)) || [-1, 1], slack = (hi - lo) * 1e-3;
    if (hi > lo && (lo > -slack || hi < slack)) p.offset = Math.round((lo + hi) / 2 * 1000) / 1000;
    return p;
  }

  const fromHit = h => (h.kind === 'plane' ? { plane: h.ref.id ? 'plane:' + h.ref.id : 'std:' + h.ref.name } : { plane: 'face', ref: h.ref, frame: h.frame });
  const usable = h => h.kind === 'plane' || (h.kind === 'face' && h.flat && !!h.frame);

  // ---- on and off ----------------------------------------------------------------------------------------------------------

  function toggle(on = !state.section) {
    if (on && !state.section) {
      const chosen = state.kind === 'assembly' ? [] : app.selected.hits().filter(usable).slice(0, MOST);
      set((chosen.length ? chosen.map(fromHit) : [{ plane: 'std:front' }]).map(p => begin({ offset: 0, flip: false, ...p })));
    } else if (!on) set(null);
  }

  /** The planes of now (null: none), as a named view keeps them. */
  const now = () => (state.section ? structuredClone(state.section.planes) : null);

  function set(planes) {
    const list = cleanPlanes(planes);
    if (state.mode === 'pickplane' && picking) app.sketch.stopPicking();
    state.section = list.length ? { planes: list } : null;
    panel.hidden = !state.section;
    $('[data-action="section"]')?.setAttribute('aria-pressed', String(!!state.section));
    draw();
    update();
  }

  /** Cuts the view as it is now; called again when the model was made again. */
  function update() {
    if (!state.section) { viewport.setSection(null); return; }
    const u = app.unit(), shown = state.section.planes.map(p => ({ p, base: baseOf(p) })).filter(x => x.base);
    follow();
    viewport.setSection(shown.length ? { planes: shown.map(({ p, base }) => ({ frame: offsetFrame(base, p.offset, p.flip), axis: base.n, offset: p.offset, unit: u, label: v => `${fmt(v / u, 2)} ${app.units()}`, changed: v => { p.offset = v; update(); } })) } : null);
  }

  // ---- the panel: a line for every plane -----------------------------------------------------------------------------------

  const small = (name, ic, onclick, more) => el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', 'aria-label': name, 'data-tip': name, onclick, ...more }, icon(ic));

  function draw() {
    rows = [];
    const planes = state.section?.planes || [];
    panel.replaceChildren(el('span', { class: 'ms-section__title' }, icon('section'), el('span', null, t('Section.Title'))), el('div', { class: 'ms-section__planes' }, planes.map(line)),
      ...(planes.length && planes.length < MOST ? [small(t('Section.Add'), 'plus', add)] : []), small(t('Section.Close'), 'x', () => toggle(false), { 'data-tip-align': 'end' }));
    // what is measured stands above it
    panel.parentElement.style.setProperty('--ms-section-h', planes.length ? panel.offsetHeight + 8 + 'px' : '0px');
  }

  function line(p, i) {
    const planes = state.result?.planes || [], select = el('select', { class: 'mat-select mat-select--sm mat-input--sm', 'aria-label': t('Section.Plane') },
      STD.map(n => el('option', { value: 'std:' + n }, t('Plane.' + n))), planes.map(x => el('option', { value: 'plane:' + x.fid }, app.featureName(x.fid))), p.plane === 'face' ? el('option', { value: 'face' }, t('Plane.face')) : null, el('option', { value: 'pick' }, t('Section.Pick')));
    // a plane that was deleted meanwhile: the section waits for another one
    if (![...select.options].some(o => o.value === p.plane)) select.prepend(el('option', { value: p.plane }, t('Section.Gone')));
    select.value = p.plane;
    const range = el('input', { type: 'range', class: 'ms-section__range', 'aria-label': t('Section.Offset') }), value = el('input', { class: 'mat-input mat-input--sm mat-mono ms-section__value', inputmode: 'decimal', autocomplete: 'off', 'aria-label': t('Section.Offset') });
    const flip = small(t('Section.Flip'), 'flip', () => { p.flip = !p.flip; flip.setAttribute('aria-pressed', String(p.flip)); update(); }, { 'aria-pressed': String(p.flip) });
    select.addEventListener('change', () => {
      if (select.value === 'pick') { select.value = p.plane; pick(i); return; }
      state.section.planes[i] = begin({ plane: select.value, offset: 0, flip: p.flip });
      draw();
      update();
    });
    range.addEventListener('input', () => { p.offset = Number(range.value) * app.unit(); update(); });
    const typed = () => { const v = Number(value.value.replace(',', '.')); if (value.value.trim() && Number.isFinite(v)) p.offset = v * app.unit(); value.blur(); update(); };
    value.addEventListener('change', typed);
    value.addEventListener('keydown', e => { if (e.key === 'Enter') typed(); else if (e.key === 'Escape') { value.value = fmt(p.offset / app.unit(), 3); value.blur(); e.stopPropagation(); } });
    rows.push({ p, range, value });
    return el('div', { class: 'ms-section__line' }, select, range, value, el('span', { class: 'ms-section__unit' }, app.units()), flip, state.section.planes.length > 1 ? small(t('Section.Remove'), 'trash', () => { state.section.planes.splice(i, 1); draw(); update(); }) : null);
  }

  /** The slider spans what is to be seen along the normal of the plane; the field shows the value unless somebody types in it. */
  function follow() {
    const u = app.unit();
    for (const { p, range, value } of rows) {
      const base = baseOf(p);
      let [lo, hi] = (base && viewport.span(base)) || [-50, 50];
      if (!(hi > lo)) { lo = -50; hi = 50; }
      range.min = String(Math.floor(lo / u)); range.max = String(Math.ceil(hi / u));
      range.step = String(Math.max(0.001, 10 ** (Math.floor(Math.log10((hi - lo) / u)) - 2)));
      range.value = String(p.offset / u);
      if (document.activeElement !== value) value.value = fmt(p.offset / u, 3);
    }
  }

  function add() {
    const used = state.section.planes.map(p => p.plane), next = STD.find(n => !used.includes('std:' + n)) || 'top';
    state.section.planes.push(begin({ plane: 'std:' + next, offset: 0, flip: false }));
    draw();
    update();
  }

  // ---- a plane or a face from the view -------------------------------------------------------------------------------------

  let picking = false, asked = null;
  viewport.on('click', e => asked?.(e));

  /** The next click in the view says what the cut goes along. */
  async function pick(i) {
    if (!await app.leave() || !state.section) return;
    const taken = p => { const old = state.section.planes[i]; app.sketch.stopPicking(); if (!old) return; state.section.planes[i] = begin({ offset: 0, flip: old.flip, ...p }); draw(); update(); };
    app.selected.clear();
    app.setMode('pickplane');
    root.classList.add('is-picking');
    app.showHud(t('Section.Pick.Hint'));
    picking = true;
    const over = () => { picking = false; };
    if (state.kind === 'assembly') {
      // the parts of an assembly have no names a feature could use: the plane stays where it was clicked
      state.picker = { close() { asked = null; over(); } };
      asked = e => {
        const hit = viewport.pick(e.ndc), n = hit && viewport.faceNormal(hit.partId, hit.faceId), plane = !hit && viewport.pickPlane(e.ndc);
        // after everybody has heard the click: it is not one on a part
        if (n) queueMicrotask(() => taken({ plane: 'face', frame: planeOf(hit.point, n) })); else if (plane && STANDARD_PLANES[plane.key]) queueMicrotask(() => taken({ plane: 'std:' + plane.key }));
      };
      return;
    }
    const picker = state.picker = new DialogPick(viewport, { input: state.result, params: () => ({}), sketches: () => [], say() {}, planesShown: () => state.planes, hidden: state.hidden }), close = picker.close.bind(picker);
    picker.close = () => { over(); close(); };
    picker.begin({ hint: '', marks: () => [], activate() {}, wants: usable, take: h => taken(fromHit(h)) });
  }

  // every tab has a cut of its own
  viewport.on('parts', () => {
    const id = state.studio?.id ?? null;
    if (id === tab) return;
    if (tab !== null) kept.set(tab, now());
    tab = id;
    set(kept.get(id) || null);
  });

  return { toggle, update, now, set, framesOf };
}
