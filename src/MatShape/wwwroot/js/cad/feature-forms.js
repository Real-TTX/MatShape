/* MatShape – the dialogs of axes, points, helices and curves, Thicken, Replace face and Derived, and what the patterns share. They are made of the fields of fields.js like the forms in
   dialogs.js, which hands over { ctx, p (the parameters), add(…nodes), first(field), main(key), operation() }. */

import { axisField, choice, expr, flag, hint, pair, pathField, planeField, planeOptions, pointField, refChoice, refList, segment, sketchField, turnable } from './fields.js';
import { studios } from './feature-derived.js';
import { el, icon, swatch, t } from './util.js';

const std = name => ({ kind: 'std', name });
const drawn = s => s.entities.some(e => e.t !== 'point' && !e.cons);
const pointList = (ctx, caption, max, help = t('Dialog.Points.Hint')) => refList(ctx, 'points', { caption, hint: help, empty: t('Dialog.NoPointsYet'), kinds: ['point'], max });

// ---- patterns -----------------------------------------------------------------------------------------------------------------------------------------------------

/** How far the copies stand from each other: the size (a distance, an angle) to the next one, or all of them within it. Plain numbers are turned into the other kind, so that the copies stay where they are. */
function spread(ctx, key, names, size, count = 'count') {
  const p = ctx.feature.params, plain = k => (/^\d+(\.\d+)?$/.test(String(p[k] ?? '').trim()) ? Number(p[k]) : NaN);
  return choice(t('Dialog.Spacing'), p[key] || names[0][0], names, v => {
    const n = plain(count), was = size ? plain(size) : NaN, full = size === 'angle' && Math.abs((v === 'each' ? was : was * n) - 360) < 1e-6, gaps = Math.max(1, full ? n : n - 1);
    if (n && was) p[size] = String(Math.round((v === 'each' ? was / gaps : was * gaps) * 1e4) / 1e4);
    p[key] = v;
    ctx.rebuild();
  });
}
const EACH = () => [['each', t('Dialog.Spacing.each')], ['total', t('Dialog.Spacing.total')]];

/** The fields of a pattern: { nodes, left: the field for the copies that are left out (it takes clicks on the marks in the view beside the active field) }. kind: linear | circular | curve. */
export function patternForm(ctx, kind) {
  const p = ctx.feature.params, distance = (key, spacing) => t(p[spacing] === 'total' ? 'Dialog.TotalLength' : 'Dialog.Distance'), count = (key = 'count') => expr(ctx, t('Dialog.Count'), key, 'count');
  const nodes = [];
  p.skip = Array.isArray(p.skip) ? p.skip : [];
  if (kind === 'linear') {
    nodes.push(axisField(ctx, 'dir', t('Dialog.Direction')), pair(count(), spread(ctx, 'spacing', EACH(), 'distance')), turnable(ctx, expr(ctx, distance('distance', 'spacing'), 'distance')));
    p.dir2 ??= 'y'; p.count2 ??= '2'; p.distance2 ??= '20'; p.second ??= false;
    const second = [axisField(ctx, 'dir2', t('Dialog.Direction')).node, pair(count('count2'), spread(ctx, 'spacing2', EACH(), 'distance2', 'count2')), turnable(ctx, expr(ctx, distance('distance2', 'spacing2'), 'distance2'), 'flip2')];
    const more = el('div', { class: 'ms-dialog__group' }, ...second);
    more.hidden = !p.second;
    nodes.push(el('div', { class: 'ms-dialog__option' }, flag(ctx, t('Dialog.SecondDirection'), 'second', null, v => { more.hidden = !v; }), more));
  } else if (kind === 'circular') {
    p.spacing = p.spacing === 'each' ? 'each' : 'equal';
    nodes.push(axisField(ctx, 'axis', t('Dialog.Axis')), pair(count(), spread(ctx, 'spacing', [['equal', t('Dialog.Spacing.angle')], ['each', t('Dialog.Spacing.each')]], 'angle')),
      turnable(ctx, expr(ctx, t(p.spacing === 'each' ? 'Dialog.StepAngle' : 'Dialog.TotalAngle'), 'angle', 'angle')));
  } else {
    p.spacing = p.spacing === 'each' ? 'each' : 'equal';
    nodes.push(pathField(ctx, { caption: t('Dialog.PatternCurve'), hint: t('Dialog.PatternCurve.Hint'), auto: true }), pair(count(), spread(ctx, 'spacing', [['equal', t('Dialog.Spacing.whole')], ['each', t('Dialog.Spacing.each')]])));
    if (p.spacing === 'each') nodes.push(expr(ctx, t('Dialog.Distance'), 'distance'));
    nodes.push(flag(ctx, t('Dialog.KeepDirection'), 'keep'));
  }
  return { nodes, left: leftOut(ctx) };
}

/** The copies that are left out: named by their numbers; a click on a mark in the view leaves one out, or takes it in again. */
function leftOut(ctx) {
  const p = ctx.feature.params, list = el('div', { class: 'ms-chips' }), help = hint(t('Dialog.Skip.Hint'));
  const node = el('div', { class: 'mat-field ms-field-sm' }, el('span', { class: 'mat-label' }, t('Dialog.Skip')), list, help);
  const name = key => key.split(',').map(n => Number(n) + 1).join(' · ');
  const render = () => {
    list.hidden = !p.skip.length;
    list.replaceChildren(...p.skip.map(key => {
      const b = el('button', { type: 'button', class: 'ms-chip', 'data-tip': t('Dialog.Skip.Back', name(key)), 'aria-label': t('Dialog.Skip.Back', name(key)) }, el('span', null, name(key)), icon('x'));
      b.addEventListener('click', () => toggle(key));
      return b;
    }));
  };
  const toggle = key => { p.skip = p.skip.includes(key) ? p.skip.filter(k => k !== key) : [...p.skip, key].sort((a, b) => { const [i, j = 0] = a.split(',').map(Number), [k, l = 0] = b.split(',').map(Number); return j - l || i - k; }); render(); ctx.changed(); };
  render();
  return { node, toggle };
}

// ---- a sweep ------------------------------------------------------------------------------------------------------------------------------------------------------

/** How the profile of a sweep goes along its path: as the path turns, or always as it is; turning about the path on its way. */
export function twistFields(ctx) {
  const p = ctx.feature.params;
  p.twist ??= '0';
  const twist = expr(ctx, t('Dialog.Twist'), 'twist', 'angle'), show = () => { twist.hidden = p.orient === 'keep'; };
  show();
  return [choice(t('Dialog.Orient'), p.orient || 'path', [['path', t('Dialog.Orient.path')], ['keep', t('Dialog.Orient.keep')]], v => { p.orient = v; show(); ctx.changed(); }), twist];
}

// ---- the forms ----------------------------------------------------------------------------------------------------------------------------------------------------

export const FORMS = {
  axis({ ctx, p, add, first }) {
    const kind = p.kind || 'line';
    add(choice(t('Dialog.AxisKind'), kind, ['line', 'points', 'planes', 'normal'].map(k => [k, t('Dialog.Axis.' + k)]), v => { p.kind = v; ctx.rebuild(); }));
    switch (kind) {
      case 'line': add(first(refChoice(ctx, 'ref', { caption: t('Dialog.AxisFrom'), kinds: ['straight'], hint: t('Dialog.AxisFrom.Hint') }))); break;
      case 'points': add(first(pointList(ctx, t('Dialog.TwoPoints'), 2))); break;
      case 'planes':
        p.base ||= std('front'); p.base2 ||= std('right');
        add(first(planeField(ctx, 'base', t('Dialog.FirstPlane'))), planeField(ctx, 'base2', t('Dialog.SecondPlane')));
        break;
      case 'normal':
        p.point ||= { origin: true }; p.base ||= std('top');
        add(first(pointField(ctx, 'point', t('Dialog.Point'))), planeField(ctx, 'base', t('Dialog.Across')));
        break;
    }
    add(flag(ctx, t('Dialog.Flip'), 'flip', 'flip'));
  },

  point({ ctx, p, add, first, main }) {
    const kind = p.kind || 'point';
    add(choice(t('Dialog.PointKind'), kind, ['point', 'centre', 'between', 'curve', 'cross'].map(k => [k, t('Dialog.Point.' + k)]), v => { p.kind = v; ctx.rebuild(); }));
    switch (kind) {
      case 'point':
        p.point ||= { origin: true };
        add(first(pointField(ctx, 'point', t('Dialog.PointFrom'))), pair(expr(ctx, 'ΔX', 'dx'), expr(ctx, 'ΔY', 'dy')), expr(ctx, 'ΔZ', 'dz'));
        main('dx');
        break;
      case 'centre': add(first(refChoice(ctx, 'ref', { caption: t('Dialog.CentreOf'), kinds: ['circle', 'face'], hint: t('Dialog.CentreOf.Hint') }))); break;
      case 'between': add(first(pointList(ctx, t('Dialog.TwoPoints'), 2)), expr(ctx, t('Dialog.Between'), 'at', 'number')); main('at'); break;
      case 'curve': add(first(refChoice(ctx, 'curve', { caption: t('Dialog.Curve'), kinds: ['curve'], hint: t('Dialog.Curve.Hint') })), expr(ctx, t('Dialog.CurveAt'), 'at', 'number')); main('at'); break;
      case 'cross':
        p.base ||= std('top');
        add(first(axisField(ctx, 'axis', t('Dialog.Axis'), { hint: t('Dialog.AxisPick.Hint') })), planeField(ctx, 'base', t('Dialog.Plane')));
        break;
    }
  },

  helix({ ctx, p, add, first, main }) {
    const kind = p.kind || 'face';
    add(segment(t('Dialog.HelixOn'), kind, [['face', t('Dialog.Helix.face')], ['circle', t('Dialog.Helix.circle')], ['axis', t('Dialog.Helix.axis')]], v => { p.kind = v; ctx.rebuild(); }));
    if (kind === 'face') add(first(refChoice(ctx, 'face', { caption: t('Dialog.RoundFace'), kinds: ['round'], hint: t('Dialog.RoundFace.Hint') })));
    else if (kind === 'circle') add(first(refChoice(ctx, 'circle', { caption: t('Dialog.Circle'), kinds: ['circle'], hint: t('Dialog.Circle.Hint') })));
    else add(first(axisField(ctx, 'axis', t('Dialog.Axis'), { kinds: ['straight'] })), expr(ctx, t('Dialog.Radius'), 'radius'));
    const pitch = expr(ctx, t('Dialog.Pitch'), 'pitch'), turns = expr(ctx, t('Dialog.Turns'), 'turns', 'number'), height = expr(ctx, t('Dialog.Height'), 'height'), full = kind === 'face' ? flag(ctx, t('Dialog.HelixFull'), 'full', null, () => show()) : null;
    const show = () => {
      const by = p.by || 'pitchturns', whole = kind === 'face' && p.full !== false;
      // over the whole length of a face its height is given: the pitch or the turns are left
      pitch.hidden = by === 'heightturns'; turns.hidden = whole ? by !== 'heightturns' : by === 'heightpitch'; height.hidden = whole || by === 'pitchturns';
      sized.hidden = whole; within.hidden = !whole;
    };
    const set = v => { p.by = v; show(); ctx.changed(); };
    const sized = choice(t('Dialog.HelixBy'), p.by || 'pitchturns', ['pitchturns', 'heightturns', 'heightpitch'].map(k => [k, t('Dialog.HelixBy.' + k)]), set);
    const within = choice(t('Dialog.HelixBy'), p.by === 'heightturns' ? 'heightturns' : 'pitchturns', [['pitchturns', t('Dialog.Pitch')], ['heightturns', t('Dialog.Turns')]], set);
    add(full, sized, within, pair(pitch, turns), height);
    show();
    add(kind === 'face' ? expr(ctx, t('Dialog.StartAngle'), 'start', 'angle') : pair(expr(ctx, t('Dialog.StartAngle'), 'start', 'angle'), expr(ctx, t('Dialog.Taper'), 'taper', 'angle')));
    add(flag(ctx, t('Dialog.LeftHand'), 'left'), flag(ctx, t('Dialog.Flip'), 'flip', 'flip'));
    main('pitch');
  },

  curve({ ctx, p, add, first }) {
    const kind = p.kind || 'points';
    add(choice(t('Dialog.CurveKind'), kind, ['points', 'path', 'projected'].map(k => [k, t('Dialog.Curve.' + k)]), v => { p.kind = v; ctx.rebuild(); }));
    if (kind === 'points') add(first(pointList(ctx, t('Dialog.CurvePoints'), 200, t('Dialog.CurvePoints.Hint'))), flag(ctx, t('Dialog.CurveClosed'), 'closed'));
    else if (kind === 'path') add(first(pathField(ctx, { caption: t('Dialog.Curves'), hint: t('Dialog.Curves.Hint') })));
    else add(sketchField(ctx, 'sketch', t('Dialog.Sketch'), drawn), first(refList(ctx, 'faces', { caption: t('Dialog.OntoFaces'), hint: t('Dialog.OntoFaces.Hint'), empty: t('Dialog.NoFaces'), kinds: ['face'] })));
  },

  thicken({ ctx, p, add, first, main, operation }) {
    const [op, scope] = operation();
    p.thickness2 ??= '0';
    add(op, first(refList(ctx, 'faces', { caption: t('Dialog.FacesToThicken'), hint: t('Dialog.Thicken.Hint'), empty: t('Dialog.NoFaces'), kinds: ['face'] })));
    add(turnable(ctx, expr(ctx, t('Dialog.Thickness'), 'thickness')), expr(ctx, t('Dialog.OtherSide'), 'thickness2'), scope);
    main('thickness');
  },

  replaceface({ ctx, p, add, first, main }) {
    add(first(refList(ctx, 'faces', { caption: t('Dialog.FacesToReplace'), hint: t('Dialog.ReplaceFace.Hint'), empty: t('Dialog.NoFaces'), kinds: ['flat'] })));
    p.target ??= null; p.offset ??= '0';
    add(refChoice(ctx, 'target', { caption: t('Dialog.ReplaceBy'), kinds: ['flat', 'round', 'plane'], options: planeOptions(ctx), hint: t('Dialog.ReplaceBy.Hint') }), turnable(ctx, expr(ctx, t('Dialog.Offset'), 'offset')));
    main('offset');
  },

  derived({ ctx, p, add, main }) {
    const list = studios.list(), of = id => list.find(s => s.id === id), known = of(p.source);
    if (!p.source && list.length) p.source = list[0].id;
    const names = list.map(s => [String(s.id), s.name]);
    if (p.source && !of(p.source)) names.push([String(p.source), t('Dialog.GoneStudio')]);
    if (!names.length) { add(hint(t('Dialog.NoStudios'))); return; }
    add(choice(t('Dialog.Source'), String(p.source), names, v => { p.source = list.find(s => String(s.id) === v)?.id ?? p.source; p.configuration = null; p.parts = []; ctx.rebuild(); }, t('Dialog.Source.Hint')));
    const variants = (of(p.source) || known)?.configurations || [];
    if (variants.length || p.configuration) add(choice(t('Dialog.Configuration'), p.configuration || '', [['', t('Config.Default')], ...variants.map(c => [c.id, c.name]), ...(p.configuration && !variants.some(c => c.id === p.configuration) ? [[p.configuration, '–']] : [])], v => { p.configuration = v || null; ctx.rebuild(); }));
    add(sourceParts(ctx), pair(expr(ctx, 'ΔX', 'dx'), expr(ctx, 'ΔY', 'dy')), expr(ctx, 'ΔZ', 'dz'), axisField(ctx, 'axis', t('Dialog.TurnAxis')), expr(ctx, t('Dialog.Rotate'), 'angle', 'angle'));
    main('dx');
  },
};

/** The parts of the source to tick: none ticked by hand means all of them, also those it gets later. */
function sourceParts(ctx) {
  const p = ctx.feature.params, list = el('div', { class: 'ms-checklist ms-checklist--parts' }), node = el('fieldset', { class: 'mat-field ms-field-sm ms-fieldset' }, el('legend', { class: 'mat-label' }, t('Dialog.Parts')), list);
  if (!Array.isArray(p.parts)) p.parts = [];
  const box = (name, on, act, colour) => {
    const input = el('input', { type: 'checkbox', checked: on });
    input.addEventListener('change', () => act(input.checked));
    return el('label', { class: 'mat-check ms-check' }, input, colour ? swatch(colour) : null, el('span', { class: 'mat-check__text' }, name));
  };
  const show = parts => {
    const set = ids => { p.parts = ids; show(parts); ctx.changed(); }, all = !p.parts.length, gone = p.parts.filter(id => !parts.some(x => x.id === id));
    list.replaceChildren(box(t('Dialog.AllParts'), all, on => set(on ? [] : parts.map(x => x.id))));
    if (!all) list.append(...parts.map(x => box(x.name, p.parts.includes(x.id), on => set(on ? [...p.parts, x.id] : p.parts.filter(id => id !== x.id)), x.color)), ...gone.map(id => box(t('Dialog.GonePart'), true, () => set(p.parts.filter(x => x !== id)))));
  };
  list.append(el('p', { class: 'ms-muted' }, t('Dialog.PartsLoading')));
  studios.parts(p.source, p.configuration).then(parts => { if (node.isConnected) show(parts); }).catch(() => show([]));
  return node;
}

