/* MatShape – the sketch editor, constraint-based like the sketcher of OnShape. It keeps the sketch: entities (lines, circles, arcs, ellipses, splines, points) in the coordinates of the plane
   (mm), constraints and dimensions, its history, the selection. The solver (sketchsolve.js) holds the constraints after every change, also while dragging. Colours: blue = still free, black =
   fully defined, red = conflict.

   Entities and constraints are never changed in place: every change makes new ones. So the history only keeps the lists, and what is drawn is made again only for what is new.

   Around it: the tools (sketch-tool.js says what one is; -select, -place, -edit, -dimension, -use), where a click lands (-snap), the toolbar, keys and menus (-toolbar, -keys, -menu), the sizes
   beside the pointer (-fields), the values and symbols over the view (-labels), the panel (-panel). */

import { sketchLoops, toLocal } from './geom.js';
import { CONSTRAINTS, ORIGIN, adoptSketch, constraintsOf, explainConflicts, measure, pointOfRef, solveSketch } from './sketchsolve.js';
import { numberText } from './sketchties.js';
import { own, without } from './sketchtools.js';
import { evalAngle, evalLength, evalNumber } from './expr.js';
import { REACH, keyOf, locate, pickAt, tiesOf } from './sketch-snap.js';
import { SHAPES, SIZES } from './sketch-draw.js';
import { constraintsFor, says } from './sketch-constraints.js';
import { entityOf } from './sketch-measure.js';
import { SelectTool, ConstraintTool } from './sketch-select.js';
import { ChangeTool, DrawTool, TextTool, isChange } from './sketch-place.js';
import { CornerTool, CutTool, MirrorTool, OffsetTool } from './sketch-edit.js';
import { DimensionTool, dimensionText, editDimension } from './sketch-dimension.js';
import { UseTool, isCurrent, leftOut, readDrawing, renewed } from './sketch-use.js';
import { FONTS, settleTexts, textEntities } from './sketch-text.js';
import { SizeFields, ValueEditor } from './sketch-fields.js';
import { SketchLabels } from './sketch-labels.js';
import { SketchPanel } from './sketch-panel.js';
import { SketchPicture } from './sketch-picture.js';
import { SketchToolbar } from './sketch-toolbar.js';
import { SketchMenu } from './sketch-menu.js';
import { sketchKeys } from './sketch-keys.js';
import { UNITS, clone, fmt, t, uid } from './util.js';

const TOOLS = { select: SelectTool, dimension: DimensionTool, use: UseTool, text: TextTool, trim: CutTool, extend: CutTool, split: CutTool, offset: OffsetTool, sfillet: CornerTool, schamfer: CornerTool, mirror: MirrorTool };
const toolClass = name => TOOLS[name] || (SHAPES[name] ? DrawTool : isChange(name) ? ChangeTool : name.startsWith('constraint:') ? ConstraintTool : SelectTool);
const LONG_PRESS = 550;                   // ms, like the view
const TOO_BIG = 25e6;                     // a drawing file, in characters

export class Sketcher {
  /** callbacks: status(text), hud(text), toast(text, tone), changed(), take(kind) -> Promise of the curves of a cut ('slice') or an outline of the parts. */
  constructor(viewport, panel, toolbar, callbacks) {
    this.vp = viewport;
    this.cb = callbacks;
    this.active = false;
    this.newId = (prefix = 'e') => uid(prefix);
    this.length = mm => numberText(mm / this.unit);
    // what tools remember from one use to the next
    this.options = { sides: 6, count: 3, count2: 1, symbols: true, text: { font: 'sans', turn: 0 } };
    const host = viewport.canvas.parentElement, back = () => viewport.canvas.focus({ preventScroll: true });
    this.labels = new SketchLabels(this);
    this.fields = new SizeFields(host, {
      read: (kind, text) => this.readAs(kind, text), name: key => t('Sketch.Size.' + key), show: (kind, v) => numberText(Math.round((kind === 'length' ? v / this.unit : v) * 1e3) / 1e3),
      change: () => { this.tool.typed(); this.draw(); }, enter: () => { this.tool.enter(); this.draw(); }, escape: () => { back(); this.escape(); }, leave: back,
    });
    this.value = new ValueEditor(host, back);
    this.panel = new SketchPanel(this, panel);
    this.picture = new SketchPicture(this);
    this.toolbar = new SketchToolbar(this, toolbar);
    this.menu = new SketchMenu(this, toolbar.parentElement);
    this.bind();
    sketchKeys(this);
  }

  /**
   * Opens a sketch. input: the model before the sketch (the names of its edges for Use); now: this sketch as the model has it (curves taken from the model where they are by now);
   * format: of the content (how expressions are read).
   */
  start({ name, frame, entities, cons, dims, units, variables, image, input, now, format }) {
    this.active = true;
    this.image = image ? { ...image } : null;
    this.name = name;
    this.frame = frame;
    this.input = input || null;
    this.units = units;
    this.unit = UNITS[units] || 1;
    this.variables = variables || {};
    this.evaluate = c => (CONSTRAINTS[c.type]?.angle ? evalAngle(c.value, this.variables, format) : evalLength(c.value, this.variables, this.unit, format));
    // rectangles and polygons of older sketches (or of the AI) become lines; a sketch without any constraints gets the obvious ones (joined ends, level lines)
    const adopted = adoptSketch(clone(entities || []), clone(cons || constraintsOf({ dims }) || []), { infer: !cons, id: uid });
    this.entities = adopted.entities;
    this.cons = adopted.cons;
    this.replaced = adopted.replaced;
    this.selection = new Set();           // 'e:id', 'p:id.k', 'c:id'
    this.over = null;                     // the key of what the pointer is on
    this.pointed = null;                  // the constraint whose label or row the pointer is on
    this.pointer = null;
    this.history = [];
    this.future = [];
    this.stale = new Set();               // 'slice', 'outline': no longer what the model gives
    this.tool = new SelectTool(this, 'select');
    this.vp.normalTo(frame);
    setTimeout(() => this.vp.fit(true), 280);
    this.cb.hud('');
    const before = this.entities;
    if (now) this.entities = this.withModel(now);
    this.solve({ before });
    this.setTool('select');
    this.checkCuts();
  }

  stop() {
    this.tool.stop();
    this.active = false;
    this.next = null;
    this.vp.navigationOnly = false;
    this.vp.setSketchOverlay(null);
    this.vp.canvas.style.cursor = '';
    this.closeEditor();
    this.fields.clear();
    this.fields.hide();
    this.labels.clear();
    this.input = null;
  }

  /** Lets the solver hold every constraint; the states (free, defined, conflict) are new. */
  solve(options = {}) {
    const result = solveSketch(this.entities, this.cons, this.evaluate, options);
    this.entities = settleTexts(result.entities);
    if (result.analysis) this.analysis = result.analysis;
  }

  get conflicts() { return this.analysis?.conflicts || []; }
  stateOf(id) { return this.analysis?.constraint.get(id) || 'ok'; }

  /** Why the constraints fight (sketchsolve.js, explainConflicts), looked for once per state of the sketch. */
  explained() {
    if (this.reasons?.entities !== this.entities || this.reasons.cons !== this.cons) this.reasons = { entities: this.entities, cons: this.cons, list: explainConflicts(this.entities, this.cons, this.evaluate, this.analysis) };
    return this.reasons.list;
  }

  // ---- the tools ----------------------------------------------------------------------------------------------------------------------

  setTool(name) {
    this.tool.stop();
    this.fields.clear();
    this.closeEditor();
    this.over = null;
    this.vp.canvas.style.cursor = '';
    this.tool = new (toolClass(name))(this, name);
    this.toolbar.mark(name);
    this.setMode();
  }

  /** The tool is at another stage: what dragging does, the hint, the panel. */
  setMode() {
    const { tool } = this;
    this.vp.navigationOnly = !!(tool.drags || tool.draws);
    this.say(tool.hint?.() || 'Sketch.Hint.' + (tool.name.startsWith('constraint:') ? 'constraint' : tool.name));
    this.renderPanel();
    this.draw();
  }

  /** The line of hints. */
  say(key, ...args) { this.cb.status(t(key, ...args)); }

  /** Has the tool begun something that can be ended or given up? */
  get busy() { return this.tool.begun; }
  /** The dimension that follows the pointer. */
  get placing() { return this.tool.shown || null; }

  // ---- history -----------------------------------------------------------------------------------------------------------------------------

  snapshot() { return { entities: this.entities, cons: this.cons, image: this.image }; }

  remember(before = this.snapshot()) {
    this.history.push(before);
    if (this.history.length > 200) this.history.shift();
    this.future = [];
  }

  restore(s) {
    this.tool.escape();
    this.closeEditor();
    Object.assign(this, s);
    this.selection.clear();
    this.solve();
    this.renderPanel();
    this.draw();
    this.changed();
  }

  get canUndo() { return this.active && this.history.length > 0; }
  get canRedo() { return this.active && this.future.length > 0; }
  undo() { if (this.canUndo) { this.future.push(this.snapshot()); this.restore(this.history.pop()); } }
  redo() { if (this.canRedo) { this.history.push(this.snapshot()); this.restore(this.future.pop()); } }

  /** Something is new (also in the middle of a drag, and when only the history is). */
  changed() { this.cb.changed?.(); }

  /**
   * Changes something and lets the solver settle it: one step of the history. flip: dimensions that go to the other side; yielding: new dimensions that only show their value (driven) when the
   * sketch says it already or speaks against it – returns the ids of those.
   */
  change(fn, { remember = true, flip, yielding = [] } = {}) {
    const before = this.snapshot();
    fn();
    this.solve({ flip, before: before.entities });
    const known = yielding.filter(id => this.stateOf(id) !== 'ok' || this.analysis.redundant.includes(id));
    if (known.length) { this.cons = this.cons.map(c => (known.includes(c.id) ? { ...c, driven: true } : c)); this.solve(); }
    if (remember) this.remember(before);
    // what is no longer there cannot be selected
    for (const k of this.selection) if (k.startsWith('c:') ? !this.cons.some(c => 'c:' + c.id === k) : k.slice(2).split('.')[0] !== ORIGIN && !entityOf(this.entities, k.slice(2).split('.')[0])) this.selection.delete(k);
    this.renderPanel();
    this.draw();
    this.changed();
    return known;
  }

  /** New curves with what holds them; dims: dimensions that may turn out to be known. */
  add(entities, cons, dims = []) {
    const named = c => (c.id ? c : { id: this.newId('k'), ...c }), sizes = dims.map(named);
    const known = this.change(() => { this.entities = [...this.entities, ...entities]; this.cons = [...this.cons, ...cons.map(named), ...sizes]; }, { yielding: sizes.map(c => c.id) });
    if (known.length) this.say('Sketch.DimensionDriven');
  }

  replace(c, next) { this.cons = this.cons.map(x => (x.id === c.id ? next : x)); }

  drop(ids) { this.change(() => { this.cons = this.cons.filter(c => !ids.includes(c.id)); }); }

  /** Driving -> driven keeps the geometry as it is; driven -> driving takes the value it measures now. */
  setDriven(id, on) {
    const c = this.cons.find(x => x.id === id), { driven, ...rest } = c, now = this.measured(c);
    const known = this.change(() => this.replace(c, on ? { ...c, driven: true } : { ...rest, value: now ?? c.value }), { yielding: on ? [] : [id] });
    if (known.length) this.say('Sketch.DimensionDriven');
  }

  deleteSelected() {
    if (!this.selection.size) return;
    const entities = new Set(this.chosen()), constraints = new Set([...this.selection].filter(k => k.startsWith('c:')).map(k => k.slice(2)));
    // the end of a line is no thing of its own: deleting it lets go what holds it
    const ends = new Set([...this.selection].filter(k => k.startsWith('p:') && !k.startsWith(`p:${ORIGIN}.`)).map(k => k.slice(2)).filter(k => !entities.has(k.split('.')[0])));
    this.change(() => {
      const cons = this.cons.filter(c => !constraints.has(c.id) && !(c.refs || []).some(r => r && ends.has(`${r.e}.${r.k}`)));
      Object.assign(this, entities.size ? without(this.entities, cons, [...entities], this.newId) : { cons });
      this.selection.clear();
    });
  }

  toggleConstruction() {
    const ids = new Set(this.parts().filter(e => !e.text).map(e => e.id)), all = this.entities.filter(e => ids.has(e.id));
    if (!all.length) return;
    const on = !all.every(e => e.cons);
    this.change(() => { this.entities = this.entities.map(e => { if (!ids.has(e.id)) return e; const { cons, ...rest } = e; return on ? { ...rest, cons: true } : rest; }); });
  }

  /** Curves of the model become curves of the sketch: they stay where they are and can be changed. */
  detach(ids) { this.change(() => { this.entities = this.entities.map(e => (ids.includes(e.id) ? own(e) : e)); this.dropFresh(); }); }

  dropFresh() { for (const kind of this.stale) if (!this.entities.some(e => e.cut === kind)) this.stale.delete(kind); }

  // ---- selection --------------------------------------------------------------------------------------------------------------------------------

  entityOf(id) { return entityOf(this.entities, id); }

  /** The key of what was hit; the outlines of a text are one thing with its anchor. */
  keyOfHit(hit) { return hit.kind === 'curve' ? this.keyOfEntity(hit.entity) : keyOf(hit.ref); }
  keyOfEntity(e) { return e.of ? `p:${e.of}.p` : e.t === 'point' ? `p:${e.id}.p` : 'e:' + e.id; }

  selectAll() {
    this.selection = new Set(this.entities.map(e => this.keyOfEntity(e)));
    this.renderPanel();
    this.draw();
  }

  /** The selected entities (a point of the sketch is one, the end of a line is not). */
  parts() {
    const out = [];
    for (const k of this.selection) { const [id, end] = k.slice(2).split('.'), e = !k.startsWith('c:') && this.entityOf(id); if (e && (!end || e.t === 'point')) out.push(e); }
    return out;
  }

  /** Their ids in the order of the sketch, with the outlines of the texts. */
  chosen() { const ids = new Set(this.parts().map(e => e.id)); return this.entities.filter(e => ids.has(e.id) || ids.has(e.of)).map(e => e.id); }

  /** The selected points and curves as things that constraints can be made for. */
  items() {
    return [...this.selection].filter(k => !k.startsWith('c:')).map(k => {
      const [e, end] = k.slice(2).split('.');
      return end ? { kind: 'point', ref: { e, k: end }, p: pointOfRef(this.entities, { e, k: end }) } : { kind: 'curve', ref: { e }, entity: this.entityOf(e) };
    });
  }

  /** What is lit: the ids of the entities that are selected or under the pointer. */
  lookedAt() { return new Set([this.over, ...this.selection].filter(k => k && !k.startsWith('c:')).map(k => k.slice(2).split('.')[0])); }

  /** The pointer is on the label or the row of a constraint: its things light up. */
  point(id) {
    if (this.pointed === id || !this.active) return;
    this.pointed = id;
    this.panel.mark(id, this.lookedAt());
    this.draw();
  }

  pickConstraint(id) { this.selection = new Set(['c:' + id]); this.panel.mark(id, this.lookedAt()); this.draw(); }

  lightUp(hit) { this.lightAt(hit ? this.keyOfHit(hit) : null); this.vp.canvas.style.cursor = hit ? 'pointer' : ''; }
  lightAt(key) { if ((key || null) !== this.over) { this.over = key || null; this.panel.mark(this.pointed, this.over ? this.lookedAt() : new Set()); } }

  // ---- constraints -------------------------------------------------------------------------------------------------------------------------------

  /** A constraint of the toolbar or a key: with a fitting selection it is set at once, for all of it; else the tool waits for the picks. */
  constrain(type) {
    if (this.selection.size && this.constrainItems(type, this.items())) { this.selection.clear(); this.toolbar.mark(this.tool.name, type); this.renderPanel(); this.draw(); return; }
    this.setTool('constraint:' + type);
  }

  /** false: this constraint does not fit these things. */
  constrainItems(type, items) {
    const list = constraintsFor(type, items, this.entities);
    if (!list) return false;
    const fresh = list.filter(x => !this.cons.some(c => says(c, x)));
    if (!fresh.length) { this.say('Sketch.ConstraintThere'); return true; }
    this.change(() => { this.cons = [...this.cons, ...fresh.map(c => ({ id: this.newId('k'), ...c }))]; });
    this.say(this.conflicts.length ? 'Sketch.ConflictNew' : 'Sketch.Hint.' + (this.tool.name.startsWith('constraint:') ? 'constraint' : this.tool.name));
    return true;
  }

  // ---- values ---------------------------------------------------------------------------------------------------------------------------------------

  readAs(kind, text) {
    if (kind === 'count') { const n = this.countOf(text); if (!n) throw new Error('count'); return n; }
    const v = kind === 'factor' ? evalNumber(text, this.variables) : this.evaluate({ type: kind === 'length' ? 'length' : 'angle', value: text });
    // 0° is a level line; a turn may go the other way, everything else has a size
    if (!Number.isFinite(v) || (kind === 'turn' ? Math.abs(v) < 1e-9 : kind === 'angle' ? v < 0 : !(v > 0))) throw new Error('value');
    return v;
  }

  /** A size of a drawing tool (sketch-draw.js, SIZES) from its text. */
  read(key, text) { return this.readAs(SIZES[key], text); }

  /** A whole number from a text, or null. */
  countOf(text, least = 2) { try { const n = Math.round(evalNumber(text, this.variables)); return n >= least && n <= 500 ? n : null; } catch { return null; } }

  /** The text of a dimension for a value (mm or degrees), and the value for people. */
  textOf(type, value) { return dimensionText(type, value, this.unit); }
  shown(type, value) { return CONSTRAINTS[type].angle ? fmt(value, 2) + '°' : `${fmt(value / this.unit, 3)} ${this.units}`; }
  plain(text) { return fmt(Number(String(text).replace(',', '.')), 4); }
  measured(c) { const v = measure(this.entities, c); return v === null ? null : this.textOf(c.type, v); }

  /** A round number near a size (1, 2, 5 × 10^n of the unit), in mm. */
  nice(mm) { const v = mm / this.unit, p = 10 ** Math.floor(Math.log10(v)), n = v / p; return +((n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p).toPrecision(3) * this.unit; }

  edit(options) { this.value.show(options); }
  get editor() { return this.value.node; }
  applyEditor() { this.value.apply?.(); }
  focusEditor() { this.value.focus(); }
  closeEditor() { this.value.close(); }

  /** The value of a constraint opens (the number of copies of a pattern too). */
  openConstraint(id, at) {
    const c = this.cons.find(x => x.id === id);
    if (c && (CONSTRAINTS[c.type].dimension || c.n)) editDimension(this, c, at || this.placeOfLabel(c) || this.middle());
  }

  placeOfLabel(c) { return this.labels.placeOf(c); }
  /** A place in the view for something that stands over it. */
  placeOf(e) { const r = this.vp.canvas.parentElement.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  middle() { const host = this.vp.canvas.parentElement; return { x: host.clientWidth / 2, y: host.clientHeight / 2 }; }

  showSymbols(on) { this.options.symbols = on; this.toolbar.mark(this.tool.name); this.draw(); }

  /** Esc: first the field, then what the tool has begun, then the tool, then the selection. */
  escape() {
    if (this.editor) { this.closeEditor(); return; }
    if (this.tool.escape()) { this.renderPanel(); this.draw(); return; }
    if (this.tool.name !== 'select') { this.setTool('select'); return; }
    this.selection.clear();
    this.renderPanel();
    this.draw();
  }

  // ---- text, pictures, files, curves of the model --------------------------------------------------------------------------------------------------------

  /** A double click on a text opens it. */
  openText(hit) { const e = this.entityOf(hit.entity?.of || hit.ref.e); if (e?.text) this.editText(e); return !!e?.text; }

  /** The words of a text, how high, in which font, how it is turned. anchor: of a text that is there; located: where a new one begins. */
  editText(anchor, located) {
    const now = anchor?.text || { value: '', height: this.options.text.height || this.nice(this.vp.viewHeight / 12), ...this.options.text };
    this.edit({
      at: this.vp.project(this.world(anchor?.p || located.p)),
      fields: [
        { name: t('Sketch.TextValue'), value: now.value, text: true },
        { name: t('Sketch.TextHeight'), value: this.length(now.height), small: true }, { name: t('Sketch.TextFont'), value: now.font || 'sans', options: Object.keys(FONTS).map(f => [f, t('Sketch.Font.' + f)]) },
        { name: t('Sketch.TextTurn'), value: numberText(now.turn || 0), small: true, label: '∠' },
      ],
      apply: ([value, heightText, font, turnText]) => {
        let height, turn;
        if (!value) return 0;
        try { height = this.readAs('length', heightText); } catch { return 1; }
        try { turn = this.evaluate({ type: 'angle', value: turnText || '0' }); } catch { return 3; }
        this.options.text = { height, font, turn };
        const made = textEntities({ value, height, font, turn }, anchor?.p || located.p, this.newId, anchor?.id);
        if (made.length < 2) return 0;
        // the anchor keeps its name, so its dimensions stay
        if (anchor) this.change(() => { this.entities = [...this.entities.flatMap(e => (e.id === anchor.id ? [made[0]] : e.of === anchor.id ? [] : [e])), ...made.slice(1)]; });
        else this.add(made, tiesOf({ e: made[0].id, k: 'p' }, located));
        return undefined;
      },
    });
  }

  setImage(file) { return this.picture.set(file); }

  /** Curves of the model (a cut, an outline): fixed geometry, black like everything that is defined. Returns how many there were. */
  addUsed(curves, cut) {
    if (curves.length) this.add(curves.map(c => ({ ...c, id: this.newId(), use: true, ...(cut ? { cut } : {}) })), []);
    return curves.length;
  }

  /** Takes the cut of the parts with the plane, or their outline, into the sketch; one that is there is brought up to date. */
  async useCut(kind) {
    if (this.entities.some(e => e.cut === kind)) { await this.updateCut(kind); return; }
    const curves = await this.takeCut(kind);
    if (!curves) return;
    const n = this.addUsed(curves, kind);
    this.cb.toast?.(t(kind === 'slice' ? (n ? 'Sketch.SliceAdded' : 'Sketch.SliceNone') : n ? 'Sketch.OutlineAdded' : 'Sketch.OutlineNone', n), n ? 'success' : 'warning');
  }

  /** The curves of a cut as the model gives them now; null when the sketch was left in the meantime. */
  async takeCut(kind) { const { input } = this, curves = await this.cb.take?.(kind); return curves && this.active && this.input === input ? curves : null; }

  async updateCut(kind) {
    const curves = await this.takeCut(kind);
    if (!curves) return;
    this.stale.delete(kind);
    this.change(() => Object.assign(this, renewed(this.entities, this.cons, kind, curves, this.newId)));
  }

  /** Are the cuts in the sketch still what the model gives? The panel says so when they are not. */
  async checkCuts() {
    for (const kind of ['slice', 'outline']) {
      const old = this.entities.filter(e => e.cut === kind), now = old.length ? await this.takeCut(kind).catch(() => null) : null;
      if (now && !isCurrent(old, now)) { this.stale.add(kind); this.renderPanel(); }
    }
  }

  /** The curves that follow the model where the model has them now. */
  withModel(now) {
    const there = new Map(now.map(e => [e.id, e]));
    return this.entities.map(e => (e.from && there.has(e.id) && there.get(e.id).from ? there.get(e.id) : e));
  }

  /** A DXF or SVG file as curves of the sketch, selected, so that it can be moved, turned and scaled at once. */
  async importFile(file) {
    const text = file.size > TOO_BIG ? null : await file.text();
    if (!this.active) return;
    let read = null;
    try { read = text === null ? { problem: 'big' } : readDrawing(file.name, text, this.newId); } catch (e) { console.warn('MatShape: drawing failed', e); }
    if (!read || read.problem) { this.cb.toast?.(t({ binary: 'Sketch.Import.Binary', empty: 'Sketch.Import.Empty', big: 'Sketch.Import.Big' }[read?.problem] || 'Sketch.Import.Failed'), 'danger'); return; }
    this.setTool('select');
    this.add(read.entities, read.cons);
    this.selection = new Set(read.entities.map(e => this.keyOfEntity(e)));
    this.renderPanel();
    this.draw();
    this.vp.fit(true);
    this.cb.toast?.(t('Sketch.Import.Done', read.entities.length) + (read.moved ? ' ' + t('Sketch.Import.Moved') : '') + (read.fixed ? ' ' + t('Sketch.Import.Fixed') : '') + leftOut(read.skipped), 'success');
  }

  // ---- the pointer -----------------------------------------------------------------------------------------------------------------------------------------

  /** Where an event is in the sketch. */
  local(e) {
    if (e.at) return e.at;
    const world = this.vp.rayOnPlane(e.ndc, this.frame);
    return world ? toLocal(this.frame, world) : null;
  }

  world([u, v]) { const { o, x, y } = this.frame; return o.map((c, i) => c + x[i] * u + y[i] * v); }

  /** How near counts as near, in mm. */
  reach(e) { const r = REACH[e?.touch ? 'touch' : 'mouse'], mm = this.vp.mmPerPixel; return { point: r.point * mm, curve: r.curve * mm }; }
  hitAt(e) { const p = this.local(e); return p && pickAt(this.entities, p, this.reach(e)); }
  /** Where a click of a drawing tool lands; with Shift nothing snaps. */
  locate(e, options) { return locate(this.entities, this.local(e), this.reach(e).point, { ...options, still: !!e.shift }); }

  bind() {
    const { vp } = this;
    let press = 0, soon = 0;
    // moves come faster than pictures: only the last one before a picture counts
    const later = (what, e) => { this.next = { what, e }; soon ||= requestAnimationFrame(() => { soon = 0; this.flush(); }); };
    const on = (name, fn) => vp.on(name, e => { if (this.active) fn(e); });
    /** A press that became a menu is over; what follows until the finger lifts is not meant. */
    const real = fn => e => { clearTimeout(press); this.flush(); if (!this.skip) fn(e); };
    on('hover', e => later('hover', e));
    on('drag', e => { clearTimeout(press); if (!this.skip) later('drag', e); });
    on('down', e => {
      this.flush();
      this.skip = false;
      this.at(e);
      this.tool.down?.(e);
      if (e.touch) press = setTimeout(() => { this.skip = true; this.tool.cancel(); this.menu.open(e); }, LONG_PRESS);
    });
    on('dragend', real(e => { this.at(e); this.tool.up?.(e); }));
    on('click', real(e => { this.at(e); this.tool.click(e); }));
    on('cancel', () => { clearTimeout(press); this.next = null; this.tool.cancel(); });
    on('context', real(e => { this.at(e); this.tool.cancel(); this.menu.open(e); }));
    on('leave', () => { this.next = null; if (this.over) { this.lightAt(null); this.draw(); } });
    on('render', () => { if (Math.abs(vp.mmPerPixel / this.drawnAt - 1) > 0.02) this.draw(); else this.labels.place(); });
    // the click a browser makes of a long press would close the menu again
    vp.canvas.addEventListener('click', e => { if (this.active && this.skip) { e.stopPropagation(); this.skip = false; } }, true);
  }

  at(e) { this.pointer = { ...this.placeOf(e), touch: e.touch }; }

  flush() {
    const { next } = this;
    this.next = null;
    if (!next || !this.active) return;
    this.at(next.e);
    if (next.what === 'drag') { this.tool.drag?.(next.e); this.draw(); return; }
    const was = this.over;
    this.tool.move(next.e);
    // when one only looks round, there is nothing to draw until something else lights up
    if (this.tool.name !== 'select' || was !== this.over) this.draw();
  }

  // ---- drawing ------------------------------------------------------------------------------------------------------------------------------------------------

  gridStep() {
    const raw = 12 * this.vp.mmPerPixel / this.unit, p = 10 ** Math.floor(Math.log10(raw)), n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p * this.unit;
  }

  /** The keys that are shown as chosen: the selection, what the tool works with, the things of a constraint that is selected or pointed at. */
  lit() {
    const out = new Set([...this.selection].filter(k => !k.startsWith('c:')));
    for (const k of this.tool.marks()) out.add(k);
    for (const id of [this.pointed, ...[...this.selection].filter(k => k.startsWith('c:')).map(k => k.slice(2))]) for (const r of this.cons.find(c => c.id === id)?.refs || []) if (r && r.e !== ORIGIN) out.add(keyOf(r));
    // a text lights up as a whole
    const texts = new Set([...out, this.over].filter(k => k?.startsWith('p:')).map(k => k.slice(2, -2)));
    if (texts.size) for (const e of this.entities) if (e.of && texts.has(e.of)) out.add('e:' + e.id);
    return out;
  }

  draw() {
    if (!this.active) return;
    const { vp, tool, over } = this, notes = this.labels.update(), at = tool.draws ? tool.at : null, reach = Math.max(200, 2 ** Math.ceil(Math.log2(vp.viewHeight * 2)));
    this.drawnAt = vp.mmPerPixel;
    if (this.loops?.of !== this.entities) this.loops = { of: this.entities, list: sketchLoops(this.entities) };
    vp.setSketchOverlay({
      frame: this.frame, entities: this.entities, selected: this.lit(), hover: over?.startsWith('e:') ? over.slice(2) : null, hoverPoint: over?.startsWith('p:') ? over.slice(2) : null,
      status: this.analysis?.entity, pointStatus: this.analysis?.point, preview: tool.preview(), annotations: notes, guides: at?.guides, snap: at?.snap, origin: true, loops: this.loops.list,
      image: this.image, grid: this.gridStep(), gridExtent: reach,
    });
    this.labels.sign(at?.glyph, this.pointer);
    const sizes = tool.sizes();
    if (sizes) this.fields.show(sizes.keys, sizes.values, this.pointer && !(this.pointer.touch && sizes.at) ? this.pointer : vp.project(this.world(sizes.at || [0, 0])), { touch: !!this.pointer?.touch }); else this.fields.hide();
  }

  renderPanel() { if (this.active) this.panel.render(); }
}
