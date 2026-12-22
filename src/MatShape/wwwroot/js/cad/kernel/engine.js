/* MatShape – the engine: the two kernels, the objects they made and the state after every feature. A state is kept under a key made of everything before it (the features with
   their values, not their names), so undo, a dialog that is typed in, a rollback and a tab that is opened again only compute what is new. Runs in the worker of the kernel
   (kernel/worker.js), on the page when there is no exact kernel, and in Node (tests). */

import { regenerate } from '../model.js';
import { Bodies } from './bodies.js';
import { digest } from './digest.js';

/** So many bodies that were expensive to make are kept beside the states. */
const MADE = 24;
/** The states of so many configurations of a Part Studio are kept. */
const VARIANTS = 8;
/** So many bytes of triangles are kept beside the ones that are shown: every change of a large part leaves some megabytes. Triangles that are gone are made again when somebody comes back to them. */
const TRIANGLES = 2 ** 28;

export class Engine {
  /** kernel: Manifold (loadKernel of model.js); occ: OpenCascade (OcctKernel of occt-wasm) or null. */
  constructor(kernel, occ = null) {
    this.kernel = kernel;
    this.exact = occ ? new Bodies(occ) : null;
    this.table = { keys: [], nums: new Map() };    // the names of the faces and their numbers: they only grow, a number means the same face name in every result
    this.objects = new Set();                      // what the mesh kernel made
    this.states = new Map();                       // key -> { state, status }, the least recently used first
    this.results = new Map();                      // the results that are in use
    this.made = new Map();                         // what a body was made of -> its bodies (once)
    this.blobs = new Map();                        // number -> bytes: big data of features (imported bodies), given once
    this.next = 1;
    this.limit = 240;
    this.room = TRIANGLES;
    this.begin = null;                             // called with the key of a feature before it is computed
    this.stuck = new Set();                        // the keys of features the kernel never came back from (client.js, watched): they are an error and not tried again
  }

  keep(obj) { this.objects.add(obj); return obj; }

  /** Runs the features of a Part Studio. The result is held until release(result.id). */
  regenerate(content, units = 'mm') {
    // going back and forth between configurations costs nothing while the states of all of them are kept
    this.limit = Math.max(this.limit, (content.features?.length || 0) * (3 + Math.min(VARIANTS, content.variants || 0)));
    const result = regenerate(this.kernel, content, units, this);
    result.id = this.next++;
    this.results.set(result.id, result);
    this.collect();
    return result;
  }

  release(id) { this.results.delete(id); }

  // ---- the kept states ---------------------------------------------------------------------------------------------------------------------------------------

  /** A key per feature: it stands for the feature and all before it. more(feature): what else it is made of (the source of a Derived feature). */
  chain(features, start, more = () => '') {
    let key = start;
    this.limit = Math.max(this.limit, features.length * 3);
    return features.map(f => (key = digest(key + (f.suppressed ? `|off:${f.id}` : `|${f.id}|${f.type}|${JSON.stringify(f.params)}${more(f)}`))));
  }

  state(key) {
    const s = this.states.get(key);
    if (s) { this.states.delete(key); this.states.set(key, s); }
    return s;
  }

  store(key, s) {
    this.states.delete(key);
    this.states.set(key, s);
  }

  /**
   * Bodies that take long and depend on little (a coil: its profile and its path). Every change before a feature gives it a new key in the chain; as long as from, the plain data the
   * bodies are made of, is the same, they are the ones of before, with their triangles.
   */
  once(from, make) {
    const key = digest(JSON.stringify(from)), bodies = this.made.get(key) || make();
    this.made.delete(key);
    this.made.set(key, bodies);
    return bodies;
  }

  /** Drops the triangles of the bodies that nobody has asked for the longest, when there are too many. */
  thin(bodies) {
    const shown = new Set([...this.results.values()].flatMap(r => r.parts.flatMap(p => p.bodies || []))), size = m => m.positions.byteLength + m.normals.byteLength + m.face.byteLength + m.edges.pos.byteLength;
    let room = this.room;
    // the states stand in the order of their use: the latest last
    for (const b of [...bodies].reverse()) {
      if (shown.has(b)) continue;
      for (const m of b.meshes.values()) room -= size(m);
      if (room < 0) { b.meshes.clear(); b.kin?.seen.clear(); }
    }
  }

  /** Frees what no kept state and no result needs any more. */
  collect() {
    for (const key of this.states.keys()) { if (this.states.size <= this.limit) break; this.states.delete(key); }
    for (const key of this.made.keys()) { if (this.made.size <= MADE) break; this.made.delete(key); }
    const bodies = new Set([...this.made.values()].flat()), solids = new Set();
    const see = p => { if (p.bodies) p.bodies.forEach(b => bodies.add(b)); else if (p.solid) solids.add(p.solid); };
    for (const { state } of this.states.values()) { state.parts.forEach(see); state.tools.forEach(t => t.bodies.forEach(b => bodies.add(b))); }
    for (const r of this.results.values()) r.parts.forEach(p => (p.bodies ? p.bodies.forEach(b => bodies.add(b)) : solids.add(p.manifold)));
    this.thin(bodies);
    for (const b of bodies) if (b.solid) solids.add(b.solid);
    for (const o of this.objects) if (!solids.has(o)) { this.objects.delete(o); try { o.delete(); } catch { /* freed already */ } }
    this.exact?.sweep(bodies, true);
  }
}

