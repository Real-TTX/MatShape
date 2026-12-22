/* MatShape – curves in space as plain geometry: no kernel, no DOM (tested in Node). A curve of a feature (Helix, Curve) is kept as a list of pieces that join end to end, in the world:

     { t: 'line', a, b }        { t: 'arc', a, m, b } (through m)        { t: 'circle', o, n, r }        { t: 'spline', degree, poles (flat), weights (null: none), knots, mults }

   The kernel makes edges of them when it needs some (kernel/paths.js); points: the polyline the view draws. */

import { v3 } from './geom.js';
import { frameOn } from './planes.js';

const TURN = 2 * Math.PI;
/** Spans of a helix per turn: with C2 spans of degree 5 the curve is off by less than a millionth of its radius. */
const SPANS = 16;
const MAX_TURNS = 400;

/**
 * A helix from the parameters of its feature: { o, d (the axis), x (the direction of its start), r (the radius there), grow (more radius per millimetre of height), pitch, turns, height, left }.
 * h: { axis(ref) -> { o, d }, circle(ref) -> { o, d, r }, round(ref) -> { o (one end of the axis), d, r, half (degrees, cones), length }, plane, len, ang, num, fail(key) }
 *   kind  face    a round face (cylinder or cone): its radius, its length when `full`
 *         circle  a circle (an edge or a curve of a sketch)
 *         axis    an axis and a radius
 *   by    pitchturns | heightturns | heightpitch: which two of the three are given
 */
export function helixFrom(p, h) {
  const kind = p.kind || 'face';
  const at = kind === 'face' ? h.round(p.face) : kind === 'circle' ? h.circle(p.circle) : { ...h.axis(p.axis || 'z'), r: h.len(p.radius) };
  if (!(at.r > 0)) throw h.fail('Feature.RadiusPositive');
  const full = kind === 'face' && p.full !== false, by = p.by || 'pitchturns';
  let pitch, turns, height;
  if (by === 'pitchturns' && !full) { pitch = h.len(p.pitch); turns = h.num(p.turns); height = pitch * turns; }
  else {
    height = full ? at.length : h.len(p.height);
    if (by === 'heightturns') { turns = h.num(p.turns); pitch = height / turns; } else { pitch = h.len(p.pitch); turns = height / pitch; }
  }
  if (!(turns > 0) || !Number.isFinite(turns) || turns > MAX_TURNS) throw h.fail('Feature.HelixTurns', MAX_TURNS);
  if (!(height >= 0) || !Number.isFinite(height)) throw h.fail('Feature.PitchPositive');
  const lean = at.half ? at.half : kind === 'face' ? 0 : h.ang(p.taper || '0');
  if (Math.abs(lean) > 85) throw h.fail('Feature.HelixTaper');
  // turned round it starts at the other end (a face) or runs to the other side
  const d = p.flip ? v3.scale(at.d, -1) : at.d, o = p.flip && at.length ? v3.add(at.o, v3.scale(at.d, at.length)) : at.o;
  const grow = Math.tan(lean * Math.PI / 180) * (at.half && p.flip ? -1 : 1), r = p.flip && at.half && at.length ? at.r + at.length * Math.tan(lean * Math.PI / 180) : at.r;
  if (!(r + grow * height > 1e-6)) throw h.fail('Feature.HelixTaper');
  // where it starts: level with x of the axis, turned by the start angle
  const f = frameOn(o, d, at.x || null), a = h.ang(p.start || '0') * Math.PI / 180, x = v3.add(v3.scale(f.x, Math.cos(a)), v3.scale(f.y, Math.sin(a)));
  return { o, d: f.n, x, r, grow, pitch, turns, height, left: !!p.left };
}

/** The point of a helix after an angle (radians), with the first two derivatives by the angle. */
function helixAt(s, a) {
  const y = v3.scale(v3.cross(s.d, s.x), s.left ? -1 : 1), c = s.height / (s.turns * TURN), r = s.r + s.grow * c * a, g = s.grow * c, cos = Math.cos(a), sin = Math.sin(a);
  const mix = (u, v, w) => [0, 1, 2].map(i => s.x[i] * u + y[i] * v + s.d[i] * w);
  return { p: v3.add(s.o, mix(r * cos, r * sin, c * a)), d1: mix(g * cos - r * sin, g * sin + r * cos, c), d2: mix(-2 * g * sin - r * cos, 2 * g * cos - r * sin, 0) };
}

/** A helix as one spline: spans of degree 5 with the right point, direction and bend at every joint (each inner knot counts three times). */
export function helixPiece(s) {
  const n = Math.max(2, Math.ceil(s.turns * SPANS)), h = s.turns * TURN / n, poles = [];
  for (let i = 0; i <= n; i++) {
    const { p, d1, d2 } = helixAt(s, i * h), at = (u, w) => p.map((v, k) => v + d1[k] * u * h + d2[k] * w * h * h);
    // the poles before and after a joint: two spans share the one in the middle
    if (i > 0) poles.push(at(-0.4, 0.05));
    if (i > 0 && i < n) poles.push(at(0, -0.05));
    if (i === n) poles.push(at(-0.2, 0), p);
    if (i === 0) poles.push(p, at(0.2, 0));
    if (i < n) poles.push(at(0.4, 0.05));
  }
  return { t: 'spline', degree: 5, poles: poles.flat(), weights: null, knots: Array.from({ length: n + 1 }, (_, i) => i * h), mults: Array.from({ length: n + 1 }, (_, i) => (i % n ? 3 : 6)) };
}

export function helixPoints(s, perTurn = 48) {
  const n = Math.max(8, Math.ceil(s.turns * perTurn));
  return Array.from({ length: n + 1 }, (_, i) => helixAt(s, s.turns * TURN * i / n).p);
}
