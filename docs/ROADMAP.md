# Roadmap: MatShape next to OnShape

Where MatShape stands compared with OnShape, what is missing, and in which order it makes sense to build it. The comparison comes from the audit of December 2026
(96 findings, all areas of the editor and the server); update this page when something from it is done.

Size: **S** a day or less, **M** a few days, **L** a week or more.

## Where it stands

| Area | There | Missing compared with OnShape |
|---|---|---|
| **Kernel** | Exact bodies (OpenCascade 8) in a worker, only what changed is computed again, references by name that follow the model, meshes beside exact parts | Surfaces as parts of their own, sheet metal, frames |
| **Sketch** | Solver with a rank analysis and reasons for conflicts, all usual constraints and dimensions, trim, extend, split, offset, patterns, text, DXF / SVG, curves that follow the model | Sketches in space (there are curves in space), constraints between two sketches |
| **Features** | The usual solid features with their end conditions, patterns of parts and features (also along a curve), direct editing, planes, axes, points, helixes and curves, threads, derived parts, tables of variables and configurations, folders | FeatureScript (features written by users), surfacing tools, guide curves of a loft, fillets with two radii or a conic section |
| **Assemblies** | Real solver with loops, limits, relations, sub-assemblies, patterns, named positions, configurations of the parts, interference, parts list | Parts of **other** models, standard content (screws, nuts, bearings), animation, configurations of an assembly |
| **Drawings** | Associative dimensions, tolerances, hole callouts, sections of every kind, details, sheets, balloons, parts list, PDF / SVG / DXF | Templates of the company, weld symbols, tables for holes and revisions |
| **Working together** | Changes merged feature by feature, complete history, versions with compare, trash, offline | Presence (who is here, who edits what), comments, branches |
| **Data management** | Folders, sharing by person and by link, material, mass and inertia of the parts | Release process, part numbers, several links with an expiry, teams, a public API |
| **Not in OnShape** | Runs on your own server, works offline, AI assistant, picture → 3D, figures for multi-colour printing | |

## What comes next

In this order: first what other steps are built on.

### 1. Large data outside the content (M)

Imports, exact bodies and pictures are stored inside the feature list today. That makes every save, every step of the history and every offline copy as large as the import.

- Table `ModelBlob` (model, SHA-256, size, media type), the files under `{data}/blobs/<sha>`; `PUT` / `GET /live/models/{id}/blobs/{sha}` with `ModelAccess`; the server computes the hash itself
- The content keeps `{ blob: "<sha>" }`; the old form stays readable for good
- To think of: copies, versions and history keep a blob alive; the GDPR export and the housekeeping know it; the service worker keeps it for offline use; the volume belongs into the backup

### 2. Presence and changes at once (L)

- Server-sent events on `/live/models/{id}/events` instead of asking every few seconds: new revisions, tabs, who is here and which feature somebody has open
- After that, changes as steps (`set`, `insert`, `remove`, `move` of a feature) with the revision they are based on, instead of the whole content; the three-way merge (`merge.js`) stays for what overlaps
- To think of: more than one container needs `LISTEN / NOTIFY`; names are never shown to guests of a link

### 3. Comments (M)

- Table `ModelComment` with an anchor: a feature, a face or an edge by its reference, a place in a drawing; the last known point when the reference is gone
- A role between viewer and editor; mentions by mail through `MailService`; text only

### 4. Parts of other models (L)

- An instance and the feature "derived" may point to `{ model, version, studio, part }`, always **pinned to a version**: nothing changes unasked, the editor says when there is a newer one
- Table `ModelReference` for "where used"; whoever opens the assembly needs the right to see the source, or the version is copied when it is linked
- On top of it: a library of **standard parts** (screws, nuts, washers, bearings) as models with configurations

### 5. Release process and part numbers (M)

- `ModelVersion.State` (draft, in review, released, obsolete); a released version can be neither changed nor deleted
- Part number, revision and finish beside material; mirrored into a table for the search, the parts list and the title block
- The table of revisions on the drawing sheet follows from it

### 6. Surfaces (L)

- A second kind of part: an open sheet. Extrude, revolve, sweep and loft of open profiles, fill, offset, trim, extend, sew, thicken; "up to surface" and "split by surface"
- To think of: volume, booleans, 3MF and STL refuse open sheets with a clear sentence; the mesh kernel cannot hold them

### 7. Frames, then sheet metal (L each)

- **Frames** are the smaller step: profiles (tubes, angles, aluminium extrusions) along the lines of a sketch, corners mitred or butted, a cut list for the parts list and the drawing
- **Sheet metal** as data of its own – walls joined by bends with radius and K factor – from which both the folded part and the flat pattern are made, so that they always agree; the kernel cannot
  unfold a finished solid. Output: DXF with a layer for the bend lines, a bend table

### 8. Branches (L)

- `ModelBranch` from a version; compare and merge with the modules that are there (`StudioDiff` on the server, `merge.js` in the editor)

### 9. An API and exports on the server (L)

- `/api/v1` with keys per person and the functions of the business layer; webhooks for new versions
- STEP, STL and PDF without a browser: the kernel modules already run in Node, so a small worker container takes jobs from a table

### Smaller things

| | Size |
|---|---|
| Several links per model: expiry, one fixed version, "no export" (hidden only: the geometry is made in the browser), password | M |
| Teams as members of a model | M |
| Limits per person (storage, models, versions) and their numbers for the administrator | S |
| Templates for drawing sheets with an own title block and logo | M |
| Animation of an assembly between two named positions, stop at the first contact | M |
| Sketches in space | L |
| Loft with guide curves, and tangent to the face beside the profile | M |
| Fillets with two radii, conic section | M |
| Configurations of an assembly; own material, colour and part number per configuration; a sketch dimension as a column without a variable | M |
| Mass and centre of an assembly | S |
| Colours of single faces in STEP and 3MF | S |
| Drawn threads on the parts of an assembly | S |
| Folders inside folders of the feature list | S |
| A fixed set of models whose computing time the CI watches | S |

## Known limits of the features

They end in an error that names the reason, or in a longer wait; none of them gives a wrong part.

| | |
|---|---|
| **Shell** | An open face that runs smoothly into a rounded one (hollow first, then round), a fillet or chamfer along a spline |
| **Draft** | Walls over a spline |
| **Chamfer** | Exactly as wide as the face beside it (a hair less works) |
| **Speed** | Moving a wall over a spline takes 6 to 50 seconds, a merged pattern of overlapping spline bodies about a minute; a feature that takes longer than two minutes is stopped and reported |
| **Without the exact kernel** (old browsers) | The sharp inner corners of some shells differ from the exact kernel, which rounds them (up to 2 % of the volume) |

## What is left out on purpose

- **FeatureScript**: a language for own features is a product of its own. The AI assistant and the variables cover part of the need; a small, safe subset may follow the API.
- **Simulation and CAM**: other programs do that well with the STEP file.
- **Rendering in photo quality**: the view shows material, light and shadow; pictures for a catalogue are the job of a renderer.
