/* MatShape – the fields the feature dialogs are made of. Two kinds: plain ones (a text, an expression, a choice, a switch) and those that take something from the 3D view (faces,
   edges, corners, axes, planes, parts, regions of a sketch, features). Of the second kind one is active at a time (ctx.pick(field)); the page asks it with what the pointer met:

     field.wants(hit)  can it take this?          field.take(hit)  takes it (or gives it back when it had it)         field.marks()  the references it holds, to light them up

   A hit is { kind, … }:  face    { ref: { part, face, at }, flat, round, frame (flat ones) }      edge   { ref: { part, faces: [a, b], at }, shape: 'line' | 'circle' | 'curve' }
                          vertex  { ref: { part, vertex: true, faces, at } }                      part   { part }
                          curve   { sketch, entity, t }                                           point  { ref: { sketch, entity, k } | { origin: true } }
                          plane   { ref: { kind: 'std', name } | { kind: 'plane', id } }          region { sketch, loop, at, uv }
                          curve  { sketch, entity, t: 'axis' | 'space', ref: { kind: 'axis' | 'curve', id } }: what an Axis or a curve feature made; its point: { ref: { kind: 'point', id } }
   and from the list of the features: sketch { sketch }, feature { feature }  */

import { el, fmt, icon, swatch, t, uid } from './util.js';
import { evalAngle, evalLength, evalNumber, errorKey } from './expr.js';
import { regionArea } from './gauge.js';
import { findRegions, insideOf } from './regions.js';
import { vary } from './config-fields.js';
import { FEATURES } from './model.js';

// ---- plain fields -------------------------------------------------------------------------------------------------------------------------------------------

export const label = (id, text) => el('label', { class: 'mat-label', for: id }, text);

export function wrap(id, caption, control, hint) {
  return el('div', { class: 'mat-field ms-field-sm' }, label(id, caption), control, hint ? el('p', { class: 'mat-hint' }, hint) : null);
}

export const hint = text => el('p', { class: 'mat-hint' }, text);

export const pair = (a, b) => el('div', { class: 'ms-dialog__pair' }, a, b);

export function text(caption, value, apply, prefix) {
  const id = uid('d');
  const input = el('input', { class: 'mat-input mat-input--sm', id, value: value || '', autocomplete: 'off', spellcheck: 'false', maxlength: 120 });
  input.addEventListener('input', () => apply(input.value));
  return wrap(id, caption, prefix ? el('div', { class: 'ms-prefixed' }, el('span', { class: 'ms-prefixed__mark mat-mono' }, prefix), input) : input);
}

const round = v => String(Math.round(v * 10000) / 10000);

/**
 * An expression of the feature: p[key]. kind: length, angle, count, number, variable (any value); with "?" it may stay empty. Shows the value it means, or what is wrong.
 * The field is kept in ctx.values[key] = { input, set(text) }, so that a handle in the view can write into it.
 */
export function expr(ctx, caption, key, kind = 'length', options = {}) {
  const p = ctx.feature.params, id = uid('d'), optional = kind.endsWith('?'), type = kind.replace('?', '');
  const input = el('input', { class: 'mat-input mat-input--sm mat-mono', id, value: p[key] ?? options.value ?? '', autocomplete: 'off', spellcheck: 'false', inputmode: 'text' });
  const out = el('p', { class: 'ms-expr-out mat-mono' });
  const node = el('div', { class: 'mat-field ms-field-sm' }, label(id, caption), input, out);
  const say = (message, wrong) => { out.textContent = message; out.classList.toggle('is-error', wrong); node.classList.toggle('is-invalid', wrong); input.setAttribute('aria-invalid', wrong ? 'true' : 'false'); };
  const show = () => {
    const v = input.value, vars = ctx.input.variables;
    if (type === 'variable' || (optional && !v.trim())) { say('', false); return; }
    try {
      let shown;
      if (type === 'length') shown = round(evalLength(v, vars, ctx.unit, ctx.format) / ctx.unit) + ' ' + ctx.units;
      else if (type === 'angle') shown = round(evalAngle(v, vars, ctx.unit, ctx.format)) + '°';
      else if (type === 'count') shown = String(Math.round(evalNumber(v, vars, ctx.unit, ctx.format)));
      else shown = round(evalNumber(v, vars, ctx.unit, ctx.format));
      say(/^[-+]?\d*[.,]?\d+$/.test(v.trim()) ? '' : '= ' + shown, false);
    } catch (e) {
      const [name, ...args] = errorKey(e);
      say(t(name, ...args), true);
    }
  };
  const write = value => { p[key] = value; options.changed?.(value); show(); ctx.changed(); };
  input.addEventListener('input', () => write(input.value));
  show();
  ctx.values[key] = { input, node, set: value => { input.value = value; write(value); } };
  return vary(ctx, key, node);
}

export function choice(caption, value, options, apply, hintText) {
  const id = uid('d');
  const select = el('select', { class: 'mat-select mat-select--sm mat-input--sm', id });
  for (const [v, name] of options) select.append(el('option', { value: v, selected: v === value }, name));
  select.addEventListener('change', () => apply(select.value));
  return wrap(id, caption, select, hintText);
}

/** Buttons side by side, one of them pressed: options [value, name, icon?]. */
export function segment(caption, value, options, apply) {
  const group = el('div', { class: 'mat-seg ms-seg', role: 'group', 'aria-label': caption });
  for (const [v, name, ic] of options) {
    const b = el('button', { type: 'button', class: 'mat-seg__btn', 'aria-pressed': v === value ? 'true' : 'false', 'data-tip': name, 'aria-label': name }, ic ? icon(ic) : null, ic ? null : name);
    b.addEventListener('click', () => {
      group.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      apply(v);
    });
    group.append(b);
  }
  return el('div', { class: 'mat-field ms-field-sm' }, el('span', { class: 'mat-label' }, caption), group);
}

export function check(caption, value, apply, ic) {
  const input = el('input', { type: 'checkbox', checked: !!value });
  input.addEventListener('change', () => apply(input.checked));
  const node = el('label', { class: 'mat-check ms-check' }, input, el('span', { class: 'mat-check__text' }, ic ? icon(ic) : null, ic ? ' ' : null, caption));
  node.set = on => { input.checked = !!on; };
  return node;
}

/** The switch of a parameter: p[key] on or off; kept in ctx.values[key] like an expression. */
export function flag(ctx, caption, key, ic, changed = null) {
  const p = ctx.feature.params, write = v => { p[key] = v; changed?.(v); ctx.changed(); }, node = check(caption, p[key], write, ic);
  ctx.values[key] = { node, set: v => { node.set(v); write(v); } };
  return vary(ctx, key, node);
}

/** A small button beside a value that turns its direction round (p[key]); node: the field of the value. */
export function turnable(ctx, node, key = 'flip', caption = t('Dialog.Flip'), changed = null) {
  const p = ctx.feature.params, button = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--icon mat-btn--sm', 'aria-label': caption, 'data-tip': caption }, icon('flip'));
  const control = node.querySelector('input, select'), row = el('div', { class: 'ms-dialog__pickrow' });
  control.replaceWith(row);
  row.append(control, button);
  const show = () => button.setAttribute('aria-pressed', p[key] ? 'true' : 'false'), write = v => { p[key] = v; show(); changed?.(v); ctx.changed(); };
  button.addEventListener('click', () => write(!p[key]));
  ctx.values[key] = { node: vary(ctx, key, button), set: v => { p[key] = v; show(); changed?.(v); ctx.changed(); }, show };
  show();
  return node;
}

/** A switch with fields of its own that show while it is on. */
export function group(ctx, caption, key, ...children) {
  const p = ctx.feature.params, body = el('div', { class: 'ms-dialog__group' }, ...children);
  body.hidden = !p[key];
  return el('div', { class: 'ms-dialog__option' }, vary(ctx, key, check(caption, p[key], v => { p[key] = v; body.hidden = !v; ctx.changed(); })), body);
}

// ---- names of things ----------------------------------------------------------------------------------------------------------------------------------------

const partName = (ctx, id) => { const part = ctx.input.parts.find(x => x.id === id); return part ? ctx.partName(part) : t('Dialog.GonePart'); };

/** What a reference is called in a list or a choice. */
export function describe(ctx, ref) {
  if (typeof ref === 'string') return t('Dialog.AxisOf', ref.toUpperCase());
  if (ref?.origin) return t('Dialog.Origin');
  if (ref?.kind === 'std') return ref.name === 'front' ? t('Plane.front') : ref.name === 'right' ? t('Plane.right') : t('Plane.top');
  if (['plane', 'axis', 'point', 'curve'].includes(ref?.kind)) return ctx.featureName(ref.id);
  if (ref?.sketch) return !ref.entity ? ctx.featureName(ref.sketch) : ref.k ? t('Dialog.PointOf', ctx.featureName(ref.sketch)) : t(isLine(ctx, ref) ? 'Dialog.LineOf' : 'Dialog.CurveOf', ctx.featureName(ref.sketch));
  if (ref?.vertex) return t('Dialog.CornerOf', partName(ctx, ref.part));
  if (ref?.faces) return t('Dialog.EdgeOf', partName(ctx, ref.part));
  if (ref?.face) return t('Dialog.FaceOf', partName(ctx, ref.part));
  if (ref?.kind === 'face') return t('Plane.face');           // picked before faces had names
  return partName(ctx, ref?.part);
}

const isLine = (ctx, ref) => (ctx.input.sketches.find(s => s.fid === ref.sketch)?.entities.find(e => e.id === ref.entity)?.t ?? 'line') === 'line';

const iconOf = ref => (ref?.vertex || ref?.k || ref?.origin || ref?.kind === 'point' ? 'point' : ref?.kind === 'axis' ? 'axis' : ref?.kind === 'curve' ? 'curve' : ref?.sketch ? (ref.entity ? 'line' : 'sketch') : ref?.faces ? 'edge' : ref?.face ? 'face' : ref?.kind ? 'plane' : 'part');

/** The same reference (the same edge, face, corner, line or part)? Several faces of one name are told apart by the place they were picked at. */
export function sameRef(a, b) {
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b;
  if (a.kind !== b.kind || a.part !== b.part || a.sketch !== b.sketch || a.entity !== b.entity || a.k !== b.k || a.name !== b.name || a.id !== b.id || !a.origin !== !b.origin || !a.vertex !== !b.vertex) return false;
  if (a.vertex) return !!a.at && !!b.at && a.at.every((x, i) => Math.abs(x - b.at[i]) < 1e-3);
  if (a.faces || b.faces) return !!(a.faces && b.faces) && [...a.faces].sort().join('|') === [...b.faces].sort().join('|');
  return (a.face || null) === (b.face || null);
}

// ---- what a field takes -------------------------------------------------------------------------------------------------------------------------------------

/** Per kind of reference: what becomes of a hit (undefined: not for this field). */
const TAKES = {
  face: h => (h.kind === 'face' ? h.ref : undefined),
  round: h => (h.kind === 'face' && h.round ? h.ref : undefined),
  flat: h => (h.kind === 'face' && h.flat ? h.ref : undefined),
  edge: h => (h.kind === 'edge' ? h.ref : undefined),
  part: h => (h.part || h.ref?.part ? { part: h.part || h.ref.part } : undefined),
  plane: h => (h.kind === 'plane' ? h.ref : h.kind === 'face' && h.flat ? { kind: 'face', ...h.ref, frame: h.frame } : undefined),
  axis: h => (h.t === 'axis' || (h.kind === 'edge' && h.shape !== 'curve') || (h.kind === 'face' && (h.flat || h.round)) ? h.ref : h.kind === 'curve' && ['line', 'circle', 'arc'].includes(h.t) ? { sketch: h.sketch, entity: h.entity } : undefined),
  // an axis without a direction of its own: what a coil winds round
  datum: h => (h.t === 'axis' ? h.ref : undefined),
  straight: h => (h.t === 'axis' || (h.kind === 'edge' && h.shape !== 'curve') || (h.kind === 'face' && h.round) ? h.ref : h.kind === 'curve' && ['line', 'circle', 'arc'].includes(h.t) ? { sketch: h.sketch, entity: h.entity } : undefined),
  curve: h => (h.kind === 'edge' || h.t === 'space' ? h.ref : h.kind === 'curve' && h.t !== 'axis' ? { sketch: h.sketch, entity: h.entity } : undefined),
  circle: h => ((h.kind === 'edge' && h.shape === 'circle') || (h.kind === 'face' && h.round) ? h.ref : h.kind === 'curve' && ['circle', 'arc'].includes(h.t) ? { sketch: h.sketch, entity: h.entity } : undefined),
  point: h => (h.kind === 'vertex' || h.kind === 'point' ? h.ref : undefined),
};
const taken = (kinds, hit) => { for (const k of kinds) { const ref = TAKES[k](hit); if (ref !== undefined) return ref; } return undefined; };

/** Makes a node the field of the view that takes the clicks while it is worked with. */
function active(ctx, field) {
  ctx.fields?.push(field);
  field.activate = on => field.node.classList.toggle('is-active', on);
  field.node.addEventListener('focusin', () => ctx.pick(field));
  field.node.addEventListener('pointerdown', () => ctx.pick(field));
  return field;
}

const removeButton = (name, gone) => {
  const b = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', 'aria-label': t('Dialog.RemoveEdge', name), 'data-tip': t('Dialog.RemoveEdge', name) }, icon('x'));
  b.addEventListener('click', gone);
  return b;
};

/** A list of references in p[key]. kinds: what it takes (TAKES), in this order of preference; whole: a button that takes a part as a whole; max: a full list drops its first one. */
export function refList(ctx, key, { caption, hint: help, empty, kinds, whole = null, wholeName = null, max = Infinity, changed = null }) {
  const p = ctx.feature.params;
  if (!Array.isArray(p[key])) p[key] = [];
  const list = el('ul', { class: 'ms-edgelist' });
  const node = el('fieldset', { class: 'mat-field ms-field-sm ms-fieldset ms-partsfield' }, el('legend', { class: 'mat-label' }, caption), list, help ? hint(help) : null);
  const field = active(ctx, {
    node, key, hint: help,
    wants: h => taken(kinds, h) !== undefined,
    take(h) { const ref = taken(kinds, h); if (ref !== undefined) field.toggle(ref); },
    has: h => { const ref = taken(kinds, h); return p[key].some(r => sameRef(r, ref)); },
    toggle(ref) {
      const i = p[key].findIndex(r => sameRef(r, ref));
      if (i >= 0) p[key].splice(i, 1); else { p[key].push(ref); while (p[key].length > max) p[key].shift(); }
      changed?.();
      render();
      ctx.changed();
      ctx.marked();
    },
    marks: () => p[key],
  });
  const render = () => {
    const count = {};
    list.replaceChildren();
    if (!p[key].length) list.append(el('li', { class: 'ms-edgelist__empty ms-muted' }, empty));
    for (const ref of p[key]) {
      const only = ref.part && !ref.face && !ref.faces && !ref.vertex, base = only && wholeName ? wholeName(partName(ctx, ref.part)) : describe(ctx, ref);
      count[base] = (count[base] || 0) + 1;
      const same = p[key].filter(r => describe(ctx, r) === base).length, name = same > 1 ? `${base} · ${count[base]}` : base;
      const item = el('li', { class: 'ms-edgelist__item' }, icon(iconOf(ref)), el('span', null, name), removeButton(name, () => field.toggle(ref)));
      item.addEventListener('pointerenter', () => ctx.point?.([ref]));
      item.addEventListener('pointerleave', () => ctx.point?.(null));
      list.append(item);
    }
  };
  render();
  if (whole && ctx.input.parts.length) {
    const parts = el('select', { class: 'mat-select mat-select--sm mat-input--sm', 'aria-label': whole }, ...ctx.input.parts.map(x => el('option', { value: x.id }, ctx.partName(x))));
    const add = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm' }, icon('plus'), el('span', null, whole));
    add.addEventListener('click', () => { if (!p[key].some(r => sameRef(r, { part: parts.value }))) field.toggle({ part: parts.value }); });
    node.append(el('div', { class: 'ms-dialog__pickrow' }, parts, add));
  }
  return field;
}

const drawn = s => s.entities.some(e => e.t !== 'point' && !e.cons);

/**
 * The curves a path is made of, in p[key]: edges, curves of sketches, whole sketches ({ sketch }) and curves in space. whole: the parameter that keeps a path that is one whole sketch
 * (a Sweep has always kept it there); skip: a sketch that is no path (the one of the profile); auto: a new feature starts with the last sketch that could be it, until something is clicked.
 */
export function pathField(ctx, { caption, hint: help, key = 'curves', whole = null, skip = null, auto = false, optional = false }) {
  const p = ctx.feature.params, sketches = ctx.input.sketches.filter(s => s.fid !== skip && drawn(s)), spaces = ctx.input.curves || [];
  let refs = p[key]?.length ? p[key] : whole && p[whole] ? [{ sketch: p[whole] }] : [];
  const keep = () => {
    const one = whole && refs.length === 1 && refs[0].sketch && !refs[0].entity;
    p[key] = one ? [] : refs;
    if (whole) p[whole] = one ? refs[0].sketch : null;
  };
  // open sketches make better paths than closed ones; a coil that nothing uses yet is there to be used
  if (ctx.guess) refs = [];   // the profile may be another sketch now
  if (auto && !refs.length && ctx.isNew) {
    const free = spaces.findLast(c => !c.used), sketch = sketches.findLast(s => !s.loops.length) || sketches[sketches.length - 1];
    if (free) refs = [{ kind: 'curve', id: free.fid }]; else if (sketch) refs = [{ sketch: sketch.fid }];
    ctx.guess = refs;
    keep();
  }
  const list = el('ul', { class: 'ms-edgelist' });
  const node = el('fieldset', { class: 'mat-field ms-field-sm ms-fieldset ms-partsfield' }, el('legend', { class: 'mat-label' }, caption), list, help ? hint(help) : null);
  const wants = h => (h.kind === 'sketch' ? sketches.some(s => s.fid === h.sketch) : h.sketch !== skip && taken(['curve'], h) !== undefined);
  const toggle = ref => {
    ctx.guess = null;
    const i = refs.findIndex(r => sameRef(r, ref)), own = ref.sketch && ref.entity && refs.findIndex(r => r.sketch === ref.sketch && !r.entity);
    // a click on a curve of a sketch that is there as a whole takes this one alone; a whole sketch takes the place of its curves
    if (i >= 0) refs = refs.filter((_, k) => k !== i);
    else if (own >= 0) refs = refs.map((r, k) => (k === own ? ref : r));
    else refs = [...refs.filter(r => ref.entity || !ref.sketch || r.sketch !== ref.sketch), ref];
    keep(); render(); ctx.changed(); ctx.marked();
  };
  const refOf = h => (h.kind === 'sketch' ? { sketch: h.sketch } : taken(['curve'], h));
  const field = active(ctx, {
    node, key, hint: help, wants,
    take(h) { if (!wants(h)) return; if (ctx.guess) refs = []; toggle(refOf(h)); },
    has: h => !ctx.guess && refs.some(r => sameRef(r, refOf(h))),
    marks: () => refs,
  });
  const render = () => {
    const count = {};
    list.replaceChildren(...(refs.length ? [] : [el('li', { class: 'ms-edgelist__empty ms-muted' }, optional ? t('Dialog.Path.None') : t('Dialog.Path.Empty'))]));
    for (const ref of refs) {
      const base = describe(ctx, ref), same = refs.filter(r => describe(ctx, r) === base).length, name = same > 1 ? `${base} · ${count[base] = (count[base] || 0) + 1}` : base;
      const item = el('li', { class: 'ms-edgelist__item' }, icon(iconOf(ref)), el('span', null, name), removeButton(name, () => toggle(ref)));
      item.addEventListener('pointerenter', () => ctx.point?.([ref]));
      item.addEventListener('pointerleave', () => ctx.point?.(null));
      list.append(item);
    }
    const rest = [...sketches.filter(s => !refs.some(r => r.sketch === s.fid)).map(s => ({ sketch: s.fid })), ...spaces.filter(c => !refs.some(r => r.id === c.fid)).map(c => ({ kind: 'curve', id: c.fid }))];
    if (rest.length) {
      const select = el('select', { class: 'mat-select mat-select--sm mat-input--sm', 'aria-label': t('Dialog.Path.Add') }, el('option', { value: '' }, t('Dialog.Path.Add')), ...rest.map((r, i) => el('option', { value: i }, describe(ctx, r))));
      select.addEventListener('change', () => { if (select.value) toggle(rest[Number(select.value)]); });
      list.append(el('li', { class: 'ms-edgelist__item' }, select));
    }
  };
  render();
  return field;
}

/** One reference in p[key]: a choice of the usual ones and a button to pick in the view. options: [[ref, name]] */
export function refChoice(ctx, key, { caption, hint: help, kinds, options = [], none = null, changed = null }) {
  const p = ctx.feature.params, id = uid('d'), select = el('select', { class: 'mat-select mat-select--sm mat-input--sm', id });
  let listed = [];
  const fill = () => {
    const now = p[key] ?? null;
    listed = [...options];
    let at = listed.findIndex(([ref]) => sameRef(ref, now));
    if (now !== null && at < 0) { at = listed.length; listed.push([now, describe(ctx, now)]); }
    select.replaceChildren(...(at < 0 ? [el('option', { value: '-1' }, none || t('Dialog.PickInView'))] : []), ...listed.map(([, name], i) => el('option', { value: i }, name)));
    select.value = String(at);
  };
  const set = ref => { p[key] = ref; fill(); changed?.(ref); ctx.changed(); ctx.marked(); };
  const pick = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm mat-btn--icon', 'aria-pressed': 'false', 'aria-label': t('Dialog.PickInView'), 'data-tip': t('Dialog.PickInView') }, icon('target'));
  const node = el('div', { class: 'mat-field ms-field-sm ms-partsfield' }, label(id, caption), el('div', { class: 'ms-dialog__pickrow' }, select, pick), help ? hint(help) : null);
  const field = {
    node, key, hint: help || t('Dialog.PickInView'), once: true,
    wants: h => taken(kinds, h) !== undefined,
    take(h) { const ref = taken(kinds, h); if (ref !== undefined) set(ref); },
    marks: () => (p[key] && typeof p[key] === 'object' ? [p[key]] : []),
    activate(on) { node.classList.toggle('is-active', on); pick.setAttribute('aria-pressed', on ? 'true' : 'false'); },
  };
  ctx.fields?.push(field);
  fill();
  select.addEventListener('change', () => { const o = listed[Number(select.value)]; if (o) set(o[0]); });
  pick.addEventListener('click', () => ctx.pick(pick.getAttribute('aria-pressed') === 'true' ? null : field));
  return field;
}

/** The planes to choose from without picking: the three standard ones and those of Plane features. */
export const planeOptions = ctx => [['top', t('Plane.top')], ['front', t('Plane.front')], ['right', t('Plane.right')]].map(([name, text]) => [{ kind: 'std', name }, text])
  .concat(ctx.input.planes.map(pl => [{ kind: 'plane', id: pl.fid }, ctx.featureName(pl.fid)]));

/** The axes to choose from without picking: those of the model and those of Axis features. */
const axisOptions = ctx => ['x', 'y', 'z'].map(a => [a, t('Dialog.AxisOf', a.toUpperCase())]).concat((ctx.input.axes || []).map(a => [{ kind: 'axis', id: a.fid }, ctx.featureName(a.fid)]));

/** The points to choose from without picking: the origin and those of Point features. */
const pointOptions = ctx => [[{ origin: true }, t('Dialog.Origin')], ...(ctx.input.points || []).map(a => [{ kind: 'point', id: a.fid }, ctx.featureName(a.fid)])];

export const planeField = (ctx, key, caption, extra = {}) => refChoice(ctx, key, { caption, kinds: ['plane'], options: planeOptions(ctx), hint: null, ...extra });

export const axisField = (ctx, key, caption, extra = {}) => refChoice(ctx, key, { caption, kinds: ['axis'], options: axisOptions(ctx), ...extra });

export const pointField = (ctx, key, caption, extra = {}) => refChoice(ctx, key, { caption, kinds: ['point'], options: pointOptions(ctx), hint: t('Dialog.Points.Hint'), ...extra });

/** Parts: a list to tick, and clicks on parts in the view. get/set: the ids. */
export function partsField(ctx, ids, caption, apply, help) {
  const chosen = new Set(ids || []);
  const list = el('div', { class: 'ms-checklist ms-checklist--parts' });
  const node = el('fieldset', { class: 'mat-field ms-field-sm ms-fieldset ms-partsfield' }, el('legend', { class: 'mat-label' }, caption), list, help ? hint(help) : null);
  const toggle = id => { if (chosen.has(id)) chosen.delete(id); else chosen.add(id); render(); apply([...chosen]); ctx.changed(); ctx.marked(); };
  const field = active(ctx, {
    node, hint: help || t('Dialog.PickParts'), byPart: true,
    // only parts that were there before the feature: the preview has parts of its own
    wants: h => ctx.input.parts.some(x => x.id === (h.part || h.ref?.part)),
    take(h) { if (field.wants(h)) toggle(h.part || h.ref.part); },
    has: h => chosen.has(h.part || h.ref?.part),
    marks: () => [...chosen].map(part => ({ part })),
  });
  const render = () => {
    list.replaceChildren();
    if (!ctx.input.parts.length) { list.append(el('p', { class: 'ms-expr-out is-error' }, t('Dialog.NoParts'))); return; }
    for (const part of ctx.input.parts) {
      const input = el('input', { type: 'checkbox', checked: chosen.has(part.id) });
      input.addEventListener('change', () => toggle(part.id));
      list.append(el('label', { class: 'mat-check ms-check' }, input, swatch(part.color), el('span', { class: 'mat-check__text' }, ctx.partName(part))));
    }
  };
  render();
  return field;
}

/** The parts a feature changes: p.scope, empty = all. Shown only while the feature changes parts. */
export function scopeField(ctx) {
  const p = ctx.feature.params;
  // aside: it narrows down what the feature changes, so that nothing chosen before the tool goes in here
  return Object.assign(partsField(ctx, p.scope || [], t('Dialog.Scope'), ids => { p.scope = ids.length ? ids : null; }, t('Dialog.Scope.Hint')), { aside: true });
}

/** The sketch of a feature (p[key]): those before it; good: which of them make sense; best: which one is taken at first (else the last one); none: the name of having none. */
export function sketchField(ctx, key, caption, good, { changed = null, none = null, best = null } = {}) {
  const p = ctx.feature.params, sketches = ctx.input.sketches.filter(s => good(s) || s.fid === p[key]);
  if (!p[key] && !none && sketches.length) p[key] = ((best && sketches.findLast(best)) || sketches[sketches.length - 1]).fid;
  const options = sketches.map(s => [s.fid, ctx.featureName(s.fid)]);
  if (none) options.unshift(['', none]);
  if (p[key] && !options.some(o => o[0] === p[key])) options.push([p[key], t('Dialog.GoneSketch')]);
  if (!options.length) options.push(['', t('Dialog.NoSketches')]);
  return choice(caption, p[key] || '', options, v => { p[key] = v || null; changed?.(); ctx.rebuild(); });
}

/** Rows of regions in the dialog; a sketch can have thousands, the view shows them all. */
const ROWS = 24;

/**
 * What an extrude, a revolve or a sweep works on: closed regions of a sketch (p.sketch, p.profiles: null = all, or [{ key, at }]) and flat faces of parts (p.faces).
 * The first click on a region while all are taken by default takes this one alone; from then on clicks add and remove.
 */
export function profilesField(ctx, { faces = true } = {}) {
  const p = ctx.feature.params, sketch = ctx.input.sketches.find(s => s.fid === p.sketch), loops = sketch?.loops || [];
  const list = el('div', { class: 'ms-checklist' }), faceList = el('ul', { class: 'ms-edgelist' });
  const node = el('fieldset', { class: 'mat-field ms-field-sm ms-fieldset ms-partsfield' }, el('legend', { class: 'mat-label' }, t('Dialog.Profiles')), list, faceList, hint(faces ? t('Dialog.Profiles.Hint') : t('Dialog.Regions.Hint')));
  const all = ctx.format > 1 ? loops.filter(l => !l.inner) : loops;
  // an empty choice means all of them, here as in the model
  const chosen = () => (p.profiles?.length ? findRegions(loops, p.profiles).loops : all);
  const keep = picked => {
    p.profiles = !picked.length || (picked.length === all.length && all.every(l => picked.includes(l))) ? null : picked.map(l => ({ key: l.sig, at: insideOf(l) }));
  };
  const toggle = loop => {
    const now = chosen(), next = now.includes(loop) ? now.filter(l => l !== loop) : [...now, loop];
    // the last region goes: the flat faces that are chosen too stay alone, else there is nothing to work on and all count again
    if (!next.length && p.faces?.length) { p.sketch = p.profiles = null; ctx.rebuild(); return; }
    keep(next);
    done();
  };
  const done = () => { render(); ctx.changed(); ctx.marked(); };
  const toggleFace = ref => {
    const had = p.faces || [], i = had.findIndex(r => sameRef(r, ref));
    p.faces = i >= 0 ? had.filter((_, k) => k !== i) : [...had, ref];
    if (!p.faces.length) delete p.faces;
    ctx.rebuild();
  };
  const field = active(ctx, {
    node, hint: t('Dialog.Profiles.Hint'), regions: true,
    wants: h => h.kind === 'region' || (faces && h.kind === 'face' && h.flat) || (h.kind === 'sketch' && ctx.input.sketches.some(s => s.fid === h.sketch && s.loops.length)),
    take(h) {
      if (h.kind === 'sketch') { p.sketch = h.sketch; p.profiles = null; ctx.rebuild(); return; }
      if (h.kind === 'face') { if (faces && h.flat) { if (!p.faces?.length && ctx.isNew && !p.profiles?.length) p.sketch = null; toggleFace(h.ref); } return; }
      if (h.kind !== 'region') return;
      if (h.sketch !== p.sketch) {
        // a region of another sketch: the feature moves there
        const other = ctx.input.sketches.find(s => s.fid === h.sketch);
        p.sketch = h.sketch;
        p.profiles = [{ key: other.loops[h.loop].sig, at: insideOf(other.loops[h.loop]) }];
        ctx.rebuild();
        return;
      }
      if (!p.profiles?.length && loops.length > 1) { keep([loops[h.loop]]); done(); return; }
      toggle(loops[h.loop]);
    },
    marks: () => p.faces || [],
    /** The regions to fill in the view: { sketch, loops: numbers of the chosen ones }. */
    chosen: () => (sketch ? { sketch: sketch.fid, loops: chosen().map(l => loops.indexOf(l)) } : null),
  });
  const render = () => {
    const now = new Set(chosen());
    list.replaceChildren();
    if (!loops.length) { if (!p.faces?.length) list.append(el('p', { class: 'ms-expr-out is-error' }, t('Dialog.NoProfiles'))); else list.hidden = true; }
    // the chosen ones first when there are more than the list shows
    const rows = loops.length > ROWS ? [...loops].sort((a, b) => now.has(b) - now.has(a)).slice(0, ROWS) : loops;
    for (const loop of rows) {
      const i = loops.indexOf(loop), input = el('input', { type: 'checkbox', checked: now.has(loop) });
      input.addEventListener('change', () => toggle(loop));
      const row = el('label', { class: 'mat-check ms-check' }, input, el('span', { class: 'mat-check__text' }, t('Dialog.Profile', i + 1)), el('span', { class: 'ms-check__value ms-muted' }, areaText(ctx, sketch, loop)));
      row.addEventListener('pointerenter', () => ctx.point?.([{ sketch: sketch.fid, loop: i }]));
      row.addEventListener('pointerleave', () => ctx.point?.(null));
      list.append(row);
    }
    if (loops.length > ROWS) list.append(hint(t('Dialog.MoreProfiles', loops.length - ROWS)));
    faceList.replaceChildren(...(p.faces || []).map((ref, i) => { const name = `${t('Dialog.FaceOf', partName(ctx, ref.part))}${p.faces.length > 1 ? ' · ' + (i + 1) : ''}`; return el('li', { class: 'ms-edgelist__item' }, icon('face'), el('span', null, name), removeButton(name, () => toggleFace(ref))); }));
    faceList.hidden = !p.faces?.length;
  };
  render();
  return field;
}

const areaText = (ctx, sketch, loop) => `${fmt(regionArea(sketch.entities, loop) / ctx.unit ** 2, 2)} ${ctx.units}²`;

/** Points and circles of a sketch where holes go: p.points (null = all points and circles that are no construction). */
export function pointsField(ctx) {
  const p = ctx.feature.params, sketch = ctx.input.sketches.find(s => s.fid === p.sketch), all = (sketch?.entities || []).filter(e => e.t === 'point' || e.t === 'circle');
  const plain = all.filter(e => e.t === 'point' || !e.cons), chosen = () => (p.points?.length ? all.filter(e => p.points.includes(e.id)) : plain);
  const out = el('p', { class: 'ms-dialog__text' });
  const every = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm' }, t('Dialog.AllPoints'));
  const node = el('fieldset', { class: 'mat-field ms-field-sm ms-fieldset ms-partsfield' }, el('legend', { class: 'mat-label' }, t('Dialog.HolePoints')), el('div', { class: 'ms-edgelist ms-edgelist--row' }, out, every), hint(t('Dialog.HolePoints.Hint')));
  const render = () => {
    const n = chosen().length;
    out.textContent = !all.length ? t('Dialog.NoPoints') : p.points?.length ? t('Dialog.PointsChosen', n, all.length) : t('Dialog.PointsAll', n);
    out.classList.toggle('is-error', !all.length);
    every.hidden = !p.points?.length;
  };
  const set = ids => { p.points = ids; render(); ctx.changed(); ctx.marked(); };
  every.addEventListener('click', () => set(null));
  const field = active(ctx, {
    node, hint: t('Dialog.HolePoints.Hint'),
    wants: h => (h.kind === 'point' && h.ref.sketch === p.sketch && all.some(e => e.id === h.ref.entity)) || (h.kind === 'curve' && h.sketch === p.sketch && h.t === 'circle'),
    take(h) {
      const id = h.kind === 'point' ? h.ref.entity : h.entity;
      if (!field.wants(h)) return;
      // like the regions: the first click takes this point alone
      const now = p.points || [];
      const next = now.includes(id) ? now.filter(x => x !== id) : [...now, id];
      set(next.length ? next : null);
    },
    marks: () => chosen().map(e => ({ sketch: p.sketch, entity: e.id })),
  });
  render();
  return field;
}

/** Features to repeat: those before this one that add or take away material. A click on a face takes the feature that made it. */
export function featuresField(ctx, kinds) {
  const p = ctx.feature.params;
  if (!Array.isArray(p.features)) p.features = [];
  const all = ctx.before.filter(f => kinds.includes(f.type) && !f.suppressed);
  const list = el('div', { class: 'ms-checklist' });
  const node = el('fieldset', { class: 'mat-field ms-field-sm ms-fieldset ms-partsfield' }, el('legend', { class: 'mat-label' }, t('Dialog.Features')), list, hint(t('Dialog.Features.Hint')));
  // in the order of the tree, whatever the order they were chosen in
  const toggle = id => { const now = new Set(p.features); if (now.has(id)) now.delete(id); else now.add(id); p.features = all.filter(f => now.has(f.id)).map(f => f.id); render(); ctx.changed(); };
  const maker = h => { if (h.kind === 'feature') return all.find(f => f.id === h.feature); const names = h.ref?.face ? [h.ref.face] : h.ref?.faces || []; return all.find(f => names.some(n => n.split(/[:/]/)[0] === f.id)); };
  const field = active(ctx, { node, hint: t('Dialog.Features.Hint'), wants: h => !!maker(h), take(h) { const f = maker(h); if (f) toggle(f.id); }, has: h => p.features.includes(maker(h)?.id), marks: () => [] });
  const render = () => {
    list.replaceChildren();
    if (!all.length) list.append(el('p', { class: 'ms-expr-out is-error' }, t('Dialog.NoFeatures')));
    for (const f of all) {
      const input = el('input', { type: 'checkbox', checked: p.features.includes(f.id) });
      input.addEventListener('change', () => toggle(f.id));
      list.append(el('label', { class: 'mat-check ms-check' }, input, icon(FEATURES[f.type].icon), el('span', { class: 'mat-check__text' }, f.name)));
    }
  };
  render();
  return field;
}

/** Sketches in an order (the profiles of a loft): p.sketches. A new loft starts with the last two, until something is clicked. */
export function sketchList(ctx, caption, help) {
  const p = ctx.feature.params, good = ctx.input.sketches.filter(s => s.loops.length);
  if (!Array.isArray(p.sketches)) p.sketches = [];
  let guess = !p.sketches.length && good.length >= 2;
  if (guess) p.sketches = good.slice(-2).map(s => s.fid);
  const list = el('ul', { class: 'ms-edgelist' });
  const node = el('fieldset', { class: 'mat-field ms-field-sm ms-fieldset ms-partsfield' }, el('legend', { class: 'mat-label' }, caption), list, hint(help));
  const set = ids => { guess = false; p.sketches = ids; render(); ctx.changed(); ctx.marked(); };
  const toggle = id => set(p.sketches.includes(id) ? p.sketches.filter(x => x !== id) : [...p.sketches, id]);
  const field = active(ctx, {
    node, hint: help, regions: true,
    wants: h => ['region', 'curve', 'sketch'].includes(h.kind) && good.some(s => s.fid === h.sketch),
    take(h) { if (field.wants(h)) { if (guess) set([h.sketch]); else toggle(h.sketch); } },
    has: h => !guess && p.sketches.includes(h.sketch),
    marks: () => [],
  });
  const button = (ic, name, act, off) => { const b = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', 'aria-label': name, 'data-tip': name, disabled: off }, icon(ic)); b.addEventListener('click', act); return b; };
  const render = () => {
    list.replaceChildren();
    p.sketches.forEach((id, i) => {
      const name = good.some(s => s.fid === id) ? ctx.featureName(id) : t('Dialog.GoneSketch');
      const moved = by => { const next = [...p.sketches]; next.splice(i + by, 0, next.splice(i, 1)[0]); set(next); };
      list.append(el('li', { class: 'ms-edgelist__item' }, icon('sketch'), el('span', null, `${i + 1}. ${name}`), button('chevron-up', t('Dialog.MoveUp', name), () => moved(-1), i === 0), button('chevron-down', t('Dialog.MoveDown', name), () => moved(1), i === p.sketches.length - 1), removeButton(name, () => toggle(id))));
    });
    const rest = good.filter(s => !p.sketches.includes(s.fid));
    if (!good.length) list.append(el('li', { class: 'ms-edgelist__empty is-error' }, t('Dialog.NoProfiles')));
    if (rest.length) {
      const select = el('select', { class: 'mat-select mat-select--sm mat-input--sm', 'aria-label': t('Dialog.AddSketch') }, el('option', { value: '' }, t('Dialog.AddSketch')), ...rest.map(s => el('option', { value: s.fid }, ctx.featureName(s.fid))));
      select.addEventListener('change', () => { if (select.value) toggle(select.value); });
      list.append(el('li', { class: 'ms-edgelist__item' }, select));
    }
  };
  render();
  return field;
}
