/* MatShape without a network – small on purpose.
   - A page of the app shows "Offline" in the top bar while the device has no network (a click tries again), and when there is one how many models still have changes that wait on this
     device (a click opens the first: the editor sends them). They are sent only by the editor, so somebody who modelled offline must not take them for saved. A model that is gone, or no
     longer shared, cannot take its changes any more: they are offered as files.
   - The offline page (offline.html, shown by the service worker when a page cannot be loaded) tries again by itself as soon as the network is back, and by a button.
   - The editor works offline by itself (app.js: the last copy of the model from the service worker, and the changes wait on this device until the network is back). */
(function () {
  'use strict';

  var root = document.documentElement;
  var TEXTS = (function () { try { return JSON.parse(document.getElementById('ms-texts').textContent); } catch (e) { return {}; } })();
  function t(key) { return TEXTS[key] || key; }

  // the top bar of an app page
  var mark = document.getElementById('ms-offline');
  var waiting = [];
  function show(text, title) { mark.hidden = !text; mark.querySelector('[data-offline-text]').textContent = text; mark.title = title; }
  function badge() {
    if (navigator.onLine === false) { show(t('Js.Offline.Badge'), t('Js.Offline.Now')); return; }
    show('', '');
    var user = root.getAttribute('data-user');
    if (!user) { return; }
    import('/js/cad/disk.js').then(function (disk) { return disk.waiting(user); }).then(function (found) {
      waiting = found.models;
      if (waiting.length && navigator.onLine) { show(t('Js.Offline.Waiting').replace('{0}', waiting.length), t('Js.Offline.WaitingTip')); }
    }).catch(function () { /* the storage is off: then nothing waits in it */ });
  }

  /** Opens the first of the models that can be opened; when none can, their changes can still be downloaded, and thrown away after that. */
  function openWaiting(models) {
    if (!models.length) { rescue(waiting[0]); return; }
    var address = '/Models/Studio/' + models[0];
    fetch(address, { cache: 'no-store' }).then(function (r) { return r.status === 404; }, function () { return false; }).then(function (gone) {
      if (gone) { openWaiting(models.slice(1)); } else { location.assign(address); }
    });
  }

  function rescue(model) {
    var user = root.getAttribute('data-user');
    Promise.all([import('/js/cad/disk.js'), import('/js/cad/content.js'), import('/js/cad/util.js')]).then(function (modules) {
      var disk = modules[0], content = modules[1], util = modules[2];
      return disk.waitingIn(user, model).then(function (tabs) {
        var names = tabs.map(function (tab) { return tab.name; }).join(', ');
        return window.MatUi.confirm(t('Js.Offline.Lost').replace('{0}', names), { title: t('Js.Offline.LostTitle'), ok: t('Js.Save.Download') }).then(function (yes) {
          if (!yes) { return false; }
          tabs.forEach(function (tab) { util.download(util.fileName(tab.name, 'matshape.json'), content.tabFile(tab.units, tab.content), 'application/json'); });
          return window.MatUi.confirm(t('Js.Offline.LostDrop').replace('{0}', names), { title: t('Js.Save.Discard'), ok: t('Js.Save.Discard'), danger: true });
        }).then(function (yes) { return yes ? disk.drop(tabs.map(function (tab) { return tab.key; })).then(badge) : undefined; });
      });
    }).catch(function (error) { console.warn('MatShape: the changes could not be read', error); });
  }

  if (mark) {
    mark.addEventListener('click', function () { if (navigator.onLine === false) { badge(); } else if (waiting.length) { openWaiting(waiting); } else { location.reload(); } });
    window.addEventListener('online', badge);
    window.addEventListener('offline', badge);
    badge();
  }

  // the offline page
  var page = document.getElementById('ms-offline-page');
  if (page) {
    var lang = (root.getAttribute('lang') || '').slice(0, 2);
    var stored = '';
    try { stored = localStorage.getItem('ms-lang') || ''; } catch (e) { stored = ''; }
    root.lang = stored || ((navigator.language || 'en').slice(0, 2) === 'de' ? 'de' : lang || 'en');
    page.querySelectorAll('[lang]').forEach(function (text) { if (text.lang !== root.lang) { text.remove(); } });
    var retry = document.getElementById('ms-retry');
    var status = document.getElementById('ms-retry-status');
    // the service worker shows this page under the address that was asked for: that is where to go on
    var go = function () { if (location.pathname === '/offline.html') { location.assign('/Models'); } else { location.reload(); } };
    retry.addEventListener('click', function () {
      status.hidden = false;
      fetch('/health', { cache: 'no-store' }).then(function (r) { if (r.ok) { go(); } else { status.hidden = false; } }).catch(function () { status.hidden = false; });
    });
    window.addEventListener('online', go);
  }

  // remember the language of the person for the offline page (it cannot ask the server)
  var lang2 = root.getAttribute('lang');
  if (lang2 && document.getElementById('ms-texts')) { try { localStorage.setItem('ms-lang', lang2.slice(0, 2)); } catch (e) { /* private mode */ } }
})();
