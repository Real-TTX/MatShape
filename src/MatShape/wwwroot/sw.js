/* MatShape service worker: the app as a PWA.
   - The editor never runs with files of two builds. The page of the editor carries a list of every file it needs with the SHA-256 of its content (_LayoutStudio.cshtml, #ms-build). A page
     only gets files with exactly these contents, from the cache or, checked, from the network. When the server already has a newer file, the page gets none and is told so (pwa.js loads
     it again, or a notice offers it). So there is no version number to raise here when a file changes, and an unchanged file (the kernel: 21 MB) is never downloaded twice.
   - The whole list is loaded in the background as soon as a page of the editor was opened: after that the editor works without a network. What no kept or open page needs any more goes.
   - Pages come from the network. Without one (or when the server is just being restarted) the last copy of an editor page, else the offline page (offline.html).
   - The data of a model (GET /live/models/{id}) comes from the network and a copy is kept; an answer out of the copy says so in the header x-ms-copy (js/cad/net.js).
   - The APIs, every change (PUT, POST, DELETE) and everything else of /live are never touched. */

const SHELL = 'ms-shell-6';      // what offline.html needs; raise the number when that page changes
const FILES = 'ms-files';        // /path?sha=<hash> -> the file with this content and its headers (when the server gives these files other headers, this needs a new name)
const OTHER = 'ms-other';        // static files that are asked for without a hash (icons, pictures), under their own address
const PAGES = 'ms-pages-2';      // pages of the editor, each with the header x-ms-build
const MODELS = 'ms-models';
const STATE = 'ms-state';        // /build/<id> -> { strict, files }, /client/<id> -> the build of an open page or worker, /newest -> the last build that was seen
const OFFLINE = ['/offline.html', '/js/offline.js', '/matui/matui.css', '/css/app.css', '/favicon.svg', '/img/logo/matshape-logo.svg', '/img/logo/matshape-logo-dark.svg'];
const MAX_OTHER = 200;
const MAX_PAGES = 12;
const MAX_MODELS = 20;
/** Needed by one function only (the import of IGES files), and big: loaded when it is asked for. */
const LATER = /^\/lib\/occt\//;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(OFFLINE.map(path => new Request(path, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(n => ![SHELL, FILES, OTHER, PAGES, MODELS, STATE].includes(n)).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', event => {
  // signing out clears what was kept for this person (sent by pwa.js)
  if (event.data === 'ms-clear') event.waitUntil(Promise.all([caches.delete(PAGES), caches.delete(MODELS)]));
  // the editor stands (saving.js): when this page was loaded without the service worker, nothing of it is kept yet
  if (event.data?.type === 'ms-editor') event.waitUntil(adopt(event.data, event.source));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname === '/sw.js' || url.pathname === '/health' || url.pathname.startsWith('/api/')) return;
  if (/^\/live\/models\/\d+$/.test(url.pathname)) { event.respondWith(modelData(event)); return; }
  if (url.pathname.startsWith('/live/')) return;
  if (request.mode === 'navigate') { event.respondWith(isEditorPage(url) ? editorPage(event) : fetch(request).catch(() => caches.match('/offline.html'))); return; }
  if (/^\/(matui|css|js|img|lib)\//.test(url.pathname) || ['/favicon.svg', '/manifest.webmanifest', '/offline.html'].includes(url.pathname)) event.respondWith(staticFile(event, url));
});

const isEditorPage = url => /^\/Models\/Studio\/\d+$/i.test(url.pathname) || /^\/s\/[0-9a-f-]{36}$/i.test(url.pathname);

/** The answer with another set of headers (null: without this one). */
function withHeaders(response, body, changes) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(changes)) if (value === null) headers.delete(name); else headers.set(name, value);
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

async function keep(cache, request, response, max) {
  await cache.put(request, response);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map(k => cache.delete(k)));
}

// ---- the builds ----------------------------------------------------------------------------------------------------------------

const opening = new Map();       // client id -> the promise of its build, while its page is still coming in
const builds = new Map();        // the same as in STATE, for as long as this worker runs
const HOUR = 3600e3;

/** Notes down which build an open page or worker runs with. */
const note = async (client, id) => (await caches.open(STATE)).put('/client/' + client, new Response(id, { headers: { 'x-at': String(Date.now()) } }));

async function sha256(data) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The files of a page: `strict` are the modules and libraries of its list, which must come from one build; `files` has also what it links with ?v=<hash> (styles, scripts). */
async function buildOf(html) {
  const list = /<script type="application\/json" id="ms-build">([^<]*)<\/script>/.exec(html)?.[1], strict = list ? JSON.parse(list) : {}, files = { ...strict };
  for (const [, path, hash] of html.matchAll(/(?:src|href)="(\/[\w./-]+)\?v=([\w-]{43})"/g)) files[path] ||= hash;
  return { id: await sha256(new TextEncoder().encode(JSON.stringify(files))), list: list || '', strict, files };
}

async function remember(build, client) {
  const state = await caches.open(STATE);
  builds.set(build.id, build);
  await Promise.all([
    state.put('/build/' + build.id, new Response(JSON.stringify(build))),
    state.put('/newest', new Response(build.id)),
    client ? note(client, build.id) : null,
  ]);
  return build;
}

async function known(id) {
  if (!id) return null;
  if (!builds.has(id)) {
    const kept = await (await caches.open(STATE)).match('/build/' + id);
    if (!kept) return null;
    builds.set(id, await kept.json());
  }
  return builds.get(id);
}

/** The build a page or worker runs with: { build, sure }. A browser that does not say which worker is asking gets the newest one, which is not sure then. */
async function buildFor(event) {
  if (opening.has(event.clientId)) return { build: await opening.get(event.clientId), sure: true };
  const state = await caches.open(STATE), own = event.clientId && await state.match('/client/' + event.clientId);
  const build = await known(own && await own.text());
  // a worker that is being started runs with the build of the page that starts it
  if (build && event.request.destination === 'worker' && event.resultingClientId) await note(event.resultingClientId, build.id);
  if (build) return { build, sure: true };
  // an editor from the time models were called documents: an older version runs on the server again, and the files of the newest build known here are not its own
  const page = event.clientId && await self.clients.get(event.clientId);
  if (page && new URL(page.url).pathname.startsWith('/Documents')) return { build: null, sure: false };
  const newest = await state.match('/newest');
  return { build: await known(newest && await newest.text()), sure: false };
}

// ---- files ---------------------------------------------------------------------------------------------------------------------

const loading = new Map();

/** The file with exactly this content: kept, or loaded and checked. Null: the server has another one now. Rejects without a network. */
async function fileOf(path, hash) {
  const cache = await caches.open(FILES), key = `${path}?sha=${hash}`, hit = await cache.match(key);
  if (hit) return hit;
  // the page and the loading in the background may ask for the same file at the same time
  if (!loading.has(key)) {
    loading.set(key, (async () => {
      const response = await fetch(path, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      const body = await response.arrayBuffer();
      if (await sha256(body) !== hash) return null;
      const make = () => withHeaders(response, body, { 'content-encoding': null, 'content-length': String(body.byteLength) });
      // a full storage does not keep the editor from running
      try { await cache.put(key, make()); } catch (error) { console.warn('MatShape: not kept', path, error); }
      return make;
    })().finally(() => loading.delete(key)));
  }
  const make = await loading.get(key);
  return make && make();
}

async function staticFile(event, url) {
  const { build, sure } = await buildFor(event), version = url.searchParams.get('v');
  const strict = build?.strict[url.pathname], hash = strict || (/^[\w-]{43}$/.test(version) ? version : null);
  if (hash) {
    try {
      const file = await fileOf(url.pathname, hash);
      if (file) return file;
      if (strict && sure) { await outdated(build); return Response.error(); }
      return await fetch(event.request);
    } catch { return Response.error(); }
  }
  return fromNetwork(event.request, OTHER, MAX_OTHER);
}

/** From the network, and a copy is kept; without one (or from a server that is just being restarted) the last copy. */
async function fromNetwork(request, name, max, copied = r => r) {
  let response = null;
  try { response = await fetch(request); } catch { /* no network */ }
  // a full storage does not keep the answer from the page
  if (response?.ok) try { await keep(await caches.open(name), request, response.clone(), max); } catch (error) { console.warn('MatShape: not kept', request.url, error); }
  if (response && response.status < 500) return response;
  const hit = await caches.match(request, { ignoreVary: true });
  return hit ? copied(hit) : response || Response.error();
}

const modelData = event => fromNetwork(event.request, MODELS, MAX_MODELS, hit => withHeaders(hit, hit.body, { 'x-ms-copy': '1' }));

/** The page asks for a file the server no longer has like this. */
async function outdated(build) {
  const state = await caches.open(STATE);
  for (const client of await self.clients.matchAll({ type: 'window' })) {
    const own = await state.match('/client/' + client.id);
    if (own && await own.text() === build.id) client.postMessage('ms-outdated');
  }
}

/** Loads everything a build needs, the biggest last, and then lets go of what nobody needs any more. */
async function complete(build) {
  const wanted = Object.entries(build.files).filter(([path]) => !LATER.test(path)).sort(([a], [b]) => a.endsWith('.wasm') - b.endsWith('.wasm'));
  const next = async () => { for (let entry; (entry = wanted.shift());) await fileOf(...entry); };
  // what fails now (no network, a newer build on the server) is loaded when it is asked for
  try { await Promise.all([next(), next(), next()]); } catch { return; }
  await sweep();
}

async function sweep() {
  const [state, pages, files] = await Promise.all([STATE, PAGES, FILES].map(n => caches.open(n)));
  const open = new Set((await self.clients.matchAll({ type: 'all', includeUncontrolled: true })).map(c => c.id)), used = new Set([await (await state.match('/newest'))?.text()]);
  const path = request => new URL(request.url).pathname;
  for (const key of await state.keys()) {
    if (!path(key).startsWith('/client/')) continue;
    // (a page that is just coming in is not among the open ones yet)
    const kept = await state.match(key);
    if (open.has(path(key).slice(8)) || Date.now() - Number(kept.headers.get('x-at')) < HOUR) used.add(await kept.text()); else await state.delete(key);
  }
  for (const key of await pages.keys()) used.add((await pages.match(key)).headers.get('x-ms-build'));
  const needed = new Set();
  for (const key of await state.keys()) {
    if (!path(key).startsWith('/build/')) continue;
    const id = path(key).slice(7);
    if (!used.has(id)) { builds.delete(id); await state.delete(key); continue; }
    for (const [file, hash] of Object.entries((await known(id)).files)) needed.add(`${file}?sha=${hash}`);
  }
  const managed = new Set([...needed].map(n => n.split('?')[0])), keys = await files.keys(), last = new Map(keys.map(k => [path(k), k.url]));
  for (const key of keys) {
    const { pathname, search } = new URL(key.url);
    // files of the other pages of the app are in no list: the newest of each stays
    if (search.startsWith('?sha=') && !needed.has(pathname + search) && (managed.has(pathname) || last.get(pathname) !== key.url)) await files.delete(key);
  }
}

// ---- pages ---------------------------------------------------------------------------------------------------------------------

/** Keeps a page of the editor and its build. */
async function keepPage(request, response, client) {
  const html = await response.text(), build = await remember(await buildOf(html), client);
  await keep(await caches.open(PAGES), request, withHeaders(response, html, { 'content-encoding': null, 'content-length': null, 'x-ms-build': build.id }), MAX_PAGES);
  return build;
}

/** A page of the editor from the network; its files wait until its list is known. */
async function editorPage(event) {
  const { request, resultingClientId: client } = event;
  let response = null, tell = () => {};
  opening.set(client, new Promise(resolve => { tell = resolve; }));
  const settled = build => { tell(build); opening.delete(client); return build; };
  try { response = await fetch(request); } catch { /* no network */ }
  if (response?.ok) {
    event.waitUntil(keepPage(request, response.clone(), client).then(settled, () => settled(null)).then(build => build && complete(build)));
    return response;
  }
  if (response && response.status < 500) { settled(null); return response; }
  const hit = await (await caches.open(PAGES)).match(request, { ignoreVary: true }), build = await known(hit?.headers.get('x-ms-build'));
  if (build) await note(client, build.id);
  settled(build);
  return hit || response || caches.match('/offline.html');
}

/** An open editor says which page and which data it shows ({ page, list, data }): what is not kept yet is fetched, so that it can be opened without a network the next time. */
async function adopt({ page, list, data }, client) {
  const pages = await caches.open(PAGES), models = await caches.open(MODELS);
  if (!await models.match(data, { ignoreVary: true })) { const response = await fetch(data).catch(() => null); if (response?.ok) await keep(models, data, response, MAX_MODELS); }
  if (await pages.match(page, { ignoreVary: true })) return;
  const response = await fetch(page).catch(() => null);
  if (!response?.ok || response.redirected) return;
  const build = await keepPage(page, response, null);
  // the page that asks may still be of the build before
  if (build.list === list) await note(client.id, build.id);
  await complete(build);
}
