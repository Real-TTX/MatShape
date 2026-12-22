/* MatShape – the dialogs of the features: one form per kind, put together from the fields of fields.js. Every change writes into the parameters of the feature and asks for a new
   preview; a dialog never touches the model itself. */

import { el, t, uid } from './util.js';
import { evalAngle } from './expr.js';
import { vary } from './config-fields.js';
import { HOLE_FITS, HOLE_SIZES, holeFor } from './holesizes.js';
import { FORMS, patternForm, twistFields } from './feature-forms.js';
import { axisField, check, choice, expr, featuresField, flag, group, hint, pair, partsField, pathField, planeField, planeOptions, pointField, pointsField, profilesField, refChoice, refList, scopeField, segment,
  sketchField, sketchList, text, turnable, wrap } from './fields.js';
import { v3 } from './geom.js';

/** Features that can be repeated by a pattern or a mirror of features. */
const REPEATABLE = ['extrude', 'revolve', 'hole', 'sweep', 'loft', 'rib', 'thicken', 'fpattern', 'fmirror'];

const OPS = [['new', t('Dialog.Op.new'), 'part'], ['add', t('Dialog.Op.add'), 'union'], ['remove', t('Dialog.Op.remove'), 'subtract'], ['intersect', t('Dialog.Op.intersect'), 'intersect']];

/**
 * Builds the form of a feature into `form` and gives { main (the input to type into first), first (the field that takes the clicks), values }.
 * ctx: { feature, isNew, input (the result before the feature: parts, sketches, planes, variables), before (the features before it), units, unit, format,
 *        values: { key: { set() … } } (the handles in the view write there), fields: those that take something from the view,
 *        changed(), rebuild() (the form is built again), pick(field | null), marked() (what the active field holds has changed), point(refs | null) (light something up), featureName(id), partName(part) }
 */
export function buildDialog(form, ctx) {
  form.replaceChildren();
  ctx.values = {};
  ctx.fields = [];
  const f = ctx.feature, p = f.params;
  const out = { main: null, first: null, values: ctx.values };
  const add = (...nodes) => nodes.flat().forEach(n => n && form.append(n.node || n));
  /** The number most people come for: it gets the cursor. */
  const main = key => { out.main = ctx.values[key]?.input || null; };
  const first = field => { out.first = field; return field; };

  /** New, add, remove, intersect, and the parts that are changed by it. */
  const operation = (changed = null) => {
    const scope = scopeField(ctx);
    const show = () => { scope.node.hidden = (p.op || 'new') === 'new'; };
    show();
    return [segment(t('Dialog.Operation'), p.op || 'new', OPS, v => { p.op = v; show(); changed?.(v); ctx.changed(); }), scope];
  };
  const closed = s => s.loops.length > 0;
  const profiles = () => [sketchField(ctx, 'sketch', t('Dialog.Sketch'), closed, { changed: () => { p.profiles = null; }, none: p.faces?.length ? t('Dialog.OnlyFaces') : null }), first(profilesField(ctx))];
  const flip = (key = 'flip', caption = t('Dialog.Flip')) => flag(ctx, caption, key, 'flip');

  switch (f.type) {
    case 'extrude': {
      // a cut goes into the material as long as the person has not said otherwise
      const aim = () => { if (ctx.isNew && !ctx.turned) p.flip = p.op === 'remove' && awayFrom(ctx) > 0; };
      const [op, scope] = operation(() => { aim(); ctx.values.flip.show(); });
      add(op);
      const thin = segment(t('Dialog.Body'), p.thin ? 'thin' : 'solid', [['solid', t('Dialog.Body.solid')], ['thin', t('Dialog.Body.thin')]], v => { p.thin = v === 'thin'; ctx.rebuild(); });
      if (p.thin) {
        add(sketchField(ctx, 'sketch', t('Dialog.Sketch'), s => s.entities.some(e => e.t !== 'point' && !e.cons)), thin);
        const second = expr(ctx, t('Dialog.Thickness2'), 'thickness2', 'length', { value: p.thickness || startSize(2, ctx.unit) });
        second.hidden = p.thinSide !== 'two';
        p.thickness ||= startSize(2, ctx.unit);
        add(pair(expr(ctx, t('Dialog.Thickness'), 'thickness'), choice(t('Dialog.ThinSide'), p.thinSide || 'mid',
          [['mid', t('Dialog.Thin.mid')], ['out', t('Dialog.Thin.out')], ['in', t('Dialog.Thin.in')], ['two', t('Dialog.Thin.two')]], v => { p.thinSide = v; if (v === 'two') p.thickness2 ||= p.thickness; second.hidden = v !== 'two'; ctx.changed(); })), second);
      } else add(profiles(), thin);
      aim();   // now the sketch is known

      const depth = expr(ctx, t('Dialog.Depth'), 'depth'), upTo = refChoice(ctx, 'endFace', { caption: t('Dialog.EndFace'), kinds: ['face', 'plane'], options: planeOptions(ctx), hint: t('Dialog.EndFace.Hint') });
      const both = twoSided(ctx);
      const show = () => { const end = p.end || 'blind'; depth.hidden = !['blind', 'symmetric'].includes(end); upTo.node.hidden = end !== 'face'; ctx.values.flip.node.hidden = both.hidden = ['symmetric', 'through'].includes(end); };
      const end = choice(t('Dialog.End'), p.end || 'blind', ends(true), v => { p.end = v; if (['symmetric', 'through'].includes(v)) p.second = false; show(); ctx.changed(); if (v === 'face') ctx.pick(upTo); });
      add(turnable(ctx, end, 'flip', t('Dialog.Flip'), () => { ctx.turned = true; }), depth, upTo, both);
      show();
      add(group(ctx, t('Dialog.Draft'), 'draft', turnable(ctx, expr(ctx, t('Dialog.Angle'), 'draftAngle', 'angle', { value: p.draftAngle ??= '3' }), 'draftFlip', t('Dialog.Outwards'))));
      p.offset ??= '';
      const start = el('div', { class: 'ms-dialog__group' }, turnable(ctx, expr(ctx, t('Dialog.Offset'), 'offset', 'length?'), 'offsetFlip'));
      start.hidden = !p.offset;
      add(el('div', { class: 'ms-dialog__option' }, check(t('Dialog.StartOffset'), !!p.offset, v => { start.hidden = !v; ctx.values.offset.set(v ? startSize(5, ctx.unit) : ''); }), start));
      add(scope);
      main('depth');
      break;
    }

    case 'revolve': {
      const [op, scope] = operation();
      add(op, profiles());
      const sketch = ctx.input.sketches.find(s => s.fid === p.sketch), lines = (sketch?.entities || []).filter(e => e.t === 'line');
      // the axes of the sketch and its lines first; a picked edge, round face or line of another sketch is an axis as well
      const own = [['y', t('Dialog.Axis.SketchY')], ['x', t('Dialog.Axis.SketchX')], ...lines.map((e, i) => [e.id, t('Dialog.Axis.Line', i + 1) + (e.cons ? ' · ' + t('Sketch.Construction') : '')])];
      if (typeof p.axis === 'string' && !own.some(o => o[0] === p.axis)) p.axis = lines.find(e => e.cons)?.id || 'y';
      else if (ctx.isNew && p.axis === 'y' && !ctx.axisSet) p.axis = lines.find(e => e.cons)?.id || 'y';
      add(refChoice(ctx, 'axis', { caption: t('Dialog.Axis'), kinds: ['axis'], options: own, hint: t('Dialog.Axis.Hint'), changed: () => { ctx.axisSet = true; } }));
      const full = isFull(p.angle, ctx), way = p.second ? 'two' : p.symmetric ? 'symmetric' : full ? 'full' : 'blind';
      const angle = expr(ctx, t('Dialog.Angle'), 'angle', 'angle'), angle2 = expr(ctx, t('Dialog.Angle2'), 'angle2', 'angle', { value: p.angle2 ??= '30' });
      turnable(ctx, angle);
      const show = v => { angle.hidden = v === 'full'; angle2.hidden = v !== 'two'; ctx.values.flip.node.hidden = v !== 'blind'; };
      add(choice(t('Dialog.Turn'), way, [['full', t('Dialog.Turn.full')], ['blind', t('Dialog.Turn.blind')], ['symmetric', t('Dialog.Turn.symmetric')], ['two', t('Dialog.Turn.two')]], v => {
        p.second = v === 'two'; p.symmetric = v === 'symmetric';
        if (v === 'full') ctx.values.angle.set('360'); else if (isFull(p.angle, ctx)) ctx.values.angle.set('90');
        show(v);
        ctx.changed();
      }), angle, angle2, scope);
      show(way);
      main('angle');
      break;
    }

    case 'sweep': {
      const [op, scope] = operation();
      add(op, profiles(), pathField(ctx, { caption: t('Dialog.Path'), hint: t('Dialog.Sweep.Hint'), whole: 'path', skip: p.sketch, auto: true }), twistFields(ctx), scope);
      main('twist');
      break;
    }

    case 'loft': {
      const [op, scope] = operation();
      add(op, first(sketchList(ctx, t('Dialog.LoftProfiles'), t('Dialog.Loft.Hint'))), flag(ctx, t('Dialog.Smooth'), 'smooth'));
      const ends = ['start', 'end'].map(key => {
        const size = expr(ctx, t('Dialog.Loft.Strength'), key + 'Size', 'number', { value: p[key + 'Size'] ??= '1' }), show = () => { size.hidden = p[key] !== 'normal'; };
        const kind = choice(t(key === 'start' ? 'Dialog.Loft.Start' : 'Dialog.Loft.End'), p[key] || 'free', [['free', t('Dialog.Loft.free')], ['normal', t('Dialog.Loft.normal')]], v => { p[key] = v; show(); ctx.changed(); });
        show();
        return pair(kind, size);
      });
      const open = el('div', { class: 'ms-dialog__more' }, ...ends);
      open.hidden = !!p.closed;
      add(flag(ctx, t('Dialog.Loft.Closed'), 'closed', null, v => { open.hidden = v; }), open, pathField(ctx, { caption: t('Dialog.Loft.Centre'), hint: t('Dialog.Loft.Centre.Hint'), optional: true }), scope);
      break;
    }

    case 'plane':
      planeForm(ctx, p, add, first, flip);
      main(p.kind === 'angle' || p.kind === 'tangent' ? 'angle' : p.kind === 'normal' ? 'at' : 'offset');
      break;

    case 'boolean': {
      const targets = partsField(ctx, p.targets, t('Dialog.Targets'), ids => { p.targets = ids; }, t('Dialog.Targets.Hint'));
      const tools = partsField(ctx, p.tools, t('Dialog.Tools'), ids => { p.tools = ids; }, t('Dialog.Tools.Hint'));
      add(segment(t('Dialog.Operation'), p.op, [['union', t('Dialog.Bool.union'), 'union'], ['subtract', t('Dialog.Bool.subtract'), 'subtract'], ['intersect', t('Dialog.Bool.intersect'), 'intersect']], v => { p.op = v; ctx.changed(); }));
      add(first(targets), tools, flag(ctx, t('Dialog.KeepTools'), 'keep'));
      break;
    }

    case 'transform':
      add(first(parts(ctx)), pair(expr(ctx, 'ΔX', 'dx'), expr(ctx, 'ΔY', 'dy')), expr(ctx, 'ΔZ', 'dz'));
      add(axisField(ctx, 'axis', t('Dialog.TurnAxis')), expr(ctx, t('Dialog.Rotate'), 'angle', 'angle'), flag(ctx, t('Dialog.Copy'), 'copy', 'copy'));
      main('dx');
      break;

    case 'mirror':
      add(first(parts(ctx)), planeField(ctx, 'plane', t('Dialog.MirrorPlane')), flag(ctx, t('Dialog.Merge'), 'merge'));
      break;

    case 'lpattern':
    case 'cpattern':
    case 'curvepattern': {
      const kind = { lpattern: 'linear', cpattern: 'circular', curvepattern: 'curve' }[f.type], form = patternForm(ctx, kind);
      add(first(parts(ctx)), form.nodes, flag(ctx, t('Dialog.Merge'), 'merge'), form.left);
      out.first.beside = form.left;
      main(kind === 'linear' ? 'distance' : 'count');
      break;
    }

    case 'fpattern': {
      const kind = p.kind || 'linear', form = patternForm(ctx, kind);
      add(first(featuresField(ctx, REPEATABLE)), segment(t('Dialog.PatternKind'), kind, [['linear', t('Dialog.Pattern.linear'), 'pattern-linear'], ['circular', t('Dialog.Pattern.circular'), 'pattern-circular'], ['curve', t('Dialog.Pattern.curve'), 'pattern-curve']], v => { p.kind = v; p.skip = []; delete p.spacing; ctx.rebuild(); }));
      add(form.nodes, form.left);
      out.first.beside = form.left;
      main(kind === 'linear' ? 'distance' : 'count');
      break;
    }

    case 'fmirror':
      add(first(featuresField(ctx, REPEATABLE)), planeField(ctx, 'plane', t('Dialog.MirrorPlane')));
      break;

    case 'split': {
      const by = p.by || 'plane';
      add(first(parts(ctx)), segment(t('Dialog.SplitBy'), by, [['plane', t('Dialog.SplitBy.plane'), 'plane'], ['face', t('Dialog.SplitBy.face'), 'face'], ['sketch', t('Dialog.SplitBy.sketch'), 'sketch']], v => { p.by = v; ctx.rebuild(); }));
      if (by === 'plane') add(planeField(ctx, 'plane', t('Dialog.SplitPlane')));
      else if (by === 'face') { p.face ??= null; add(refChoice(ctx, 'face', { caption: t('Dialog.SplitFace'), kinds: ['face'], hint: t('Dialog.SplitFace.Hint') })); } else add(sketchField(ctx, 'sketch', t('Dialog.Sketch'), s => s.entities.some(e => e.t !== 'point' && !e.cons)), hint(t('Dialog.SplitSketch.Hint')));
      add(choice(t('Dialog.Keep'), p.keep, by === 'plane' ? [['both', t('Dialog.Keep.both')], ['front', t('Dialog.Keep.front')], ['back', t('Dialog.Keep.back')]] : [['both', t('Dialog.Keep.all')], ['front', t('Dialog.Keep.one')], ['back', t('Dialog.Keep.other')]], v => { p.keep = v; ctx.changed(); }));
      break;
    }

    case 'deletepart':
      add(first(parts(ctx)));
      break;

    case 'moveface':
      add(first(faces(ctx, t('Dialog.FacesToMove'), t('Dialog.MoveFace.Hint'))), turnable(ctx, expr(ctx, t('Dialog.Distance'), 'distance')));
      main('distance');
      break;

    case 'deleteface':
      add(first(faces(ctx, t('Dialog.FacesToDelete'), t('Dialog.DeleteFace.Hint'))));
      break;

    case 'hole':
      holeForm(ctx, p, add, first, flip);
      main('diameter');
      break;

    case 'shell':
      add(first(refList(ctx, 'faces', { caption: t('Dialog.FacesToRemove'), hint: t('Dialog.Shell.Hint'), empty: t('Dialog.NoFaces'), kinds: ['face'], whole: t('Dialog.ClosedHollow'), wholeName: name => t('Dialog.WholePartFaces', name) })));
      add(expr(ctx, t('Dialog.Thickness'), 'thickness'), flag(ctx, t('Dialog.WallOutwards'), 'outward'));
      main('thickness');
      break;

    case 'rib':
      add(sketchField(ctx, 'sketch', t('Dialog.Sketch'), s => s.entities.some(e => e.t !== 'point' && !e.cons), { best: s => !s.loops.length && s.entities.some(e => e.t !== 'point' && !e.cons) }), turnable(ctx, expr(ctx, t('Dialog.Thickness'), 'thickness')), scopeField(ctx), hint(t('Dialog.Rib.Hint')));
      main('thickness');
      break;

    case 'draft':
      add(first(faces(ctx, t('Dialog.FacesToDraft'), t('Dialog.Draft.Hint'))), planeField(ctx, 'neutral', t('Dialog.NeutralPlane')), turnable(ctx, expr(ctx, t('Dialog.Angle'), 'angle', 'angle')));
      main('angle');
      break;

    case 'thread':
      add(first(refList(ctx, 'faces', { caption: t('Dialog.RoundFaces'), hint: t('Dialog.Thread.Hint'), empty: t('Dialog.NoFaces'), kinds: ['round'] })));
      add(pair(expr(ctx, t('Dialog.Pitch'), 'pitch'), expr(ctx, t('Dialog.ThreadDepth'), 'depth', 'length?')), expr(ctx, t('Dialog.ThreadLength'), 'length', 'length?'));
      add(flag(ctx, t('Dialog.LeftHand'), 'left'), flip('flip', t('Dialog.ThreadFromEnd')), modelled(ctx));
      main('pitch');
      break;

    case 'fillet':
      add(first(edges(ctx)), expr(ctx, t('Dialog.Radius'), 'radius'));
      add(group(ctx, t('Dialog.Variable'), 'variable', pair(expr(ctx, t('Dialog.Radius2'), 'radius2', 'length', { value: p.radius2 ??= p.radius }), flip())));
      main('radius');
      break;

    case 'chamfer': {
      const second = expr(ctx, t('Dialog.Distance2'), 'distance2', 'length', { value: p.distance2 ??= p.distance }), angle = expr(ctx, t('Dialog.Angle'), 'angle', 'angle', { value: p.angle ??= '45' }), turn = flip();
      const show = () => { const mode = p.mode || 'equal'; second.hidden = mode !== 'two'; angle.hidden = mode !== 'angle'; turn.hidden = mode === 'equal'; };
      add(first(edges(ctx)), choice(t('Dialog.ChamferType'), p.mode || 'equal', [['equal', t('Dialog.Chamfer.equal')], ['two', t('Dialog.Chamfer.two')], ['angle', t('Dialog.Chamfer.angle')]], v => { p.mode = v; show(); ctx.changed(); }));
      add(expr(ctx, t('Dialog.Distance'), 'distance'), second, angle, turn);
      show();
      main('distance');
      break;
    }

    case 'variable':
      add(text(t('Dialog.VariableName'), p.name, v => { p.name = v.trim().replace(/^#/, ''); ctx.changed(); }, '#'), expr(ctx, t('Dialog.Value'), 'value', 'variable'), el('p', { class: 'ms-dialog__text ms-muted' }, t('Dialog.Variable.Hint')));
      out.main = form.querySelector('input');
      break;

    case 'figure':
      figureForm(ctx, p, add);
      break;

    default: FORMS[f.type]?.({ ctx, p, add, first, main, operation });
  }
  return out;
}

const parts = ctx => { const p = ctx.feature.params; return partsField(ctx, p.parts, t('Dialog.Parts'), ids => { p.parts = ids; }); };
const faces = (ctx, caption, help) => refList(ctx, 'faces', { caption, hint: help, empty: t('Dialog.NoFaces'), kinds: ['face'] });
const edges = ctx => refList(ctx, 'edges', { caption: t('Dialog.Edges'), hint: t('Dialog.Edges.Hint'), empty: t('Dialog.NoEdges'), kinds: ['edge', 'face'], whole: t('Dialog.WholePart'), wholeName: name => t('Dialog.AllEdgesOf', name) });

/** Is a thread cut into the body, or only drawn on its face? (cosmetic; without it: cut, as before there was a choice) */
const modelled = ctx => { const p = ctx.feature.params; p.cosmetic ??= false; const node = check(t('Dialog.Modelled'), !p.cosmetic, v => { p.cosmetic = !v; ctx.changed(); }); ctx.values.cosmetic = { node, set: v => { p.cosmetic = v; node.set(!v); ctx.changed(); } }; return vary(ctx, 'cosmetic', node); };

/** Where an extrusion ends; both: also the ends that go both ways. */
const ends = both => [['blind', t('Dialog.End.blind')], ...(both ? [['symmetric', t('Dialog.End.symmetric')]] : []), ['next', t('Dialog.End.next')], ['face', t('Dialog.End.face')], ['all', t('Dialog.End.all')], ...(both ? [['through', t('Dialog.End.through')]] : [])];

/** The second direction of an extrusion: an end of its own on the other side of the sketch. */
function twoSided(ctx) {
  const p = ctx.feature.params, depth = expr(ctx, t('Dialog.Depth'), 'depth2', 'length', { value: p.depth2 ??= p.depth || '10' });
  const upTo = refChoice(ctx, 'endFace2', { caption: t('Dialog.EndFace'), kinds: ['face', 'plane'], options: planeOptions(ctx), hint: t('Dialog.EndFace.Hint') });
  const show = () => { depth.hidden = (p.end2 || 'blind') !== 'blind'; upTo.node.hidden = p.end2 !== 'face'; };
  show();
  return group(ctx, t('Dialog.SecondDirection'), 'second', choice(t('Dialog.End'), p.end2 || 'blind', ends(false), v => { p.end2 = v; show(); ctx.changed(); if (v === 'face') ctx.pick(upTo); }), depth, upTo.node);
}

const isFull = (angle, ctx) => { try { return Math.abs(evalAngle(String(angle), ctx.input.variables, ctx.unit, ctx.format)) >= 360 - 1e-9; } catch { return false; } };

/** On which side of the sketch the parts lie: > 0 when most of them lie behind it (against its normal), so that a cut has to be turned round. A face has its part behind it, whatever stands on it. */
function awayFrom(ctx) {
  const { sketch, faces } = ctx.feature.params, frame = ctx.input.sketches.find(s => s.fid === sketch)?.frame;
  if (!frame) return faces?.length ? 1 : 0;
  if (ctx.before.find(f => f.id === sketch)?.params.plane?.kind === 'face') return 1;
  let side = 0;
  for (const part of ctx.input.parts) {
    const { min, max } = part.box;
    let lo = Infinity, hi = -Infinity;
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) { const d = v3.dot(v3.sub([x, y, z], frame.o), frame.n); lo = Math.min(lo, d); hi = Math.max(hi, d); }
    side += Math.max(0, -lo) - Math.max(0, hi);
  }
  return side;
}

const SIZES = ['depth', 'distance', 'distance2', 'offset', 'thickness', 'radius', 'diameter', 'cbDiameter', 'cbDepth', 'csDiameter', 'pitch', 'height'];
/** The sizes a feature starts with are written in mm; a model in another unit starts with a round number of about that size (10 mm: 1 cm, 0.5 in), not with 10 inches. unit: its millimetres. */
export const startSize = (mm, unit) => String(Number((mm / (unit === 25.4 ? 20 : unit)).toPrecision(6)));
export const startSizes = (params, unit) => Object.fromEntries(Object.entries(params).map(([key, v]) => [key, SIZES.includes(key) && Number(v) > 0 ? startSize(Number(v), unit) : v]));

/** What a new feature starts with, seen what is there: an extrusion from a sketch on a part belongs to this part. */
export function startParams(feature, input, features) {
  const p = feature.params;
  if (feature.type !== 'extrude' && feature.type !== 'revolve') return;
  const sketches = input.sketches.filter(s => s.loops.length), sketch = features.find(f => f.id === (p.sketch || sketches[sketches.length - 1]?.fid));
  if (p.op === 'new' && sketch?.params?.plane?.kind === 'face' && input.parts.length) p.op = 'add';
}

function planeForm(ctx, p, add, first, flip) {
  const kinds = [['offset', t('Dialog.Plane.offset')], ['mid', t('Dialog.Plane.mid')], ['angle', t('Dialog.Plane.angle')], ['points', t('Dialog.Plane.points')], ['parallel', t('Dialog.Plane.parallel')], ['tangent', t('Dialog.Plane.tangent')], ['normal', t('Dialog.Plane.normal')]];
  const kind = p.kind || 'offset', std = name => ({ kind: 'std', name });
  add(choice(t('Dialog.PlaneKind'), kind, kinds, v => { p.kind = v; ctx.rebuild(); }));
  switch (kind) {
    case 'offset': add(first(planeField(ctx, 'base', t('Dialog.BasePlane'))), turnable(ctx, expr(ctx, t('Dialog.Offset'), 'offset'))); break;
    case 'mid':
      p.base2 ||= std('front');
      add(first(planeField(ctx, 'base', t('Dialog.FirstPlane'))), planeField(ctx, 'base2', t('Dialog.SecondPlane')), hint(t('Dialog.Plane.mid.Hint')));
      break;
    case 'angle':
      p.axis ||= 'x'; p.angle ||= '45';
      add(first(axisField(ctx, 'axis', t('Dialog.Axis'), { hint: t('Dialog.AxisPick.Hint') })), planeField(ctx, 'base', t('Dialog.StartPlane')), expr(ctx, t('Dialog.Angle'), 'angle', 'angle'));
      break;
    case 'points': add(first(refList(ctx, 'points', { caption: t('Dialog.ThreePoints'), hint: t('Dialog.Points.Hint'), empty: t('Dialog.NoPointsYet'), kinds: ['point'], max: 3 }))); break;
    case 'parallel':
      p.point ||= { origin: true };
      add(first(pointField(ctx, 'point', t('Dialog.Point'))), planeField(ctx, 'base', t('Dialog.BasePlane')));
      break;
    case 'tangent':
      p.angle ||= '0'; p.face ??= null;
      add(first(refChoice(ctx, 'face', { caption: t('Dialog.RoundFace'), kinds: ['round'], hint: t('Dialog.RoundFace.Hint') })), planeField(ctx, 'base', t('Dialog.StartPlane')), expr(ctx, t('Dialog.Angle'), 'angle', 'angle'));
      break;
    case 'normal':
      p.at ??= '0'; p.curve ??= null;
      add(first(refChoice(ctx, 'curve', { caption: t('Dialog.Curve'), kinds: ['curve'], hint: t('Dialog.Curve.Hint') })), expr(ctx, t('Dialog.CurveAt'), 'at', 'number'));
      break;
  }
  if (kind !== 'offset') add(flip());
}

function holeForm(ctx, p, add, first, flip) {
  add(sketchField(ctx, 'sketch', t('Dialog.Sketch'), s => s.entities.some(e => e.t === 'point' || e.t === 'circle'), { changed: () => { p.points = null; }, best: s => s.entities.some(e => e.t === 'point') }), first(pointsField(ctx)));
  let show = () => {};
  add(segment(t('Dialog.HoleKind'), p.kind || 'simple', [['simple', t('Dialog.Hole.simple'), 'hole'], ['cbore', t('Dialog.Hole.cbore'), 'hole-cbore'], ['csink', t('Dialog.Hole.csink'), 'hole-csink']], v => { p.kind = v; show(); ctx.changed(); }));
  // the size of a screw fills in the numbers; a number changed by hand is no standard size any more
  const names = { normal: t('Dialog.Fit.normal'), close: t('Dialog.Fit.close'), loose: t('Dialog.Fit.loose'), tap: t('Dialog.Fit.tap') };
  const fill = () => { const s = holeFor(p.size, p.fit || 'normal'); if (s) { Object.assign(p, s); ctx.rebuild(); } };
  const own = () => { if (p.size) { p.size = null; size.querySelector('select').value = ''; fit.hidden = true; } };
  const size = choice(t('Dialog.Screw'), p.size || '', [['', t('Dialog.Screw.own')], ...HOLE_SIZES.map(s => [s, s])], v => { p.size = v || null; p.fit ||= 'normal'; if (v) fill(); else own(); fit.hidden = !v; ctx.changed(); });
  const fit = choice(t('Dialog.Fit'), p.fit || 'normal', HOLE_FITS.map(x => [x, names[x]]), v => { p.fit = v; fill(); });
  fit.hidden = !p.size;
  const number = (caption, key, kind) => expr(ctx, caption, key, kind, { changed: own });
  add(pair(size, fit), number(t('Dialog.Diameter'), 'diameter'));
  const cb = pair(number(t('Dialog.CbDiameter'), 'cbDiameter'), number(t('Dialog.CbDepth'), 'cbDepth')), cs = pair(number(t('Dialog.CsDiameter'), 'csDiameter'), number(t('Dialog.CsAngle'), 'csAngle', 'angle'));
  const depth = pair(expr(ctx, t('Dialog.Depth'), 'depth'), expr(ctx, t('Dialog.TipAngle'), 'tipAngle', 'angle'));
  add(cb, cs, choice(t('Dialog.End'), p.end || 'through', [['through', t('Dialog.End.all')], ['blind', t('Dialog.End.blind')]], v => { p.end = v; show(); ctx.changed(); }), depth, flip());
  p.threadLength ??= '';
  const tapped = group(ctx, t('Dialog.Tapped'), 'thread', pair(number(t('Dialog.Pitch'), 'pitch'), expr(ctx, t('Dialog.ThreadLength'), 'threadLength', 'length?')), flag(ctx, t('Dialog.LeftHand'), 'left'), modelled(ctx));
  add(tapped, scopeField(ctx));
  show = () => { depth.hidden = p.end !== 'blind'; cb.hidden = p.kind !== 'cbore'; cs.hidden = p.kind !== 'csink'; };
  show();
}

/** A figure is written by the AI (or by hand as JSON); here: the size, the fineness and the blocks themselves. */
function figureForm(ctx, p, add) {
  add(pair(expr(ctx, t('Dialog.Figure.Scale'), 'scale', 'number'),
    choice(t('Dialog.Figure.Detail'), p.detail || 'normal', [['rough', t('Dialog.Figure.Detail.rough')], ['normal', t('Dialog.Figure.Detail.normal')], ['fine', t('Dialog.Figure.Detail.fine')]], v => { p.detail = v; ctx.changed(); })));
  add(check(t('Dialog.Figure.Flat'), p.flat !== false, v => { p.flat = v; ctx.changed(); }));
  const id = uid('d');
  const area = el('textarea', { class: 'mat-textarea mat-mono ms-figure-json', id, rows: '14', spellcheck: 'false', wrap: 'off' });
  area.value = figureText(p.parts);
  const state = el('p', { class: 'ms-expr-out' });
  const node = wrap(id, t('Dialog.Figure.Blocks'), area, t('Dialog.Figure.Hint'));
  node.append(state);
  area.addEventListener('input', () => {
    try {
      const groups = JSON.parse(area.value);
      if (!Array.isArray(groups)) throw new Error('not a list');
      p.parts = groups;
      state.textContent = t('Dialog.Figure.Count', groups.length, groups.reduce((n, g) => n + (Array.isArray(g?.blocks) ? g.blocks.length : 0), 0));
      state.classList.remove('is-error'); node.classList.remove('is-invalid');
      ctx.changed();
    } catch {
      state.textContent = t('Dialog.Figure.Invalid');
      state.classList.add('is-error'); node.classList.add('is-invalid');
    }
  });
  add(node);
}

/** The groups of a figure as JSON for people: one group per paragraph, one block per line. */
function figureText(groups) {
  if (!Array.isArray(groups)) return '[]';
  return '[\n' + groups.map(g => {
    const { blocks, ...rest } = g || {};
    const head = JSON.stringify(rest).slice(0, -1);
    const lines = (Array.isArray(blocks) ? blocks : []).map(b => '    ' + JSON.stringify(b));
    return '  ' + head + (head.length > 1 ? ', ' : '') + '"blocks": [\n' + lines.join(',\n') + '\n  ]}';
  }).join(',\n') + '\n]';
}
