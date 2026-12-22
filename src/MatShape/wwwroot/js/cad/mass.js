/* MatShape – what parts weigh: materials with their density, and mass, centre of gravity and moments of inertia out of the numbers the kernel has of a part. No DOM (tests/geometry).
   Lengths come in millimetres; density in g/cm³, mass in grams, moments of inertia in g·mm² about the centre of gravity. */

/** The materials offered: key (its name: Js.Material.<key>), density in g/cm³, and how a part of it looks that has no look of its own (color, metalness, roughness, opacity). */
export const MATERIALS = [
  { key: 'steel', density: 7.85, group: 'metal', metalness: 0.75, roughness: 0.42, color: '#a9afb6' },
  { key: 'stainless', density: 7.9, group: 'metal', metalness: 0.85, roughness: 0.3, color: '#c3c8cc' },
  { key: 'aluminium', density: 2.7, group: 'metal', metalness: 0.7, roughness: 0.45, color: '#cdd1d5' },
  { key: 'castiron', density: 7.2, group: 'metal', metalness: 0.55, roughness: 0.7, color: '#6d7074' },
  { key: 'brass', density: 8.5, group: 'metal', metalness: 0.85, roughness: 0.32, color: '#cfae5a' },
  { key: 'copper', density: 8.96, group: 'metal', metalness: 0.85, roughness: 0.34, color: '#c47c52' },
  { key: 'titanium', density: 4.51, group: 'metal', metalness: 0.7, roughness: 0.45, color: '#9b9a97' },
  { key: 'pla', density: 1.24, group: 'plastic', metalness: 0, roughness: 0.6, color: null },
  { key: 'petg', density: 1.27, group: 'plastic', metalness: 0, roughness: 0.4, color: null },
  { key: 'abs', density: 1.04, group: 'plastic', metalness: 0, roughness: 0.55, color: null },
  { key: 'asa', density: 1.07, group: 'plastic', metalness: 0, roughness: 0.6, color: null },
  { key: 'tpu', density: 1.21, group: 'plastic', metalness: 0, roughness: 0.75, color: null },
  { key: 'nylon', density: 1.14, group: 'plastic', metalness: 0, roughness: 0.6, color: null },
  { key: 'pom', density: 1.41, group: 'plastic', metalness: 0, roughness: 0.45, color: null },
  { key: 'acrylic', density: 1.18, group: 'plastic', metalness: 0, roughness: 0.1, opacity: 0.45, color: null },
  { key: 'rubber', density: 1.2, group: 'plastic', metalness: 0, roughness: 0.9, color: '#3a3d40' },
  { key: 'oak', density: 0.71, group: 'wood', metalness: 0, roughness: 0.8, color: '#b98f5e' },
  { key: 'beech', density: 0.72, group: 'wood', metalness: 0, roughness: 0.8, color: '#d3a97c' },
  { key: 'spruce', density: 0.45, group: 'wood', metalness: 0, roughness: 0.85, color: '#dfc08e' },
  { key: 'plywood', density: 0.65, group: 'wood', metalness: 0, roughness: 0.8, color: '#d8b787' },
  { key: 'mdf', density: 0.75, group: 'wood', metalness: 0, roughness: 0.9, color: '#b79a76' },
  { key: 'glass', density: 2.5, group: 'other', metalness: 0, roughness: 0.05, opacity: 0.35, color: '#cfe3e6' },
  { key: 'concrete', density: 2.4, group: 'other', metalness: 0, roughness: 0.95, color: '#a3a39e' },
];

/** A material as the content names it: the key of one of the list, or one of one's own { name, density }; null: none, or one this version does not know. */
export const materialOf = m => (m && typeof m === 'object' ? (typeof m.name === 'string' && m.name ? m : null) : MATERIALS.find(x => x.key === m) || null);

/** The density of a part in g/cm³ from what the content says about it ({ material, density }): its own number, else that of its material; null: nobody said. */
export const densityOf = look => [look?.density, materialOf(look?.material)?.density].find(d => Number.isFinite(d) && d > 0) ?? null;

/** Moved by d the moments of inertia about the centre become those about another point (Steiner); mass times squares, a 3 x 3 list. */
const shifted = (I, m, d) => { const s = d[0] ** 2 + d[1] ** 2 + d[2] ** 2; return I.map((v, i) => { const r = Math.floor(i / 3), c = i % 3; return v + m * ((r === c ? s : 0) - d[r] * d[c]); }); };

/**
 * The mass of parts together: items [{ volume (mm³), centre, inertia (mm⁵, 3 x 3 list about the centre, for a density of 1), density (g/cm³ or null) }].
 * { mass (g), volume, centre, inertia (g·mm², about the common centre), unknown: how many have no density (they count for the volume only) }; centre and inertia are those of the
 * volume when no part has a density.
 */
export function massOf(items) {
  const unknown = items.filter(x => !x.density).length, all = unknown === items.length;
  const weigh = x => (all ? 1 : (x.density || 0)) / 1000;      // g/cm³ -> g/mm³
  let mass = 0, volume = 0;
  const centre = [0, 0, 0];
  for (const x of items) { const m = x.volume * weigh(x); mass += m; volume += x.volume; x.centre.forEach((v, i) => { centre[i] += v * m; }); }
  if (mass > 0) centre.forEach((v, i) => { centre[i] = v / mass; });
  let inertia = Array(9).fill(0);
  for (const x of items) { const w = weigh(x); shifted(x.inertia.map(v => v * w), x.volume * w, x.centre.map((v, i) => v - centre[i])).forEach((v, i) => { inertia[i] += v; }); }
  return { mass: all ? null : mass, volume, centre, inertia: all ? inertia.map(v => v * 1000) : inertia, unknown };
}

/** The numbers of a part that stands somewhere else (an instance of an assembly; matrix: column-major, a movement). */
export function placed(x, M) {
  const R = [[M[0], M[4], M[8]], [M[1], M[5], M[9]], [M[2], M[6], M[10]]], c = x.centre;
  const at = (i, j) => { let s = 0; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) s += R[i][a] * x.inertia[a * 3 + b] * R[j][b]; return s; };
  return { ...x, centre: [0, 1, 2].map(i => R[i][0] * c[0] + R[i][1] * c[1] + R[i][2] * c[2] + M[12 + i]), inertia: Array.from({ length: 9 }, (_, k) => at(Math.floor(k / 3), k % 3)) };
}

/** Volume, centre and moments of a closed mesh (positions: nine numbers per triangle), out of the tetrahedra between its triangles and a point inside. */
export function numbersOfMesh(positions) {
  const n = positions.length, o = [positions[0] || 0, positions[1] || 0, positions[2] || 0], first = [0, 0, 0], S = [0, 0, 0, 0, 0, 0];     // S: xx yy zz xy xz yz
  let volume = 0;
  for (let i = 0; i < n; i += 9) {
    const a = [positions[i] - o[0], positions[i + 1] - o[1], positions[i + 2] - o[2]], b = [positions[i + 3] - o[0], positions[i + 4] - o[1], positions[i + 5] - o[2]], c = [positions[i + 6] - o[0], positions[i + 7] - o[1], positions[i + 8] - o[2]];
    const v = (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    volume += v;
    for (let k = 0; k < 3; k++) first[k] += v * (a[k] + b[k] + c[k]) / 4;
    const second = (p, q) => v * ((a[p] + b[p] + c[p]) * (a[q] + b[q] + c[q]) + a[p] * a[q] + b[p] * b[q] + c[p] * c[q]) / 20;
    S[0] += second(0, 0); S[1] += second(1, 1); S[2] += second(2, 2); S[3] += second(0, 1); S[4] += second(0, 2); S[5] += second(1, 2);
  }
  if (!(Math.abs(volume) > 0)) return { volume: 0, centre: [...o], inertia: Array(9).fill(0) };
  const d = first.map(x => x / volume), [x, y, z] = d, xx = S[0] - volume * x * x, yy = S[1] - volume * y * y, zz = S[2] - volume * z * z, xy = S[3] - volume * x * y, xz = S[4] - volume * x * z, yz = S[5] - volume * y * z;
  return { volume, centre: d.map((v, k) => v + o[k]), inertia: [yy + zz, -xy, -xz, -xy, xx + zz, -yz, -xz, -yz, xx + yy] };
}

/** The moments about the main axes, smallest first, with the axes: [{ value, axis }] (Jacobi). */
export function mainAxes(inertia) {
  const A = [inertia.slice(0, 3), inertia.slice(3, 6), inertia.slice(6, 9)], V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], size = Math.max(...inertia.map(Math.abs)) || 1;
  for (let sweep = 0; sweep < 40; sweep++) {
    let p = 0, q = 1;
    for (const [i, j] of [[0, 2], [1, 2]]) if (Math.abs(A[i][j]) > Math.abs(A[p][q])) { p = i; q = j; }
    if (Math.abs(A[p][q]) < size * 1e-14) break;
    const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.hypot(th, 1)), c = 1 / Math.hypot(t, 1), s = t * c;
    for (let k = 0; k < 3; k++) { const a = A[k][p], b = A[k][q]; A[k][p] = c * a - s * b; A[k][q] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = A[p][k], b = A[q][k]; A[p][k] = c * a - s * b; A[q][k] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = c * a - s * b; V[k][q] = s * a + c * b; }
  }
  return [0, 1, 2].map(i => ({ value: A[i][i], axis: V.map(r => r[i]) })).sort((a, b) => a.value - b.value);
}
