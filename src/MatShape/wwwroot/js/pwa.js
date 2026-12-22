/* MatShape as an app (PWA): the service worker, the install button, the editor that could not be loaded, and the clean-up when somebody signs out.
   - The service worker (sw.js) keeps the files of the editor and the last models for offline use. It says 'ms-outdated' when the server has a newer build than the open page: a page that
     has not started yet is loaded again, one that is being worked in gets a notice (saving.js).
   - "Install the app": the browser offers it by an event; the button (data-pwa-install, in the user menu) is shown only when the browser can do it.
   - Signing out clears what the service worker and the editor kept on this device (copies of models and changes that wait belong to the person who was signed in). Changes that are not on
     the server yet would be lost by that, so it is asked first; without a network nobody can be signed out, and nothing is cleared. */
(function () {
  'use strict';

  var TEXTS = (function () { try { return JSON.parse(document.getElementById('ms-texts').textContent); } catch (e) { return {}; } })();
  function t(key, arg) { return (TEXTS[key] || key).replace('{0}', arg); }

  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () { /* the app works without it */ }); });
    navigator.serviceWorker.addEventListener('message', function (e) { if (e.data === 'ms-outdated') { outdated(); } });
    navigator.serviceWorker.startMessages();
  }

  // ---- the editor ----------------------------------------------------------------------------------------------------------

  var loading = document.querySelector('#ms-studio [data-loading]');
  /** The editor hides the loading sign itself once it runs. */
  function starting() { return !!loading && !loading.hidden; }

  /** Loads the page again, once in half a minute at most; false: that was just done and did not help. */
  function again() {
    var last = 0;
    try { last = Number(sessionStorage.getItem('ms-reloaded')); sessionStorage.setItem('ms-reloaded', Date.now()); } catch (err) { return false; }
    if (Date.now() - last < 30000) { return false; }
    location.reload();
    return true;
  }

  function outdated() { if (starting()) { again(); } else { window.dispatchEvent(new Event('ms-outdated')); } }

  // one of the modules did not come. The server may have been updated in the moment between the page and its modules (the service worker mixes no builds): then loading it again helps.
  // Without a network, and not everything on this device yet, it does not: say so instead of turning the wheel for ever.
  var script = document.querySelector('script[type="module"][src*="/js/cad/app.js"]');
  if (script) {
    script.addEventListener('error', function () {
      var failure = document.querySelector('#ms-studio [data-failure]');
      if (!failure || !starting() || (navigator.serviceWorker && navigator.serviceWorker.controller && again())) { return; }
      loading.hidden = true;
      failure.hidden = false;
      failure.querySelector('[data-failure-title]').textContent = t('Js.Studio.Fail.Title');
      failure.querySelector('[data-failure-text]').textContent = t('Js.Studio.Fail.Text');
      failure.querySelector('[data-action="reload"]').addEventListener('click', function () { location.reload(); });
    });
  }

  // ---- installing ----------------------------------------------------------------------------------------------------------

  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    Array.prototype.forEach.call(document.querySelectorAll('[data-pwa-install]'), function (b) { b.hidden = false; });
  });
  window.addEventListener('appinstalled', function () {
    deferred = null;
    Array.prototype.forEach.call(document.querySelectorAll('[data-pwa-install]'), function (b) { b.hidden = true; });
  });
  document.addEventListener('click', function (e) {
    var button = e.target.closest && e.target.closest('[data-pwa-install]');
    if (!button || !deferred) { return; }
    deferred.prompt();
    deferred.userChoice.finally(function () { deferred = null; button.hidden = true; });
  });

  // ---- signing out ---------------------------------------------------------------------------------------------------------

  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form || !form.matches || !form.matches('[data-logout]')) { return; }
    e.preventDefault();
    if (navigator.onLine === false) { window.MatUi.alert(t('Js.SignOut.Offline'), { title: t('Js.SignOut.Title'), icon: 'cloud' }); return; }
    var user = document.documentElement.getAttribute('data-user') || '';
    // what waits is kept by the editor (js/cad/disk.js)
    import('/js/cad/disk.js').then(function (disk) {
      return disk.waiting(user).then(function (found) {
        if (!found.tabs) { return true; }
        return window.MatUi.confirm(t('Js.SignOut.Waiting', found.tabs), { title: t('Js.SignOut.Title'), danger: true, ok: t('Js.SignOut.Anyway') });
      }).then(function (yes) { return yes && disk.forget(user).catch(function () { /* the storage is off */ }).then(function () { return true; }); });
    }, function () { return true; }).then(function (yes) {
      if (!yes) { return; }
      try { Object.keys(localStorage).filter(function (k) { return k.indexOf('ms.hidden.') === 0; }).forEach(function (k) { localStorage.removeItem(k); }); } catch (err) { /* private mode */ }
      if (navigator.serviceWorker && navigator.serviceWorker.controller) { navigator.serviceWorker.controller.postMessage('ms-clear'); }
      form.submit();
    });
  });
})();
