/* MatShape – exchange with other CAD programs. Export: STEP AP214 of mesh parts, written here (no library; exact parts are written by kernel/bodies.js): every part
   a closed B-rep solid, its flat regions merged into real faces (with their holes), round regions as small flat faces; the colours of the parts. Import: STEP, IGES and BREP through OpenCascade
   (occt-import-js, WebAssembly in /lib/occt, in a worker started only when such a file comes), STL read here; the result is a mesh per body for the feature "import".
   Points in millimetres. */

// ---- export ---------------------------------------------------------------------------------------------------------------------

/** A text of STEP: apostrophe and backslash doubled, everything beyond ASCII as UTF-16 between \X2\ and \X0\ (signs beyond 16 bits as \X4\). */
export function stepText(s) {
  return "'" + String(s).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/['\\]/g, '$&$&')
    .replace(/[\u{10000}-\u{10ffff}]+/gu, run => '\\X4\\' + [...run].map(c => c.codePointAt(0).toString(16).toUpperCase().padStart(8, '0')).join('') + '\\X0\\')
    .replace(/[\x80-\uffff]+/g, run => '\\X2\\' + Array.from(run, c => c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')).join('') + '\\X0\\') + "'";
}

/**
 * STEP AP214 of parts: [{ manifold (or mesh: { vertProperties, triVerts, numProp, faceID }), name, color }]. Returns the text of the file.
 * open (an array of the caller) receives the names of the parts whose surface has gaps: other programs read them as sheets, not as solids.
 */
export function toStep(parts, title = 'MatShape', open = []) {
  const out = [];
  let n = 0;
  const add = text => { n++; out.push(`#${n}=${text};`); return n; };
  // a real of STEP: always with a decimal point (10. 1.5 1.23E-07)
  const num = v => {
    if (!Number.isFinite(v) || Math.abs(v) < 1e-12) return '0.';
    let [m, e] = v.toPrecision(12).split('e');
    if (m.includes('.')) m = m.replace(/0+$/, '');
    if (!m.includes('.')) m += '.';
    return e ? m + 'E' + e : m;
  };
  const point = p => add(`CARTESIAN_POINT('',(${num(p[0])},${num(p[1])},${num(p[2])}))`);
  const dir = d => add(`DIRECTION('',(${num(d[0])},${num(d[1])},${num(d[2])}))`);

  const app = add(`APPLICATION_CONTEXT('core data for automotive mechanical design processes')`);
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${app})`);
  const lengthUnit = add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`);
  const angleUnit = add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const solidUnit = add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
  const uncertainty = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),#${lengthUnit},'distance_accuracy_value','confusion accuracy')`);
  const context = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncertainty}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lengthUnit},#${angleUnit},#${solidUnit}))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`);
  const origin = add(`AXIS2_PLACEMENT_3D('',#${point([0, 0, 0])},#${dir([0, 0, 1])},#${dir([1, 0, 0])})`);
  const productContext = add(`PRODUCT_CONTEXT('',#${app},'mechanical')`);
  const definitionContext = add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${app},'design')`);

  const solids = [], styles = [];
  parts.forEach((part, k) => {
    const mesh = part.mesh?.vertProperties ? part.mesh : part.manifold.getMesh();
    const name = part.name || `Part ${k + 1}`, made = brep(mesh, add, point, dir, num, name);
    solids.push(...made.solids);
    if (made.gaps) open.push(name);
    const c = hexToRgb(part.color);
    if (c && made.solids.length) {
      const rgb = add(`COLOUR_RGB('',${num(c[0])},${num(c[1])},${num(c[2])})`);
      const fill = add(`FILL_AREA_STYLE('',(#${add(`FILL_AREA_STYLE_COLOUR('',#${rgb})`)}))`);
      const side = add(`SURFACE_SIDE_STYLE('',(#${add(`SURFACE_STYLE_FILL_AREA(#${fill})`)}))`);
      const usage = add(`SURFACE_STYLE_USAGE(.BOTH.,#${side})`);
      const look = add(`PRESENTATION_STYLE_ASSIGNMENT((#${usage}))`);
      for (const solid of made.solids) styles.push(add(`STYLED_ITEM('color',(#${look}),#${solid})`));
    }
  });
  const shape = add(`ADVANCED_BREP_SHAPE_REPRESENTATION(${stepText(title)},(#${origin}${solids.map(s => ',#' + s).join('')}),#${context})`);
  const product = add(`PRODUCT(${stepText(title)},${stepText(title)},'',(#${productContext}))`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${product}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',#${product})`);
  const definition = add(`PRODUCT_DEFINITION('design','',#${formation},#${definitionContext})`);
  const definitionShape = add(`PRODUCT_DEFINITION_SHAPE('','',#${definition})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(#${definitionShape},#${shape})`);
  if (styles.length) add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styles.map(s => '#' + s).join(',')}),#${context})`);
  const stamp = new Date().toISOString().slice(0, 19);
  return ['ISO-10303-21;', 'HEADER;', `FILE_DESCRIPTION(('MatShape model'),'2;1');`, `FILE_NAME(${stepText(title + '.step')},'${stamp}',(''),(''),'MatShape','MatShape','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`, 'ENDSEC;', 'DATA;', ...out, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}

/**
 * The triangles of a mesh with one number per place: a mesh of the kernel has several corners at one place (each side of a sharp edge its own) and needles without
 * area between them, a mesh of the view shares no corner at all. Corners closer than the precision of the mesh become one, triangles that fall together are dropped.
 * Returns { P: [x, y, z][], tris: [a, b, c][], ids: number[] | null (the face number of every triangle), tol }.
 */
function welded(mesh) {
  const np = mesh.numProp || 3, vp = mesh.vertProperties, tv = mesh.triVerts, n = vp.length / np;
  let size = 0;
  for (let i = 0; i < n; i++) size = Math.max(size, Math.abs(vp[i * np]), Math.abs(vp[i * np + 1]), Math.abs(vp[i * np + 2]));
  // the numbers of a mesh are 32 bit: far from the origin they are coarser than the grid
  const tol = Math.max(1e-5, size * 2.5e-7), cells = new Map(), P = [], at = new Int32Array(n);
  const cell = (x, y, z) => x + ',' + y + ',' + z;
  for (let i = 0; i < n; i++) {
    const p = [vp[i * np], vp[i * np + 1], vp[i * np + 2]], c = p.map(v => Math.floor(v / tol)), side = p.map((v, k) => (v / tol - c[k] < 0.5 ? -1 : 1));
    let found = -1;
    // the cell of the place and the ones on its nearer sides: two corners beside a border of the grid are one as well
    for (let k = 0; k < 8 && found < 0; k++) found = cells.get(cell(c[0] + (k & 1 ? side[0] : 0), c[1] + (k & 2 ? side[1] : 0), c[2] + (k & 4 ? side[2] : 0))) ?? -1;
    if (found < 0) { found = P.length; P.push(p); cells.set(cell(...c), found); }
    at[i] = found;
  }
  const tris = [], ids = mesh.faceID && mesh.faceID.length === tv.length / 3 ? [] : null;
  for (let t = 0; t < tv.length; t += 3) {
    const a = at[tv[t]], b = at[tv[t + 1]], c = at[tv[t + 2]];
    if (a === b || b === c || a === c) continue;
    tris.push([a, b, c]);
    ids?.push(mesh.faceID[t / 3]);
  }
  flipNeedles(P, tris, ids, tol);
  return { P, tris, ids, tol };
}

const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const crossed = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dotted = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A triangle whose middle corner lies on its longest side has no plane: the neighbour behind that side takes the corner in and the needle is gone, the surface stays closed. */
function flipNeedles(P, tris, ids, tol) {
  const edge = new Map(), key = (a, b) => a + ',' + b;
  const note = t => { const [a, b, c] = tris[t]; edge.set(key(a, b), t); edge.set(key(b, c), t); edge.set(key(c, a), t); };
  tris.forEach((_, t) => note(t));
  const long = t => { const v = tris[t], l = v.map((a, k) => Math.hypot(...minus(P[v[(k + 1) % 3]], P[a]))), k = l.indexOf(Math.max(...l)); return { k, l: l[k] }; };
  const needle = t => { const v = tris[t], { l } = long(t); return Math.hypot(...crossed(minus(P[v[1]], P[v[0]]), minus(P[v[2]], P[v[0]]))) < tol * l; };
  const queue = tris.map((_, t) => t).filter(needle);
  // every flip can make the neighbour a needle in turn; the bound only stops a mesh that is all needles
  for (let left = queue.length * 20; queue.length && left > 0; left--) {
    const t = queue.pop();
    if (!needle(t)) continue;
    const { k } = long(t), a = tris[t][k], c = tris[t][(k + 1) % 3], b = tris[t][(k + 2) % 3], u = edge.get(key(c, a));
    if (u === undefined || u === t) continue;
    const d = tris[u].find(v => v !== a && v !== c);
    if (d === undefined || d === b || edge.has(key(b, d)) || edge.has(key(d, b))) continue;
    edge.delete(key(a, c)); edge.delete(key(c, a));
    tris[t] = [c, b, d]; tris[u] = [b, a, d];
    if (ids) ids[t] = ids[u];
    note(t); note(u);
    if (needle(t)) queue.push(t);
    if (needle(u)) queue.push(u);
  }
}

/** The solids of one mesh: the triangles grouped into flat faces (same face number and plane), each face bounded by the loops of its outer edges, the faces that hang together in one shell. */
function brep(mesh, add, point, dir, num, name) {
  const { P, tris, ids, tol } = welded(mesh), T = tris.length;
  if (!T) return { solids: [], gaps: false };
  const normals = tris.map(([a, b, c]) => { const n = crossed(minus(P[b], P[a]), minus(P[c], P[a])), l = Math.hypot(...n); return l > tol * tol ? n.map(v => v / l) : null; });
  // the triangle on the other side of an edge; where four or more meet (two corners of a part that touch) the one of the same face goes first
  const half = new Map();
  tris.forEach((v, t) => { for (let k = 0; k < 3; k++) { const id = v[k] + ',' + v[(k + 1) % 3], list = half.get(id); if (list) list.push(t); else half.set(id, [t]); } });
  const across = (a, b, t) => { const list = half.get(b + ',' + a); return !list ? undefined : list.length > 1 && ids ? list.find(u => ids[u] === ids[t]) ?? list[0] : list[0]; };
  // groups: triangles of one face number that lie in one plane, joined across their edges; the largest triangle first, its plane is the most exact
  const group = new Int32Array(T).fill(-1), members = [];
  const area = tris.map(([a, b, c]) => Math.hypot(...crossed(minus(P[b], P[a]), minus(P[c], P[a]))));
  for (const s of tris.map((_, t) => t).sort((x, y) => area[y] - area[x])) {
    if (group[s] >= 0 || !normals[s]) continue;
    const g = members.length, stack = [s], n0 = normals[s], d0 = dotted(n0, P[tris[s][0]]);
    members.push([s]);
    group[s] = g;
    while (stack.length) {
      const t = stack.pop();
      for (let k = 0; k < 3; k++) {
        const u = across(tris[t][k], tris[t][(k + 1) % 3], t);
        if (u === undefined || group[u] >= 0 || !normals[u] || ids && ids[u] !== ids[s]) continue;
        if (dotted(normals[u], n0) < 0.99 || tris[u].some(i => Math.abs(dotted(n0, P[i]) - d0) > tol)) continue;
        group[u] = g;
        members[g].push(u);
        stack.push(u);
      }
    }
  }
  // the entities shared by the faces: points, vertices, edges
  const vertex = new Map(), edges = new Map();
  const vertexOf = i => { if (!vertex.has(i)) vertex.set(i, add(`VERTEX_POINT('',#${point(P[i])})`)); return vertex.get(i); };
  const edgeOf = (a, b) => {
    const [s, e] = a < b ? [a, b] : [b, a], key = s + ',' + e;
    if (!edges.has(key)) {
      const d = minus(P[e], P[s]), l = Math.hypot(...d) || 1;
      const line = add(`LINE('',#${point(P[s])},#${add(`VECTOR('',#${dir(d.map(v => v / l))},${num(l)})`)})`);
      edges.set(key, { id: add(`EDGE_CURVE('',#${vertexOf(s)},#${vertexOf(e)},#${line},.T.)`), s, uses: 0, faces: [] });
    }
    const edge = edges.get(key);
    edge.uses += edge.s === a ? 1 : -1;
    return { edge, id: add(`ORIENTED_EDGE('',*,*,#${edge.id},${edge.s === a ? '.T.' : '.F.'})`) };
  };
  const faces = [];
  for (const [g, own] of members.entries()) {
    // the outer edges of the group, then their loops (each vertex has one edge going on)
    const next = new Map();
    for (const t of own) for (let k = 0; k < 3; k++) {
      const a = tris[t][k], b = tris[t][(k + 1) % 3], other = across(a, b, t);
      if (other === undefined || group[other] !== g) { if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
    }
    const loops = [];
    for (const start of next.keys()) while (next.get(start).length) {
      const loop = [start];
      for (let v = next.get(start).pop(); v !== undefined && v !== start; v = next.get(v)?.pop()) loop.push(v);
      if (loop.length >= 3) loops.push(loop);
    }
    if (!loops.length) continue;
    const n0 = normals[own[0]], o = P[tris[own[0]][0]];
    // the outer loop: the largest area (seen along the normal)
    const span = loop => Math.abs(dotted(n0, loop.reduce((s, a, i) => { const c = crossed(minus(P[a], o), minus(P[loop[(i + 1) % loop.length]], o)); return [s[0] + c[0], s[1] + c[1], s[2] + c[2]]; }, [0, 0, 0])));
    const outer = loops.reduce((best, l) => (span(l) > span(best) ? l : best));
    const f = faces.length;
    const bounds = loops.map(loop => {
      const run = loop.map((a, i) => edgeOf(a, loop[(i + 1) % loop.length]));
      run.forEach(x => x.edge.faces.push(f));
      return add(`${loop === outer ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',#${add(`EDGE_LOOP('',(${run.map(x => '#' + x.id).join(',')}))`)},.T.)`);
    });
    const ref = Math.abs(n0[2]) < 0.9 ? [n0[1], -n0[0], 0] : [0, n0[2], -n0[1]], rl = Math.hypot(...ref) || 1;
    const plane = add(`PLANE('',#${add(`AXIS2_PLACEMENT_3D('',#${point(P[outer[0]])},#${dir(n0)},#${dir(ref.map(v => v / rl))})`)})`);
    // six times the volume between the face and the origin: its sum tells an outer shell from the wall of a hollow
    let volume = 0;
    const box = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (const t of own) { volume += dotted(P[tris[t][0]], crossed(P[tris[t][1]], P[tris[t][2]])); for (const i of tris[t]) for (let k = 0; k < 3; k++) { box[0][k] = Math.min(box[0][k], P[i][k]); box[1][k] = Math.max(box[1][k], P[i][k]); } }
    faces.push({ id: add(`ADVANCED_FACE('',(${bounds.map(b => '#' + b).join(',')}),#${plane},.T.)`), volume, box });
  }
  // the faces joined by edges are one shell: pieces that do not touch are solids of their own, hollows belong to the smallest piece around them
  const root = faces.map((_, i) => i), rootOf = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (const e of edges.values()) for (const f of e.faces) root[rootOf(f)] = rootOf(e.faces[0]);
  const shells = new Map();
  faces.forEach((f, i) => {
    const r = rootOf(i), s = shells.get(r);
    if (!s) { shells.set(r, { faces: [f.id], volume: f.volume, box: f.box.map(p => [...p]), hollows: [] }); return; }
    s.faces.push(f.id);
    s.volume += f.volume;
    for (let k = 0; k < 3; k++) { s.box[0][k] = Math.min(s.box[0][k], f.box[0][k]); s.box[1][k] = Math.max(s.box[1][k], f.box[1][k]); }
  });
  const all = [...shells.values()], outer = all.filter(s => s.volume > 0), around = (a, b) => [0, 1, 2].every(k => a.box[0][k] <= b.box[0][k] + tol && a.box[1][k] >= b.box[1][k] - tol);
  const solids = outer.length ? outer : all;
  if (outer.length) for (const s of all) if (s.volume <= 0) (outer.filter(o => around(o, s)).sort((a, b) => a.volume - b.volume)[0] || outer[0]).hollows.push(s);
  const shell = s => add(`CLOSED_SHELL('',(${s.faces.map(f => '#' + f).join(',')}))`);
  return {
    solids: solids.map(s => (s.hollows.length
      ? add(`BREP_WITH_VOIDS(${stepText(name)},#${shell(s)},(${s.hollows.map(h => '#' + add(`ORIENTED_CLOSED_SHELL('',*,#${shell(h)},.T.)`)).join(',')}))`)
      : add(`MANIFOLD_SOLID_BREP(${stepText(name)},#${shell(s)})`))),
    gaps: [...edges.values()].some(e => e.uses !== 0),
  };
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

// ---- import -----------------------------------------------------------------------------------------------------------------------

/**
 * Reads a file with OpenCascade in a Web Worker (the worker of occt-import-js in /lib/occt). Its code builds functions at run time (embind): /lib/occt
 * has a Content-Security-Policy of its own that allows this (Infrastructure.cs); the pages keep the strict one.
 */
function readInWorker(format, bytes, params) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/lib/occt/occt-import-js-worker.js');
    worker.onmessage = e => { worker.terminate(); resolve(e.data); };
    worker.onerror = e => { e.preventDefault?.(); worker.terminate(); reject(new Error('occt')); };
    worker.postMessage({ format, buffer: bytes, params });
  });
}

/**
 * The bodies of a CAD file: [{ name, color: '#rrggbb' | null, positions: Float32Array, indices: Uint32Array, faces: Int32Array (face of the source per triangle) }].
 * kind: 'step', 'iges', 'brep' (through OpenCascade: the module given (Node), else a worker) or 'stl'.
 */
export async function readCad(bytes, kind, occt = null) {
  if (kind === 'stl') return [readStl(bytes)];
  const params = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0015, angularDeflection: 0.2 };
  // in Node (tests) the module is given; in the browser a worker reads the file
  const result = occt ? (kind === 'iges' ? occt.ReadIgesFile(bytes, params) : kind === 'brep' ? occt.ReadBrepFile(bytes, params) : occt.ReadStepFile(bytes, params)) : await readInWorker(kind, bytes, params);
  if (!result?.success) throw new Error('read');
  return result.meshes.map((mesh, k) => {
    const indices = Uint32Array.from(mesh.index.array), faces = new Int32Array(indices.length / 3).fill(-1);
    (mesh.brep_faces || []).forEach((f, i) => { for (let t = f.first; t <= f.last; t++) faces[t] = i; });
    // OpenCascade gives linear colours; the screen wants sRGB
    const c = mesh.color, srgb = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
    return { name: mesh.name || `Body ${k + 1}`, color: c ? '#' + c.map(v => Math.round(Math.min(1, Math.max(0, srgb(v))) * 255).toString(16).padStart(2, '0')).join('') : null, positions: Float32Array.from(mesh.attributes.position.array), indices, faces };
  });
}

/** An STL file (binary or text) as one mesh (the corners welded later by the kernel). */
export function readStl(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.byteLength >= 84 ? view.getUint32(80, true) : 0;
  let positions;
  if (count && 84 + count * 50 === bytes.byteLength) {
    positions = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) for (let k = 0; k < 9; k++) positions[t * 9 + k] = view.getFloat32(84 + t * 50 + 12 + k * 4, true);
  } else {
    const text = new TextDecoder().decode(bytes), list = [];
    for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) list.push(Number(m[1]), Number(m[2]), Number(m[3]));
    positions = Float32Array.from(list);
  }
  const indices = Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
  return { name: 'STL', color: null, positions, indices, faces: new Int32Array(indices.length / 3).fill(0) };
}

// ---- storing meshes in the content of a Part Studio (base64 of the arrays) --------------------------------------------------------

export function packArray(arr) {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unpackArray(text, Type) {
  const s = atob(text || ''), bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Type(bytes.buffer);
}
