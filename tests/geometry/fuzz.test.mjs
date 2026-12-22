/* Models of random sizes against formulas: made once, then changed again and again in the same engine, as somebody does who edits early features. Every size comes from a seed, so a failure
   says which one it was. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { circle, Engine, feature, line, manifold, model, occ, onTop, plate, point, rect, run, sketch, std } from './setup.mjs';

const PI = Math.PI, { tan } = Math;
/** Random numbers that are the same every time. */
function numbers(seed) {
  let a = seed >>> 0;
  const r = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { size: (from, to) => Math.round((from + r() * (to - from)) * 10) / 10, whole: (from, to) => from + Math.floor(r() * (to - from + 1)), pick: list => list[Math.floor(r() * list.length)] };
}

/** Each kind: random numbers -> { features, volumes: { part: by formula } }. */
const KINDS = {
  /** A plate with a post, a hole, a rounded corner and a beveled post: all of it hangs on faces and edges of what was made before. */
  bracket(R) {
    const W = R.size(60, 120), D = R.size(50, 90), H = R.size(6, 30), r = R.size(4, 9), h = R.size(3, 25), d = R.size(2, 7), f = R.size(1, 8), c = R.size(0.5, 2);
    const features = [sketch('s', 'top', [rect('r', [-W / 2, -D / 2], [W / 2, D / 2])]), feature('e', 'extrude', { sketch: 's', depth: String(H) }), sketch('p', onTop(H), [circle('c', [-12, 5], r)]), feature('b', 'extrude', { sketch: 'p', depth: String(h), op: 'add' }),
      sketch('q', onTop(H), [point('p', [12, -5])]), feature('g', 'hole', { sketch: 'q', diameter: String(d), end: 'through' }), feature('f', 'fillet', { edges: [{ part: 'e', faces: ['e:r.0', 'e:r.1'], at: null }], radius: String(f) }),
      feature('a', 'chamfer', { edges: [{ part: 'e', faces: ['b:end', 'b:c'], at: null }], distance: String(c) })];
    const post = PI * r * r * (h - c) + PI * c / 3 * (r * r + r * (r - c) + (r - c) ** 2);
    return { features, volumes: { e: W * D * H + post - PI * d * d / 4 * H - f * f * (1 - PI / 4) * H } };
  },
  /** A tray: hollow, open above, with a pocket seen from outside in its bottom. */
  tray(R) {
    const W = R.size(60, 120), D = R.size(50, 90), H = R.size(20, 40), t = R.size(1, 4), r = R.size(3, 10), p = R.size(1, 8);
    const features = [sketch('s', 'top', [rect('r', [-W / 2, -D / 2], [W / 2, D / 2])]), feature('e', 'extrude', { sketch: 's', depth: String(H) }), sketch('p', 'top', [circle('c', [4, 3], r)]), feature('b', 'extrude', { sketch: 'p', depth: String(p), op: 'remove' }),
      feature('h', 'shell', { faces: [{ part: 'e', face: 'e:end', at: [0, 0, H] }], thickness: String(t) })];
    return { features, volumes: { e: W * D * H - PI * r * r * p - ((W - 2 * t) * (D - 2 * t) * (H - t) - PI * (r + t) ** 2 * p) } };
  },
  /** A round wire along a coil around an axis. */
  coil(R) {
    const r = R.size(8, 30), pitch = R.size(4, 15), n = R.size(0.3, 1.5), w = R.size(0.5, Math.min(r, pitch) * 0.4);
    return { features: [feature('h', 'helix', { kind: 'axis', axis: 'z', radius: String(r), pitch: String(pitch), turns: String(n) }), sketch('s', 'front', [circle('c', [r, 0], w)]), feature('e', 'sweep', { sketch: 's', curves: [{ kind: 'curve', id: 'h' }] })], volumes: { e: PI * w * w * n * 2 * PI * r }, off: 1e-3 };
  },
  /** A rectangle that turns on its way up. */
  twist(R) {
    const a = R.size(3, 20), b = R.size(3, 20), h = R.size(10, 60);
    return { features: [sketch('s', 'top', [rect('r', [-a / 2, -b / 2], [a / 2, b / 2])]), sketch('p', 'front', [line('l', [0, 0], [0, h])]), feature('e', 'sweep', { sketch: 's', path: 'p', twist: String(R.pick([-360, -45, 30, 90, 180, 400])) })], volumes: { e: a * b * h }, off: 2e-3 };
  },
  /** A loft between two rectangles, one beside the other. */
  loft(R) {
    const [a, b, c, d] = [0, 0, 0, 0].map(() => R.size(3, 30)), h = R.size(5, 60), x = R.size(-10, 10);
    return { features: [sketch('s', 'top', [rect('c', [-a / 2, -b / 2], [a / 2, b / 2])]), feature('q', 'plane', { base: std('top'), offset: String(h) }), sketch('t', { kind: 'plane', id: 'q' }, [rect('c', [x - c / 2, -d / 2], [x + c / 2, d / 2])]), feature('e', 'loft', { sketches: ['s', 't'] })],
      volumes: { e: h / 6 * (a * b + (a + c) * (b + d) + c * d) } };
  },
  /** A layer around a rod, and copies of it along a circle with one left out. */
  layer(R) {
    const r = R.size(3, 10), h = R.size(5, 40), t = R.size(0.3, 2.5), n = R.whole(3, 8), out = R.pick([true, false]), V = PI * h * ((out ? r + t : r) ** 2 - (out ? r : r - t) ** 2);
    const features = [sketch('s', 'top', [circle('c', [90, 0], r)]), feature('e', 'extrude', { sketch: 's', depth: String(h) }), feature('t', 'thicken', { faces: [{ part: 'e', face: 'e:c', at: [90 + r, 0, h / 2] }], thickness: String(t), flip: !out }),
      sketch('w', 'top', [circle('w', [0, 0], 90)]), feature('p', 'curvepattern', { parts: ['t'], curves: [{ sketch: 'w', entity: 'w' }], count: String(n), skip: ['1'] })];
    return { features, volumes: { e: PI * r * r * h, t: V }, parts: n, copy: V };
  },
  /** A drafted block that is cut in two at a plane; both pieces stay. */
  halves(R) {
    const W = R.size(20, 60), D = R.size(20, 60), H = R.size(10, 40), g = R.size(1, 10), x = R.size(0.1, 0.3) * W, k = tan(g * PI / 180);
    const features = [sketch('s', 'top', [rect('r', [-W / 2, -D / 2], [W / 2, D / 2])]), feature('e', 'extrude', { sketch: 's', depth: String(H) }), feature('d', 'draft', { faces: [0, 2].map(i => ({ part: 'e', face: `e:r.${i}` })), angle: String(g) }),
      feature('q', 'plane', { base: std('right'), offset: String(x) }), feature('c', 'split', { parts: ['e'], plane: { kind: 'plane', id: 'q' } })];
    const cut = D * H - k * H * H;
    return { features, sum: W * cut, halves: [(W / 2 - x) * cut, (W / 2 + x) * cut] };
  },
};

const NAMED = (part, B) => part.bodies.every(b => b.names.length === B.k.subShapeCount(b.shape, 'face') && b.names.every(n => n.length && n.every(x => !x.startsWith('?'))));

for (const [kind, make] of Object.entries(KINDS)) {
  test(`random sizes: ${kind}`, () => {
    const engine = new Engine(manifold, occ);
    for (let seed = 1; seed <= (kind === 'coil' ? 4 : 8); seed++) {
      const { features, volumes, off = 1e-5, sum, halves, parts, copy } = make(numbers(seed * 7919)), r = engine.regenerate({ format: 2, features, parts: {} }), at = `${kind} ${seed}`;
      const near = (a, b, what) => assert.ok(Math.abs(a - b) <= off * b, `${at}: ${what} is ${a}, not ${b}`), of = Object.fromEntries(r.parts.map(p => [p.id, model.properties(p, engine.exact).volume]));
      assert.deepEqual(Object.entries(r.status).filter(([, s]) => s.state !== 'ok'), [], at);
      for (const [id, v] of Object.entries(volumes || {})) near(of[id], v, id);
      if (parts) { assert.equal(r.parts.length, parts, at); Object.entries(of).filter(([id]) => id.startsWith('p.')).forEach(([id, v]) => near(v, copy, id)); }
      if (halves) assert.ok(halves.every(v => Object.values(of).some(x => Math.abs(x - v) < off * v)) && Math.abs(Object.values(of).reduce((a, b) => a + b, 0) - sum) < off * sum, `${at}: ${JSON.stringify(of)} are not ${halves}`);
      for (const p of r.parts) {
        assert.ok(p.bodies.every(b => occ.isValid(b.shape)) && NAMED(p, engine.exact), `${at}: ${p.id}`);
        // the triangles say the same, and so does an engine that never saw another size
        const m = p.mesh.positions;
        let v = 0;
        for (let i = 0; i < m.length; i += 9) v += (m[i] * (m[i + 4] * m[i + 8] - m[i + 5] * m[i + 7]) - m[i + 1] * (m[i + 3] * m[i + 8] - m[i + 5] * m[i + 6]) + m[i + 2] * (m[i + 3] * m[i + 7] - m[i + 4] * m[i + 6])) / 6;
        assert.ok(Math.abs(v / of[p.id] - 1) < 0.08, `${at}: triangles of ${p.id} ${v}, body ${of[p.id]}`);
      }
      const fresh = run(structuredClone(features));
      for (const [id, v] of Object.entries(fresh.volumes)) near(of[id], v, `${id} beside a new engine`);
      assert.deepEqual(r.parts.map(p => p.id), fresh.ids, at);
      engine.release(r.id);
    }
  });
}
