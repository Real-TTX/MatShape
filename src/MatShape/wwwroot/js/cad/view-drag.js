/* MatShape – the arithmetic of dragging a handle in space: from the ray under the pointer to a distance along an axis, an angle about one, a place in a plane, and from there to a
   round value. Without DOM and WebGL (tested in Node). A ray is { o, d } with d of length 1. */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const along = (o, a, t) => [o[0] + a[0] * t, o[1] + a[1] * t, o[2] + a[2] * t];

/** How far along an axis (o + t·a) the ray comes nearest to it; null when one looks along the axis. */
export function onAxis(ray, o, a) {
  const b = dot(a, ray.d), w = sub(o, ray.o), rest = 1 - b * b;
  return rest < 1e-4 ? null : (b * dot(w, ray.d) - dot(w, a)) / rest;
}

/** Where the ray meets the plane through o with the normal n; null when it runs along it or away from it. */
export function onPlane(ray, o, n) {
  const k = dot(ray.d, n);
  if (Math.abs(k) < 1e-6) return null;
  return along(ray.o, ray.d, dot(sub(o, ray.o), n) / k);
}

/**
 * The angle (radians) under the pointer about an axis n through o, counted from x (y = n × x). was = the angle before: the result is the nearest one to it, so that more than a full
 * turn can be dragged. radius: seen from the side the circle is a line; there the way along it counts.
 */
export function aboutAxis(ray, o, n, x, y, was = 0, radius = 1) {
  if (Math.abs(dot(ray.d, n)) < 0.1) {
    const c = Math.cos(was), s = Math.sin(was), rim = [0, 1, 2].map(i => o[i] + radius * (x[i] * c + y[i] * s)), t = onAxis(ray, rim, [0, 1, 2].map(i => y[i] * c - x[i] * s));
    return t === null ? was : was + Math.max(-0.5, Math.min(0.5, t / radius));
  }
  const p = onPlane(ray, o, n);
  if (!p) return was;
  const v = sub(p, o), a = Math.atan2(dot(v, y), dot(v, x));
  return a + Math.round((was - a) / (2 * Math.PI)) * 2 * Math.PI;
}

/** The step of a drag: the smallest of 1, 2, 5, 10 … that is at least `least` (a few pixels of the screen, in the units the value is shown in). */
export function roundStep(least) {
  if (!(least > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(least) + 1e-9));
  for (const k of [1, 2, 5, 10]) if (k * p >= least * (1 - 1e-9)) return tidy(k * p);
  return 10 * p;
}

/** A value on the grid of a step (0: as it is), kept between limits. */
export function snapped(value, step, min = -Infinity, max = Infinity) {
  const v = step > 0 ? Math.round(value / step) * step : value;
  return tidy(Math.min(max, Math.max(min, v)));
}

const tidy = v => Number(v.toPrecision(12)) || 0;

/** The distance of a point of the screen to a line of points ([x, y] …). */
export function toLine(p, line) {
  let best = Infinity;
  for (let i = 0; i < line.length; i++) {
    const a = line[i], b = line[Math.min(i + 1, line.length - 1)], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, s = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(a[0] + dx * s - p[0], a[1] + dy * s - p[1]));
  }
  return best;
}
