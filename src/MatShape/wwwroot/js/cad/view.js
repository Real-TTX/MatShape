/* MatShape – how the view looks, kept on this device: its colours, the display mode, the planes, the list at the side, folded panels, and the 3D mouse. None of it is part of the model,
   so none of it asks the kernel. */

import { SpaceMouse, SPEEDS, isSupported as spaceMouseSupported } from './spacemouse.js';
import { DISPLAY_MODES } from './viewport.js';
import { menu } from './menu.js';
import { readLocal, t, toast, writeLocal } from './util.js';

export function createView(app) {
  const { root, $, state, viewport } = app;

  // ---- how the parts are drawn (the display button): one of the modes, and two switches; kept on this device ----------------

  const LOOKS = { shaded: 'shaded', 'shaded-plain': 'cube', hidden: 'view-iso', lines: 'wireframe', wireframe: 'outline', ghost: 'eye' };
  const displayMenu = menu('ms-display-menu', [...DISPLAY_MODES.map(m => [m, LOOKS[m] || 'cube', t('View.Display.' + m)]), null, ['perspective', 'view-front', t('View.Perspective')], ['shadow', 'section', t('View.Shadow')]], name => {
    if (name === 'perspective') { viewport.setPerspective(!viewport.perspective); writeLocal('viewPerspective', viewport.perspective); } else if (name === 'shadow') { viewport.setShadow(!viewport.shadow); writeLocal('viewShadow', viewport.shadow); } else { writeLocal('viewDisplay', name); setDisplay(name); return; }
    mark();
  });
  displayMenu.setAttribute('aria-label', t('View.Display'));

  /** Another display mode for now (a view with a name brings its own): the one that was chosen in the menu comes back with the page. */
  function setDisplay(mode) {
    state.display = mode;
    viewport.setDisplay(mode);
    mark();
  }

  /** The menu says what is on. */
  function mark() {
    const on = { [state.display]: true, perspective: viewport.perspective, shadow: viewport.shadow };
    displayMenu.querySelectorAll('[data-item]').forEach(b => { b.setAttribute('role', DISPLAY_MODES.includes(b.dataset.item) ? 'menuitemradio' : 'menuitemcheckbox'); b.setAttribute('aria-checked', String(!!on[b.dataset.item])); });
  }
  viewport.setPerspective(!!readLocal('viewPerspective'));
  viewport.setShadow(readLocal('viewShadow') !== false);
  setDisplay(DISPLAY_MODES.includes(readLocal('viewDisplay')) ? readLocal('viewDisplay') : 'shaded');

  function toggleSide(force) {
    const open = force ?? root.classList.contains('is-side-closed');
    root.classList.toggle('is-side-closed', !open);
    $('[data-action="side"]')?.setAttribute('aria-expanded', String(open));
    setTimeout(() => viewport.resize(), 220);
  }
  if (window.matchMedia('(max-width: 720px)').matches) toggleSide(false);

  function togglePlanes() {
    state.planes = !state.planes;
    $('[data-action="planes"]')?.setAttribute('aria-pressed', String(state.planes));
    viewport.setPlanes(state.result?.planes, state.planes);
  }

  // ---- the colour scheme of the view ---------------------------------------------------------------------------------------

  function applyTheme(name) {
    viewport.setTheme(name);
    document.querySelectorAll('#ms-theme-menu [data-view-theme]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.viewTheme === viewport.themeName)));
    // edges and sketches are drawn in the new colours, from the same result
    if (state.result) app.redraw();
    if (state.mode === 'sketch') app.sketch.sketcher.draw();
  }
  applyTheme(readLocal('viewTheme') || 'auto');
  document.getElementById('ms-theme-menu')?.addEventListener('click', e => {
    const item = e.target.closest('[data-view-theme]');
    if (!item) return;
    writeLocal('viewTheme', item.dataset.viewTheme);
    applyTheme(item.dataset.viewTheme);
  });
  // the theme of the app changes the colours of the edges
  new MutationObserver(() => { applyTheme(viewport.themeName); app.viewCube.build(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => viewport.applyDisplay());

  // ---- the 3D mouse (SpaceMouse through WebHID): connected once by the person, opened by itself after that ------------------

  const spaceButton = $('[data-action="spacemouse"]');
  const spaceMenu = document.getElementById('ms-spacemouse-menu');
  const spaceMouse = new SpaceMouse({
    navigate: (motion, seconds) => viewport.navigate(motion, seconds),
    // the buttons: the two of every model (left: isometric, right: fit), the view keys of the larger ones (T, R, F)
    button: index => {
      const views = { 0: 'iso', 2: 'top', 4: 'right', 5: 'front' };
      if (index === 1) viewport.fit();
      else if (views[index]) viewport.setView(views[index]);
    },
    changed: device => {
      spaceButton?.setAttribute('aria-pressed', String(!!device));
      showSpaceMenu();
      if (device) toast(t('SpaceMouse.Connected', spaceMouse.name), 'success');
    },
  });
  spaceMouse.speed = SPEEDS[readLocal('spaceMouse.speed')] || 1;
  spaceMouse.mode = readLocal('spaceMouse.mode') === 'camera' ? 'camera' : 'object';

  function showSpaceMenu() {
    if (!spaceMenu) return;
    spaceMenu.querySelector('[data-spacemouse="connect"]').hidden = spaceMouse.connected;
    spaceMenu.querySelector('[data-spacemouse="disconnect"]').hidden = !spaceMouse.connected;
    spaceMenu.querySelectorAll('[data-spacemouse-speed]').forEach(b => b.setAttribute('aria-checked', String((readLocal('spaceMouse.speed') || 'normal') === b.dataset.spacemouseSpeed)));
    spaceMenu.querySelectorAll('[data-spacemouse-mode]').forEach(b => b.setAttribute('aria-checked', String(spaceMouse.mode === b.dataset.spacemouseMode)));
  }

  if (spaceMouseSupported() && spaceButton) {
    spaceButton.hidden = false;
    showSpaceMenu();
    spaceMouse.reconnect().catch(() => {});
    spaceMenu?.addEventListener('click', async e => {
      const item = e.target.closest('[data-spacemouse], [data-spacemouse-speed], [data-spacemouse-mode]');
      if (!item) return;
      if (item.dataset.spacemouse === 'connect') {
        // the browser asks which device (this click is the gesture it needs)
        try { if (!await spaceMouse.connect()) return; } catch (err) { console.warn('MatShape: 3D mouse', err); toast(t('SpaceMouse.Failed'), 'danger'); }
      } else if (item.dataset.spacemouse === 'disconnect') {
        await spaceMouse.disconnect();
      } else if (item.dataset.spacemouseSpeed) {
        writeLocal('spaceMouse.speed', item.dataset.spacemouseSpeed);
        spaceMouse.speed = SPEEDS[item.dataset.spacemouseSpeed] || 1;
      } else if (item.dataset.spacemouseMode) {
        writeLocal('spaceMouse.mode', item.dataset.spacemouseMode);
        spaceMouse.mode = item.dataset.spacemouseMode;
      }
      showSpaceMenu();
    });
  }

  // ---- folding a dialog away (the sketch panel and the feature dialog) -----------------------------------------------------

  function fold(section, folded) {
    section.classList.toggle('is-folded', folded);
    const button = section.querySelector('[data-fold]');
    button?.setAttribute('aria-expanded', String(!folded));
    button?.querySelector('use')?.setAttribute('href', '#mat-i-' + (folded ? 'chevron-down' : 'chevron-up'));
  }
  root.querySelectorAll('[data-collapsible]').forEach(section => {
    const name = section.hasAttribute('data-sketch-panel') ? 'sketch' : 'dialog';
    fold(section, readLocal('fold.' + name) === true);
    section.querySelector('[data-fold]')?.addEventListener('click', () => {
      const folded = !section.classList.contains('is-folded');
      fold(section, folded);
      writeLocal('fold.' + name, folded);
    });
  });

  return { toggleSide, togglePlanes, setDisplay, mark };
}
