/* MatShape – the tabs at the foot: Part Studios, drawings, assemblies. The server makes, moves and deletes them; the store knows them (saving.js). A tab is dragged to its place with the
   mouse or a finger, a double click renames it, the right button (or a finger that rests) opens its menu – also of a tab that is not open. When there are more tabs than room, a button at
   the left lists them all. */

import { kindOf } from './content.js';
import { fillMenu, menu, openMenuAt } from './menu.js';
import { askName } from './tree-ask.js';
import { dragLabel, draggable } from './tree-drag.js';
import { el, icon, t, toast } from './util.js';

const ICONS = { drawing: 'drawing', assembly: 'assembly', studio: 'studio' };
const DELETE = { drawing: 'Tabs.DeleteDrawing', assembly: 'Tabs.DeleteAssembly', studio: 'Tabs.DeleteConfirm' };

export function createTabs(app) {
  const { ui, state, canEdit } = app, list = ui.tabs;
  const { store, net } = app.saving;
  let target = null, held = false;

  const tabMenu = menu('ms-tab-menu', [], () => {}), allMenu = menu('ms-tabs-menu', [], () => {});
  allMenu.classList.add('ms-tabsmenu');
  menu('ms-add-menu', [['studio', 'studio', t('Tabs.NewStudio')], ['drawing', 'drawing', t('Tabs.NewDrawing')], ['assembly', 'assembly', t('Tabs.NewAssembly')]], kind => add(kind));

  // the button for all of them, only while some are out of sight
  const all = el('button', { type: 'button', class: 'ms-tab__more ms-tabsbar__all', 'data-menu-toggle': 'ms-tabs-menu', 'aria-haspopup': 'menu', 'aria-label': t('Tabs.All'), 'data-tip': t('Tabs.All'), 'data-tip-align': 'start', hidden: true, onclick: () => fillAll() }, icon('list'));
  list.before(all);
  const fit = () => { const over = list.scrollWidth > list.clientWidth + 1; if (all.hidden === over) all.hidden = !over; };
  new ResizeObserver(fit).observe(list);

  // ---- the tabs ------------------------------------------------------------------------------------------------------------

  const nodeOf = id => list.querySelector(`[data-tab="${id}"]`);

  function render() {
    // a tab that is in the hand stays where it is; it is drawn when it is let go
    if (held) return;
    const focused = list.contains(document.activeElement) ? document.activeElement.closest('[data-tab]')?.dataset.tab : null;
    list.replaceChildren(...store.tabs().map(s => {
      const active = state.studio?.id === s.id;
      const tab = el('div', { class: 'ms-tab' + (active ? ' is-active' : ''), role: 'presentation', 'data-tab': s.id },
        el('button', { type: 'button', class: 'ms-tab__btn', role: 'tab', 'aria-selected': String(active), tabindex: active ? '0' : '-1', title: s.name }, icon(ICONS[kindOf(s.content)]), el('span', null, s.name)));
      if (active && canEdit()) tab.append(el('button', { type: 'button', class: 'ms-tab__more', 'data-menu-toggle': 'ms-tab-menu', 'aria-haspopup': 'menu', 'aria-label': t('Tabs.Actions', s.name), onclick: () => prepare(s.id) }, icon('chevron-up')));
      return tab;
    }));
    // the open tab is in sight when there are more tabs than room
    list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focused) nodeOf(focused)?.firstChild.focus({ preventScroll: true });
    fit();
  }

  const tabOf = e => { const id = Number(e.target.closest('[data-tab]')?.dataset.tab); return store.tabs().find(s => s.id === id); };
  list.addEventListener('click', e => { const s = !e.target.closest('.ms-tab__more') && tabOf(e); if (s && s.id !== state.studio?.id) app.openStudio(s.id); });
  list.addEventListener('dblclick', e => { const s = !e.target.closest('.ms-tab__more') && tabOf(e); if (s && canEdit()) rename(s); });
  list.addEventListener('contextmenu', e => {
    const s = tabOf(e);
    if (!s || !canEdit()) return;
    e.preventDefault();
    if (e.pointerType !== 'touch') openMenu(s, e.button === 2 ? e.clientX : nodeOf(s.id).getBoundingClientRect().left + 8);
  });
  list.addEventListener('wheel', e => { if (!e.deltaX && list.scrollWidth > list.clientWidth) { list.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  list.addEventListener('keydown', e => {
    const s = tabOf(e), tabs = store.tabs(), at = tabs.findIndex(x => x.id === s?.id);
    if (!s || e.target.closest('.ms-tab__more') || e.ctrlKey || e.metaKey) return;
    const go = i => nodeOf(tabs[Math.max(0, Math.min(tabs.length - 1, i))].id).firstChild.focus();
    const keys = {
      ArrowLeft: () => (e.altKey ? canEdit() && place(s.id, at - 1) : go(at - 1)), ArrowRight: () => (e.altKey ? canEdit() && place(s.id, at + 1) : go(at + 1)), Home: () => go(0), End: () => go(tabs.length - 1),
      F2: () => canEdit() && rename(s), Delete: () => canEdit() && remove(s), ContextMenu: () => canEdit() && openMenu(s, nodeOf(s.id).getBoundingClientRect().left + 8),
    };
    const key = e.shiftKey && e.key === 'F10' ? 'ContextMenu' : e.key;
    if (!Object.hasOwn(keys, key)) return;
    e.preventDefault();
    e.stopPropagation();
    keys[key]();
  });

  // ---- the menus -----------------------------------------------------------------------------------------------------------

  function prepare(id) {
    target = id;
    const tabs = store.tabs(), at = tabs.findIndex(s => s.id === id);
    fillMenu(tabMenu, [
      ['rename', 'type', t('Tabs.Rename'), false, { key: 'F2' }],
      ['duplicate', 'copy', t('Tabs.Duplicate')],
      null,
      ['left', 'chevron-left', t('Tabs.MoveLeft'), false, { disabled: at <= 0 }],
      ['right', 'chevron-right', t('Tabs.MoveRight'), false, { disabled: at >= tabs.length - 1 }],
      null,
      ['delete', 'trash', t('Tabs.Delete'), true, { disabled: tabs.length <= 1 }],
    ], onMenu);
  }

  let opened = 0;
  function openMenu(s, x) {
    // the key for the menu comes twice, as a key and as the event of the browser
    if (performance.now() - opened < 250) return;
    opened = performance.now();
    prepare(s.id);
    openMenuAt(tabMenu, x, nodeOf(s.id).getBoundingClientRect().top, () => nodeOf(s.id)?.firstChild);
  }

  const fillAll = () => fillMenu(allMenu, store.tabs().map(s => [String(s.id), ICONS[kindOf(s.content)], s.name, false, { checked: s.id === state.studio?.id }]), id => app.openStudio(Number(id)));

  function onMenu(action) {
    const tabs = store.tabs(), at = tabs.findIndex(x => x.id === target), s = tabs[at];
    if (!s) return;
    if (action === 'rename') rename(s);
    else if (action === 'duplicate') duplicate(s);
    else if (action === 'delete') remove(s);
    else place(s.id, at + (action === 'left' ? -1 : 1));
  }

  // ---- what is done with them ----------------------------------------------------------------------------------------------

  async function rename(s) {
    const name = await askName(t('Tabs.RenameLabel'), t('Tabs.Rename'), s.name);
    if (!name) return;
    try {
      const answer = await net.ask('PATCH', `/live/studios/${s.id}`, { name });
      store.rename(s.id, answer.name);
      if (state.studio.id === s.id) state.studio = store.tab(s.id);
      render();
    } catch { toast(t('Tabs.Failed'), 'danger'); }
  }

  async function duplicate(s) {
    if (!await app.leave()) return;
    try {
      // the server copies what it has: the last changes have to be there first
      await store.flush([s.id]);
      if (store.waiting(s.id)) { toast(t('Tabs.NotSavedYet'), 'warning'); return; }
      const made = await net.ask('POST', `/live/studios/${s.id}/duplicate`);
      store.add(made);
      await app.openStudio(made.id);
    } catch { toast(t('Tabs.Failed'), 'danger'); }
  }

  /** The tabs that show another one: drawings of it, assemblies with its parts. */
  const showing = id => store.tabs().filter(s => s.id !== id && (function names(v) { return !!v && typeof v === 'object' && Object.entries(v).some(([k, x]) => ((k === 'source' || k === 'studio') && Number(x) === id) || names(x)); })(s.content.drawing || s.content.assembly));

  async function remove(s) {
    if (store.tabs().length <= 1) { toast(t('Tabs.LastOne'), 'warning'); return; }
    if (s.id === state.studio?.id && !await app.leave()) return;
    const users = showing(s.id).map(x => x.name), text = t(DELETE[kindOf(s.content)], s.name) + (users.length ? ' ' + t('Tabs.DeleteUsed', users.join(', ')) : '');
    if (!await window.MatUi.confirm(text, { danger: true, ok: t('Tabs.Delete') })) return;
    try {
      const at = store.tabs().findIndex(x => x.id === s.id), was = state.studio?.id === s.id;
      await net.ask('DELETE', `/live/studios/${s.id}`);
      store.remove(s.id);
      // the one beside it comes in its place
      if (was) { const tabs = store.tabs(); await app.openStudio(tabs[Math.min(at, tabs.length - 1)].id); } else render();
    } catch { toast(t('Tabs.Failed'), 'danger'); }
  }

  let moving = Promise.resolve();

  /** Puts a tab at another place: at once on the screen; the server moves one place at a time, one move after the other. */
  function place(id, to) {
    const real = store.tabs().map(s => s.id), from = real.indexOf(id), wanted = real.filter(x => x !== id);
    if (from < 0 || to < 0 || to >= real.length || to === from) return;
    wanted.splice(to, 0, id);
    store.order(wanted);
    render();
    nodeOf(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    moving = moving.then(async () => {
      const step = Math.sign(to - from);
      try {
        for (let i = from; i !== to; i += step) {
          await net.ask('POST', `/live/studios/${id}/move`, { step });
          [real[i], real[i + step]] = [real[i + step], real[i]];
        }
      } catch {
        store.order(real);
        render();
        toast(t('Tabs.Failed'), 'danger');
      }
    });
  }

  draggable(list, e => {
    const s = tabOf(e), node = s && nodeOf(s.id);
    if (!s || !canEdit() || e.target.closest('.ms-tab__more')) return null;
    let line, label, to = null;
    return {
      begin() {
        held = true;
        node.classList.add('is-moving');
        line = el('span', { class: 'ms-tabsbar__drop', hidden: true });
        list.append(line);
        label = dragLabel();
      },
      move(x, y) {
        const tabs = [...list.querySelectorAll('[data-tab]')], from = tabs.indexOf(node), before = tabs.findIndex(n => { const b = n.getBoundingClientRect(); return x < b.left + b.width / 2; }), at = before < 0 ? tabs.length : before;
        to = at > from ? at - 1 : at;
        line.hidden = to === from;
        line.style.left = (at < tabs.length ? tabs[at].offsetLeft : tabs.at(-1).offsetLeft + tabs.at(-1).offsetWidth) + 'px';
        label.show(x, y - 60, s.name);
      },
      drop() { held = false; if (to !== null) place(s.id, to); },
      end() { held = false; line.remove(); label.remove(); node.classList.remove('is-moving'); render(); },
    };
  }, { axis: 'x', scroller: () => list, rest: e => { const s = tabOf(e); if (s && canEdit()) openMenu(s, e.clientX); } });

  /** A new tab: a Part Studio, a drawing (of the open Part Studio, or with the settings given) or an assembly. */
  async function add(kind = 'studio', drawing = null) {
    if (!await app.leave()) return;
    try {
      const tabs = store.tabs(), count = tabs.filter(s => kindOf(s.content) === kind).length + 1;
      const name = kind === 'drawing' ? t('Tabs.DrawingName', count) : kind === 'assembly' ? t('Tabs.AssemblyName', count) : undefined;
      const source = state.kind === 'studio' || state.kind === 'assembly' ? state.studio?.id : tabs.find(s => kindOf(s.content) === 'studio')?.id;
      const studio = await net.create(name, kind);
      if (kind === 'drawing') {
        const content = { ...studio.content, drawing: drawing || { source } };
        studio.revision = (await net.save(studio.id, studio.revision, content)).revision;
        studio.content = content;
      }
      store.add(studio);
      await app.openStudio(studio.id);
      if (kind === 'studio') app.viewport.fit(true);
    } catch { toast(t('Tabs.Failed'), 'danger'); }
  }

  return { render, add };
}
