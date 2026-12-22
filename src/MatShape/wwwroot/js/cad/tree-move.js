/* MatShape – moving features in the list: dragged with the mouse or a finger (tree-drag.js), or step by step with the keyboard and the menu, and the rollback bar the same way.
   A feature may be put in front of something it uses, as in OnShape: it fails there and says so in its row, one step back undoes it, and often it is only the first of two moves. So
   nothing is refused, but it is shown while the row is still in the hand: the line turns red, the features that belong together are marked, and the label names the first of them. */

import { barPlace, dropPlace, move, rollTo, stepOf } from './tree-edit.js';
import { dragLabel, draggable } from './tree-drag.js';
import { linksIn, tooEarly } from './tree-refs.js';
import { nameOf } from './tree-rows.js';
import { el, t } from './util.js';

/** tree: { list, rows() -> the rows that are seen (dropPlace, each with its node), rowOf(target), pick(row) -> { ids, whole }, movable(), closed() -> Set, ended(run), busy(on), say(text), rest(e) }. */
export function createTreeMove(app, tree) {
  const { state } = app, { list } = tree;

  /** What an order breaks that is in order now: [{ id, uses }]. */
  function broken(content, links, before) {
    const known = new Map(before.map(x => [x.id, new Set(x.uses)]));
    return tooEarly(content.features.map(f => f.id), links).map(x => ({ id: x.id, uses: x.uses.filter(u => !known.get(x.id)?.has(u)) })).filter(x => x.uses.length);
  }

  const named = id => { const f = state.content.features.find(x => x.id === id); return f ? nameOf(f) : id; };
  const warning = bad => (bad.length ? t(bad.length === 1 ? 'Tree.Breaks' : 'Tree.BreaksMore', named(bad[0].id), named(bad[0].uses[0]), bad.length - 1) : '');

  /** The content after a move, to look at (only the list is new). */
  const tried = (ids, place) => { const c = { ...state.content, features: state.content.features.map(f => ({ ...f })) }; move(c, ids, place); return c; };
  const sameList = c => c.rollback === state.content.rollback && c.features.every((f, i) => f.id === state.content.features[i].id && (f.folder || null) === (state.content.features[i].folder || null));

  // ---- dragging ------------------------------------------------------------------------------------------------------------

  function start(e) {
    if (e.target.closest('button, input') || !tree.movable()) return null;
    const row = tree.rowOf(e.target);
    if (!row || row.kind === 'plain') return null;
    return row.kind === 'bar' ? dragBar(row) : dragRows(row);
  }

  /** What both have in common: the line where it goes, the label beside the pointer, the rows at rest. */
  function session(nodes, place, show) {
    let line, label, rects = [], last, order = [];
    return {
      begin() {
        tree.busy(true);
        order = state.content.features.map(f => f.id);
        line = el('li', { class: 'ms-tree__drop', role: 'presentation', hidden: true });
        list.append(line);
        label = dragLabel();
        // the rows stand still while something is dragged: they are measured once, against the list (it may be scrolled)
        const top = list.getBoundingClientRect().top;
        rects = tree.rows().filter(r => r.kind !== 'plain').map(r => { const b = r.node.getBoundingClientRect(); return { ...r, top: b.top - top, bottom: b.bottom - top }; });
        nodes().forEach(n => n.classList.add('is-moving'));
        list.classList.add('is-dragging');
      },
      move(x, y) {
        const to = place(rects, y - list.getBoundingClientRect().top), key = JSON.stringify(to);
        if (key !== last) {
          last = key;
          list.querySelectorAll('.is-needed, .is-into').forEach(n => n.classList.remove('is-needed', 'is-into'));
          this.said = to && show(to, line);
          line.hidden = !to || !!to.into || !!this.said?.stays;
          if (to) line.style.top = to.y + 'px';
          line.classList.toggle('is-inside', !!to?.inside);
          line.classList.toggle('is-bad', !!this.said?.bad);
        }
        // beside the list, where it covers no row
        label.show(Math.max(x, list.getBoundingClientRect().right), y, this.said?.text || '', this.said?.bad ? 'bad' : '');
        this.to = to;
      },
      /** The feature it comes in front of: when somebody else deleted that one meanwhile, the next one behind it. */
      before() { return order.slice(order.indexOf(this.to.before)).find(id => state.content.features.some(f => f.id === id)) ?? null; },
      end() {
        line?.remove();
        label?.remove();
        list.classList.remove('is-dragging');
        list.querySelectorAll('.is-moving, .is-needed, .is-into').forEach(n => n.classList.remove('is-moving', 'is-needed', 'is-into'));
        tree.busy(false);
      },
    };
  }

  function dragRows(row) {
    let chosen, links, before, title;
    const nodeOf = id => list.querySelector(`[data-feature="${CSS.escape(id)}"]`);
    const run = session(
      () => [...chosen.ids.map(nodeOf), ...chosen.whole.map(id => list.querySelector(`[data-folder="${CSS.escape(id)}"]`))].filter(Boolean),
      (rects, y) => dropPlace(rects, y, chosen.whole.length > 0),
      to => {
        const next = tried(chosen.ids, { ...to, whole: chosen.whole }), bad = broken(next, links, before);
        for (const x of bad) for (const id of [x.id, ...x.uses]) if (!chosen.ids.includes(id)) nodeOf(id)?.classList.add('is-needed');
        if (to.into) list.querySelector(`[data-folder="${CSS.escape(to.into)}"]`)?.classList.add('is-into');
        return { text: warning(bad) || title, bad: bad.length > 0, stays: sameList(next) };
      });
    const { begin } = run;
    run.begin = () => {
      chosen = tree.pick(row);
      links = linksIn(state.content);
      before = tooEarly(state.content.features.map(f => f.id), links);
      title = chosen.ids.length === 1 ? named(chosen.ids[0]) : t('Tree.ManyCount', chosen.ids.length);
      begin.call(run);
    };
    run.drop = () => { if (run.to && !run.said?.stays) moveTo(chosen, { ...run.to, before: run.to.before && run.before() }, run.said?.bad ? run.said.text : ''); };
    return run;
  }

  function dragBar(row) {
    const run = session(() => [row.node], barPlace, to => {
      const { features, rollback } = state.content, at = to.before === null ? features.length : features.findIndex(f => f.id === to.before);
      return { text: at ? t('Tree.RollbackAt', nameOf(features[at - 1])) : t('Tree.RollbackBar'), stays: at === (rollback ?? features.length) };
    });
    run.drop = () => { if (!run.to || run.said?.stays) return; const before = run.to.before && run.before(); tree.ended(() => app.change(c => rollTo(c, before))); };
    return run;
  }

  // ---- the move itself -----------------------------------------------------------------------------------------------------

  /** Moves the chosen features to a place, and says what it breaks (the rows say it to who sees them). */
  function moveTo({ ids, whole }, place, says) {
    return tree.ended(async () => {
      await app.change(c => move(c, ids, { ...place, whole }));
      tree.say([t('Tree.Moved', ids.length === 1 ? named(ids[0]) : t('Tree.ManyCount', ids.length)), says].filter(Boolean).join(' '));
    });
  }

  const steps = ({ ids, whole }, way) => stepOf(state.content, ids, way, { closed: tree.closed(), whole });

  /** One step up (-1) or down (1). */
  function step(chosen, way) {
    const place = steps(chosen, way);
    if (!place) return;
    const features = state.content.features, links = linksIn(state.content);
    moveTo(chosen, place, warning(broken(tried(chosen.ids, { ...place, whole: chosen.whole }), links, tooEarly(features.map(f => f.id), links))));
  }

  /** The bar one feature up or down; behind a closed folder it goes with one step. */
  function stepBar(way) {
    const { features, rollback } = state.content, rows = tree.rows().filter(r => r.kind === 'feature' || (r.kind === 'folder' && !r.open));
    const at = rollback ?? features.length, starts = rows.map(r => features.findIndex(f => f.id === (r.first ?? r.id))).concat(features.length);
    const next = way < 0 ? starts.findLast(i => i < at) : starts.find(i => i > at);
    if (next !== undefined) tree.ended(() => app.change(c => rollTo(c, features[next]?.id ?? null)));
  }

  const drag = draggable(list, start, { scroller: () => list.closest('.ms-side'), rest: e => tree.rest(e) });

  return { step, stepBar, can: (chosen, way) => !!steps(chosen, way), get active() { return drag.active; } };
}
