/* MatShape – the fields of the features a configuration can hold a value of its own for: what they are called, what may stand in them, and when the dialog shows them. Expressions and
   switches only: what a feature is made of (sketches, faces, parts) and how it works (its kind, its end) is the same in every configuration. No DOM. */

const has = (...values) => (key, fallback) => p => values.includes(p[key] ?? fallback);
const on = key => p => !!p[key];
const always = () => true;
const ends = has('blind', 'symmetric')('end', 'blind'), second = p => !!p.second, kind = (value, fallback) => has(value)('kind', fallback);

/** type: [[parameter, kind (as in fields.js; "flag" is a switch), text key, when it counts]] */
const FIELDS = {
  extrude: [['depth', 'length', 'Dialog.Depth', ends], ['thickness', 'length', 'Dialog.Thickness', on('thin')], ['thickness2', 'length', 'Dialog.Thickness2', p => !!p.thin && p.thinSide === 'two'],
    ['depth2', 'length', 'Config.Param.depth2', p => second(p) && (p.end2 || 'blind') === 'blind'], ['draftAngle', 'angle', 'Config.Param.draftAngle', on('draft')], ['offset', 'length?', 'Config.Param.offset', always],
    ['flip', 'flag', 'Dialog.Flip', p => !['symmetric', 'through'].includes(p.end)]],
  revolve: [['angle', 'angle', 'Dialog.Angle', always], ['angle2', 'angle', 'Dialog.Angle2', second], ['flip', 'flag', 'Dialog.Flip', p => !p.second && !p.symmetric]],
  plane: [['offset', 'length', 'Dialog.Offset', kind('offset', 'offset')], ['angle', 'angle', 'Dialog.Angle', has('angle', 'tangent')('kind')], ['at', 'number', 'Dialog.CurveAt', kind('normal')], ['flip', 'flag', 'Dialog.Flip', always]],
  sweep: [['keep', 'flag', 'Dialog.KeepDirection', always]],
  loft: [['smooth', 'flag', 'Dialog.Smooth', always]],
  boolean: [['keep', 'flag', 'Dialog.KeepTools', always]],
  transform: [['dx', 'length', 'Config.Param.dx', always], ['dy', 'length', 'Config.Param.dy', always], ['dz', 'length', 'Config.Param.dz', always], ['angle', 'angle', 'Dialog.Rotate', always], ['copy', 'flag', 'Dialog.Copy', always]],
  mirror: [['merge', 'flag', 'Dialog.Merge', always]],
  lpattern: [['count', 'count', 'Dialog.Count', always], ['distance', 'length', 'Dialog.Distance', always], ['flip', 'flag', 'Dialog.Flip', always], ['merge', 'flag', 'Dialog.Merge', always]],
  cpattern: [['count', 'count', 'Dialog.Count', always], ['angle', 'angle', 'Dialog.TotalAngle', always], ['merge', 'flag', 'Dialog.Merge', always]],
  fpattern: [['count', 'count', 'Dialog.Count', always], ['distance', 'length', 'Dialog.Distance', kind('linear', 'linear')], ['angle', 'angle', 'Dialog.TotalAngle', kind('circular')], ['flip', 'flag', 'Dialog.Flip', always],
    ['second', 'flag', 'Dialog.SecondDirection', kind('linear', 'linear')], ['count2', 'count', 'Config.Param.count2', p => kind('linear', 'linear')(p) && second(p)], ['distance2', 'length', 'Config.Param.distance2', p => kind('linear', 'linear')(p) && second(p)]],
  moveface: [['distance', 'length', 'Dialog.Distance', always], ['flip', 'flag', 'Dialog.Flip', always]],
  hole: [['diameter', 'length', 'Dialog.Diameter', always], ['depth', 'length', 'Dialog.Depth', has('blind')('end')], ['tipAngle', 'angle', 'Dialog.TipAngle', has('blind')('end')],
    ['cbDiameter', 'length', 'Dialog.CbDiameter', kind('cbore')], ['cbDepth', 'length', 'Dialog.CbDepth', kind('cbore')], ['csDiameter', 'length', 'Dialog.CsDiameter', kind('csink')], ['csAngle', 'angle', 'Dialog.CsAngle', kind('csink')],
    ['flip', 'flag', 'Dialog.Flip', always], ['thread', 'flag', 'Dialog.Tapped', always], ['pitch', 'length', 'Dialog.Pitch', on('thread')], ['left', 'flag', 'Dialog.LeftHand', on('thread')]],
  shell: [['thickness', 'length', 'Dialog.Thickness', always], ['outward', 'flag', 'Dialog.WallOutwards', always]],
  rib: [['thickness', 'length', 'Dialog.Thickness', always], ['flip', 'flag', 'Dialog.Flip', always]],
  draft: [['angle', 'angle', 'Dialog.Angle', always], ['flip', 'flag', 'Dialog.Flip', always]],
  thread: [['pitch', 'length', 'Dialog.Pitch', always], ['depth', 'length?', 'Config.Param.threadDepth', always], ['length', 'length?', 'Config.Param.threadLength', always], ['left', 'flag', 'Dialog.LeftHand', always], ['flip', 'flag', 'Dialog.ThreadFromEnd', always]],
  fillet: [['radius', 'length', 'Dialog.Radius', always], ['radius2', 'length', 'Dialog.Radius2', on('variable')]],
  chamfer: [['distance', 'length', 'Dialog.Distance', always], ['distance2', 'length', 'Dialog.Distance2', has('two')('mode')], ['angle', 'angle', 'Dialog.Angle', has('angle')('mode')], ['flip', 'flag', 'Dialog.Flip', has('two', 'angle')('mode')]],
  figure: [['scale', 'number', 'Dialog.Figure.Scale', always]],
};

const made = ([key, type, label]) => ({ key, kind: type, label });

/** The fields of a feature a configuration can change, as they count now: [{ key, kind, label }]. */
export const configurable = feature => (FIELDS[feature.type] || []).filter(([, , , when]) => when(feature.params || {})).map(made);

/** One field of a feature, also when it does not count at the moment. An older column may name one that is not in the table: it is shown by its name. */
export function fieldOf(feature, key) {
  const field = (FIELDS[feature?.type] || []).find(f => f[0] === key);
  return field ? made(field) : { key, kind: typeof feature?.params?.[key] === 'boolean' ? 'flag' : 'text', label: null };
}

/** Does the value of a field count as the feature is set now (the depth of an extrusion through everything does not)? What the table does not know counts. */
export const counts = (type, key, params) => (FIELDS[type] || []).find(f => f[0] === key)?.[3](params) ?? true;

/** Can a configuration change this field at all? */
export const isConfigurable = (type, key) => type === 'variable' ? key === 'value' : (FIELDS[type] || []).some(f => f[0] === key);

/** What a field means that the feature does not carry (its dialog was never opened with this option): the second value of two is the first one, a switch is off. */
export function startValue(field, params) {
  const first = { thickness2: params.thickness, depth2: params.depth, radius2: params.radius, distance2: params.distance, tipAngle: '118', scale: '1' }[field.key];
  return first ?? (field.kind === 'flag' ? false : field.kind.endsWith('?') ? '' : field.kind === 'count' ? '1' : '0');
}
