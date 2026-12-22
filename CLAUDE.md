# CLAUDE.md

Guidance for working in this repository. Keep it in sync with the code: update it whenever architecture, interfaces or conventions change.

## What MatShape is

3D CAD in the browser in the spirit of the parametric CAD tools on the web. A **model** holds **Part Studios** (tabs); a Part Studio is an ordered **feature list** (sketch, plane,
axis, point, helix, curve, extrude, revolve, sweep, loft, thicken, fillet, chamfer, hole, shell, rib, draft, thread, move/replace/delete face, boolean, transform, mirror, patterns of parts and of features, split, delete part, variable, derived parts, import, figure) that is run from the top to make the parts; a table of **configurations** makes variants of it. Models are shared with people who have
an account (editor / viewer) or through a read-only **link**; named **versions** keep the state of a whole model; everybody files the models they see in **folders** of their own
(models were called "documents" until M11: the tables, classes and addresses were renamed, the old addresses lead to the new ones). Part of the Mat family: sign-in through **MatIdentity**, mail through
**MatSMTP**, the platform contract for **Mattiverse** (all optional, switched on by environment variables).

Stack: ASP.NET Core on **.NET 10**, C#, **Razor Pages**, EF Core + **PostgreSQL**, the **MatUi** toolkit of the sister project MatDesign (`wwwroot/matui`, release 0.13.1, copied: never edit by hand),
plain JavaScript ES modules without a build step. The geometry kernel is **OpenCascade** (exact bodies; WebAssembly, `wwwroot/lib/occt-wasm`) in a Web Worker, with **Manifold** (`wwwroot/lib/manifold`) for meshes and for browsers that cannot run
the exact one; the 3D view is **three.js** (`wwwroot/lib/three`). All are copies of the npm packages (see the README.txt next to them), not loaded from a CDN. Docker-first. Web port **3939** (pgAdmin 3940, local Postgres 3941). UI languages: English and German (catalog in
`Resources/Texts/*.json`). Accent: green `#3cb764` (text on it is near black: `--mat-app-on-accent`; accent text `#1d7a3c`, dark mode `#5fd384`).

## Build / run / test

- **Build:** `dotnet build MatShape.slnx` (SDK 10, `global.json`). Expected: 0 warnings, 0 errors.
- **Tests:** `dotnet test`. The tests that need PostgreSQL run when `MATSHAPE_TEST_DB` is set (an administrator connection string, e.g.
  `Host=localhost;Port=3941;Username=matshape;Password=matshape;Database=postgres` while the local stack runs); each test creates, migrates and drops a database of its own (this tests the migrations too).
  Without the variable those tests are skipped. `TextCatalogTests` checks every text key of the server code and of the editor (`t('Area.Key')` → `Js.Area.Key`) in English and German.
- **Run / test the app: always rebuild the container** (`./scripts/redeploy.ps1`, `-Clean` for empty volumes). CSS, JS and cshtml are baked into the image.
- **Test account (always):** `admin@example.com` / `Start12345` – the first account of a fresh stack (it becomes the administrator); browser tests and screenshots sign in with it.
- **Real tests are end to end in a browser** (Playwright's own headless shell, see the `screenshots` skill): register, create a model, sketch with the mouse, extrude/revolve through the dialogs,
  undo, offline (`context.setOffline`), the link as a guest, a phone (390 px), dark mode. Look at the screenshots.
- **Tests of the editor in Node (no packages):** `node --test "tests/js/*.test.mjs" "tests/geometry/*.test.mjs"` (Node 24; the CI runs them). A new feature, tool or solver rule gets a test there first.
- **AI without a real provider:** a fake OpenAI-compatible server (Node, `/v1/models` with free models, `/v1/chat/completions` with a canned answer) on the host, profile address `http://host.docker.internal:<port>/v1` from the container. Never test with a real key in CI.
  **3D generation without Meshy:** a fake Meshy (Node: `POST /openapi/v1/image-to-3d` / `multi-image-to-3d` / `v2/text-to-3d` -> `{ result }`, `GET …/{id}` PENDING -> IN_PROGRESS -> SUCCEEDED with
  `model_urls.glb` + `thumbnail_url` on the same server, any GLB of closed or open shells); Admin → AI → 3D generation: address `http://host.docker.internal:<port>`, any key the fake accepts.
  `MeshTests` does the same with a fake `HttpMessageHandler`. Put the address and the key back afterwards.
- **Migrations:** `dotnet ef migrations add <Name> -p src/MatShape -o Data/Migrations` (local tool in `dotnet-tools.json`; a design-time factory exists). Applied at start-up.
- **Changing what a feature makes:** the engine keeps results per feature, the tests in tests/geometry compare volumes; a change that alters models that exist belongs to a new `content.format` only.
- **Updating MatUi:** take the release of MatDesign (`origin/main`): the CSS is the parts of `src/MatUi/wwwroot/css` joined in the order of the first line of `matui.css`; `matui.js`, `matui.boot.js`,
  `matui-icons.svg` as they are. **Updating three.js / Manifold:** `npm pack three manifold-3d`, copy `build/three.module.js` + `build/three.core.js` and `manifold.js` + `manifold.wasm`, run the e2e checks.
- Write files with the editor tools, not with shell heredocs that contain apostrophes.

## Map

```
src/MatShape
  Program.cs                 composition root: services, cookie auth (+ MatIdentity), antiforgery header, razor conventions, rate limit, static files (no-cache without ?v=), endpoints
  Infrastructure.cs          HealthCheck (--healthcheck), Database.MigrateWithRetry, Database.SeedAdmin (a headless install: MATSHAPE_ADMIN_PASSWORD creates admin@matshape.local while there is no user; it does not count as a person for the first MatIdentity sign-in), SecurityHeaders (CSP: no inline script/style, 'wasm-unsafe-eval' for the kernels; the scripts of the two OpenCascade workers, js/cad/kernel/worker.js and /lib/occt, alone also 'unsafe-eval'),
                             OldAddresses (/Documents/... -> 302 /Models/..., /live/documents/... answered as /live/models/...), MaintenanceService, EmptyStringBinderProvider
  Data/                      Entities.cs (User, UserSession, Model, ModelMember, Folder, PartStudio, ModelVersion, StudioChange, SystemSetting), AppDbContext.cs, Migrations/
                             (ModelsAndFolders renames the Document tables BY HAND – a scaffolded rename drops and creates tables; FolderTests checks that data survives)
  Services/Models/           THE business layer, static classes (permission check in every function):
                             ModelAccess (Actor = person and/or link token -> ModelRole; null = "not found"; an administrator has NO access to the models of others),
                             ModelService (list/create/update/delete/duplicate, members, link, thumbnail), StudioService (open, save with revision -> Saved/Conflict/Invalid/Denied,
                             add/rename/move/duplicate/delete tabs), VersionService (list/create/update/delete/restore, CompareAsync; restore keeps the state before as a version),
                             HistoryService (table StudioChange: every saved change can be brought back; saves of one person within 5 minutes are one step, thinned out by the maintenance service),
                             StudioDiff + DiffText (what two states of a tab differ in, as items and as sentences; every parameter needs a text History.Param.<name>), StudioLinks (ids of other tabs
                             inside drawings and assemblies: every number under the keys "source" or "studio" there, and the source of derived parts; remapped when a model is copied, restored or shown as a version),
                             StudioContent (the JSON shape the server accepts: features of known types, unique ids, MaxBytes 12 MB -> 413 with the size), ModelUnits, ModelEndpoints (/live: JSON
                             for the editor; a 409 brings the newer content and who saved it),
                             FolderService (folders of ONE person: create/update/move without cycles, max depth 12, delete = the content moves up; FileAsync files a model:
                             the owner on Model.FolderId, a member on ModelMember.FolderId; filing does not change the date of the model)
  Services/Accounts/          static too: Profiles (own account), UserAdmin (administrators only; the last administrator stays)
  Services/Mail/MailService  MatSMTP through MailKit, queued in the background; off unless MATSMTP_HOST is set
  Services/Auth/             CurrentUser, PasswordService, SessionService (sessions in the DB), AccountService, ExternalSignInService (MatIdentity), AccountDataService (GDPR export/erase)
  Services/                  Ui (icons, logo), MenuService, InstanceService (numbers, settings – the public address in force: MAT_PUBLIC_URL, else the stored one, PublicUrlOf;
                             the share mail and the document link take it from SettingsAsync –, housekeeping), ListModels (toolbar, pager), Dates, Assets, Outcome, StudioViewModel
  Services/Ai/               the AI (pattern of DesignThix): AiTypes, ChatCompletionsClient (any OpenAI-compatible provider, /models with "free"), ChatGptAccount (device code like Codex),
                             LenientJson (copied from DesignThix, keep in step); AiSecretStore (keys + sign-ins encrypted in {data}/secrets/ai) + AiRateLimiter; AiSettings (JSON in SystemSetting);
                             AiAdmin (profiles, settings, runs: administrators only), AiService (one call: on/off, limits, transport, one JSON object, nudges, every step into AiRun/AiRunStep),
                             ModelAssistant (the instruction = the format of the features, the situation, Merge of append/patch/replace + StudioContent check), AiEndpoints (/live/studios/{id}/ai, /live/ai/*);
                             the 3D generation (like Meshy's app): MeshyClient (the REST API of Meshy: image / multi-image / text to 3D, untextured, remeshed triangles, GLB + STL; task state,
                             files at signed addresses for 3 days), MeshService (editor right to start, only the starter asks/fetches/stops, limits count generations (running + done) per
                             person per day and for all per month, every generation an AiRun with action Mesh; the files go through the server), settings in AiSettings.Mesh, the key in
                             AiSecretStore under the installation token (Guid.Empty, kind "meshy"); endpoints /live/studios/{id}/ai/mesh, /live/ai/mesh/{run}[/model|stl|thumbnail]
  MatPlatform/               copy of the shared package of MatDesign, 2.2.1 (node tools/matplatform-copy.js src/MatShape in MatDesign): platform contract 2, MatIdentity sign-in,
                             back-channel logout, MatSmtpSettings, the Connections area (<mat-connections />, /api/connections, kept in {data}/matplatform), MAT_PUBLIC_URL,
                             MAT_FRAME_ANCESTORS. Never edit here.
  Platform/                  MatShapePlatform (contract 2: tiles, the two settings – publicUrl fixed while MAT_PUBLIC_URL is set –, actions; consumes identity.oidc and mail.smtp,
                             both optional; contributes the launcher MatShape with the quick actions New model / All models / Shared with me and the admin widgets
                             models (tiles) / users (stat)), MatShapeIdentityUsers
  Controls/                  ONE code base per control: <ms-field>, <ms-buttons>, <ms-table>, <ms-tabs>/<ms-tab>
  Pages/                     Models/ (Index = gallery + table with the folders of ?folder= above and the path as crumbs, Folder = create/edit a folder, Move = file a model,
                             Edit/Members/Share/Versions/History = the tabs of a model, _Compare/_Changes = the differences, Version = create/edit a version, Trash = deleted models for
                             30 days, Studio = the editor; ?version=-<change id> shows a state of the history), Public/Link (link /s/{token}), Account/, Admin/ (Users, System, Connections = <mat-connections />, Ai/: General, Profiles, Mesh = the 3D generation, Runs),
                             About, Shared/ (_Layout, _LayoutStudio + _Studio = the editor frame, _ModelTabs, _AiTabs)
  Resources/Texts/           the text catalog (en + de): Models.json, Studio.json (server texts of the editor), Js.json (texts of the scripts, key Js.*), ...
  wwwroot/js/cad/            the editor (ES modules; every module says in its first comment what it is for, what it gives and what is not obvious: read that first). "No DOM" = tested in Node (tests/js, tests/geometry)
   THE PAGE                  one shared object `app` (made in start() of app.js), a module is create…(app)
    app.js                   loads the model, regenerates the open tab in the worker, shows it (show), takes changes: change(fn) = one step of the history; the kernel is asked only when the
                             geometry changed (content.js changeKind: '' | 'look' | 'shape'; what it does not know counts as 'shape'); state.mode idle | dialog | sketch | pickplane | measure;
                             leave() ends what is open (accepted when it is fine) before something else begins
    content.js, merge.js, store.js      no DOM: versions that share what did not change; the three-way merge by ids (conflicts only where both changed the same thing); what is saved
                             where: revisions, history (undo takes back one's own step only), offline queue, retry, polling – with network, storage and clock passed in
    saving.js, net.js, disk.js, notices.js, mergedialog.js      the page around the store: requests with the form token, IndexedDB on the device, notices that stay until something is done. Work is never
                             dropped: a tab that is gone, a right that was taken away or a full device offers it as a new tab or a file (*.matshape.json, files.js opens it again), and js/offline.js does so for
                             models that are gone. GET /live/studios/{id}/revision also names the tabs there are: that is how tabs of others are noticed
    tree.js                  the list of the features: what is chosen, closed folders (this device), keys, menu; app.tree = { render, jump(id), slot, addToMenu({ id, icon, text, when, run }) }
    tree-rows.js, tree-head.js, tree-ask.js      how a row looks; the lines above the list (search, first problem, relations, how many are chosen); its questions
    tree-move.js, tree-drag.js      moving rows and the rollback bar, with what would break shown beforehand; the gesture for mouse and finger (tabs.js uses it too)
    tree-edit.js, tree-refs.js      no DOM: the changes of the list as data; what a feature is built on and what is built on it (a new kind of feature needs a line in tree-refs.js,
                             its test asks for it; one with several ways – end, kind, op – also a line in WHEN there, which says when a reference counts)
    parts.js, part-list.js, part-props.js      names, numbers, choosing, showing and hiding of parts (app.parts); the list at the left; the panel "Properties" with part-material.js, part-paint.js,
                             part-marks.js (centre and main axes in the view), part-numbers.js (no DOM: units and digits, materialName). A new material: MATERIALS (mass.js) + the text Js.Material.<key>
    part-look.js             no DOM: what the content says about a part. Read it with lookOf(content, id) / colourOf, change it with dress / paint, never read content.parts[id].material directly: a piece
                             takes over the look of what it came from. Looks never need the kernel (app.parts.relook)
    tabs.js, menu.js, sidepanel.js      the tabs at the foot, menus (menu, fillMenu, openMenuAt), the panel at the right (app.side.add({ id, icon, title, kinds, render, closed? }))
    configure.js             no DOM: configurations. The store keeps the content as written; the editor works on worn(content) (the values of the shown configuration in the features, feature.base says what
                             differs) and gives settled(work, before) back; configured(content, id) is what the kernel gets (null = Default); bare(content) without any
    config-table.js, config-params.js, config-csv.js (no DOM), config-panel.js, config-columns.js, config-fields.js      the table: its changes, what can be configured, the file; panel, dialog, badge in fields.
                             An empty cell means as in Default, a dash no value at all (cellText, cellValue)
    variables.js (no DOM), variables-panel.js, variables-cells.js, variables-complete.js      the table of the variables, cells like a spreadsheet (both tables), completion in every expression field
    commands.js, commandsearch.js, commandwords.js      everything that can be done now as one list, read from the toolbars and menus of the page (a new button comes by itself); the search (no DOM: folded
                             letters, parts of words, slips, synonyms); other words of every tool (a new tool needs a line: tests/js/commands.test.mjs)
    palette.js, quickbar.js, tips.js      the search dialog (Alt+C, Ctrl+K), the tools at the pointer (S), the tips with key and one sentence
    dialoghost.js, dialogs.js, fields.js      a feature while it is open: the forms, and the fields that take something from the view (one is active at a time)
    feature-forms.js, feature-view.js      the forms of axes, points, curves, patterns, derived parts; what they and cosmetic threads look like in the view
    feature-update.js        a Part Studio of format 1 -> 2 on request, after a comparison (updateRules)
    dialogpick.js, dialoghandles.js, hits.js      the view while a dialog is open: what a field takes, handles for the numbers, numbers of the view <-> names of the references
    pointer.js, selection.js, measure.js, gauge.js      no tool open: choosing (single, box with Ctrl), menu of the right button, "select other", what the selection measures (gauge.js, no DOM: nearest and
                             farthest places of two shapes, how far parallel ones are apart square on, units)
    section.js, viewing.js, views.js      the cut (up to three planes, one set per tab); what one looks at, the same in every kind of tab: zoom to the selection, look straight at it, hide / isolate, the views
                             before; named views (content.views) and their panel
    view.js, keys.js, toolbar.js      looks kept on the device; the shortcuts (KEYS; tests/js/keys.test.mjs keeps Services/KeyMap.cs and sketch-toolbar.js in step); toolbars on every width: groups fold (GROUPS)
    files.js, export.js, step.js      import (STEP/BREP exact through the kernel, IGES through lib/occt, STL, a downloaded tab) and export (STEP, STL, OBJ, 3MF; meshes finer than in the view), versions
    helpers.js + assistant.js, imagedialog.js, imagetrace.js, meshdialog.js, meshgen.js      the AI chat, picture -> 3D, 3D generation (see below)
   THE KERNEL                all geometry is made in a Web Worker; the page only asks KernelClient, always asynchronous
    kernel/client.js         regenerate(content, units, lane) -> { parts, sketches, planes, variables, status, faceKeys, exact, ms } (null: overtaken by a newer call of the lane; give back with
                             release), resolve(refs, result), section, outline, curves, views, distance, mass, interference, overlaps, fine, step, read
                             A feature the kernel does not come back from is stopped by watch() and reported, so the model can still be opened
    kernel/worker.js, server.js, engine.js      the worker (its own CSP), the questions, and the cache: the state after every feature under a key of everything before it (names do not count)
    kernel/bodies.js         class Bodies: exact bodies on OpenCascade (lib/occt-wasm); every face carries its names through every operation. The kernel says "fine" to bodies that are wrong: sound(),
                             the volume before and after, and crossing.js (does a body run through itself; both kernels, format 2) decide. A new operation is checked the same way: the right body or an error
    kernel/hollow.js, spans.js      hollow bodies with details smaller than the wall, with the tips of drilled holes, and openings side by side, in inner corners or with walls to the outside (walled() asks at many places whether there is wall
                             where it belongs; if not, the walls are made in groups or as thick sheets); walls over a spline taken apart at its points before faces are moved
    kernel/paths.js, lofting.js, surfacing.js, threads.js, digest.js      paths with length and frames; own loft surfaces (upright ends, closed, centre line), else the loft of the kernel, whose flat walls become planes (flattened); thicken, replace face,
                             split by face or sketch; threads cut or marked; short keys. engine.js `once(from, make)` keeps expensive bodies: `from` must hold everything they depend on
    feature-datum.js, feature-curves.js, feature-space.js, feature-patterns.js, feature-derived.js      no DOM: axes and points; the mathematics of a helix; running both and resolving references to them; the places
                             of a pattern by key ("1", "1,2"; `skip` holds left out ones); parts of another Part Studio (gather puts the sources into the request, sourceMark into the key; a circle is an error)
    kernel/features.js, profiles.js, refs.js, views.js      the features on exact bodies, exact outlines of regions, references -> where they are now, bodies for drawings
    model.js                 regenerate(): runs the list. FEATURES = the kinds and their default parameters. Exact parts and mesh parts live side by side: figures, STL and generated meshes stay
                             meshes (Manifold), and Manifold makes everything where the exact kernel cannot run
    solids.js, blend.js, topo.js      the same features on meshes (offsets, fillets, sweeps); the edges between faces
    curves.js, regions.js    no DOM: exact curves of a sketch, its closed regions (cut at crossings, loose ends left out, smallest areas; a region is found again by its border and its place)
    planes.js, geom.js, expr.js, holesizes.js, renames.js, configure.js, mass.js, figure.js      no DOM: ways to make a plane, vectors and frames (Z up: Top = XY, Front = XZ normal -Y,
                             Right = YZ), expressions with units, standard holes, names that change with an older sketch, configurations (see above), materials and mass, the free form "figure"
   THE SKETCH
    sketcher.js              keeps the open sketch, its history and selection, passes the pointer to a tool; sketchhost.js: choosing the plane, live parts, finish and cancel
    sketch-tool.js, sketch-toolbar.js, sketch-place.js + sketch-draw.js, sketch-edit.js, sketch-select.js, sketch-dimension.js      the tools (one table makes toolbar, menus and keys)
    sketch-snap.js, sketch-constraints.js, sketch-fields.js, sketch-labels.js, sketch-measure.js, sketch-panel.js, sketch-menu.js, sketch-keys.js, sketch-use.js, sketch-picture.js, sketch-text.js
    sketchsolve.js, sketcheq.js, lsq.js      no DOM: the solver (independent groups, sparse, warm start, rank analysis -> free / defined / conflicts and why), the equations, the numeric core
    sketchtools.js, sketchshapes.js, sketchcopy.js, sketchties.js, sketchcurves.js, sketchimport.js      no DOM: trim, extend, offset …, shapes, copies and patterns, what becomes of the
                             constraints when a tool changes curves, DXF and SVG import
   THE VIEW                  viewport.js puts the layers together (three.js); parts come again with the same mesh object while they did not change, then nothing is built again
    view-camera.js, view-parts.js, view-mesh.js, view-materials.js, view-light.js, view-section.js, view-sketch.js, view-regions.js, view-marks.js, view-theme.js, viewcube.js
    picking.js               no DOM: a BVH per mesh; faces, edges, corners under the pointer in depth order, boxes, cuts
    handles.js, view-drag.js      arrows, arcs and the triad that are dragged; spacemouse.js the 3D mouse through WebHID (readReport, motionOf, "object" mode)
   ASSEMBLIES (tab)          assembly.js the editor (while `busy` a part is being made: app.leave() waits for it); assembly-model.js content -> placed parts (no DOM); asmsolve.js the solver (rigid groups, all mates at once, loops, limits, relations);
                             assembly-math.js, assembly-connect.js (mate connectors: found by themselves on faces, edges, corners, holes; stored as references), assembly-marks.js, assembly-panel.js, assembly-dialogs.js
   DRAWINGS (tab)            drawingeditor.js the editor with drawing-tools.js, drawing-panel.js, drawing-page.js; drawingdialog.js the quick one; drawing.js the views (in the worker) with drawing-hidden.js (hidden
                             lines) and drawing-geom.js (exact curves); drawing-source.js where it comes from (a source that is gone is said, never replaced by another part); drawing-setup.js the settings; drawing-sheet.js layout and frame; drawing-model.js +
                             drawing-notes.js the notes, which hold on to references and are measured again; drawing-compose.js the finished sheet; drawing-files.js SVG, PDF, DXF; drawing-text.js
    imagetrace.js            picture -> 3D without DOM: k-means colours (those of areas first, near ones merged), mixed colours along an edge given to one of its two areas, seams dissolved,
                             majority smoothing, specks removed, outlines traced per colour, Douglas-Peucker, slanted edges straightened, circles / rectangles recognised; buildFeatures = base plate (outline, rectangle, none) + plane + sketch/extrude per colour
    meshgen.js               a generated mesh -> a solid, without DOM: readGlb (scene, node matrices, mirrored nodes; Draco/meshopt refused) / STL, place (Y-up -> Z-up,
                             height, turn, on Top, centred), weld; closed -> the kernel takes it (overlapping shells united); open -> voxels by ray parity on 3 axes (majority) ->
                             blurred -> Manifold.levelSet -> simplify; faceGroups (creases > 40° / 55° rebuilt, small regions joined: no scratches); meshFeature = an "import" with kept faces
    meshdialog.js            the dialog "AI 3D" (ms-mesh), two ways: AI blocks = the request and the pictures go to the assistant, which writes a figure feature; Meshy = POST, polls every 4 s (also
                             closed, also after a reload: the run in localStorage ms.mesh.<model>), fetches the GLB (STL as fallback), height / turn / rebuild, adds it next to the parts
    figure.js                the feature "figure" without DOM: groups of blocks (sphere, ellipsoid, capsule/round cone, cone, box, cylinder, torus; rot, op cut, blend) as signed
                             distance fields, Manifold.levelSet per group (cell = largest side / 70|110|170), simplified; meshes cached by the blocks (LRU 48). One part per group, later
                             groups cut out of earlier ones, flat: trimmed at Z = 0; ModelAssistant's instruction teaches the format (+ an example bear)
    assistant.js             the AI panel: sends the request with the content and the level of detail, applies the answer as one step, sends errors of new features AND new overlaps of parts
                             (client.overlaps) back for a repair; attachments (pictures scaled down in the browser, an SVG as text and as PNG)
    util.js                  texts t(), DOM el(), numbers, requests with the antiforgery header, swatches through the CSSOM; cut() for every name that is cut (the server refuses half an emoji)
  wwwroot/lib/occt-wasm      OpenCascade 8 as WebAssembly (npm occt-wasm 5.28.0, LGPL 2.1): the main kernel, unchanged copy, see README.txt; the worker alone may build functions at run time (CSP)
  wwwroot/lib/manifold       the mesh kernel;  wwwroot/lib/occt = occt-import-js (LGPL): only IGES and browsers without the exact kernel read files with it
  wwwroot/css/app.css        accent + few app styles (prefix ms-);  studio.css = the editor page
  Services/KeyMap.cs          the keyboard shortcuts (OnShape-like) for the "?" dialog and About; the keys themselves are in js/cad/keys.js, in a sketch sketch-keys.js + sketch-toolbar.js, for the list of the features tree.js (keep in step)
  wwwroot/lib/three/lines/   LineSegments2 / LineMaterial of three.js (lines with a width; view-materials.js uses them)
  wwwroot/sw.js              service worker: static cache (incl. lib; the modules of one build stay together: #ms-build in _LayoutStudio names every
                             file with its hash, and a page never runs with files of two builds), network-first for editor pages and
                             /live/models/{id} (copies for offline), offline.html; cleared on sign-out (pwa.js)
  wwwroot/js/folders.js      the list of models: drag a model or folder onto a folder (or a crumb of the path) -> the hidden form, handler Drop
tests/js, tests/geometry      the editor in Node without packages (node --test): js = the logic (store, merge, sketch, assemblies, drawings, picking, step), geometry = the features with both real
                             kernels against exact volumes; setup.mjs loads the kernels from wwwroot/lib
tests/MatShape.Tests         unit + database tests (ModelTests, FolderTests incl. the migration, HistoryTests, VersionTests, TrashTests, AccountTests, StudioContentTests, AiTests, MeshTests (fake
                             Meshy), TextCatalogTests);
                             Platform/: the definition (PlatformDefinitionTests, no database) and the whole app in memory (MatShapeFactory = WebApplicationFactory on a database of
                             its own, first account admin@example.com; PlatformApiTests, EditorApiTests (/live over HTTP), the collection "The app in memory" runs alone after the rest because the factories set environment variables)
```

## The content of a Part Studio

`{ "format": 2, "features": [ { "id", "type", "name", "suppressed", "view" (sketch: show/hide), "folder"?, "description"?, "params": {...} } ], "parts": { "<partId>": { "name", "n", "color", "material" (key or { name, density }),
"density", "opacity", "metalness", "roughness", "faces": { "<face>": colour } } }, "folders": [{ id, name }], "rollback": null | index, "views": [...], "configurations": [...], "configuration": id | null }`. `StudioContent.cs` checks types and sizes; what it does not know at the root is kept.
`format`: missing or 1 = made before the exact kernel, with its rules (a cut that divides a part leaves one part, a plain number beside a length means mm, a region fills its holes, the groove of a cut thread runs to a point, "through all" as a new body goes on far beyond the parts); 2 = new Part Studios: the
rules of a CAD tool. An old model never changes its shape by itself (feature-update.js offers it).
`parts[id].n` = the number a part without a name keeps (written with every step that changes the shape). **Folders**: the features stay one flat list, the kernel never sees folders; a folder is the run from its
first to its last member, empty ones are dropped. **Configurations**: `[{ id, name, values: { "<variable>": expression | null }, params: { "<feature>": { "<parameter>": value | null } }, off: [feature], on: [feature] }]`,
null = as in Default, the column stays; `configuration` = the one everybody sees (in a read-only link one's own choice). `instance.configuration` of an assembly and `drawing.configuration` name one of the
source: null = Default, missing = the one shown there. **Views** (Part Studio and assembly): `[{ id, name, camera: { q, target, height, perspective, aspect }, section?, hidden?, display?, home? }]`; what is missing
stays as it is in the view, an empty list means none.
Part ids are derived from the feature that made the part (`<featureId>`, `<featureId>.<n>` for several bodies or copies, `<partId>~<featureId>` for the other half of a split), so names and colours
survive a regeneration. A sketch plane is `{ kind: "std", name }`, `{ kind: "plane", id }` (a Plane feature) or `{ kind: "face", part, face, at, frame }` (follows the face; frame = where it was the last time; without part/face, from before: fixed).
**References** (`kernel/refs.js`) name a place of a part so that it is found again after every change: a face `{ part, face, at }`, an edge `{ part, faces: [a, b], at }` (by its two faces), a corner
`{ part, vertex: true, faces?, at }`, a whole part `{ part }`, a curve of a sketch `{ sketch, entity, k? }` (in `curves` also `{ sketch }` = all of it), `{ kind: axis|point|curve, id }` = what such a
feature made, `{ origin: true }`; `at` = where it was picked (tells faces of one name apart, finds the nearest when
the name is gone: the feature warns). Names of faces: `<fid>:start`, `:end`, `:end2`, `:<entity>` (sides of a rect `<id>.<k>`), a hole `:<k>`, the inside of a shell `:in:<name>`, a split `:cut`, a rounding `:<number of its ref>`, a sweep
`:side:<entity>`, a thread `:thread`, an import `:<body>.<face>`, repeated ones `<fpattern>/<fid>:…`, unknown ones `:x<n>`.
Everything that has to follow the model (features, mates, notes of drawings, curves taken into a sketch) stores a reference and the last known place, never a place alone.
Sketch constraints: `params.cons = [{ id, type, refs, value? }]`, a ref is a point `{ e, k: a|b|c|s|e|p }` (`{ e: "origin", k: "p" }`) or a curve `{ e }`; types and glyphs in `sketchsolve.js` (CONSTRAINTS).
Sketch entities: `line {a,b}`, `rect {a,b}`, `circle {c,r}`, `arc {c,r,a0,a1}` (radians, counter-clockwise), `polygon {c,r,n,rot}`, `point {p}`; `cons: true` = construction,
`use: true` = taken from the model (fixed): with `from` (an edge `{ part, faces, at }` or a corner `{ part, vertex: true, faces, at }`) it is projected again when the model changes, with `cut: 'slice' | 'outline'`
it is a section or an outline that the sketch offers to update. A text is an anchor `{ t: 'point', cons: true, text: { value, height, font: sans|serif|mono, turn, at } }` and its outlines `{ use: true, of: <anchor> }`
(`settleTexts` in sketch-text.js moves them along, in the kernel too).
A tab is a Part Studio, or a drawing (`"drawing": { source, format, sheet, scale, angle, views, sections, breaks, notes, moved, sheets … }`, no features; the settings with their defaults: `drawing-setup.js`) or an
assembly (`"assembly": { format: 2, instances: [{ id, studio, part, name, fixed, transform }], mates: [{ id, type, a, b, flip, offset, angle, dx, dy, limits? }], relations, groups, patterns, explode, positions }`;
the head of `assembly-model.js` describes it); the server makes them with POST /live/models/{id}/studios { name, kind } (StudioContent.ForKind). Below `drawing` and `assembly` the keys `source` and `studio` are
reserved for the ids of tabs, and so is `source` of a feature `derived` (StudioLinks changes them when a model is copied or restored).
Sketch entities also `spline { pts }`, `ellipse { c, rx, ry, rot }`; `params.image` = a picture behind the sketch { src, aspect, width, x, y, opacity };
constraints also `symmetric` (2 points + line), `arclength`, `driven: true` (a dimension that only shows its value).
Fillet `{ edges, radius }`, chamfer `{ edges, mode: equal|two, distance, distance2, flip }`; an edge ref is `{ part, faces: [name, name], at }` (an edge by its two faces; at = where
it was picked), `{ part, face }` (every edge of a face) or `{ part }` (every edge of the part). Profiles are referred to by
their border and a place inside (`profiles: null` = all; `[{ key, at }]`; a plain key from before still works). Fields of features are strings (expressions), evaluated at regeneration.
Patterns: `skip: ['2', '1,1']` = copies left out, `spacing` / `spacing2`: each | total | equal (missing on fpattern: to the next one in rows, spread evenly on rings and curves). `cosmetic` on thread and hole: drawn, not cut
(missing = cut: old models). Derived `{ source, configuration, parts, dx, dy, dz, axis, angle }`: its parts are `<feature>.<part there>`, its faces `<feature>/<name there>`.
Figure `{ scale, detail: rough|normal|fine, flat, parts: [{ name, color, smooth, blocks: [{ t, c | a/b, r | r2 | size | h | R | ra/rb, round, rot, op: "cut", blend }] }] }` (block numbers in mm,
Z up, the front looks to -Y); parts `<id>` (one group) or `<id>.<n>`. Import bodies of the 3D generation carry `kept: true` (their faces are final).

## Conventions

**Database (PostgreSQL)**: tables PascalCase and singular, key always `Id` BIGINT, every record has `CreateDate/CreateUserId/UpdateDate/UpdateUserId` (filled by `AppDbContext.SaveChanges`),
`UpdateState` (0 deleted, 1 created, 2 updated) for soft delete (`Model`, `PartStudio`, `User`), a `Token` (uuid) for a security key (`UserSession.Token`, `Model.ShareToken`). The content of a Part
Studio and of a version is `jsonb`.

**Security**: every model query goes through `ModelAccess`; a model you may not see answers 404. Every change of `/live` needs a signed-in person, the antiforgery header
`RequestVerificationToken` and the editor right (checked in the business layer). A link never edits. Saving compares the revision in the UPDATE itself (no lost update). The CSP forbids inline script and
style (scripts set styles through the CSSOM). Text is always put into the page with `textContent`, never as HTML. Mail addresses are never logged in full.

**Platform (MatDesign docs/PLATFORM.md, contract 2; the app model docs/APP-MODEL.md)**: `/api*` and the Connections area come from MatPlatform; MatShapePlatform only describes and asks the
services. MatShape consumes `identity.oidc` and `mail.smtp` (both optional) and runs without any variable. A new figure for a home screen is a widget made of existing tiles (no code per shell);
every icon of the definition must be in the MatUi sprite (an icon of `app-icons.svg` fails the validator). `MAT_PUBLIC_URL` wins over the stored public address everywhere
(`InstanceService.SettingsAsync`) and fixes it on *Administration → System* and in `/api/configure`; the stored value stays and comes back when the variable goes.

**UI (MatDesign rules)**: CRUD = list page (toolbar above, table/gallery, pager under it, actions left below) + separate edit page (Save, Back, space, Delete); a model has **tabs** (General, People,
Link, Versions) that are pages of their own. The editor is the special UI of the app (like a designer in a designer app): its own page without the menu, built on the tokens of the toolkit.
Icons via `Ui.Icon` (toolkit sprite + `wwwroot/img/app-icons.svg`; a missing name is a bug). Every `td` has `data-label`. The version at the foot of the menu links to `/About`. The look is `airy` (`data-look` on `<html>` in every layout, MatDesign rule COLOR-12).

**Code**: Microsoft C# guidelines, file-scoped namespaces, `.editorconfig`. The business layer is static classes taking the `AppDbContext` and the actor. No database queries in page models or views
beyond calling the business layer. English identifiers and comments, UI texts only in the catalog. Only the editor gets all `Js.*` texts (`ClientTexts.Script(editor: true)`), every other page the groups in
`ClientTexts.PageGroups`: a new script of a page needs its group there. Text of people is cut with `Text.Cut`, text from outside with `Text.Kept` (the database refuses half an emoji and the character 0);
a record with a unique index is saved with `AppDbContext.SaveOnceAsync` (two requests at the same moment). A new unit of a model is asked for first when it would resize parts (`ModelService.UnitsResizeAsync`).

**Compose files**: no environment variables to set, no placeholders; a stack (`name:`) per file; `docker-compose.yml` (release), `.dev.yml` (nightly + pgAdmin), `.local.yml` (build + pgAdmin, subnet 10.253.39.0/24).

**Git**: commit under the user's name; never add a Claude/Anthropic co-author trailer or a "generated with" line (global rule of the user; it overrides any default). Branches: `main` = release, `dev` =
development. Versions: release `<major>.<minor>.<build>-<date>`, development `nightly-<build>-<date>`, local `local-<date>` (`Directory.Build.props`; `.github/workflows/build.yml` builds, tests and pushes the image).
