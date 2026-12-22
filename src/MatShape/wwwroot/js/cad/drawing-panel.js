/* MatShape – the controls of the drawing tab: the settings in the side bar (what is drawn, sheet, views, sections, title block) and the card over the sheet for what is chosen: a note with its
   tolerance and texts, a section, a broken view, a view, or the choices of the open tool. Every change goes through the editor (drawingeditor.js) as one step of the history. */

import { PLACES, DIMENSION_UNITS, USUAL, dimensionUnit } from './drawing-text.js';
import { SCALES, SHEETS } from './drawing-sheet.js';
import { TOLERANCES, VALUED, toleranceOf } from './drawing-notes.js';
import { MAIN } from './drawing-setup.js';
import { massText, viewName } from './drawing-page.js';
import { el, fmt, icon, t } from './util.js';

const FITS = ['H7', 'H8', 'H9', 'H11', 'JS9', 'N9', 'P9', 'f7', 'g6', 'h6', 'h9', 'h11', 'js6', 'k6', 'm6', 'n6', 'p6', 'r6', 's6'];
/** A number as people type it. */
const typed = s => { const v = Number(String(s).trim().replace(',', '.')); return String(s).trim() && Number.isFinite(v) ? v : null; };

/** The controls, all in the size of the side bar. off: only to be read. */
function controls(off) {
  const label = (text, control) => el('label', { class: 'mat-field ms-field-sm' }, el('span', { class: 'mat-label' }, text), control);
  return {
    label,
    select(value, options, apply) {
      const s = el('select', { class: 'mat-select mat-select--sm mat-input--sm', disabled: off }, options.map(([v, text]) => el('option', { value: v, selected: String(v) === String(value) }, text)));
      s.addEventListener('change', () => apply(s.value));
      return s;
    },
    check(text, value, apply) {
      const i = el('input', { type: 'checkbox', checked: !!value, disabled: off });
      i.addEventListener('change', () => apply(i.checked));
      return el('label', { class: 'mat-check ms-check' }, i, el('span', { class: 'mat-check__text' }, text));
    },
    text(value, apply, more = {}) {
      const i = el('input', { class: 'mat-input mat-input--sm', value: value ?? '', maxlength: 80, autocomplete: 'off', disabled: off, ...more });
      i.addEventListener('change', () => apply(i.value.trim()));
      i.addEventListener('keydown', e => { if (e.key === 'Enter') i.blur(); });
      return i;
    },
    number(value, apply, more = {}) {
      const show = value === null || value === undefined ? '' : fmt(value, 6), i = el('input', { class: 'mat-input mat-input--sm mat-mono', value: show, inputmode: 'decimal', autocomplete: 'off', disabled: off, ...more });
      i.addEventListener('change', () => { const v = typed(i.value); if (v === null && i.value.trim()) i.value = show; else apply(v); });
      i.addEventListener('keydown', e => { if (e.key === 'Enter') i.blur(); });
      return i;
    },
    area(value, apply) {
      const a = el('textarea', { class: 'mat-textarea mat-input--sm ms-drawcard__text', rows: 3, maxlength: 500, disabled: off });
      a.value = value || '';
      a.addEventListener('change', () => apply(a.value));
      return a;
    },
    button: (text, sign, act, more = {}) => el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm', disabled: off, onclick: act, ...more }, sign ? icon(sign) : null, el('span', null, text)),
    /** One of a few: a row of buttons. */
    choice(value, options, apply, name) {
      return el('div', { class: 'mat-seg ms-drawseg', role: 'group', 'aria-label': name }, options.map(([v, text]) => el('button', { type: 'button', class: 'mat-seg__btn', disabled: off, 'aria-pressed': String(String(v) === String(value)), onclick: () => apply(v) }, text)));
    },
    pair: (...x) => el('div', { class: 'ms-dialog__pair' }, x),
  };
}

const placesList = unit => [['', t('Drawing.Places.Auto', PLACES[unit])], ...[0, 1, 2, 3, 4, 5].map(n => [n, String(n)])];

// ---- the side bar --------------------------------------------------------------------------------------------------------------------------------------------------

/** In the list of the configurations: the one the Part Studio shows. */
const SHOWN = '*';

/** Builds the settings; parts that were folded open stay open. */
export function renderPanel(panel, ed) {
  const { d, host, book } = ed, off = !host.canEdit(), c = controls(off), unit = dimensionUnit(d.unit, host.units()), factor = host.unit(), b = d.block || {}, open = new Set([...panel.querySelectorAll('details[open]')].map(x => x.dataset.part)), scroll = panel.querySelector('.ms-drawpanel')?.scrollTop || 0;
  if (!panel.firstChild) for (const x of ['sheet', 'views']) open.add(x);
  const group = (name, title, ...children) => { const g = el('details', { class: 'ms-drawgroup', 'data-part': name }, el('summary', null, title), el('div', { class: 'ms-drawgroup__body' }, children)); g.open = open.has(name); return g; };
  const set = (key, v) => ed.edit(x => { x[key] = v; }), all = (key, v) => ed.edit((_, whole) => { whole[key] = v; }), block = (key, v) => ed.edit((_, whole) => { whole.block = { ...whole.block, [key]: v || undefined }; });
  const sources = ed.source.sources(), source = sources.find(s => s.id === d.source), assembly = source?.kind === 'assembly', view = k => c.check(t('Drawing.View.' + k), d.views[k], v => ed.edit(x => { x.views = { ...x.views, [k]: v }; }));

  // which configuration of the Part Studio: one of them for good, or always the one that is shown there
  const configuration = !assembly && source?.configurations.length ? c.label(t('Config.One'), c.select(d.configuration === undefined ? SHOWN : d.configuration ?? '', [[SHOWN, t('Drawing.Config.Shown')], ['', t('Config.Default')], ...source.configurations.map(x => [x.id, x.name])],
    v => ed.edit(x => { if (v === SHOWN) delete x.configuration; else x.configuration = v || null; x.parts = null; }))) : null;
  const parts = !assembly && book?.all?.length > 1 ? group('parts', t('Drawing.Parts'), book.all.map(p => c.check(p.name, !d.parts || d.parts.includes(p.id), on => ed.edit(x => {
    const now = new Set(x.parts || book.all.map(q => q.id));
    if (on) now.add(p.id); else now.delete(p.id);
    x.parts = now.size === book.all.length ? null : [...now];
  })))) : null;

  const offset = c.number((d.section?.offset || 0) / factor, v => { if (v !== null) ed.edit(x => { if (x.section) x.section = { ...x.section, offset: v * factor }; }); });
  const own = d.sections.map(s => el('div', { class: 'ms-drawrow' },
    el('button', { type: 'button', class: 'ms-drawrow__name', onclick: () => ed.choose(s.id) }, viewName(d, s.id)),
    off ? null : el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm mat-btn--icon', 'aria-label': t('Drawing.Remove', viewName(d, s.id)), onclick: () => ed.remove(s.id) }, icon('trash'))));

  panel.replaceChildren(
    el('h2', { class: 'ms-side__head' }, el('span', null, t('Drawing.Settings'))),
    el('div', { class: 'ms-drawpanel mat-form' },
      c.label(t('Drawing.SourceOf'), c.select(d.source ?? '', [...(source ? [] : [[d.source ?? '', '–']]), ...sources.map(s => [s.id, s.name])], v => ed.edit(x => { x.source = Number(v) || null; x.parts = null; delete x.configuration; }))),
      configuration,
      parts,
      group('sheet', t('Drawing.Sheet'),
        c.pair(c.label(t('Drawing.Size'), c.select(d.sheet, Object.keys(SHEETS).map(s => [s, s]), v => set('sheet', v))), c.label(t('Drawing.Orient'), c.select(d.orient, [['landscape', t('Drawing.Orient.landscape')], ['portrait', t('Drawing.Orient.portrait')]], v => set('orient', v)))),
        c.pair(c.label(t('Drawing.Scale'), c.select(d.scale, [['auto', t('Drawing.Scale.Auto')], ...SCALES.map(([x, y]) => [`${x}:${y}`, `${x} : ${y}`])], v => set('scale', v))), c.label(t('Drawing.Angle'), c.select(d.angle, [[1, t('Drawing.Angle.1')], [3, t('Drawing.Angle.3')]], v => all('angle', Number(v))))),
        c.pair(c.label(t('Drawing.Unit'), c.select(d.unit || '', [['', t('Drawing.Unit.Auto', dimensionUnit(null, host.units()))], ...DIMENSION_UNITS.map(u => [u, u])], v => all('unit', v || undefined))), c.label(t('Drawing.Places'), c.select(Number.isInteger(d.places) ? d.places : '', placesList(unit), v => all('places', v === '' ? undefined : Number(v))))),
        c.check(t('Drawing.Zones'), d.zones, v => all('zones', v))),
      group('views', t('Drawing.Views'),
        c.label(t('Drawing.Base'), c.select(d.base, MAIN.map(k => [k, t('Drawing.Side.' + k)]), v => set('base', v))),
        el('div', { class: 'ms-drawviews' }, [...MAIN, 'iso', ...(assembly ? ['explode'] : [])].map(view)),
        assembly && d.views.explode ? c.label(t('Drawing.Share'), share(d.share, off, v => set('share', v))) : null,
        c.check(t('Drawing.Hidden'), d.hidden, v => set('hidden', v)),
        c.check(t('Drawing.Tangent'), d.tangent, v => set('tangent', v)),
        Object.keys(d.moved).length ? c.button(t('Drawing.ResetViews'), 'rotate-ccw', () => set('moved', {})) : null),
      group('sections', t('Drawing.Sections'),
        c.label(t('Drawing.Section'), c.select(d.section?.plane || 'none', ['none', 'front', 'right', 'top'].map(k => [k, t('Drawing.Section.' + k[0].toUpperCase() + k.slice(1))]), v => ed.edit(x => { x.section = v === 'none' ? null : { plane: v, offset: x.section?.offset || 0 }; }))),
        d.section ? c.label(`${t('Drawing.Offset')} (${host.units()})`, offset) : null, own,
        el('p', { class: 'mat-hint' }, t('Drawing.SectionHint'))),
      group('notes', t('Drawing.Shown'),
        c.check(t('Drawing.Dims'), d.dims, v => set('dims', v)),
        c.check(t('Drawing.Centres'), d.centres, v => set('centres', v)),
        c.check(t('Drawing.Threads'), d.threads, v => set('threads', v)),
        c.check(t('Drawing.List'), d.list, v => set('list', v)),
        book?.rows?.length > 1 && ed.sheet?.placed ? c.button(t('Drawing.Balloons'), 'balloon', () => ed.balloons()) : null),
      group('block', t('Drawing.TitleBlock'),
        c.label(t('Drawing.Name'), c.text(d.title, v => all('title', v), { placeholder: host.name() })),
        c.pair(c.label(t('Drawing.Block.Number'), c.text(b.number, v => block('number', v))), c.label(t('Drawing.Block.Revision'), c.text(b.revision, v => block('revision', v)))),
        c.pair(c.label(t('Drawing.Block.Material'), c.text(b.material, v => block('material', v), { placeholder: book?.material || '' })), c.label(t('Drawing.Block.Mass'), c.text(b.mass, v => block('mass', v), { placeholder: massText(book?.mass) }))),
        c.pair(c.label(t('Drawing.Block.By'), c.text(b.by, v => block('by', v), { placeholder: host.person() })), c.label(t('Drawing.Block.Date'), c.text(b.date, v => block('date', v), { type: 'date' }))),
        c.label(t('Drawing.Block.Tolerance'), c.text(b.tolerance, v => block('tolerance', v), { placeholder: 'ISO 2768-m' }))),
      el('p', { class: 'mat-hint' }, t('Drawing.TabHint'))),
  );
  panel.querySelector('.ms-drawpanel').scrollTop = scroll;
}

function share(value, off, apply) {
  const r = el('input', { type: 'range', class: 'ms-asmlist__range', min: 0, max: 100, value: Math.round(value * 100), disabled: off });
  r.addEventListener('change', () => apply(Number(r.value) / 100));
  return r;
}

// ---- the card ----------------------------------------------------------------------------------------------------------------------------------------------------------

/** What the card shows for the chosen thing or the open tool: elements, or null for nothing. */
export function cardFor(ed) {
  const off = !ed.host.canEdit(), c = controls(off), x = ed.chosen(), head = (title, ...more) => el('div', { class: 'ms-drawcard__head' }, el('h3', null, title), more, el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm mat-btn--icon', 'aria-label': t('Drawing.Close'), onclick: () => ed.choose(null) }, icon('x')));
  if (ed.active?.options) return toolCard(ed, c);
  // who only looks sees what is chosen on the sheet
  if (!x || off) return null;
  const drop = c.button(t('Drawing.Tool.Delete'), 'trash', () => ed.remove(x.id));
  if (x.type === 'view') {
    const at = ed.d.moved[x.id], many = ed.sheet?.placed && ed.book?.rows?.length > 1;
    return [head(viewName(ed.d, x.id)), el('p', { class: 'mat-hint' }, t(['iso', 'explode'].includes(x.id) ? 'Drawing.ViewHintFree' : 'Drawing.ViewHint')),
      at || many ? el('div', { class: 'ms-drawcard__tools' }, many ? c.button(t('Drawing.Balloons'), 'balloon', () => ed.balloons(x.id)) : null, at ? c.button(t('Drawing.ViewBack'), 'rotate-ccw', () => ed.edit(d => { const { [x.id]: _, ...rest } = d.moved; d.moved = rest; })) : null) : null];
  }
  if (x.type === 'break') return [head(t('Drawing.Tool.break')), el('p', { class: 'mat-hint' }, t('Drawing.BreakHint')), el('div', { class: 'ms-drawcard__tools' }, drop)];
  if (x.type === 'section') {
    const set = fn => ed.edit(d => { d.sections = d.sections.map(s => (s.id === x.id ? { ...s, ...fn(s) } : s)); }), s = x.thing;
    return [head(viewName(ed.d, x.id)), ed.gone(x.id) ? lost(ed, x, off) : null,
      s ? c.pair(c.label(t('Drawing.Letter'), c.text(s.letter, v => { if (v) set(() => ({ letter: v.slice(0, 3) })); }, { maxlength: 3 }))) : null,
      el('div', { class: 'ms-drawcard__tools' }, s ? c.button(t('Drawing.Flip'), 'flip', () => set(o => ({ flip: !o.flip }))) : null, drop)];
  }
  return [head(t('Drawing.Kind.' + x.thing.kind)), ed.gone(x.id) ? lost(ed, x, off) : null, ...noteFields(ed, c, x.thing), el('div', { class: 'ms-drawcard__tools' }, ed.canPick(x.thing) && !ed.gone(x.id) ? c.button(t('Drawing.PickAgain'), 'target', () => ed.pickAgain(x.id)) : null, drop)];
}

function lost(ed, x, off) {
  return el('div', { class: 'mat-alert mat-alert--danger ms-drawcard__lost', role: 'status' }, icon('alert'), el('div', { class: 'mat-alert__body' }, el('p', null, t('Drawing.Lost')),
    off || x.type === 'section' ? null : el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', onclick: () => ed.pickAgain(x.id) }, t('Drawing.PickAgain'))));
}

/** The fields of a note by its kind. */
function noteFields(ed, c, n) {
  const set = more => ed.editNote(n.id, more), out = [], { num } = ed.sheet, { unit } = num;
  if (n.kind === 'text' || n.kind === 'leader') out.push(c.label(t('Drawing.Text'), c.area(n.text, v => set({ text: v.trim() || t('Drawing.Text.New') }))));
  if (n.kind === 'text') out.push(c.pair(c.label(t('Drawing.TextSize'), c.select(n.size || 3.5, [2.5, 3.5, 5, 7, 10].map(v => [v, `${fmt(v, 1)} mm`]), v => set({ size: Number(v) }))), c.check(t('Drawing.Bold'), n.bold, v => set({ bold: v || undefined }))));
  if (VALUED.has(n.kind)) {
    out.push(c.pair(c.label(t('Drawing.Prefix'), c.text(n.pre, v => set({ pre: v || undefined }), { maxlength: 20 })), c.label(t('Drawing.Suffix'), c.text(n.suf, v => set({ suf: v || undefined }), { maxlength: 30 }))));
    const tol = toleranceOf(n, num) || {}, usual = n.kind === 'angle' ? 0.1 : USUAL[unit], kinds = n.kind === 'hole' ? ['', 'sym', 'fit'] : ['', 'sym', 'dev', 'lim', 'fit', 'basic', 'ref'], change = more => set({ tol: { ...tol, ...more, unit } });
    out.push(c.pair(
      c.label(t('Drawing.Tol'), c.select(tol.k || '', kinds.filter(k => k !== 'fit' || n.kind !== 'angle').map(k => [k, t('Drawing.Tol.' + (k || 'none'))]), k => set({ tol: k ? { k, up: tol.up ?? usual, lo: tol.lo ?? (k === 'sym' ? undefined : -usual), fit: tol.fit || (k === 'fit' ? 'H7' : undefined), unit } : undefined }))),
      c.label(t('Drawing.Places'), c.select(Number.isInteger(n.places) ? n.places : '', placesList(unit), v => set({ places: v === '' ? undefined : Number(v) })))));
    if (tol.k === 'sym') out.push(c.label('±', c.number(tol.up, v => change({ up: Math.abs(v || 0) }))));
    if (tol.k === 'dev' || tol.k === 'lim') out.push(c.pair(c.label(t('Drawing.Upper'), c.number(tol.up, v => change({ up: v || 0 }))), c.label(t('Drawing.Lower'), c.number(tol.lo, v => change({ lo: v || 0 })))));
    if (tol.k === 'fit') out.push(c.label(t('Drawing.Tol.fit'), c.text(tol.fit, v => change({ fit: v || 'H7' }), { list: 'ms-draw-fits', maxlength: 12 })), el('datalist', { id: 'ms-draw-fits' }, FITS.map(f => el('option', { value: f }))));
  }
  if (n.kind === 'hole') out.push(c.check(t('Drawing.CountHoles'), n.count !== false, v => set({ count: v ? undefined : false })));
  if (n.kind === 'finish') out.push(c.label(t('Drawing.Rough'), c.text(n.rough, v => set({ rough: v }), { maxlength: 24 })), c.label(t('Drawing.Finish'), c.select(n.way || 'any', ['any', 'cut', 'keep'].map(k => [k, t('Drawing.Finish.' + k)]), v => set({ way: v }))));
  if (n.kind === 'gtol') {
    out.push(c.label(t('Drawing.Sign'), c.select(n.sign, Object.keys(TOLERANCES).map(k => [k, `${TOLERANCES[k]}  ${t('Drawing.Sign.' + k)}`]), v => set({ sign: v }))),
      c.pair(c.label(`${t('Drawing.Zone')} (${unit})`, c.number(num.typed(n.zone, n.unit), v => set({ zone: Math.abs(v || 0), unit }))), c.label(t('Drawing.Mod'), c.select(n.mod || '', [['', '–'], ['M', 'Ⓜ'], ['L', 'Ⓛ'], ['P', 'Ⓟ']], v => set({ mod: v || undefined })))),
      c.check(t('Drawing.ZoneRound'), n.dia, v => set({ dia: v || undefined })),
      c.label(t('Drawing.Datums'), c.text((n.datums || []).join(' '), v => set({ datums: v.split(/[\s,;|]+/).filter(Boolean).slice(0, 3) }), { maxlength: 20, placeholder: 'A B C' })));
  }
  if (n.kind === 'datum' || n.kind === 'detail') out.push(c.label(t('Drawing.Letter'), c.text(n.letter, v => { if (v) set({ letter: v.slice(0, 3) }); }, { maxlength: 3 })));
  if (n.kind === 'detail') out.push(c.label(t('Drawing.DetailFactor'), c.select(n.factor || 2, [2, 3, 4, 5, 10].map(f => [f, `× ${f}`]), v => set({ factor: Number(v) }))));
  return out;
}

/** The choices of the open tool. */
function toolCard(ed, c) {
  const o = ed.active.options;
  if (o.factor) return [c.label(t('Drawing.DetailFactor'), c.select(o.factor, [2, 3, 4, 5, 10].map(f => [f, `× ${f}`]), v => o.set(Number(v))))];
  return [c.choice(o.mode, ['straight', 'half', 'offset'].map(k => [k, t('Drawing.Cut.' + k)]), v => { o.set(v); ed.refreshCard(); ed.hint(); }, t('Drawing.Tool.section')), o.ready ? c.button(t('Drawing.Done'), 'check', () => o.done()) : null];
}
