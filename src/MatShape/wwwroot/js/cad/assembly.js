/* MatShape – an assembly as a tab of its own (like the assemblies of OnShape): instances of the parts of the Part Studios and of other assemblies, joined by mates. This is the editor:
   the tools above, the view, dragging. Putting together is assembly-model.js (and the solver asmsolve.js), the connectors assembly-connect.js and assembly-marks.js, the side bar
   assembly-panel.js, the dialogs assembly-dialogs.js.

   The editor works on a copy of the content. Only write() gives it back (host.change: one step of the history, one save): with every change, and once at the end of a drag or a slider,
   so while things move nothing but matrices changes. A reader may move the mechanism too; nothing of it is kept. */

import { AssemblyModel, boxOf, stored, tidy, upgraded } from './assembly-model.js';
import { MATES, RELATIONS, canTouch, nearest } from './asmsolve.js';
import { connectorsOn, edgeNear, meant } from './assembly-connect.js';
import { ConnectorMarks } from './assembly-marks.js';
import { AssemblyPanel } from './assembly-panel.js';
import { chooseInsert, showBill } from './assembly-dialogs.js';
import { I4, add, apply, applyDir, dot, invert, move, moved, mul, scale, sub } from './assembly-math.js';
import { copy, equal } from './content.js';
import { cut, el, fmt, icon, t, toast, uid } from './util.js';

const GHOST = 'ghost';

export class AssemblyEditor {
  /**
   * ui: { panel, toolbar, insert (dialog) }; host: { kernel(), studios(), units(), unit(), viewport, change(fn(asm)), canEdit(), status(text), partName(part),
   * idle() (optional: no other tool of the editor is at work), tab() (optional: the id of the tab) }
   */
  constructor(ui, host) {
    this.ui = ui;
    this.host = host;
    this.model = new AssemblyModel(host);
    this.marks = new ConnectorMarks(host.viewport);
    this.panel = new AssemblyPanel(this, ui.panel);
    this.active = false;
    this.layout = null;
    this.items = [];                   // its parts in the world (Layout.items)
    this.tab = null;                   // the tab it belongs to
    this.saved = null;                 // the content as it was read or written last
    this.selection = new Set();        // instances (and copies)
    this.hidden = new Set();           // instances that are not shown (on this device, like the parts of a Part Studio)
    this.chosen = null;                // the mate whose settings are open
    this.step = null;                  // the step of the exploded view that is worked on
    this.found = null;                 // the parts that overlap (the last check)
    this.explode = 0;
    this.tool = null;                  // { kind: 'mate' | 'connector' | 'axis' | 'place', … }: what the next click is for
    this.grab = null;                  // what is being dragged
    this.turn = 0;
    this.makeToolbar();
    this.bindView();
  }

  // ---- the tools above ----------------------------------------------------------------------------------------------------------------------

  makeToolbar() {
    const bar = this.ui.toolbar, tool = (attrs, name, text, tip) => el('button', { type: 'button', class: 'ms-tool', 'data-tip': tip, ...attrs }, icon(name), el('span', null, text));
    // who may only look has no use for the tools that change something (studio.css hides them)
    const makes = (...args) => { const b = tool(...args); b.classList.add('ms-tool--edit'); return b; }, sep = () => el('span', { class: 'ms-tools__sep ms-tool--edit', 'aria-hidden': 'true' });
    const range = el('input', { type: 'range', min: 0, max: 100, value: 0, 'aria-label': t('Asm.Explode') });
    range.addEventListener('input', () => {
      const before = this.explode;
      this.explode = Number(range.value) / 100;
      this.soon(() => this.show(true));
      // the steps stand in the side bar while something is moved apart
      if (!before !== !this.explode) this.panel.render();
    });
    this.range = range;
    bar.replaceChildren(
      makes({ 'data-asm-action': 'insert' }, 'plus', t('Asm.Insert'), t('Asm.Insert.Tip')), sep(),
      ...Object.keys(MATES).map(type => makes({ 'data-asm-mate': type, 'aria-pressed': 'false' }, type === 'parallel' || type === 'tangent' ? type : 'mate-' + type, t('Asm.Mate.' + type), t('Asm.Mate.' + type + '.Tip'))), sep(),
      makes({ 'data-asm-action': 'relation' }, 'gear', t('Asm.Relation'), t('Asm.Relation.Tip')),
      makes({ 'data-asm-action': 'group' }, 'link', t('Asm.Group'), t('Asm.Group.Tip')),
      makes({ 'data-asm-action': 'linear' }, 'pattern-linear', t('Asm.Pattern.linear'), t('Asm.Pattern.linear.Tip')),
      makes({ 'data-asm-action': 'circular' }, 'pattern-circular', t('Asm.Pattern.circular'), t('Asm.Pattern.circular.Tip')), sep(),
      el('label', { class: 'ms-tool ms-tool--range', 'data-tip': t('Asm.Explode.Tip') }, icon('explode'), el('span', null, t('Asm.Explode')), range),
      makes({ 'data-asm-action': 'position' }, 'pin', t('Asm.Position'), t('Asm.Position.Tip')),
      tool({ 'data-asm-action': 'interference' }, 'alert', t('Asm.Interference'), t('Asm.Interference.Tip')),
      tool({ 'data-asm-action': 'bom' }, 'list', t('Asm.Bom'), t('Asm.Bom.Tip')));
    bar.addEventListener('click', e => {
      const b = e.target.closest('[data-asm-action], [data-asm-mate]');
      if (!b) return;
      if (b.dataset.asmMate) this.startMate(b.dataset.asmMate);
      else this.action(b.dataset.asmAction);
    });
  }

  action(name) {
    if (name === 'interference') return this.interference();
    if (name === 'bom') return showBill(this);
    if (!this.host.canEdit()) return undefined;
    if (name === 'insert') return this.insert();
    if (name === 'relation') return this.addRelation();
    if (name === 'group') return this.addGroup();
    if (name === 'position') return this.addPosition();
    return this.addPattern(name);
  }

  // ---- open, close, change ------------------------------------------------------------------------------------------------------------------

  /** Shows the content of a tab. Called again after every change (also of a Part Studio, by undo and by others): what is there already stays as it is. */
  open(asm) {
    const next = upgraded(asm);
    this.active = true;
    // a drag goes on; what came in meanwhile is taken at its end
    if (this.grab) { this.waiting = asm; this.show(); return; }
    const tab = this.host.tab?.() ?? null;
    if (tab !== this.tab) { this.reset(); this.tab = tab; this.host.viewport.setParts([]); }
    if (this.layout && this.saved && equal(next, this.saved)) {
      if (this.layout.fresh()) { this.show(); this.say(); return; }
      this.take(copy(this.layout.keep()));
      return;
    }
    this.saved = copy(next);
    this.take(next);
  }

  /** The tab this assembly is in. */
  tabId() {
    if (this.host.tab) return this.host.tab();
    const own = new Set(this.layout?.asm.instances.map(i => i.id));
    return this.host.studios().find(s => s.content?.assembly?.instances?.some(i => own.has(i.id)))?.id ?? null;
  }

  /** Forgets what belongs to the tab that was shown. */
  reset() {
    this.cancel();
    this.selection.clear();
    this.chosen = this.step = this.found = null;
    this.explode = 0;
    this.range.value = 0;
    this.layout = this.saved = null;
    this.items = [];
    this.meshes?.clear();
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.turn++;
    this.endGrab(false);
    this.reset();
    this.tab = null;
    this.model.rest();
  }

  /** Puts a content together and shows it; at once when all its parts are made. */
  take(asm) {
    const turn = ++this.turn, layout = this.model.make(asm);
    if (layout) { this.use(layout); return this.busy = null; }
    // what is there stays in the view until the new parts are made
    this.show();
    this.host.status(t('Asm.Loading'));
    return this.busy = this.model.load(asm).then(made => {
      if (turn !== this.turn || !this.active) return;
      this.busy = null;
      this.use(made);
    }, e => {
      if (turn !== this.turn) return;
      this.busy = null;
      console.warn('MatShape: assembly', e?.message || e);
      this.host.status(t('Asm.Failed'));
    });
  }

  use(layout) {
    const first = !this.layout;
    this.layout = layout;
    // overlaps were measured where the parts stood then
    this.found = null;
    for (const id of [...this.selection]) if (!layout.units.has(id)) this.selection.delete(id);
    if (this.chosen && !layout.asm.mates.some(m => m.id === this.chosen)) this.chosen = null;
    if (this.step && !layout.asm.explode.steps.some(s => s.id === this.step)) this.step = null;
    this.show();
    this.panel.render();
    this.say();
    if (first && this.items.length) this.host.viewport.fit(false);
  }

  /** The line below the view: what the tool waits for, else how many parts there are. */
  say() { const n = this.items.length; this.host.status(this.tool ? this.hint : n ? t(n === 1 ? 'Asm.Ready.one' : 'Asm.Ready', n) : ''); }

  /** What the tool waits for; it stays there when the page writes something else for a moment. A phone has no room for it below the view. */
  tell(text) { this.hint = text; this.say(); if (window.matchMedia('(max-width: 720px)').matches) toast(text, 'info'); }

  /**
   * A change of the assembly: fn(asm) works on a copy (false = nothing to do); it is solved from where everything is now and becomes one step of the history.
   * mate: the id of a mate that is new or has other values: what hangs on it is carried along in one piece instead of meeting half way.
   */
  async edit(fn, { mate = null } = {}) {
    if (!this.host.canEdit()) return false;
    if (this.busy) await this.busy;
    if (!this.layout || !this.active) return false;
    this.endGrab(true);
    const asm = copy(this.layout.keep());
    if (fn(asm) === false) return false;
    const one = asm.mates.find(m => m.id === mate);
    if (one) this.carry(asm, one);
    const waits = this.take(asm);
    if (waits) await waits;
    if (this.layout?.asm !== asm) return false;
    this.write();
    return true;
  }

  /** Moves what hangs on a mate to where the mate wants it, before the solver looks at the whole. */
  carry(asm, mate) {
    if (mate.suppressed) return;
    const without = this.model.make({ ...asm, mates: asm.mates.filter(m => m !== mate), relations: asm.relations.filter(r => r.a !== mate.id && r.b !== mate.id) }, false), a = without?.locate(mate.a), b = without?.locate(mate.b);
    // the instances are the same objects: keep() moves those of asm
    if (a && b && without.sys.bring(without.raw(mate, a, b))) without.keep();
  }

  /** Gives the assembly as it stands back to the tab: one step of the history. */
  write() {
    if (!this.host.canEdit() || !this.layout) return;
    const asm = copy(this.layout.keep());
    this.saved = copy(asm);
    this.host.change(target => { for (const key of Object.keys(target)) delete target[key]; Object.assign(target, asm); });
  }

  /** A movement by hand is over: it is kept, and the side bar shows where everything is now. */
  settled() { this.found = null; this.write(); this.panel.render(); }

  // ---- the view -----------------------------------------------------------------------------------------------------------------------------

  /** The parts where they are, in the exploded view moved apart. moving: nothing but their places changed since the last time. */
  show(moving = false) {
    if (!this.layout) return;
    const { viewport } = this.host, items = this.items = this.layout.items(), apart = this.layout.exploded(this.explode, items);
    const list = items.map((x, i) => {
      const d = apart.get(x.unit);
      return { id: x.id, unit: x.unit, name: x.name, number: i + 1, color: x.part.color, mesh: x.part.mesh, matrix: d ? mul(move(...d), x.matrix) : x.matrix, ...(x.look.appearance ? { appearance: x.look.appearance } : {}), ...(x.look.faceColors ? { faceColors: x.look.faceColors } : {}) };
    });
    this.shown = new Map(list.map(x => [x.id, x]));
    if (moving && viewport.setMatrices) { viewport.setMatrices(list); this.light(true); return; }
    if (this.tool?.ghost) list.push(...this.tool.ghost.map((g, i) => ({ id: GHOST + i, unit: GHOST, name: '', number: 0, color: g.part.color, mesh: g.part.mesh, matrix: mul(this.tool.at || I4(), g.local), appearance: { opacity: 0.55 } })));
    viewport.setParts(viewport.supportsMatrix === true ? list : list.map(x => this.movedPart(x)), new Set(list.filter(x => this.hidden.has(x.unit)).map(x => x.id)));
    this.light();
  }

  /** For a view that knows no matrices: the part with a mesh of its own at its place; made again only when it moved. */
  movedPart(x) {
    this.meshes ||= new Map();
    const { matrix, ...part } = x, key = matrix.join(' '), old = this.meshes.get(x.id);
    if (old?.key === key && old.from === x.mesh) return { ...part, mesh: old.mesh };
    const mesh = moveMesh(x.mesh, matrix);
    this.meshes.set(x.id, { key, from: x.mesh, mesh });
    return { ...part, mesh };
  }

  /** What is chosen lights up: the instances, the connectors of the mate (the only thing to do while things move). */
  light(moving = false) {
    if (!moving) this.host.viewport.setSelection([...this.selection].flatMap(id => this.layout.units.get(id)?.leaves || []));
    if (this.tool) { this.markTool(); return; }
    const m = this.layout.asm.mates.find(x => x.id === this.chosen), sides = m ? [m.a, m.b].map(c => this.frameOf(c)).filter(Boolean) : [];
    this.marks.show({ chosen: sides });
  }

  /** The connector of an instance where the view shows it (exploded or not). */
  frameOf(c) {
    const leaf = this.layout.leaves.get(c.path ? `${c.inst}/${c.path}` : c.inst), at = leaf && this.shown.get(leaf.id);
    return at ? moved(at.matrix, c.frame) : null;
  }

  /** The assembly as parts, where they really are (export, thumbnail): [{ id, name, number, color, source, matrix, mesh (moved, made when it is asked for) }]. */
  parts() {
    return this.items.map((x, i) => {
      const out = { id: x.id, name: x.name, number: i + 1, color: x.part.color, source: x.part, matrix: x.matrix };
      Object.defineProperty(out, 'mesh', { get: () => moveMesh(x.part.mesh, x.matrix), enumerable: true });
      return out;
    });
  }

  /** The box of what is shown: { min, max } or null. */
  box() { return this.shown?.size ? boxOf([...this.shown.values()].map(x => ({ part: this.layout.leaves.get(x.id).part, matrix: x.matrix }))) : null; }

  soon(fn) {
    this.next = fn;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; const run = this.next; this.next = null; run?.(); });
  }

  bindView() {
    const v = this.host.viewport;
    document.addEventListener('pointerdown', e => { this.touch = e.pointerType === 'touch'; }, true);
    v.on('hover', info => { if (this.active && this.tool) this.toolHover(info); });
    v.on('leave', () => { if (this.active && this.tool && this.tool.kind !== 'place') { this.tool.under = null; this.markTool(); } });
    v.on('down', info => { if (this.active) this.takeHold(info); });
    v.on('drag', info => { if (this.grab) this.dragTo(info); });
    v.on('dragend', () => this.endGrab(true));
    v.on('cancel', () => this.endGrab(true));
    // heard before the page asks for click(): with Shift or Ctrl more than one instance is chosen
    v.on('click', info => { this.clicked = info; this.endGrab(false); });
    document.addEventListener('keydown', e => {
      if (!this.active || e.defaultPrevented || document.querySelector('dialog[open]') || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'Escape' && (this.tool || this.selection.size || this.chosen)) {
        if (this.tool) this.back(); else { this.selection.clear(); this.chosen = null; this.light(); this.panel.render(); }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.host.canEdit() && !this.tool && (this.selection.size || this.chosen)) { e.preventDefault(); if (this.selection.size) this.remove([...this.selection]); else this.removeMate(this.chosen); }
    });
  }

  /** A click in the view (a face of an instance, or nothing), told by the page. */
  click(pick) {
    if (!this.active || !this.layout) return;
    if (this.tool) { this.toolClick(pick); return; }
    const unit = this.layout.leaves.get(pick?.partId)?.unit, more = this.clicked?.shift || this.clicked?.ctrl;
    if (!more) { this.selection.clear(); this.chosen = null; }
    if (unit) { if (more && this.selection.has(unit)) this.selection.delete(unit); else this.selection.add(unit); }
    this.light();
    this.panel.render();
  }

  select(ids, { add: more = false } = {}) {
    if (!more) this.selection.clear();
    for (const id of ids) if (more && this.selection.has(id)) this.selection.delete(id); else this.selection.add(id);
    this.chosen = null;
    this.light();
    this.panel.render();
  }

  // ---- moving things by hand ------------------------------------------------------------------------------------------------------------------

  /** The pointer went down: on a part that can move the drag moves it, everywhere else it turns the view. A finger moves only what is chosen, else nobody could turn the view. */
  takeHold(info) {
    if (this.tool || this.busy || !this.layout || this.host.idle?.() === false || info.shift || info.ctrl) return;
    const { viewport } = this.host, pick = viewport.pick(info.ndc), leaf = this.layout.leaves.get(pick?.partId);
    if (!leaf || (this.touch && !this.selection.has(leaf.unit))) return;
    const eye = viewport.camera.matrixWorld.elements, n = [eye[8], eye[9], eye[10]], plane = { o: pick.point, n };
    if (this.explode > 0) {
      // in the exploded view the step that is open is changed
      const { steps } = this.layout.asm.explode, at = steps.findIndex(s => s.id === this.step), step = steps[at], share = Math.min(1, this.explode * steps.length - at);
      if (!this.host.canEdit() || !step?.items.includes(leaf.unit) || share < 0.05) return;
      this.grab = { step, from: step.move, plane, share };
    } else {
      if (this.layout.sys.held(leaf.body)) return;
      this.grab = { body: leaf.body, point: apply(invert(this.layout.sys.matrix(leaf.body)), pick.point), plane };
    }
    viewport.navigationOnly = true;
  }

  dragTo(info) {
    const { grab } = this, at = this.host.viewport.rayOnPlane(info.ndc, grab.plane);
    if (!at) return;
    grab.moved = true;
    this.soon(() => {
      if (this.grab !== grab) return;
      if (grab.step) {
        // along the axis of the world the hand follows most (as it looks on the screen); with Shift freely
        const d = scale(sub(at, grab.plane.o), 1 / grab.share), seen = [0, 1, 2].map(i => 1 - grab.plane.n[i] ** 2), way = i => Math.abs(d[i]) / Math.sqrt(seen[i] || 1), main = [1, 2].reduce((a, b) => (way(b) > way(a) ? b : a), 0);
        grab.step.move = add(grab.from, info.shift ? d : d.map((v, i) => (i === main && seen[i] > 1e-3 ? v / seen[i] : 0))).map(v => Number(v.toFixed(3)));
      } else this.layout.sys.pull(grab.body, grab.point, at, info.ray.d);
      this.show(true);
      this.panel.follow();
    });
  }

  /** The hand lets go: what was moved is one step. */
  endGrab(keep) {
    const { grab } = this;
    if (!grab) return;
    if (this.next && this.frame) { const run = this.next; this.next = null; run(); }
    this.grab = null;
    this.host.viewport.navigationOnly = false;
    const { waiting } = this;
    this.waiting = null;
    if (!waiting) { if (grab.moved && keep) this.settled(); return; }
    // somebody else changed the assembly meanwhile: the move goes on top of that
    if (!this.active) return;
    if (!grab.moved || !keep || !this.host.canEdit()) { this.open(waiting); return; }
    const mine = this.layout.keep(), asm = upgraded(waiting), places = new Map(mine.instances.map(i => [i.id, i])), mates = new Map(mine.mates.map(m => [m.id, m]));
    for (const i of asm.instances) { const p = places.get(i.id); if (p) Object.assign(i, { transform: p.transform }, p.inner ? { inner: p.inner } : {}); }
    for (const m of asm.mates) { const own = mates.get(m.id); if (own?.type === m.type) for (const key of MATES[m.type].free) m[key] = own[key]; }
    Promise.resolve(this.take(asm)).then(() => { if (this.layout?.asm === asm) this.write(); });
  }

  /** A slider of a mate: the mechanism goes there; what the value came to. settled() follows when it is let go. */
  drive(id, key, value) {
    const got = this.layout.sys.drive(id, key, value);
    this.show(true);
    this.panel.follow(id);
    return got;
  }

  // ---- the tool at work: a mate, a new connector, an axis, a part to be placed ----------------------------------------------------------------------

  start(tool, text) {
    this.cancel();
    this.tool = tool;
    this.selection.clear();
    this.chosen = null;
    this.host.viewport.clearHover?.();
    this.pressed();
    this.light();
    this.panel.render();
    this.tell(text);
  }

  pressed() { this.ui.toolbar.querySelectorAll('[data-asm-mate]').forEach(b => b.setAttribute('aria-pressed', String(this.tool?.kind === 'mate' && b.dataset.asmMate === this.tool.type))); }

  /** Ends the tool without doing anything. */
  cancel() {
    if (!this.tool) return;
    const placing = !!this.tool.ghost;
    this.tool = null;
    this.pressed();
    this.marks.clear();
    this.say();
    if (this.layout) { if (placing) this.show(); else this.light(); this.panel.render(); }
  }

  /** One step back: the first pick of a mate, then the tool. */
  back() {
    if (this.tool?.a) { this.tool.a = null; this.markTool(); this.tell(t('Asm.Hint.mateA')); } else this.cancel();
  }

  startMate(type) {
    if (!this.host.canEdit() || !this.layout) return;
    if (this.tool?.kind === 'mate' && this.tool.type === type) { this.cancel(); return; }
    this.start({ kind: 'mate', type }, t('Asm.Hint.mateA'));
  }

  /** The connector the pointer means: { leaf, c, frame (as shown), all } or null. */
  under(pick) {
    const leaf = this.layout.leaves.get(pick?.partId), at = leaf && this.shown.get(leaf.id);
    if (!leaf) return null;
    const { viewport } = this.host, p = apply(invert(at.matrix), pick.point), here = viewport.project(pick.point);
    const all = connectorsOn(leaf.part, pick.faceId, leaf.nameOf).filter(Boolean);
    if (!all.length) return null;
    const away = q => { const s = viewport.project(apply(at.matrix, q)); return Math.hypot(s.x - here.x, s.y - here.y); };
    const c = meant(all, edgeNear(leaf.part.mesh, all, p, away), away);
    return { leaf, c, frame: moved(at.matrix, c.frame), dots: all.filter(x => x !== c).map(x => apply(at.matrix, x.frame.o)) };
  }

  toolHover(info) {
    this.soon(() => {
      const { tool } = this;
      if (!tool || !this.layout) return;
      if (tool.kind === 'place') { tool.at = this.placeAt(tool, info.ndc); this.show(); return; }
      tool.under = this.under(this.host.viewport.pick(info.ndc));
      this.markTool();
    });
  }

  markTool() {
    const { tool } = this, u = tool.under;
    this.marks.show({ hover: u?.frame || null, dots: u?.dots || [], picked: tool.a ? [this.frameOf(tool.a)].filter(Boolean) : [] });
  }

  async toolClick(pick) {
    const { tool } = this;
    if (tool.kind === 'place') { this.place(tool); return; }
    if (!pick) { this.back(); return; }
    const u = this.under(pick);
    if (!u) { this.host.status(t('Asm.NoConnector')); return; }
    if (tool.a && u.leaf.unit === tool.a.inst) { this.host.status(t('Asm.SameInstance')); return; }
    if (tool.waits) return;
    tool.waits = true;
    const exact = await this.model.settle(u.c, u.leaf).catch(() => null);
    tool.waits = false;
    if (this.tool !== tool) return;
    if (!exact) { this.host.status(t('Asm.NoConnector')); return; }
    const path = u.leaf.id.slice(u.leaf.unit.length + 1), c = { inst: u.leaf.unit, ...(path ? { path } : {}), ...exact };
    tool.under = null;
    if (tool.kind === 'axis') { this.cancel(); this.edit(a => { const p = a.patterns.find(x => x.id === tool.pattern); if (!p) return false; p.axis = c; return true; }); return; }
    if (tool.kind === 'connector') { this.cancel(); this.pickAgain(tool, c); return; }
    if (!tool.a) { tool.a = c; this.markTool(); this.tell(t('Asm.Hint.mateB')); return; }
    if (tool.type === 'tangent' && !canTouch(tool.a, c)) { this.host.status(t('Asm.NoTangent')); return; }
    this.cancel();
    this.join(tool.type, tool.a, c);
  }

  /** The mate of two connectors, the way that turns the parts least. */
  join(type, a, b) {
    const L = this.layout, world = c => { const leaf = L.leaves.get(c.path ? `${c.inst}/${c.path}` : c.inst); return leaf ? moved(L.matrix(leaf), c.frame) : null; }, A = world(a), B = world(b);
    if (!A || !B) return undefined;
    const mate = { id: uid('m'), type, a, b, dx: 0, dy: 0, offset: 0, ...nearest(A, B, type) };
    this.chosen = mate.id;
    return this.edit(asm => { asm.mates.push(mate); }, { mate: mate.id }).then(done => { if (done && this.layout.failed.has(mate.id)) toast(t('Asm.Conflict.New'), 'warning'); });
  }

  /** Another place for one side of a mate (its face is gone, or it was the wrong one). */
  pickAgain({ mate: id, side }, c) {
    const other = this.layout.asm.mates.find(m => m.id === id)?.[side === 'a' ? 'b' : 'a'];
    if (!other) return;
    if (other.inst === c.inst) { this.host.status(t('Asm.SameInstance')); return; }
    this.chosen = id;
    this.edit(asm => { asm.mates.find(x => x.id === id)[side] = c; }, { mate: id });
  }

  // ---- instances ---------------------------------------------------------------------------------------------------------------------------------

  /** Another part or sub-assembly: chosen in the dialog, then put down with a click. replace: the instance that becomes something else. */
  async insert(replace = null) {
    const what = await chooseInsert(this, replace);
    if (!what || !this.layout) return;
    if (replace) {
      this.edit(a => { const i = a.instances.find(x => x.id === replace); if (!i) return false; for (const key of ['sig', 'of', 'inner', 'flexible', 'configuration']) delete i[key]; Object.assign(i, this.taken(what, a)); return true; });
      return;
    }
    if (!this.layout.asm.instances.length) { this.add(what, I4()); return; }
    const box = boxOf(what.items, x => x.local);
    this.start({ kind: 'place', what, ghost: what.items, foot: box ? [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, box.min[2]] : [0, 0, 0] }, t('Asm.Hint.place'));
    this.tool.at = this.beside(box);
    this.show();
  }

  /** The place beside everything that is there, along x. */
  beside(box) { const all = this.box(); return all && box ? move(all.max[0] - box.min[0] + Math.max(10, (box.max[0] - box.min[0]) * 0.2), 0, 0) : I4(); }

  /** Where the pointer puts a new part: on the ground plane – or, when one looks along it, on the plane through the middle that faces the eye. */
  placeAt(tool, ndc) {
    const { viewport } = this.host, e = viewport.camera.matrixWorld.elements, eye = [e[8], e[9], e[10]], flat = Math.abs(eye[2]) > 0.2, box = this.box();
    const at = viewport.rayOnPlane(ndc, flat ? { o: [0, 0, 0], n: [0, 0, 1] } : { o: box ? scale(add(box.min, box.max), 0.5) : [0, 0, 0], n: eye });
    return at ? move(...sub(at, tool.foot)) : tool.at;
  }

  async place(tool) {
    // a tap has no pointer before it: the part goes where the finger was
    if (this.touch && this.clicked) tool.at = this.placeAt(tool, this.clicked.ndc);
    const { what, at } = tool, more = this.clicked?.shift;
    this.cancel();
    await this.add(what, at);
    if (!more || !this.layout) return;
    this.start({ ...tool, at }, t('Asm.Hint.place'));
    this.show();
  }

  add(what, transform) {
    const id = uid('i');
    return this.edit(a => { a.instances.push({ id, ...this.taken(what, a), fixed: !a.instances.length, transform: stored(transform) }); }).then(done => { if (done) this.select([id]); });
  }

  /** What an instance keeps of the answer of the dialog. */
  taken(what, asm) { return { studio: what.studio, part: what.part, name: this.nameFor(what, asm), ...(what.configuration === undefined ? {} : { configuration: what.configuration }) }; }

  /** Another configuration of the Part Studio for instances: its id, null for Default, undefined for the one that is shown there. */
  configure(ids, configuration) {
    return this.edit(a => { for (const i of a.instances) if (ids.includes(i.id)) { if (configuration === undefined) delete i.configuration; else i.configuration = configuration; } });
  }

  /** "Bolt <3>": the name of the part and the next free number. */
  nameFor(what, asm) {
    const names = new Set(asm.instances.map(i => i.name));
    let n = 1;
    while (names.has(`${what.name} <${n}>`)) n++;
    return `${what.name} <${n}>`;
  }

  /** Copies of instances beside them, free to be mated. */
  duplicate(ids) {
    const units = ids.map(id => this.layout.units.get(id)).filter(u => u && u.kind !== 'missing'), box = boxOf(this.items.filter(x => ids.includes(x.unit)));
    if (!units.length || !box) return;
    const by = move((box.max[0] - box.min[0]) + Math.max(5, (box.max[0] - box.min[0]) * 0.2), 0, 0), made = [];
    this.edit(a => {
      for (const u of units) {
        const { fixed, ...rest } = copy(u.inst), id = uid('i');
        made.push(id);
        a.instances.push({ ...rest, id, name: this.nameFor({ name: String(u.inst.name || u.name).replace(/ <\d+>$/, '') }, a), fixed: false, transform: stored(mul(by, this.layout.sys.matrix(u.id))) });
      }
    }).then(done => { if (done) this.select(made); });
  }

  /** Deletes instances with everything that hangs on them; a copy of a pattern is only left out of it. */
  remove(ids) {
    this.edit(a => {
      const gone = new Set(ids);
      for (const id of ids) {
        const u = this.layout.units.get(id);
        if (!u?.pattern) continue;
        gone.delete(id);
        const p = a.patterns.find(x => x.id === u.pattern);
        p.skip = [...new Set([...(p.skip || []), u.number])];
      }
      // the copies of what goes, go too
      const dead = id => gone.has(id) || [...gone].some(g => id.endsWith('.' + g)), keeps = list => list.filter(id => !dead(id));
      a.instances = a.instances.filter(i => !gone.has(i.id));
      a.mates = a.mates.filter(m => !dead(m.a.inst) && !dead(m.b.inst));
      a.patterns = a.patterns.map(p => ({ ...p, seeds: keeps(p.seeds) })).filter(p => p.seeds.length);
      tidy(a);
      // something has to stand still
      if (a.instances.length && !a.instances.some(i => i.fixed)) a.instances[0].fixed = true;
    });
    this.selection.clear();
  }

  removeMate(id) { this.edit(a => { a.mates = a.mates.filter(m => m.id !== id); tidy(a); }); }

  fix(id) {
    const inst = this.layout.asm.instances.find(i => i.id === id);
    if (inst.fixed && this.layout.asm.instances.filter(i => i.fixed).length < 2) { toast(t('Asm.KeepOne')); return; }
    this.edit(a => { const i = a.instances.find(x => x.id === id); i.fixed = !i.fixed; });
  }

  hide(id) { if (!this.hidden.delete(id)) this.hidden.add(id); this.show(); this.panel.render(); }

  // ---- groups, patterns, relations, positions, steps -------------------------------------------------------------------------------------------------

  /** The chosen instances as the content names them; says what to do when there are too few. */
  chosenInstances(least, text) {
    const ids = [...this.selection].filter(id => this.layout?.units.get(id)?.kind !== 'missing');
    if (ids.length < least) { this.host.status(text); toast(text); return null; }
    return ids;
  }

  addGroup() {
    const items = this.chosenInstances(2, t('Asm.Group.Choose'));
    if (items) this.edit(a => { a.groups.push({ id: uid('g'), items }); });
  }

  addPattern(type) {
    const seeds = this.chosenInstances(1, t('Asm.Pattern.Choose'));
    if (!seeds) return;
    const box = boxOf(this.items.filter(x => seeds.includes(x.unit))), id = uid('p');
    const p = type === 'linear' ? { id, type, seeds, axis: null, along: 'x', count: 3, step: Math.ceil((box.max[0] - box.min[0]) * 1.25), skip: [] } : { id, type, seeds, axis: null, along: 'z', count: 6, step: null, skip: [] };
    this.edit(a => { a.patterns.push(p); }).then(done => { if (done) this.pickAxis(id); });
  }

  /** The direction or axis of a pattern is picked in the view. */
  pickAxis(pattern) { this.start({ kind: 'axis', pattern }, t('Asm.Hint.axis')); }

  addRelation() {
    const { asm } = this.layout, can = key => asm.mates.filter(m => this.layout.canRelate(m, key)), [turns, slides] = [can('angle'), can('offset')], both = asm.mates.find(m => m.type === 'cylindrical');
    const type = turns.length > 1 ? 'gear' : turns.length && slides.some(m => m !== turns[0]) ? 'rack' : both ? 'screw' : slides.length > 1 ? 'linear' : null;
    if (!type) { const text = t('Asm.Relation.Choose'); this.host.status(text); toast(text); return; }
    const a = type === 'screw' ? both : type === 'linear' ? slides[0] : turns[0], b = type === 'screw' ? a : type === 'gear' ? turns[1] : slides.find(m => m !== a);
    const r = { id: uid('r'), type, a: a.id, b: b.id, ratio: type === 'gear' ? -1 : type === 'linear' ? 1 : (type === 'rack' ? 60 : 1.5) / 360, phase: 0 };
    this.edit(x => { this.inPhase(x, r); x.relations.push(r); });
  }

  /** A relation begins from how things stand: nothing jumps when it is made or its ratio changes. */
  inPhase(asm, r) {
    const { a, b, one } = RELATIONS[r.type], value = (id, key) => this.layout.sys.measure(id)?.[key] ?? asm.mates.find(m => m.id === id)?.[key] ?? 0;
    r.phase = Number((value(one ? r.a : r.b, b) - r.ratio * value(r.a, a)).toFixed(7));
  }

  async addPosition() {
    const { positions } = this.layout.asm, name = await window.MatUi.prompt(t('Asm.Position.Name'), { title: t('Asm.Position'), value: t('Asm.Position.Default', positions.length + 1) });
    if (name) this.edit(a => { a.positions.push({ id: uid('q'), name: cut(name, 120), ...placesOf(a) }); });
  }

  /** The same position with the places of now. */
  keepPosition(id) { this.edit(a => { Object.assign(a.positions.find(p => p.id === id), placesOf(a)); }); }

  /** Goes to a named position. Who may not change the assembly sees it all the same. */
  goTo(id) {
    const apply2 = a => {
      const p = a.positions.find(x => x.id === id);
      for (const i of a.instances) if (p.places[i.id]) Object.assign(i, { transform: [...p.places[i.id]] }, p.inner?.[i.id] ? { inner: copy(p.inner[i.id]) } : {});
      for (const m of a.mates) if (p.values?.[m.id]) Object.assign(m, p.values[m.id]);
    };
    if (this.host.canEdit()) this.edit(apply2);
    else { const asm = copy(this.layout.keep()); apply2(asm); this.take(asm); }
  }

  /** One more step of the exploded view: the chosen instances go away from the middle. */
  addStep() {
    const items = this.chosenInstances(1, t('Asm.Step.Choose'));
    if (!items) return;
    const all = boxOf(this.items), own = boxOf(this.items.filter(x => items.includes(x.unit))), d = [0, 1, 2].map(i => (own.min[i] + own.max[i] - all.min[i] - all.max[i]) / 2);
    // the way out: along the axis of the mate that joins the parts to the rest, else to the side they lie on
    const mate = this.layout.asm.mates.find(m => items.includes(m.a.inst) !== items.includes(m.b.inst)), other = mate && this.layout.locate(items.includes(mate.a.inst) ? mate.b : mate.a);
    let way = other ? applyDir(this.layout.sys.matrix(other.leaf.body), other.frame.n) : [0, 1, 2].map((i, _, l) => (i === l.reduce((a, b) => (Math.abs(d[b]) > Math.abs(d[a]) + 1e-6 ? b : a), 2) ? 1 : 0));
    if (dot(way, d) < 0) way = scale(way, -1);
    const far = [0, 1, 2].reduce((s, i) => s + Math.abs(way[i]) * Math.max(all.max[i] - all.min[i], own.max[i] - own.min[i]), 0) * 0.8 + 5;
    const step = { id: uid('x'), items, move: way.map(v => Math.round(v * far * 10) / 10 + 0) };
    this.edit(a => { a.explode.steps.push(step); }).then(done => {
      if (!done) return;
      this.step = step.id;
      this.explode = 1;
      this.range.value = 100;
      this.show();
      this.host.viewport.fit(true);
      this.panel.render();
    });
  }

  // ---- checking ----------------------------------------------------------------------------------------------------------------------------------

  /** Which parts overlap where they really are (the exploded view does not count), marked in the view and listed in the side bar. */
  async interference() {
    if (!this.layout) return;
    this.host.status(t('Asm.Interference.Busy'));
    const { layout } = this, found = await layout.interference().catch(() => null);
    if (this.layout !== layout) return;
    this.say();
    if (!found) { toast(t('Asm.Failed'), 'danger'); return; }
    this.found = found.map(x => ({ ...x, names: [x.a, x.b].map(id => layout.leaves.get(id).name) }));
    // nothing overlaps: what is chosen stays chosen
    if (found.length) this.select([...new Set(found.flatMap(x => [layout.leaves.get(x.a).unit, layout.leaves.get(x.b).unit]))]); else this.panel.render();
    if (found.length) toast(t(found.length === 1 ? 'Asm.Interference.One' : 'Asm.Interference.Some', found.length), 'warning'); else toast(t('Asm.NoInterference'), 'success');
    this.panel.show('found');
  }

  volume(mm3) { return `${fmt(mm3 / Math.pow(this.host.unit(), 3), 2)} ${this.host.units()}³`; }
}

/** Where everything is, for a named position. */
function placesOf(a) {
  const values = {};
  for (const m of a.mates) if (MATES[m.type].free.length) values[m.id] = Object.fromEntries(MATES[m.type].free.map(key => [key, m[key] || 0]));
  // of a flexible sub-assembly also where its parts are in it
  const inner = Object.fromEntries(a.instances.filter(i => i.inner).map(i => [i.id, copy(i.inner)]));
  return { places: Object.fromEntries(a.instances.map(i => [i.id, i.transform])), values, inner };
}

/** A mesh moved by a matrix: its triangles, normals and edges. */
export function moveMesh(mesh, M) {
  const put = (from, fn) => { const out = new Float32Array(from.length); for (let i = 0; i < from.length; i += 3) out.set(fn(M, [from[i], from[i + 1], from[i + 2]]), i); return out; };
  return { ...mesh, positions: put(mesh.positions, apply), normals: mesh.normals ? put(mesh.normals, applyDir) : mesh.normals, edges: mesh.edges ? { ...mesh.edges, pos: put(mesh.edges.pos, apply) } : mesh.edges };
}
