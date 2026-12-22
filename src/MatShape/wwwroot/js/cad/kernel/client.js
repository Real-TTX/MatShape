/* MatShape – the kernel as the page sees it: every question is a promise. The work is done in a Web Worker (worker.js), so typing, turning the view and sketching stay fluent
   while a heavy feature is computed; where a worker cannot start, the same code answers on the page with the mesh kernel alone.
   A Part Studio is made with regenerate(content, units, lane): of several questions in one lane only the newest waits (a value that is typed, a point that is dragged), the ones
   it overtook answer null. A result is plain data and is given back with release(result).
   OpenCascade cannot be interrupted, and with a few inputs it never comes back. So the worker says which feature it starts with, and when nothing is heard for two minutes a new
   worker takes over and this feature is an error: else such a model could never be opened again. Somebody who went on meanwhile (undid it, typed another value) waits ten seconds. */

import { configured } from '../configure.js';
import { gather } from '../feature-derived.js';

const STOPPED = new Error('the kernel was stopped');
/** Questions the view asks by the way: a new worker answers them as it does for every result that was given back meanwhile (nothing there). */
const BY_THE_WAY = new Set(['section', 'outline', 'curves', 'overlaps', 'resolve', 'distance', 'mass']);

export class KernelClient {
  constructor() {
    this.waiting = new Map();             // number of a question -> { resolve, reject, op, args }
    this.next = 1;
    this.lanes = new Map();               // lane -> { busy, queued }
    this.faceKeys = [];                   // the names of the face numbers, the same list for every result
    this.meshes = new Map();              // number -> { mesh, uses }
    this.blobs = new Map();               // the text of big data -> its number
    this.exact = false;
    this.patience = 120000;               // ms for one feature; a twelfth of it when a newer question of the lane waits
    this.began = null;                    // the feature the worker is in: { key, at }
    this.stuck = [];                      // the keys of those it did not come back from
    this.last = { result: 0, mesh: 0 };   // the highest numbers it gave
    /** The content of another tab of the model by its id, for Derived features: the editor sets it. */
    this.sources = null;
  }

  static async start() {
    const client = new KernelClient();
    try {
      await client.startWorker();
    } catch (e) {
      console.warn('MatShape: the kernel works on the page', e?.message || e);
      client.worker?.terminate();
      client.worker = null;
      client.waiting.clear();
      const [{ loadKernel }, { KernelServer }] = await Promise.all([import('../model.js'), import('./server.js')]);
      client.server = new KernelServer(await loadKernel());
    }
    return client;
  }

  async startWorker() {
    this.worker = new Worker('/js/cad/kernel/worker.js', { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      this.began = data.step ? { key: data.step, at: performance.now() } : null;
      if (data.step) return;
      const w = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error === undefined) w?.resolve(data.value); else w?.reject(new Error(data.error));
    };
    const failed = new Promise((_, reject) => { this.worker.onerror = e => { e.preventDefault?.(); const error = new Error(e.message || 'worker'); reject(error); this.waiting.forEach(w => w.reject(error)); this.waiting.clear(); }; });
    failed.catch(() => {});
    this.exact = (await Promise.race([this.ask('init', { names: this.faceKeys, ...this.last, stuck: this.stuck }), failed])).exact;
  }

  /** Goes on with a new worker when the one there is hangs in a feature. overtaken: nobody wants the answer any more. */
  watch(overtaken) {
    if (!this.began || performance.now() - this.began.at < this.patience / (overtaken ? 12 : 1)) return;
    console.warn('MatShape: the kernel hangs and is started again');
    if (!overtaken) this.stuck.push(this.began.key);
    this.began = null;
    this.worker.terminate();
    const waiting = [...this.waiting.values()], again = waiting.filter(w => BY_THE_WAY.has(w.op));
    this.waiting.clear();
    this.blobs.clear();
    this.startWorker().catch(e => console.warn('MatShape: no kernel', e?.message || e));
    again.forEach(w => this.ask(w.op, w.args).then(w.resolve, w.reject));
    waiting.filter(w => !again.includes(w)).forEach(w => w.reject(STOPPED));
  }

  ask(op, args = {}, transfer = []) {
    if (this.server) return Promise.resolve().then(() => this.server.ask(op, args).value);
    return new Promise((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { resolve, reject, op, args });
      this.worker.postMessage({ id, op, args }, transfer);
    });
  }

  // ---- making a Part Studio -----------------------------------------------------------------------------------------------------------------------------------

  /** The parts, sketches, planes, variables and the state of every feature; null when a newer question of the lane overtook this one. */
  regenerate(content, units = 'mm', lane = null) {
    if (!lane) return this.make(content, units);
    const l = this.lanes.get(lane) || { busy: false, queued: null };
    this.lanes.set(lane, l);
    return new Promise((resolve, reject) => {
      l.queued?.resolve(null);
      l.queued = { content, units, resolve, reject };
      if (!l.busy) this.drain(l);
    });
  }

  async drain(l) {
    l.busy = true;
    while (l.queued) {
      const q = l.queued;
      l.queued = null;
      try { q.resolve(await this.make(q.content, q.units, () => !!l.queued)); } catch (e) { q.reject(e); }
    }
    l.busy = false;
  }

  async make(content, units, overtaken = () => false) {
    const r = await this.computed(content, units, overtaken);
    if (!r) return null;
    this.last = r.parts.reduce((last, p) => ({ ...last, mesh: Math.max(last.mesh, p.meshId) }), { ...this.last, result: Math.max(this.last.result, r.id) });
    for (let i = 0; i < r.names.length; i++) this.faceKeys[r.from + i] = r.names[i];
    for (const p of r.parts) {
      let m = this.meshes.get(p.meshId);
      if (!m) this.meshes.set(p.meshId, m = { mesh: p.mesh, uses: 0 });
      m.uses++;
      p.mesh = m.mesh;
      p.result = r.id;
    }
    return { id: r.id, parts: r.parts, sketches: r.sketches, planes: r.planes, axes: r.axes, points: r.points, curves: r.curves, threads: r.threads, places: r.places, variables: r.variables, status: r.status, rollback: r.rollback, ms: r.ms, faceKeys: this.faceKeys, exact: this.exact };
  }

  async computed(content, units, overtaken) {
    const watch = this.worker && setInterval(() => this.watch(overtaken()), Math.min(1000, this.patience / 12));
    try {
      // every turn leaves out one more feature
      for (;;) {
        try { return await this.ask('regenerate', { content: await this.packed(content), units }); } catch (e) { if (e !== STOPPED) throw e; if (overtaken()) return null; }
      }
    } finally { clearInterval(watch); }
  }

  /** Gives a result back; its meshes go when no other result uses them. */
  async release(result) {
    if (!result || result.released) return;
    result.released = true;
    try { await this.ask('release', { id: result.id }); } catch { return; }
    for (const p of result.parts) {
      const m = this.meshes.get(p.meshId);
      if (m && --m.uses <= 0) this.meshes.delete(p.meshId);
    }
  }

  /** The content without its big texts: the data of imported bodies goes over once, as bytes. */
  async packed(written) {
    const content = configured(written), slim = await this.slim(content), sources = await gather(content, id => this.sources?.(id) ?? null, c => this.slim(c));
    return { ...slim, ...(sources ? { sources } : {}), variants: written.configurations?.length || 0 };
  }

  async slim(content) {
    const slim = { features: content.features, rollback: content.rollback, parts: content.parts, format: content.format };
    if (!slim.features?.some(f => f.type === 'import' || f.params?.image)) return slim;
    slim.features = await Promise.all(slim.features.map(async f => {
      if (f.params?.image) return { ...f, params: { ...f.params, image: undefined } };       // the picture behind a sketch is of no use to the kernel
      if (f.type !== 'import' || !Array.isArray(f.params?.bodies)) return f;
      const bodies = await Promise.all(f.params.bodies.map(async b => {
        const out = { ...b };
        for (const key of ['p', 'i', 'f', 'x']) if (typeof b[key] === 'string' && b[key]) out[key] = { blob: await this.blob(b[key], key === 'x') };
        return out;
      }));
      return { ...f, params: { ...f.params, bodies } };
    }));
    return slim;
  }

  blob(text, zipped) {
    if (!this.blobs.has(text)) {
      this.blobs.set(text, (async () => {
        const id = this.next++, s = atob(text);
        let bytes = Uint8Array.from({ length: s.length }, (_, i) => s.charCodeAt(i));
        if (zipped) bytes = await inflate(bytes);
        await this.ask('blob', { id, bytes }, this.server ? [] : [bytes.buffer]);
        return id;
      })());
    }
    return this.blobs.get(text);
  }

  // ---- questions about a result --------------------------------------------------------------------------------------------------------------------------------
  // parts: a list of parts of one result

  about(parts, extra) { return { result: parts[0]?.result, parts: parts.map(p => p.id), ...extra }; }

  section(parts, frame) { return parts.length ? this.ask('section', this.about(parts, { frame })) : Promise.resolve([]); }
  outline(parts, frame) { return parts.length ? this.ask('outline', this.about(parts, { frame })) : Promise.resolve([]); }
  curves(parts, frame) { return parts.length ? this.ask('curves', this.about(parts, { frame })) : Promise.resolve([]); }
  /** The views of a drawing of parts of one result, or of instances: [{ part, name, matrix }]. */
  views(parts, options) {
    if (!parts.length) return Promise.resolve([]);
    return this.ask('views', parts[0].part ? { items: parts.map(x => ({ result: x.part.result, part: x.part.id, name: x.name, matrix: x.matrix })), options } : this.about(parts, { options }));
  }
  overlaps(result) { return result ? this.ask('overlaps', { result: result.id }) : Promise.resolve([]); }
  /** items: [{ part, matrix }] (instances of an assembly). */
  interference(items) { return this.ask('interference', { items: items.map(x => ({ result: x.part.result, part: x.part.id, matrix: x.matrix })) }); }
  /** Where references of a result are now, as frames with what lies there (kernel/refs.js, placeOf): items [{ result, ref }] or, for one result, resolve(refs, result). */
  resolve(items, result = null) { return items.length ? this.ask('resolve', { items: result ? items.map(ref => ({ result: result.id, ref })) : items.map(x => ({ result: x.result.id, ref: x.ref })) }) : Promise.resolve([]); }
  distance(a, b) { const side = x => (x.point ? { point: x.point } : { result: x.part.result, part: x.part.id, face: x.face, edge: x.edge }); return this.ask('distance', { a: side(a), b: side(b) }); }
  /** Volume, surface, centre and moments of inertia (mm⁵ about the centre, for a density of 1) of parts of one result, in their order (mass.js). */
  mass(parts) { return parts.length ? this.ask('mass', this.about(parts)) : Promise.resolve([]); }
  fine(parts, quality) { return parts.length ? this.ask('fine', this.about(parts, { quality })) : Promise.resolve([]); }
  /** items: [{ part, name, color, matrix? }] -> the text of a STEP file. */
  async step(items, title, open = []) {
    const made = await this.ask('step', { items: items.map(x => ({ result: x.part.result, part: x.part.id, name: x.name, color: x.color, matrix: x.matrix })), title });
    open.push(...made.open);
    return made.text;
  }
  /** The exact bodies of a STEP or BREP file: [{ name, color, brep }]. */
  read(bytes, kind) { return this.ask('read', { bytes, kind }); }
}

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
/** The data of an exact body is kept compressed in the content of a Part Studio. */
export const deflate = bytes => through(bytes, new CompressionStream('deflate-raw'));
export const inflate = bytes => through(bytes, new DecompressionStream('deflate-raw'));
