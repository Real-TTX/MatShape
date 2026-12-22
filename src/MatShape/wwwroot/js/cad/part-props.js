/* MatShape – the panel "Properties" at the right (sidepanel.js) of the chosen parts, or of the whole Part Studio when nothing is chosen: name, material and density, what the parts weigh, how
   big they are, their centre of gravity and moments of inertia, and how they look (part-paint.js). The numbers are those of the kernel (exact parts: exact) in the units of the model; a click
   copies one. The centre and the main axes can be shown in the view as long as the panel is open (part-marks.js). */

import { mainAxes, materialOf, massOf } from './mass.js';
import { createMaterialField } from './part-material.js';
import { axisColours, hideMass, showMass } from './part-marks.js';
import { densityUnit, digits, inertiaUnit, massUnit, typed } from './part-numbers.js';
import { createPaint } from './part-paint.js';
import { check } from './fields.js';
import { el, icon, readLocal, swatch, t, uid, writeLocal } from './util.js';

const SHUT = 'props.shut', MARKS = 'props.marks';

export function createProps(app) {
  const { state, viewport, canEdit } = app;
  const materialField = createMaterialField(app), paint = createPaint(app);
  let known = new Map();                 // number of a mesh -> { volume, area, centre, inertia } (mass.js): as long as the shape is the same they are
  let asked = null, marks = readLocal(MARKS) === true;
  const shut = new Set(readLocal(SHUT) || []);

  const lang = () => document.documentElement.lang || 'en', units = () => app.units(), unit = () => app.unit();

  // ---- what it is about ------------------------------------------------------------------------------------------------------

  /** The chosen parts and those of chosen faces and edges; nothing chosen: all. */
  function subject() {
    const list = state.result.parts, faces = new Map(), ids = new Set();
    for (const h of app.selected.hits()) {
      if (!h.part) continue;
      ids.add(h.part);
      if (h.kind === 'face') faces.set(h.part, [...new Set([...(faces.get(h.part) || []), h.ref.face])]);
    }
    const chosen = list.filter(p => ids.has(p.id)), parts = chosen.length ? chosen : list;
    return { parts, faces, whole: !chosen.length, key: parts.map(p => p.id).join(' ') };
  }

  /** The numbers of parts, asked of the kernel once per shape; null while the answer is on its way. */
  function numbersOf(parts) {
    if (parts.every(p => known.has(p.meshId))) return parts.map(p => known.get(p.meshId));
    const { result } = state, want = parts.filter(p => !known.has(p.meshId)), key = `${result.id}/${want.map(p => p.id).join(' ')}`;
    if (asked === key) return null;
    asked = key;
    state.kernel.mass(want).then(list => {
      if (asked === key) asked = null;
      // (a result that was given back meanwhile has no parts any more)
      if (list.length !== want.length || state.result !== result) { app.side.update(); return; }
      const now = new Set(result.parts.map(p => p.meshId));
      known = new Map([...known].filter(([id]) => now.has(id)));
      want.forEach((p, i) => known.set(p.meshId, list[i]));
      app.side.update();
    }, e => { console.warn('MatShape: no mass', e); });
    return null;
  }

  // ---- pieces of the panel ---------------------------------------------------------------------------------------------------

  /** A group that folds; whether it is open is kept on this device. */
  function section(name, title, ...children) {
    const box = el('details', { class: 'ms-props__group', open: !shut.has(name) }, el('summary', { 'data-key': 'group-' + name }, title), el('div', { class: 'ms-props__body' }, ...children));
    box.addEventListener('toggle', () => { if (box.open) shut.delete(name); else shut.add(name); writeLocal(SHUT, shut.size ? [...shut] : null); });
    return box;
  }

  /** A number that a click copies, with more digits than it shows and without its unit. */
  function number(value, label, { size = 0, count = 6, suffix = '' } = {}) {
    const say = n => digits(value, n, { size, lang: lang() });
    return el('button', { type: 'button', class: 'ms-props__number mat-mono', 'data-copy': say(12), 'data-tip': t('Props.Copy'), 'data-tip-align': 'end', 'aria-label': `${label} ${say(count)} ${suffix}`.trim() }, say(count), suffix ? el('span', { class: 'ms-props__unit' }, suffix) : null);
  }
  const waiting = () => el('span', { class: 'ms-props__wait' }, '…');
  const row = (label, ...values) => el('div', { class: 'ms-props__row' }, el('span', { class: 'ms-props__label' }, label), el('span', { class: 'ms-props__values' }, values));

  /** What all have in common: { value, mixed }. */
  const common = values => ({ value: values[0], mixed: values.some(v => JSON.stringify(v ?? null) !== JSON.stringify(values[0] ?? null)) });

  // ---- name and material -----------------------------------------------------------------------------------------------------

  function head({ parts, whole }) {
    if (parts.length > 1) return el('p', { class: 'ms-props__about' }, icon('part'), el('strong', null, t(whole ? 'Props.All' : 'Props.Parts', parts.length)));
    const [part] = parts, id = uid('n'), input = el('input', { class: 'mat-input mat-input--sm', id, value: part.name || '', placeholder: app.parts.name(part), maxlength: 120, autocomplete: 'off', spellcheck: 'false', readonly: !canEdit(), 'data-key': 'name' });
    if (!canEdit()) input.value = app.parts.name(part);
    input.addEventListener('change', () => { if (input.value.trim() !== (part.name || '')) app.parts.rename(part.id, input.value); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    return el('div', { class: 'mat-field ms-field-sm' }, el('label', { class: 'mat-label', for: id }, t('Props.Name')), el('div', { class: 'ms-props__name' }, swatch(part.color, 'ms-swatch'), input));
  }

  function material({ parts, key }) {
    const ids = parts.map(p => p.id), of = common(parts.map(p => p.material)), dense = common(parts.map(p => p.density)), u = densityUnit(units());
    const field = materialField({ about: key, value: of.value, mixed: of.mixed, can: canEdit(), apply: m => app.parts.dressed(ids, { material: m, density: undefined }) });
    const id = uid('d'), shown = dense.mixed || !dense.value ? '' : digits(dense.value / u.of, 6, { lang: lang() });
    const input = el('input', { class: 'mat-input mat-input--sm mat-mono', id, value: shown, placeholder: dense.mixed ? t('Props.Different') : '–', inputmode: 'decimal', autocomplete: 'off', readonly: !canEdit(), 'data-key': 'density' });
    input.addEventListener('change', () => {
      const text = input.value.trim(), v = typed(text);
      if (text === shown) return;
      if (text && !(v > 0 && v < 1e6)) { input.value = shown; return; }
      const d = text ? Number((v * u.of).toPrecision(8)) : undefined;
      // the density of the material itself is nothing of one's own
      app.parts.dressed(ids, look => ({ density: d !== undefined && Math.abs(d - (materialOf(look.material)?.density ?? Infinity)) < 1e-9 ? undefined : d }));
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    return el('div', { class: 'ms-props__material' },
      el('div', { class: 'mat-field ms-field-sm' }, el('label', { class: 'mat-label', for: field.id }, t('Props.Material')), field.node),
      el('div', { class: 'mat-field ms-field-sm' }, el('label', { class: 'mat-label', for: id }, `${t('Props.Density')} (${u.unit})`), input));
  }

  // ---- the numbers -----------------------------------------------------------------------------------------------------------

  /** Mass, sizes, centre, moments of all the parts together. */
  function mass({ parts }) {
    const inside = numbersOf(parts), all = inside && massOf(parts.map((p, i) => ({ ...inside[i], density: p.density })));
    const dense = parts.filter(p => p.density), grams = dense.reduce((s, p) => s + p.volume / 1000 * p.density, 0), m = massUnit(grams, units()), sum = key => parts.reduce((s, p) => s + p[key], 0);
    const box = { min: [0, 1, 2].map(i => Math.min(...parts.map(p => p.box.min[i]))), max: [0, 1, 2].map(i => Math.max(...parts.map(p => p.box.max[i]))) }, size = Math.max(...box.max.map((v, i) => v - box.min[i]), ...box.max.map(Math.abs), ...box.min.map(Math.abs));
    const rows = [
      row(t('Props.Mass'), dense.length ? number(grams / m.of, t('Props.Mass'), { suffix: m.unit }) : el('span', { class: 'ms-props__none' }, canEdit() ? t('Props.Mass.None') : '–')),
      dense.length && dense.length < parts.length ? el('p', { class: 'ms-props__hint' }, icon('alert'), el('span', null, t(parts.length - dense.length === 1 ? 'Props.Mass.Without1' : 'Props.Mass.Without', parts.length - dense.length))) : null,
      row(t('Part.Volume'), number(sum('volume') / unit() ** 3, t('Part.Volume'), { suffix: units() + '³' })),
      row(t('Part.Area'), number(sum('area') / unit() ** 2, t('Part.Area'), { suffix: units() + '²' })),
      el('div', { class: 'ms-props__three' }, el('span', { class: 'ms-props__label' }, `${t('Part.Size')} (${units()})`), ['X', 'Y', 'Z'].map((a, i) => axis(a, number((box.max[i] - box.min[i]) / unit(), `${t('Part.Size')} ${a}`, { size: size / unit(), count: 5 })))),
      el('div', { class: 'ms-props__three' }, el('span', { class: 'ms-props__label' }, `${t('Props.Centre')} (${units()})`), ['X', 'Y', 'Z'].map((a, i) => axis(a, all ? number(all.centre[i] / unit(), `${t('Props.Centre')} ${a}`, { size: size / unit(), count: 5 }) : waiting()))),
    ];
    if (dense.length) rows.push(...moments(all, grams));
    const show = check(t('Props.Marks'), marks, on => { marks = on; writeLocal(MARKS, on || null); app.side.update(); });
    show.querySelector('input').dataset.key = 'marks';
    rows.push(show);
    if (marks && all) showMass(viewport, all.centre, mainAxes(all.inertia).map(a => a.axis), box); else hideMass(viewport);
    return rows;
  }

  const axis = (name, value) => el('span', { class: 'ms-props__axis' }, el('span', { class: 'ms-props__letter' }, name), value);

  function moments(all, grams) {
    const u = inertiaUnit(grams, units()), title = t('Props.Inertia');
    if (!all) return [el('div', { class: 'ms-props__block' }, el('span', { class: 'ms-props__label' }, `${title} (${u.unit})`), waiting())];
    const I = all.inertia.map(v => v / u.of), axes = mainAxes(I), colours = axisColours(viewport.palette, axes.map(a => a.axis)), size = Math.max(...I.map(Math.abs)), cell = (name, i) => axis(name, number(I[i], `${title} ${name}`, { size, count: 5 }));
    return [
      el('div', { class: 'ms-props__block', title: t('Props.Inertia.Hint') }, el('span', { class: 'ms-props__label' }, `${title} (${u.unit})`), el('div', { class: 'ms-props__grid' }, cell('xx', 0), cell('xy', 1), cell('yy', 4), cell('xz', 2), cell('zz', 8), cell('yz', 5))),
      el('div', { class: 'ms-props__block' }, el('span', { class: 'ms-props__label' }, `${t('Props.Axes')} (${u.unit})`), ...axes.map((a, i) => {
        const mark = el('span', { class: 'ms-swatch-dot', 'aria-hidden': 'true' }), d = facing(a.axis);
        mark.style.backgroundColor = '#' + colours[i].toString(16).padStart(6, '0');
        return el('div', { class: 'ms-props__main' }, mark, number(a.value, `${t('Props.Axes')} ${i + 1}`, { size, count: 5 }), el('span', { class: 'ms-props__way mat-mono' }, d.map(v => (Math.abs(v) < 5e-4 ? 0 : v).toLocaleString(lang(), { minimumFractionDigits: 3, maximumFractionDigits: 3 })).join('  ')));
      })),
    ];
  }

  /** Of the two directions of an axis the one that points to the positive side. */
  const facing = d => (d.reduce((a, v) => (Math.abs(v) > Math.abs(a) + 1e-6 ? v : a), 0) < 0 ? d.map(v => -v) : d);

  // ---- the panel --------------------------------------------------------------------------------------------------------------

  function render(body) {
    if (!state.result?.parts.length) { body.replaceChildren(el('p', { class: 'ms-props__empty' }, t('Part.None'))); hideMass(viewport); return; }
    const about = subject();
    body.replaceChildren(head(about), material(about), section('mass', t('Props.Numbers'), mass(about)), section('look', t('Props.Look'), paint.render(about)));
    paint.settle();
  }

  app.side.add({ id: 'props', icon: 'info', title: t('Props.Title'), kinds: ['studio'], render, closed() { hideMass(viewport); paint.closed(); } });
}
