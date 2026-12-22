/* MatShape – the tips of the tools: what a tool is called, its key and what it is for. One box for the page: the tips of the toolkit are drawn inside their button and would be cut off by a
   toolbar that hides what does not fit. A finger has no tips; the opened toolbar shows the names instead (toolbar.js). */

import { el, t } from './util.js';

const ZONES = '.ms-tools, .ms-viewtools', WAIT = 420, NEXT = 500;

/** A key as caps: "Shift+S" -> two of them; '/' stands between two ways. */
export function keyCaps(key) {
  if (!key) return null;
  return el('span', { class: 'ms-caps' }, key.split(' / ').flatMap((way, i) => [i ? ' / ' : null, ...way.split('+').map(k => el('kbd', null, { Space: t('Keys.Space'), Ctrl: t('Keys.Ctrl'), Del: t('Keys.Del') }[k] || k))]));
}

/** The first sentence, of a long one what stands before the colon: a tip is read in passing, the rest stands in the search and in the help of the dialog. */
export function firstSentence(text) {
  const first = /^.*?[.!?](?=\s|$)/s.exec(text || '')?.[0] || text || '', short = first.length > 90 && /^.{20,}?(?=[:;])/s.exec(first)?.[0];
  return short ? short + '.' : first;
}

export function createTips(app) {
  const box = el('div', { class: 'ms-tip', role: 'tooltip', id: 'ms-tip', hidden: true });
  let of = null, timer = 0, closed = 0;
  document.body.append(box);

  function show(b) {
    of = b;
    const c = app.commands.about(b), help = firstSentence(c.help);
    if (!c.name) return;
    box.replaceChildren(el('div', { class: 'ms-tip__head' }, el('strong', null, c.name), keyCaps(c.key)), ...(help && help !== c.name ? [el('p', null, help)] : []));
    box.hidden = false;
    const r = b.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, aside = b.closest('.ms-viewtools');
    // below a toolbar, beside the buttons at the edge of the view, always inside the window
    let x = aside ? r.left - w - 8 : r.left + r.width / 2 - w / 2, y = aside ? r.top + r.height / 2 - h / 2 : r.bottom + 8;
    if (!aside && y + h > innerHeight - 8) y = r.top - h - 8;
    x = Math.max(8, Math.min(innerWidth - w - 8, x)); y = Math.max(8, Math.min(innerHeight - h - 8, y));
    box.style.left = x + 'px'; box.style.top = y + 'px';
    b.setAttribute('aria-describedby', box.id);
  }

  function hide() {
    clearTimeout(timer);
    if (!box.hidden) closed = performance.now();
    of?.removeAttribute('aria-describedby');
    of = null;
    box.hidden = true;
  }

  const buttonAt = e => { const b = e.target.closest?.('button, a, [data-tip]'); return b?.closest(ZONES) && b.getAttribute('aria-expanded') !== 'true' ? b : null; };
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const b = buttonAt(e);
    if (b === of) return;
    hide();
    // once one is read the next come at once
    if (b) { of = b; timer = setTimeout(() => show(b), performance.now() - closed < NEXT ? 60 : WAIT); }
  });
  document.addEventListener('focusin', e => { const b = buttonAt(e); if (b && b.matches(':focus-visible')) { hide(); of = b; timer = setTimeout(() => show(b), WAIT); } });
  document.addEventListener('focusout', hide);
  for (const name of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(name, hide, { capture: true, passive: true });

  return { hide };
}
