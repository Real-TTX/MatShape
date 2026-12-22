<div align="center">

<img src="docs/logo/matshape-mark.svg" width="96" alt="MatShape" />

# MatShape

**3D CAD in the browser – parametric parts from sketches and features, self-hosted.**

Constraint sketches, a full set of features (fillet, chamfer, hole, shell, sweep, loft …), drawings and assemblies as tabs,
STEP export, versions, sharing and an AI assistant that models from words or pictures.
One app container and PostgreSQL, no cloud, no CDN.

</div>

![A flange: variables, sketches, extrude, revolve, circular pattern and a boolean in the feature list](docs/images/studio.png)

---

## What this is about

The parametric CAD tools on the web are great – as long as your parts may live on someone else's servers. MatShape
brings the same way of working to your own server: a **model** holds **Part Studios**, a Part Studio is an ordered
list of **features** (sketch, extrude, revolve, boolean, pattern …) that is run from the top to make the parts. Change a
dimension or a variable and the model follows. The geometry is computed in the browser; the server stores the history,
checks it and decides who may see and change what.

## At a glance

**Sketching – constraint-based, like the CAD tools on the web**
- Sketch on Top / Front / Right, on offset planes or directly on a **flat face** of a part
- Line (as a chain), **spline**, rectangle, centre rectangle, circle, **ellipse**, 3-point arc, **tangent arc (T)**, polygon, **slot**, point,
  **text** (the outlines of the letters), **construction geometry** – every shape by click – click or by **press – drag – release**
- **Editing like OnShape**: **trim (M)** – click or drag across the pieces –, **offset (O)** of a chain, **sketch fillet** of a corner, **mirror**
  (the copies held symmetric), a **picture behind the sketch** to trace it
- Drawing sets the obvious **constraints** by itself: a rectangle is four lines with H/V, a snapped end is coincident, a
  point on a curve stays on it, a nearly level line becomes horizontal
- Constraints **Coincident (I), Horizontal (H), Vertical (V), Parallel, Perpendicular, Tangent, Equal, Midpoint,
  Concentric, Symmetric, Fix** – select first or pick after, shown as **symbols** next to the entities
- **Dimension tool (D)**: click two points, a point and a line, two lines (distance or angle) or one line, circle or arc,
  then type the value – also expressions with variables (`#width / 2`)
- **Colours tell the state**: blue = still free, black = fully defined, red = conflict. The sketch box shows the degrees of
  freedom; conflicting constraints are listed there (and flagged in the feature tree) and are **not applied**, so the
  geometry never tears apart
- **Snapping you can see**: the pointer snaps to ends and centres (•), the middle of lines (M), onto curves, level or upright (H / V),
  at a right angle to the line before (⊥) and lines up with other points (dashed guides); the symbol and the length stand at the pointer.
  No grid snapping – sizes come from dimensions
- **Dimensions are placed like in OnShape**: pick, the dimension follows the pointer, a click places it, type the value; dragged up or
  down it measures across, left or right upright, at a slant the direct distance; an angle measures the quadrant it is dragged into;
  **arc length** (both ends, then the arc); a dimension that would over-define the sketch becomes **driven** (grey) instead of a conflict;
  a click selects a value, a double click edits it; negative distances flip the side; drawn with extension and dimension lines, arrows,
  leaders and angle arcs, and they can be dragged elsewhere later
- **The model follows at once**: a new value, a constraint or a drag rebuilds the parts while the sketch is still open
- **Profiles like OnShape**: every enclosed region counts – a line across a rectangle makes two profiles, a line ending at a corner
  does not spoil one, crossing lines enclose what they enclose
- Select by clicking or with a **box** (to the right: wholly inside, to the left: touched); dragging moves entities as far as the
  constraints allow – a solver (Levenberg-Marquardt with a rank analysis) holds them
- **Geometry from the model**: **Use (U)** projects a clicked edge into the sketch, **Section** takes the cut of the parts by the
  sketch plane, **Outline** their silhouette – as lines, arcs and circles (recognised from the mesh), fixed and black like in OnShape

**Modelling**
- **Features**: extrude (blind, symmetric, through all; new / add / remove / intersect), revolve, **sweep** (a profile along a path),
  **loft** (through profiles), **fillet**, **chamfer**, **hole** (simple, counterbore, countersink, through or with a drill point, tapped),
  **shell**, **rib**, **draft**, **thread** (a real 60° thread), boolean, move / rotate / copy, mirror, linear and circular pattern,
  split at a plane, delete part, offset plane, **variable**, **import** (STL; STEP / IGES see below)
- **Fillet (Shift+F) and chamfer**: click edges in the view (they light up under the pointer), a face takes all its edges, or
  every edge of a part; outer edges are cut round, inner edges filled round; chained edges are mitred, three rounded edges
  meet in a ball corner; chamfer with one distance or two. The edges are known by the **names of their faces**
  (`<extrude>:end`, `<extrude>:<sketch line>` …), so they are found again when a dimension changes
- Every field takes **expressions with units**: `25`, `2.5 cm`, `1 in`, `#d / 8`, `sqrt(#a^2 + #b^2)`, `30 deg`
- **Feature history**: edit (double-click), rename, suppress, reorder, delete, **rollback bar**, live preview while editing
- **Undo / redo**, keyboard shortcuts like the CAD tools on the web – **?** shows them all
- Geometry kernel **[Manifold](https://github.com/elalish/manifold)** (WebAssembly, robust booleans), view **[three.js](https://threejs.org)** – both copied into the project

**Picture to 3D model**
- **Bild** in the toolbar – or paste a picture (Ctrl+V) or drop it on the view: a logo, an icon, a drawing or a photo with
  clear colours (PNG, JPEG, WebP, GIF, SVG) becomes a model, computed in the browser without any AI
- **Colours are found** (near shades merged, the seams of anti-aliasing dissolved) and named (green, black …); the
  background is recognised and left out
- **Elements are recognised**: circles become real circles, rectangles real rectangles, other outlines straight lines –
  with smoothing, edge tolerance and a smallest area against specks
- Per colour: on/off (also by a click into the preview), **height**, colour and name; a **base plate** in the outline of the
  motif, as a rectangle or none; the width in mm
- The result are ordinary features – a sketch and an extrude per colour, each colour **a part of its own in its colour**,
  ready for the **3MF export** to a multi-colour printer; or hand the picture to the AI instead

**AI 3D: mascots and figures from a prompt or a picture**
- **KI-3D / AI 3D** in the toolbar: a **description** ("a friendly lion mascot of a football club with a ball under its arm") or a
  **picture** (a mascot, a figure, a photo) become a 3D figure – in two ways:
- **AI blocks** (with the AI profile of the installation, any provider, also free models): the AI builds a **figure** of soft building
  blocks – spheres, ellipsoids, capsules, cones, boxes, cylinders, tori that melt into each other, cut-outs for mouths and sockets –
  **one part per colour**, the colours cut into each other (ready for the multi-colour 3MF print), flat underneath; then change it
  in the chat ("a red scarf", "a bigger mane"). The new feature **Figur / Figure** can also be edited by hand (blocks as JSON, scale, fineness)
- **[Meshy](https://www.meshy.ai)** (optional, paid credits): a detailed mesh of one picture, up to **four views** or a text, in one to three minutes;
  the mesh becomes a **solid part**: stood upright on the Top plane, scaled to the height you ask for, turned as you like, placed next
  to the parts that are there; a mesh with holes is **rebuilt as a closed solid** – so booleans, splits, a base plate with the club's
  logo and the 3MF / STL export work on it like on any part
- The generation goes on while the dialog is closed or the page is reloaded; the tool shows when it is ready
- Administration → AI → **3D generation**: the Meshy API key (stored encrypted, never shown again), the model (newest or the cheaper
  "lite"), the triangles of a result, limits per person and day and for all per month (counted in generations), a test of the key;
  every generation is in the log of the runs

**Viewing, measuring, export**
- **View cube** in the corner: turns with the view, a click on a face, edge or corner looks from there
- **Section view**: the parts cut at Top / Front / Right or a plane feature, the place of the cut on a slider, either side;
  the cut faces are filled and hatched
- **View themes**: automatic, high contrast (thick black lines), dark, blueprint
- **3D mouse** (SpaceMouse Compact / Wireless / Pro, SpaceNavigator …) straight through **WebHID** in Chrome and Edge – no driver or
  plug-in: turn, move and zoom with the cap, both buttons (isometric view, fit) and the view keys of the larger models; speed and
  "the cap moves the model / the camera" in its menu; allowed once, it is opened by itself after that
- Parts: name, **colour**, hide, isolate; mass properties; measure distances
- **Export: 3MF with part colours** (for slicers), STL, OBJ, PNG of the view, the Part Studio as JSON

**Technical drawings**
- **A drawing is a tab of its own** (+ at the tabs): it follows its Part Studio; dimensions put on **by hand** (two points, the kind by the
  drag direction), **diameters**, **detail views** (Z 2 : 1), **centre marks**, views moved by dragging – and the quick dialog below
- **Zeichnung / Drawing** in the toolbar: front view, top view below it, view from the left beside it (**first-angle
  projection**, ISO / DIN), an **isometric view** and a **section A–A** (cut line with arrows in the top or front view,
  hatched cut faces)
- **Hidden edges** dashed, tangent edges thin, outlines of round faces; computed in the browser with a depth buffer
- **Overall dimensions**, a **title block** (title, model, scale, date, units, drawn by, projection symbol)
- Sheet **A4 – A1**, the largest standard scale that fits or a chosen one; download as **PDF** (to print), **SVG** and **DXF**

**Assemblies**
- **An assembly is a tab of its own**: instances of the parts of the Part Studios, **mates** between connectors on faces (a flat face: its
  middle; a round one: its axis) – **fastened, revolute, slider, cylindrical, planar** – with their values and **sliders** for what may move
- Fixed and loose instances, **exploded view**, **interference check**, **bill of materials** (CSV), export of the assembled parts

**Exchange**
- **STEP AP214 export** (solids with real flat faces and colours; read back by OpenCascade to check it), STL, OBJ, 3MF with colours
- **Import of STEP, IGES and BREP** through OpenCascade (WebAssembly, in a worker, loaded only then) with the faces and colours of the file,
  and of **STL** (faces found at sharp edges) – fillets, holes and booleans work on imported bodies like on own ones

**AI assistant**
- Describe what to build or change ("a plate 80 × 40 × 6 with four holes of 6 mm") – the AI adds **features** you edit
  like your own; the whole answer is **one** undo step, features that do not build are sent back for a **repair**
- **Level of detail**: rough, normal or detailed (real screw sizes, fillets, chamfers, draft …); the AI can also **delete**
  features – its own wrong ones too
- **No parts stuck into each other**: after an answer the editor intersects the parts; separate parts that overlap go back to the
  AI for a repair (join them into one part or move them apart), what remains is shown as a warning
- **Attachments**: a **picture** of an object to rebuild, a **logo** (PNG or SVG) as a template for a sign or relief, or a
  PDF drawing – through the paperclip, by pasting (Ctrl+V) or by dropping files on the panel. Pictures are scaled down in
  the browser; an SVG travels as its paths (exact coordinates) and as a picture
- **Profiles** for any **OpenAI-compatible** provider (OpenAI, OpenRouter with a **free models** filter, Mistral, your own
  server) or a **ChatGPT account** by device code; limits against costs, a log of every run

**Organising**
- **Folders** (nested) for the models: drag a model or a folder onto a folder or onto a folder of the path above, or use "Move to a folder";
  a new model is made in the open folder, a copy lands next to the original
- Folders are **private**: everybody files the models they see – their own and the ones shared with them – in folders of their own;
  deleting a folder deletes nothing in it (its content moves up one level); a search looks through every folder

**Working together**
- **Share** with people who have an account – *editor* or *viewer*, optionally by e-mail – or by **link** to view only
- **Autosave** with revision protection (nothing is overwritten silently), changes of others appear by themselves
- **Versions**: named states of the whole model, open read-only, restore
- **Offline**: recently opened models stay available, changes wait on the device

**Interface**
- English and German, light and dark, **PWA** (installable, iOS safe areas), the feature list becomes a drawer on a phone
- **Your data (GDPR)**: download everything as JSON, delete the account for good
- Design from [MatDesign](https://github.com/Real-TTX/MatDesign) (MatUi 0.13.1)

## Screenshots

### A fully defined sketch

![A rectangle tied to the origin with two dimensions: all lines black, "Fully defined"](docs/images/sketch-constraints.png)

The rectangle came with its four H/V constraints; two dimensions (80 and 40) and a coincident with the origin make it
fully defined – the lines turn black and the sketch box says so. Free geometry stays blue.

### Snapping and live dimensions

| Snapping while drawing | A new value, the part follows at once |
|---|---|
| ![Drawing a line: the H symbol and the length at the pointer, a dashed guide](docs/images/sketch-snapping.png) | ![The width set to 100 while the sketch is open: the extruded part is already wider](docs/images/sketch-live.png) |

### Conflicts at a glance

![A redundant distance in red, listed in the sketch box with a delete button](docs/images/sketch-conflict.png)

A distance that contradicts the length of the same side turns red and is listed in the sketch box with a delete button.
It is not applied, so the rest of the sketch keeps its shape. The feature tree flags the sketch with a warning.

### Picture to 3D model

| The editor | The model |
|---|---|
| ![The picture editor: recognised circles and rectangles, the colours of the picture, base plate settings](docs/images/image-editor.png) | ![The result: a base plate and one coloured part per colour](docs/images/image-model.png) |

An SVG badge: the circles and the square are recognised as such (green outlines), the triangle becomes three lines. Each
colour is a part in its colour on a base plate in the outline of the motif; the yellow triangle stands 2 mm high.

### The AI rebuilds a logo

![The AI panel with an attached SVG logo and the resulting coloured sign](docs/images/ai-attachment.png)

An SVG logo and a picture attached in the AI panel; the answer is a 60 mm sign with the raised circle and square – in
the colours of the logo, as nine features that can be edited or undone in one step.

### Fillets and chamfers

![The fillet dialog with four picked corner edges and the rounded preview](docs/images/fillet.png)

A bearing block: the four corners are picked (orange) and rounded with 6 mm, the boss meets the plate with a 2.5 mm fillet
(an inner edge, so material is added) and has a 1.5 mm chamfer. When a dimension changes, the edges are found again by the
names of their faces – the fillets stay where they belong.

### Section view and the section in a sketch

| Section view | The section as sketch curves |
|---|---|
| ![The part cut at the Front plane, the cut faces hatched, the slider below](docs/images/section-view.png) | ![A sketch on the Front plane with the cut of the part as fixed lines and arcs](docs/images/sketch-section.png) |

### Technical drawing

| The dialog | The sheet (PDF / SVG / DXF) |
|---|---|
| ![The drawing dialog: sheet, scale, views, section, hidden edges, dimensions](docs/images/drawing.png) | ![A3 at 1 : 1 with front, top and side view, section A–A, isometric view and title block](docs/images/drawing-sheet.png) |

### Sketch tools and dimensions like OnShape

| Spline, ellipse, slot, tangent arc, text, trim, offset, fillet | Dimensions: across / upright / direct by the drag direction, driven (grey), arc length |
|---|---|
| ![A sketch with a slot, a tangent arc, a spline, an ellipse, the text "Mat", a trimmed line and an offset with a rounded corner](docs/images/sketch-tools.png) | ![A horizontal, a vertical and a driven distance between two corners, the length of an arc](docs/images/sketch-dimensions.png) |

### Hole and shell, drawing tab, assembly

| Shell with two counterbored holes | A drawing tab with a dimension, a diameter and a detail view | An assembly: a pin fastened on a plate |
|---|---|---|
| ![A box hollowed out and open at the top; the holes keep a wall](docs/images/shell-hole.png) | ![A drawing tab: the settings on the left, the sheet with views, centre marks, Ø6 and detail Z (2 : 1)](docs/images/drawing-tab.png) | ![An assembly tab: two instances, a fastened mate with its values](docs/images/assembly.png) |

### Feature dialog with live preview

| Sketch | Circular pattern |
|---|---|
| ![A sketch on the front plane](docs/images/sketch.png) | ![The dialog of the circular pattern](docs/images/feature-dialog.png) |

Every feature has a small dialog; the model updates while you type.

### More

| Measure | Dark |
|---|---|
| ![A measured distance](docs/images/measure.png) | ![The editor in the dark theme](docs/images/studio-dark.png) |

| Models in folders | Inside a folder | Versions |
|---|---|---|
| ![The models with thumbnails, two folders above them](docs/images/models.png) | ![The folder Vorrichtungen: a folder and a model in it, the path above](docs/images/folders.png) | ![The versions of a model](docs/images/versions.png) |

| Revolve | Viewed through a link |
|---|---|
| ![A revolved part](docs/images/revolve.png) | ![A model through its link, view only](docs/images/link-view.png) |

| AI assistant | AI profile (free models only) |
|---|---|
| ![The AI built a plate with holes and repaired it itself](docs/images/ai-assistant.png) | ![An OpenRouter profile with the free models loaded](docs/images/ai-profile.png) |

| Phone | | |
|---|---|---|
| ![The editor on a phone](docs/images/phone-studio.png) | ![The feature list as a drawer](docs/images/phone-features.png) | ![Models on a phone](docs/images/phone-models.png) |

## Quick start

Ready-made images (amd64 + arm64) are published to the GitHub Container Registry:

| Tag | Built from | Use it for |
|---|---|---|
| `ghcr.io/real-ttx/matshape:latest` | `main` | releases |
| `ghcr.io/real-ttx/matshape:nightly` | `dev` | the newest features |

### 1. Just run it

Copy this into `docker-compose.yml` and start it – nothing else needed:

```yaml
name: matshape

services:
  web:
    image: ghcr.io/real-ttx/matshape:latest
    restart: unless-stopped
    ports:
      - "3939:3939"
    volumes:
      - web-data:/data
    depends_on:
      db:
        condition: service_healthy

  db:
    image: postgres:17
    restart: unless-stopped
    environment:
      POSTGRES_DB: matshape
      POSTGRES_USER: matshape
      POSTGRES_PASSWORD: matshape
    volumes:
      - db-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U matshape -d matshape"]
      interval: 5s
      timeout: 5s
      retries: 20

volumes:
  web-data:
  db-data:
```

```bash
docker compose up -d
```

Open **http://localhost:3939** and register – **the first account becomes the administrator**. After that, registration
is closed: an administrator adds accounts (*Administration → Users*) or opens registration (*Administration → System*).
An update is `docker compose pull && docker compose up -d`.

For the internet: change the database password and put a TLS proxy (Caddy, Traefik) in front that sets
`X-Forwarded-Proto` / `X-Forwarded-Host`.

### 2. From source

| File | Branch | Image | Services |
|---|---|---|---|
| `docker-compose.yml` | main | `ghcr.io/real-ttx/matshape:latest` | web, db |
| `docker-compose.dev.yml` | dev | `ghcr.io/real-ttx/matshape:nightly` | web, db, pgAdmin (3940) |
| `docker-compose.local.yml` | – | built locally | web, db (3941), pgAdmin (3940) |

```bash
docker compose -f docker-compose.local.yml up -d --build   # or ./scripts/redeploy.ps1 (-Clean = empty volumes)
```

Every file is a stack of its own (`matshape`, `matshape-dev`, `matshape-local`) and needs no variables.

### Settings that matter

None of them is required; without them MatShape runs with its own accounts and without e-mail. **Mattiverse** sets them
when it installs MatShape.

| Variable | Meaning |
|---|---|
| `ConnectionStrings__Default` | PostgreSQL (default in the image: `Host=db;Database=matshape;Username=matshape;Password=matshape`) |
| `DataDirectory` | Folder of the session keys, the encrypted AI secrets and the connections (`matplatform/`); default `/data`, the volume `web-data` |
| `MATSHAPE_ADMIN_PASSWORD` | A headless install: while there is no user, the administrator `admin@matshape.local` is created with this password at the start (at least 10 characters), so the registration is closed from the start. Mattiverse sets a generated value. Empty = as before: the first account that registers is the administrator |
| `MAT_API_KEY` | Key for the platform API `/api/*` (header `X-Api-Key`) |
| `MAT_PUBLIC_URL` | The public address of MatShape (for the document links and the links in e-mails); set = *Administration → System* only shows it. Mattiverse sets it once MatShape has an address of its own |
| `MAT_FRAME_ANCESTORS` | Addresses that may show MatShape in a frame (the window of Mattiverse); Mattiverse sets it |
| `MATIDENTITY_AUTHORITY`, `MATIDENTITY_CLIENT_ID`, `MATIDENTITY_CLIENT_SECRET`, `MATIDENTITY_INTERNAL_URL` | Sign-in through **MatIdentity** |
| `MATSMTP_HOST`, `MATSMTP_PORT`, `MATSMTP_USERNAME`, `MATSMTP_PASSWORD`, `MATSMTP_FROM`, `MATSMTP_TLS` | E-mail through **MatSMTP** ("a model was shared with you") |

### After the first sign-in

*Administration* holds **users**, **connections** (what MatShape uses of other apps), **system** (registration, public address) and **AI**: add a profile (provider, key,
*Load models*, *Test*, *Activate*), set limits for tokens per person and month, and look at every run. Keys and ChatGPT
sign-ins are stored **encrypted in the `/data` volume**, never in the database or the browser.

### The volumes

```
web-data  (/data)   session keys, encrypted AI secrets ({data}/secrets/ai), connections entered by hand ({data}/matplatform)
db-data             PostgreSQL 17: accounts, models, folders, Part Studios (jsonb), versions, AI runs
```

## Mat platform: API and sign-in through MatIdentity

MatShape follows contract 2 of the platform contract of the Mat apps ([MatDesign `docs/PLATFORM.md`](https://github.com/Real-TTX/MatDesign/blob/main/docs/PLATFORM.md),
package MatPlatform 2.2.1 in `src/MatShape/MatPlatform`, a copy that is never edited here; the app model:
[`docs/APP-MODEL.md`](https://github.com/Real-TTX/MatDesign/blob/main/docs/APP-MODEL.md)): Mattiverse and other apps can show, watch and set up MatShape
without knowing it beforehand.

**What MatShape uses:** the sign-in through MatIdentity (`identity.oidc`, through the `MATIDENTITY_*` variables) and the e-mail through MatSMTP
(`mail.smtp`, through the `MATSMTP_*` variables), both optional. MatShape depends on no other app and runs the same without Mattiverse.

**What MatShape adds to a home screen** (Mattiverse's, for example): the icon *MatShape* (`/Documents`) with the quick actions *New document*
(`/Documents/Edit`), *All documents* and *Shared with me*, and two widgets for administrators: *Documents* (documents, shared, with a link, changed in
7 days) and *Active users*.

**Connections:** *Administration → Connections* (`/Admin/Connections`, administrators only) shows what MatShape uses, where it comes from (the variables or
not connected) and what it adds to a home screen; `GET /api/connections` answers the same as JSON.

| Endpoint | Access | What it is |
|---|---|---|
| `GET /api` | anonymous | the description: pages *Overview* and *Settings*, tiles, fields, actions, roles `admin` / `user`, what it consumes and contributes |
| `GET /api/health` | anonymous | `ok` / `degraded` (no active administrator) / `down` (database gone) |
| `GET /api/state[/{key}]` | key or token | tiles: active users, models, shared models, models with a link, Part Studios, versions, changed in 7 days, registration, last change |
| `GET` / `PUT /api/configure` | key or token | registration open, public address (fixed while `MAT_PUBLIC_URL` is set) |
| `GET /api/connections` | key or token | the connections: what MatShape uses and adds to a home screen |
| `POST /api/actions/cleanUp` | key or token | removes ended sessions and models deleted more than 30 days ago |

The other actions are links (*Open* `/Documents`, *Users* `/Admin/Users`, *Connections* `/Admin/Connections`, *System* `/Admin/System`).

**Sign-in through MatIdentity** is on when `MATIDENTITY_AUTHORITY` is set: OpenID Connect with PKCE, back-channel logout
at `/signout-backchannel`; the local form stays at `/Account/Login?local=1`. **E-mail through MatSMTP** is on with
`MATSMTP_HOST`: a note when a model is shared with someone (can be switched off in the profile).

## Status

| Milestone | Content | Status |
|---|---|---|
| M0 | Skeleton, Docker, CI, versioning, logo | ✅ |
| M1 | Accounts, models, sharing, link, versions, PWA, offline | ✅ |
| M2 | Editor: features, expressions, history, rollback, export | ✅ |
| M3 | View cube, view themes, shortcuts, colours, 3MF | ✅ |
| M4 | AI assistant with profiles, limits, repair rounds | ✅ |
| M5 | **Constraint sketcher**: solver, constraint tools and symbols, dimensions by picks, conflicts | ✅ |
| M6 | **AI attachments**: rebuild from pictures, logos as templates | ✅ |
| M6b | **Picture to 3D model**: colours, recognised circles / rectangles, base plate, a part per colour | ✅ |
| M7 | **Fillet / chamfer**, **section view**, **model edges / section / outline in sketches**, **technical drawings** (PDF, SVG, DXF) | ✅ |
| M8 | **Sketch tools** (trim, offset, fillet, mirror, slot, tangent arc, spline, ellipse, text, picture), **dimensions like OnShape** (driven, arc length) | ✅ |
| M9 | **Hole, shell, rib, sweep, loft, draft, thread**; **drawings as tabs** (dimensions by hand, details, centre marks); **assemblies** with mates, BOM, interference | ✅ |
| M10 | **STEP export**, **STEP / IGES / BREP / STL import** (OpenCascade in a worker with a Content-Security-Policy of its own) | ✅ |
| M11 | **Models** (were "documents"; old addresses lead to the new ones) in **folders** of their own per person; **3D mouse** (WebHID); AI: **level of detail**, **deleting**, **overlap repair** | ✅ |
| next | Surfaces, sheet metal, configurations, real-time collaboration, more mates (gear, rack, limits) | open |

## Development

```bash
dotnet build MatShape.slnx
dotnet test                       # unit tests
```

With `MATSHAPE_TEST_DB` set (e.g. `Host=localhost;Port=3941;Username=matshape;Password=matshape;Database=postgres` while
the local stack runs), the database tests run too – each creates, migrates and drops a database of its own. A test checks
that every text key of the server and the editor exists in English and German.

The real tests are end to end in a browser (Playwright's own headless shell): register, sketch with the mouse,
constraints and dimensions, extrude, undo, offline, the link as a guest, a phone, dark mode. The geometry can also be
tested in Node: import `wwwroot/js/cad/model.js` with a Manifold kernel and call `regenerate(kernel, content, 'mm')`.

Migrations: `dotnet ef migrations add <Name> -p src/MatShape -o Data/Migrations` (applied at start-up).
Texts: `src/MatShape/Resources/Texts/*.json` (`{"en": …, "de": …}`). More on the architecture in [CLAUDE.md](CLAUDE.md).

## How it is built

- **ASP.NET Core 10** (Razor Pages + minimal API), **EF Core** with **PostgreSQL** (the history of a Part Studio is `jsonb`)
- Business logic in static classes with a permission check in every function; a model you may not see answers 404
- The editor is **plain JavaScript** (ES modules, no build step): `model.js` runs the features with Manifold,
  `sketchsolve.js` solves the sketches, `sketcher.js` is the sketch editor, `viewport.js` the three.js view,
  `blend.js` builds fillets and chamfers, `solids.js` hole / shell / sweep / loft / draft / thread, `sketchtools.js` trim / offset /
  mirror, `drawing.js` + `drawingeditor.js` the drawings, `assembly.js` the assemblies, `step.js` STEP and STL
- The server never runs geometry: it stores and validates the feature list and saves with a revision check in the
  UPDATE itself (no lost update)
- CSP without inline script or style (`'wasm-unsafe-eval'` for the kernel only; the STEP reader in its worker under `/lib/occt` alone may
  evaluate script), antiforgery header on every change

## Branches & versioning

| Branch | Purpose | Version | Image tags |
|---|---|---|---|
| `main` | Release | `0.1.<build>-<yyyyMMdd>` | `<version>`, `latest`, `release` |
| `dev` | Development | `nightly-<build>-<yyyyMMdd>` | `<version>`, `nightly` |
| local | – | `local-<yyyyMMdd>` | – |

`Major`/`Minor` live in [`Directory.Build.props`](Directory.Build.props), the build number comes from the GitHub action
(`.github/workflows/build.yml`, which builds, tests and publishes the images). The version at the foot of the menu leads to
the *About* page.

## Logo

| Favicon (16–32 px) | App icon | Maskable (PWA) | Logo light | Logo dark | Mono |
|---|---|---|---|---|---|
| <img src="docs/logo/matshape-favicon.svg" width="32"> | <img src="docs/logo/matshape-mark.svg" width="64"> | <img src="docs/logo/matshape-maskable.svg" width="64"> | <img src="docs/logo/matshape-logo.svg" width="200"> | <img src="docs/logo/matshape-logo-dark.svg" width="200"> | <img src="docs/logo/matshape-mono.svg" width="64"> |

An isometric block with a hole and a dimension on MatShape green **#3CB764** – close to the typical CAD green, but a
little lighter and more yellow. Text on the green is near black (7.3 : 1); links and accent text use the darker
**#1D7A3C** (dark mode **#5FD384**).
