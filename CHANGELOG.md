# Changelog

## Unreleased — notebook results as document blocks

A document can now place live marimo notebook results beside its own prose, paginated and
styled by this runtime, and saved as the authored element rather than as a session's output.
The notebook runs in marimo Studio; this side owns the document half.

### Host API 5

A document with notebook results exposes more than a diagnostic: `hosts.available()` lists the
catalog it has not placed, `editor.moveBlock` / `removeBlock` / `removeInline` are the
structural edits a panel may ask for, and `contributes.menu` is a live Insert submenu whose
rows are asked for when it opens. `plugins/marimo` declares API 5.

### The hidden library is a catalog (place, reorder, remove)

`marimo-doc sync` used to park exactly the hosts `body.html` named, which made every new
block a rebuild. The library is now a **catalog**: one host per showable cell, plus the
body's outputs and inline values. A host no block claims stays parked, live and invisible,
so a result the notebook already has can be placed without a build.

- **`hosts.available()`** lists the parked hosts. The `plugins/marimo` plugin contributes a
  **live Insert submenu** (`contributes.menu`): **Insert → Notebook results** lists the
  results no block uses and places one without a build. A `value:` result goes in at the
  caret with `editor.insertInline`; a block goes through `insertBlock`. The management panel
  remains for state, removal (**Remove** on an inline value too) and **↑/↓** reordering.
- **`contributes.menu`** is a new plugin contribution kind: `instance.menu[id]()` returns
  `{items, select}` when the submenu opens, so a list can be a question about the open page
  rather than a declaration frozen at install time.
- **`editor.removeInline(node)`** removes a `value:` slot from its sentence without taking the
  paragraph with it; the host returns to the library and the slot becomes available again.
- **A placed result is a content unit.** Clicking a block's **frame** (the outer few pixels;
  the interior and its controls still drive the notebook) selects it with the figure tools;
  an inline value is selected with **Alt-click**. **Remove** routes to
  `editor.removeBlock` / `editor.removeInline`, parking the host. Size controls are hidden —
  the notebook owns the result's size. `session.strip` and the history snapshot drop the
  selection attribute, so a save cannot carry an outline.
- **A `value:` result can be placed as a block or inline.** The Insert menu offers both; the
  host is the same `mo-value` element, the slot decides whether it sits in a block or inside
  a sentence.
- **The demo has an interactive lab in the catalog**: a counter button, a submittable form, a
  multiselect and a filtered table. They are catalog-only, so they are inserted from
  **Insert → Notebook results** and exercised in place (the `check` asserts the button and
  the form).
- **The demo proxy is transparent about `Host`/`Origin`.** Studio keys a view client by the
  host it is served under; rewriting them to the private Studio port made a widget update
  look like a stale client (`409 Conflict`, shown as a widget error). The proxy now forwards
  the public headers. A stale tab (a second tab, or one open across a rebuild) still gets a
  409; the page shows **“This tab is out of date”** with a Reload button.
- **`editor.moveBlock(node, ±1)` and `editor.removeBlock(node)`** are the structural edits a
  plugin asks for, so one history entry, the dirty flag and a repagination stay the editor's.
  Removal parks every host before the block leaves — a deleted block unplaces a result, it
  never destroys one.
- **`sync --minimal`** restores the old exact library for a view that wants to run nothing it
  does not show. The default is the catalog; `create()` writes one too.
- **A save route**: `doc.json` may carry `"save": {"url": …}`. `doc-edit.js` POSTs the body
  there and honours `{ok, reload}`, which is how a served host writes the view's `body.html`
  without a file picker. A view with no route keeps the picker/download path.
- **`npm run demo:marimo` is disposable now.** It copies the notebook and view into
  `.test-tmp/demo-marimo-<pid>/`, injects the plugin, syncs the catalog, runs Studio in
  trusted mode, and serves a proxy whose `POST /__demo/body` writes the temp view. Save
  reloads into the rebuilt page; Ctrl-C removes the temp copy. `demo/marimo` is untouched.
- **Tests**: `hosts.spec.js` asserts place → move → return keeps the same node;
  `view-doc.spec.js` opens the injected plugin on a `file://` draft and places a catalogued
  result; `test/unit/demo-server.test.js` covers the proxy and the write route.

### The body is the page (`body.html`, schema 2)

A view's body was a four-kind block list — `heading`, `prose`, `quote`, `host` — and the
page projected it into DOM on the way in and back into blocks on the way out. That second
projection was the bug: a list, a table, a link, a bold run, a figure, or anything else the
editor can author was **silently dropped on save**, because `doc-edit.js` had its own
serializer that understood paragraphs and nothing else.

The body is now `body.html`: **the page's `#content`, verbatim**, one block per line.

- **One serializer.** `doc-edit.js` calls `session.strip()` (the page's rules for what the
  session built) plus `figures.prepareClone()` (a figure's authored shell) on a clone and
  takes `#content.children`. Nothing is re-implemented, so everything the editor can author
  survives a save — and a save never carries a sheet, a page break, a resolved host, a site
  id, a notice, a slot state or a fallback verdict.
- **`doc.json` is metadata**: `{"schema": 2, "title": …, "edit": true}`. The page never writes
  it.
- **`marimo-doc migrate --view …`** converts a schema 1 `doc.json` block list into
  `body.html` + metadata (captures included), once. `sync`, `build`, `validate` and the
  provider all read the new pair; a schema 1 view still assembles, with the same renderer
  `migrate` uses.
- **Captures are authored**: `<img data-marimo-snapshot="">` inside its slot, so the fallback
  is part of the body and survives a save. A one-file copy inlines the image and records
  `data-doc-src`; the writer restores the authored `assets/…` path instead of baking base64.
- **`npm run demo:marimo -- --trusted` now actually trusts.** The flag was printed and
  documented but never set `MARIMO_STUDIO_TRUSTED_SERVER_RUNTIME`, so Save always fell back
  to a download. Fixed, and the demo proves the whole loop: edit → save `body.html` → reload
  (Studio rebuilds on the next request) → the prose and all 11 hosts, still live — and the
  edit survives a server restart.
- **Tests.** `view-doc.spec.js` asserts the round trip is byte-identical, that a list, table,
  link and bold run survive, and that a draft's Save writes `body.html` (not the page, not a
  block list); `demo/marimo/check.mjs` asserts the same on the served view in all three
  flavours.

### Added

- **`#marimo-library` and `[data-marimo-slot]`** — a block names a notebook result
  (`cell:<name>`, `output:<variable>`, `value:<selector>`) and receives the one host that
  answers it. The host is *moved* out of the library into the block, once: Studio resolves
  hosts by site id, so a clone appears to work and then stacks duplicate output. A block is
  atomic to the planner and re-measures itself while its result resolves.
- **`src/hosts.js`, capability `hosts`** (`scan`, `usage`, `diagnostics`, `libraryMarkup`) and
  host api **4**. Every mode builds it: a viewer with slots and no module would show empty
  blocks.
- **A block states its own condition** — `pending`, `live`, `missing`, `error` (with the
  host's `data-marimo-diagnostic-code`), or `unavailable` when nothing answered at all. The
  notice is `data-runtime="ephemeral"`, so a save never carries it.
- **`plugins/marimo/`** — a panel listing each block's host, state and diagnostic, plus a
  re-claim command. It declares no `insert` contribution on purpose: a host the page invents
  has no projection site, so adding a result is an edit to the view's source and a rebuild.
- **`#app-shell`** around the document, and `docs/HOSTS.md` for the contract.
- **`node build.mjs view`** — the reader flavour with two markers
  (`<!-- @doc:content -->`, `<!-- @doc:library -->`) and a `viewer-template.json` that names
  them and hashes the page, so a provider patches a contract instead of an element boundary.
  `build` writes it into `dist/`; `check` refuses a stale one.
- **`integrations/marimo/`** — the view provider as a package (`marimo-doc/doc`), split so
  only the Studio-facing half imports Studio: `assemble` and `vocab` are standard library.
  `marimo-doc sync` records the notebook's vocabulary in `hosts.json`, regenerates
  `library.html` from the body (keeping attributes such as `accept`), and names every block
  that points at something the notebook no longer has — with a suggestion. `marimo-doc build`
  assembles the page with no Studio at all, inlined into one file; `validate` checks a project
  against itself.
- **Captures and the offline document.** `assets/<kind>-<target>.png` becomes the slot's
  authored fallback: visible until the live host resolves, and kept — with a muted caption
  rather than an error — when there is no notebook at all. A value missing from a sentence is
  an inline `—`, not a paragraph. `demo/marimo/snapshot.mjs` writes the captures;
  `test/browser/view-doc.spec.js` opens the assembled document from `file://`.
- **Three flavours of a view.** `node build.mjs view --mode=view|edit|comment` writes the reader,
  the editor, or the review page — same body, same notebook, one editing surface each. A draft
  gets the real editor (toolbar, undo, styles) over live results; a review gets comments and
  read-only prose; a view gets the prose layer and *Save doc.json*. `assemble()` ships the
  prose layer only for a `view` template, and every slot is `contenteditable="false"` in all
  three, so the caret cannot enter a notebook result.
- **Editing prose (the write path).** `"edit": true` ships `doc-edit.js`: prose and headings
  become editable (a result never does), and *Save doc.json* writes the body the page was
  built from through the File System Access API, with a download fallback where the picker is
  blocked. Host blocks keep the fields the editor does not touch, matched by slot key. After a
  save the page asks the server what it now serves and says which happened — *the served page
  already has this body* (reload) or *…still has the OLD body* (you saved a copy) — because
  "my edit vanished on reload" has two causes and only one of them is the code's fault.
- **Save writes the source, not the artifact.** A page assembled from a body provides a
  `body` capability, and `toolbar.save()` and the review bar ask for it first: in a draft the
  editor's Save (and ⌘S) writes `doc.json`, and the review bar's button is relabelled **Save
  body**. A document that provides none saves exactly as it always has, and *Save as… → HTML*
  still writes the page — a copy that carries `#doc-data`, so an exported document knows the
  body it was built from. `#doc-data` and the writer now travel in every flavour, not just the
  reader's.
- **A comment page is a read-only build.** `--mode=comment` composes it the way the viewer is
  composed (`buildReadOnly`), instead of taking the editor build and rewriting its settings:
  the editor's `doc-bar` is an `online` asset, and a copy that *needs* it fails its hash check
  the moment the working tree moves ahead of the release tag. Caught by the demo: the comment
  page booted to `doc-bar: hash does not match the manifest`.
- **A built document keeps its title.** The toolbar's title input carried
  `value="Standalone HTML Doc"` and `initTitle()` wrote it back on boot, renaming every built
  flavour — a view's `<title>` from its provider, an exported copy, anything. The file's own
  title now wins; the input starts from it.
- **`npm run demo:marimo`** — a real notebook, a real provider (`demo/marimo/`), and a real
  document: prose in `doc.json`, results named by slot, assembled into the shipped viewer and
  served by Studio. The notebook shows a text input, a dropdown, a slider, `mo.stat` panels, a
  rendered heading, an SVG chart, marimo's own table, a computed callout and an accordion.
  `demo/marimo/check.mjs` asserts the whole thing (25 checks), including controls that move
  four blocks at once, inline values that stay in their sentences, the serializer's round trip
  and the no-edit rule for results.
- **The document states its own typography.** Headings, list markers and links are UA
  defaults this runtime had always relied on — and a Studio view serves the document inside an
  application whose CSS reset, in a cascade layer, flattens `h1..h6` and strips
  `list-style`. The scale is now stated in `page-styles.css`, scoped to top-level blocks so a
  notebook result keeps the notebook's typography; `test/browser/embedding.spec.js` holds a
  reset and a clean page to the same rendering.

### Changed

- **Undo is host-safe.** The history snapshot keeps the slot and drops its tenant; `restore()`
  parks every host in the library before replacing `#content` and re-claims the restored slots
  with the *same* nodes. A copy's markup is no longer a source of hosts.
- **A slot is authored markup.** Normalization no longer unwraps a `[data-marimo-slot]`
  container, which would have lifted the host out of the element its claim is recorded
  against.
- **The save path refuses session facts.** `session.strip()` removes `[data-marimo-host]`,
  restores the empty host from its `<template data-marimo-placeholder>`, and drops the slot's
  condition; `session.problems()` names any of those that survives. It also cleans a **parked
  catalog host** — one never moved into a block — of the build's site id, the session's state
  and any rendered output, so a full-document copy carries the authored empty library.
- Two toast specs waited for *a* toast rather than for its message, and failed on a loaded
  machine; they now wait for the state they assert.

## v0.14.1 — 2026-12-05

A figure used to arrive with a caption the importer invented from its filename, so every
image started with text nobody wrote and the only way to have a bare figure was to delete
it. A caption is now a choice made per figure, and the choice is a switch.

### Added

- **A caption switch in `#figure-tools`.** `Caption` (`aria-pressed`) adds a `<figcaption>`
  to the selected figure and puts the caret in it, or switches it off again. Off is
  `data-caption="off"` on the `<figure>`, not a deletion: the text stays in the file and
  switching back on restores it, because a toggle that discarded what it toggled would be a
  delete wearing a toggle's clothes.
- **A figure arrives without a caption.** `insertFiles()` (drag, drop, paste, Import) builds
  the figure bare — `defaultCaption()`, the filename-derived caption, is gone. A caption a
  *caller* supplied still arrives shown: `insertHTML({caption})` is a plugin saying "this
  figure has a caption", and the switch then hides it like any other.

### Changed

- **An empty caption is not content.** Switching off a caption that has no text removes it;
  `prepareClone()` drops one left empty, so a saved file never carries a caption bar with
  nothing in it; `buildStatic()` drops a switched-off or empty caption from the static copy
  and falls back to the source's name for `alt` — a hidden `<figcaption>` is still visible to
  pandoc's reader, so leaving it in would export the caption the author switched off.
- **`sd-export.lua` no longer reports a caption-less figure as unknown.**
  `unknown:figure-without-caption` was how a figure with no caption read as a lost export;
  it is now an authored shape, and silence is the right report.

## v0.14.0 — 2026-11-26

Five changes that only make sense together: the library can now replace a document's **loader**,
the document can say whether it may, the chrome finally says what happened, and a document in a
library writes itself back.

### Added

- **The release publishes the loader's own bytes.** `dist/cdn/` now carries byte copies of the
  four infra bodies (`registry`, `boot-ui`, `bootstrap`, `boot-ui-styles`) and a release entry
  lists them with `role: "infra"`, a `url` and a `sha384` — and no `mode`, because
  infrastructure has none. Infra is still always inline *inside a document*: the thing that
  verifies hashes cannot be a thing that might fail to arrive. But that made a loader fix
  unreachable — there was nothing to fetch, so a re-pin could never carry it. The rows are
  gated on the tag actually shipping the file, so a release before this one keeps an entry with
  no infra rows: an entry is a claim about the past.
- **`#doc-settings.updates.inline`** — `ask` | `allow` | `never`, absent meaning `ask`. Consent
  for the library to replace this document's loader in place. The library already read exactly
  this path. Written by the settings sheet on Done and by **nothing else**: no save path, no
  policy, no export — a document that can grant consent is not a consent. `repin()` now reports
  both halves (`moved` and `left`, with the reason), because a caller that only saw `moved`
  would let a person believe the loader came with the pin.
- **One toast, shared.** It has to exist in the ribbon, in the minimal bar, in a viewer's bar
  and under a failed boot — so it is one element in the body, not furniture in a bar that three
  of those four never load. A manual save answers; a *successful autosave says nothing* (the
  ribbon carries `Saved 12:04` instead); any failure speaks, and an error is `role="alert"` and
  stays until dismissed. A conflict is a bar, not a toast: it is a decision.
- **`‹ Library`, top left, where the mark was.** A document with a `cloud` record already knows
  where it belongs, and the way back is the one thing a person looks for. Origin-relative
  `href="/"`, so a copy on another host goes to that host's shelf; with no `cloud` the link is
  not there at all rather than pointing at nothing. Both bars carry it, so `ui: "minimal"` is a
  presentation choice and not a different place in the library.
- **Autosave, and the conflict bar.** `#doc-settings.autosave = {mode, idleMs, intervalMs}` —
  `off` by default and for every document that predates the field, cloud-only in practice. Idle
  saves after typing stops; interval is for a document being read and annotated; both send
  `?checkpoint=0`, because a keystroke is not a milestone. ⌘S, leaving and every fifteen minutes
  of continuous autosaving still checkpoint, so the ten versions a library keeps are milestones.
  A `409` stops the clock and becomes a bar: **Reload theirs** (asks once, then reloads) or
  **Keep mine** (a `PUT` *without* `If-Match`, which the library snapshots first, so the
  decision is recoverable from History). The version is re-checked on click.

### Changed

- **One writer for a document's bytes.** Autosave provides a `sink` capability; the toolbar and
  a review copy's bar ask `can("sink")` before using it. A manual save and an autosave that each
  tracked their own `ETag` would raise a conflict that is not there and miss one that is. A
  document whose manifest predates the module — one re-pinned across releases — keeps the older
  PUT path, with no `If-Match`, exactly as before.
- **A review copy in a library writes back** instead of always downloading. `cloud` decides
  what Save *is*, which `docs/MANIFEST.md` §2 already said and the bar did not honour. The
  button still reads "Save a copy"; a copy with no `cloud` still downloads.
- **`check` refuses a consent or autosave value no code path handles**, on the source and on
  every flavour. An unrecognised value is read as `ask` / `off`, which is the safe direction —
  but a file that says one thing and means another is worth a gate.

### Notes

- `docs/AUTOSAVE.md` §6 records where the implementation took a different shape from the draft
  (the sink as a capability, the leaving checkpoint happening on return, `confirm()` for the one
  destructive button) and why.
- Autosave is the one change here where a subtle bug loses work, so it is tested by what it
  *does not* do: no write for a document that never asked, none while a conflict is up, one
  toast per failure and not one per attempt.

## v0.13.1 — 2026-11-23

Two save-path bugs, found from one document: its figures were blank on reopen, and then the
document could no longer be saved or copied at all. Neither fault was in the document.

### Fixed

- **A saved file keeps the container a figure mounts into.** `session.strip()` removes every
  `[data-runtime="ephemeral"]` node — the comment overlay is one, and `8a12a1d` made the rule
  general — but `.figure-frame` is tagged the same way, and `figures.prepareClone()` only
  emptied its children. Every file saved by 0.13.0 therefore lost the frame: on reopen
  `mount()` had nowhere to put the island and returned at `if (!entry || !frame)`, which shows
  nothing at all (no map, and not even the "needs the plugin" notice), and the static/print
  path dropped its captured `<img>` because it writes into that same frame. `ensureFrame()`
  now owns the container: `mount()` creates it when absent, so a file saved before this
  release heals when it is opened; `createFigure()` uses it; and `prepareClone()` puts an
  empty one back for the next load.
- **A re-inlined fragment goes where its manifest entry says, not where marker order leads.**
  `policy.insertBlock()` inserted an html fragment before "the next `@asset` marker by order".
  A view copy removes the body's edit-only blocks (sprite, toolbar markup, figure tools,
  dialogs), so re-saving such a copy as an editor put the sprite markup before the first
  remaining marker — a head asset — and the file was written with `<svg>` inside `<head>`. The
  parser closes the head there: the start marker stays at the end of the head while the element
  and its end marker begin the body. From then on the block can be neither found nor removed,
  so an edit save aborted with `sprite: is inline, so its text is the block in this document,
  not a CDN file` and a copy for someone aborted with `sprite: could not remove its block
  (markers are not where they should be)`. A fragment now honours the same `insert`
  instruction boot uses for a fetched copy, and a script, stylesheet or bytes stays in the
  head. `repairOrphanBlocks()` also heals a block already split this way on the save clone —
  the start marker moves to the element its own end marker closes — so an affected file saves
  instead of failing on every attempt.

### Added

- **Both regressions are tested in three engines**: a figure survives a save and reopens
  mounted, and a start marker split from its element is healed by the next save. No save test
  had a figure in it before, which is why the first one shipped in 0.13.0.

## v0.13.0 — 2026-11-20

Two capabilities arrived together because the same figure needed both: an island that may
compile expressions, and a figure that draws its own export.

The same release turns the editor's assumptions into a model — what a block is, how foreign
HTML becomes one, how a list crosses a page, and what a page's geometry is. They are not
unrelated threads: a figure is a block like any other, and the pagination both share is what
keeps content from painting over the gap between pages.

A genome map is the case. GenomeSpy's grammar builds its filters and encodings with
`new Function`, so a `sealed` island cannot draw one at all — measured in all three engines,
the bundle imports from a `blob:` in 31–86 ms and then dies in `createExpression` with
`Evaluating a string as JavaScript violates … 'unsafe-eval'`. The only profile that could run
it was `sandboxed`, which also hands the content the network: a chart was being paid for with a
capability it never asked for. And the same eval was hiding a second bug — the export path
installed its serializer *inside* the island with `(0, eval)(lib)`, so **every sealed HTML
figure exported as a placeholder**, and nobody had noticed because the figures that worked were
the sandboxed ones.

### Added

- **`compute`**, a fourth island profile: `sealed` plus `'unsafe-eval'`. No network, no
  storage, no parent; the code it compiles is the code the file pinned. Measured with the same
  bundle at 1.42 MB in a `compute` island: renders in Chromium (160 ms embed), WebKit (174 ms)
  and Firefox (231 ms). The profile is stored on the figure, so a later plugin version cannot
  widen it — and `data-trusted` still means only one thing, *unsandboxed*.
- **A figure may draw its own export.** An `insert` contribution declares `exports: ["svg"]`,
  the island exposes `window.__figureExport({format})`, and the host asks it before it
  rasterizes. `exports` and the figure's `width`/`height` are stored beside `island` and
  `assets`: the file says which engine drew the figure, at what aspect, and what it can still
  produce. What the *caller* will accept is a separate list — the static-HTML and print paths
  ask for `["svg"]`, and `materialize()` asks for nothing unless its plugin opts in, because a
  `.docx` image path is not a browser. A declared exporter that throws costs quality, not the
  figure: the rasterizer takes over and the failure is logged.
- **`insertHTML()` takes `width`/`height`.** A locus map is 4:1 and the html default is
  1:0.72; the content knows its own shape and the host does not. Set before the insertion, so
  the first history entry already holds the final geometry.

### Fixed

- **A sealed island can be captured.** The serializer is code, so a capturing copy of a
  profile that denies eval is mounted with it **inlined as a `<script>`** instead of handed
  over as a string to eval. The island the reader has is untouched: only sealed profiles are
  re-mounted, and a figure that was on screen is put back afterwards.
- **`islands.spec.js` suspended the observer.** Four figure-sized islands on a paginated sheet
  meant an offscreen figure was unmounted mid-measurement; three of them passed by luck of
  ordering, and the fourth only made the race reliable. The spec was about profiles, not about
  `IntersectionObserver`.

### Fixed

- **A static HTML export is a document again.** `File ▸ Export ▸ Static HTML` dropped the page
  boxes and kept only the *print* rules for the breaks, so opening the file in a browser gave one
  endless grey column with the page gaps still in it — pagination existed only for the printer.
  The reader's copy now carries the page model the session measured (`#sheets`, the
  `[data-page-start]` margins, the folios), and the print rules still hide the boxes and break on
  the same attributes. A writer's copy is unchanged: `materialize()` — docx, pdf, markdown —
  passes `paginate: false`, gets the flow with markers, and `validateStatic` reports a page gap
  in it. The two contracts are now asserted separately.
- **A capture waits for a figure that installs its own exporter.** An island declares
  `exports` and installs `window.__figureExport` when its content is ready — after bytes, an
  engine compile, a layout. `snapshot()` used to ask on the first frame after mounting, take the
  "no exporter" answer, and fall back to a raster of a canvas that had not drawn yet: a blank
  figure in the export, with no error. It now waits (bounded) for the bridge to report the
  exporter before asking, and the rasterizer remains the fallback.

### Fixed

- **A sealed island can be captured.** The serializer is code, so a capturing copy of a
  profile that denies eval is mounted with it **inlined as a `<script>`** instead of handed
  over as a string to eval. The island the reader has is untouched: only sealed profiles are
  re-mounted, and a figure that was on screen is put back afterwards.
- **`islands.spec.js` suspended the observer.** Four figure-sized islands on a paginated sheet
  meant an offscreen figure was unmounted mid-measurement; three of them passed by luck of
  ordering, and the fourth only made the race reliable. The spec was about profiles, not about
  `IntersectionObserver`.

### Fixed

- **A static HTML export is a document again.** `File ▸ Export ▸ Static HTML` dropped the page
  boxes and kept only the *print* rules for the breaks, so opening the file in a browser gave one
  endless grey column with the page gaps still in it — pagination existed only for the printer.
  The reader's copy now carries the page model the session measured (`#sheets`, the
  `[data-page-start]` margins, the folios), and the print rules still hide the boxes and break on
  the same attributes. A writer's copy is unchanged: `materialize()` — docx, pdf, markdown —
  passes `paginate: false`, gets the flow with markers, and `validateStatic` reports a page gap
  in it. The two contracts are now asserted separately.
- **A capture waits for a figure that installs its own exporter.** An island declares
  `exports` and installs `window.__figureExport` when its content is ready — after bytes, an
  engine compile, a layout. `snapshot()` used to ask on the first frame after mounting, take the
  "no exporter" answer, and fall back to a raster of a canvas that had not drawn yet: a blank
  figure in the export, with no error. It now waits (bounded) for the bridge to report the
  exporter before asking, and the rasterizer remains the fallback.

### Plugins

- **`genome` 0.1.0 — a GenomeSpy map as a figure.** Insert ▸ Genome map… reads a `.spec.json` and
  writes a ~25 KB island: hover tooltips, a clamp-to-locus toggle, and the engine's own SVG on
  export. The engine (1.4 MB, pinned at `genome-spy-python@0.10.0`, verified offline against
  `sha384-nQjDyto…`) and the 5 KB view are pinned `bin` copies the island asks for by name, so a
  four-locus document is ~100 KB of figures rather than 5.9 MB of self-contained exports, and
  fixing the view is an upgrade, not a re-insert. Labels are laid out at **render width** with
  the grammar of GenomeSpy's lambda-phage example — measured, piled into collision-free lanes,
  centred over each gene, underlined, with leaders down to the gene track — so a document column
  no longer crowds rows baked for a 1000 px figure; a spec can opt out with
  `config.genome.labels: "authored"`. `plugins/genome/README.md` has the contract;
  `npm run demo:genome` writes a document to click through.

### Changed

- **Host API 3.** `width`/`height`, `exports`, `compute` and `figure-export` all arrived
  together. A plugin declaring 3 is refused before `activate()` on a 2 host, which is the
  point: without it the figure would insert at the wrong aspect, its island would fall back to
  `sandboxed`, and its vector export would silently become a raster.
- `plugins.spec.js` and `plugins-sheet.spec.js` no longer hardcode the runtime's API number:
  they assert against `StandaloneDoc.hostApi` (or a number no release provides), so the next
  bump does not edit tests that are not about bumps.

### Editing

- **`#content` has an invariant, and one pass restores it.** Every child is a block
  (`p · h1–h6 · blockquote · pre · ul · ol · figure · table · hr`), no text block contains
  one, no `li` lives outside a list. `normalizeContent()` is idempotent — the second call
  writes nothing — so it runs at construction without making an opened file dirty. The
  failure it removes was measured: the same 30 paragraphs authored directly paginate to four
  pages, and wrapped in one `<div>` (what a rendered page, a markdown preview, and Google
  Docs all paste) they became **two pages, the second a 1882 px sheet** — a block the planner
  classified `atomic` and gave a page as tall as itself.
- **Paste and drop have a pipeline.** HTML is parsed in a detached `<template>`, executable
  and fetching tags are removed, `b/i/strike/tt` are renamed to `strong/em/s/code`, every
  `style`/`class`/`id` is dropped (Word's `mso-list` is read *before* that and rebuilt into a
  real list), links and images are scheme-checked, and the result is inserted at the caret:
  inline into a sentence, between paragraph halves, or spliced into/splitting a list. A
  pasted `line-height:1.38` can no longer make one region of a document spaced differently
  from another.
- **A list breaks between items and stays one element.** A page break inside a list is a
  `margin-block-start` on the `<li>` that starts the page (`[data-page-break]`), not a split
  into two lists. Numbering therefore continues in `<ol>` with no `start` attribute, block
  indices stay stable under the caret, and a 44-item list paginates to two pages instead of
  one 1235 px sheet.
- **Page geometry is a document setting.** `Document → Page` writes `--sheet-w/--sheet-h`,
  four independent margins and `--doc-leading` into the document's own `#user-theme` block,
  then re-plans. Presets are Letter/Legal/A4/A5/Tabloid plus portrait/landscape; the file
  keeps the resolved lengths, so a reader without the preset table still lays it out. The
  print path and the `@page` rule read the same four margins, and Save now writes the whole
  theme block instead of replacing it with `--doc-size` (which is why page setup could never
  have persisted before).
- **One vertical rhythm at every depth.** Spacing inside the flow is `padding-block` (a
  margin is a page gap, and the planner ignores margins by construction), applied to nested
  paragraphs in list items and quotes as well as top-level blocks. Measured before/after:
  a nested paragraph went from `14.67px` top and bottom against the top-level `8.07px` to
  the same `0/0 + 8.07px` box. Quotes have their indent back, `pre` is monospace, list items
  have their own gap, and pasted inline styles no longer override any of it.
- **Structure-aware commands.** `setBlock` on a list item unwraps the item and renames the
  block (it used to produce `<p><ul>…</ul></p>`, which the planner then treated as lines);
  `Tab`/`Shift-Tab` indent and outdent list items with the caret preserved across the move
  (Chromium resets the selection to the parent when the node holding it moves); a click in
  the empty area below the last block starts a paragraph instead of appending to the last
  `<li>`; an end-of-block paste does not leave an empty paragraph behind.
- **Typing `- ` or `1. ` starts a list.** The conversion happens on the space's
  `beforeinput`, so the marker is consumed before the document ever holds it — no flash of a
  paragraph becoming a list, one undo step. `* `/`+ ` work too, `3. ` starts at 3
  (`<ol start="3">`), and only a top-level text block whose entire text is the marker
  qualifies: a dash at the end of a sentence is still a dash, and a marker inside an item is
  still text.
- **A list item that cannot be cut grows its page.** An `<li>` is the atom: a single item
  taller than a page (or a tail with fewer than `minItems` items) has no legal cut, so its
  page takes the item's height instead of letting the item paint over the gap. This is the
  same rule an atomic block follows, and the page table in the lab shows it as
  `avail > contentH`. Nested sublists travel with their parent item for the same reason.
- **Backspace in an empty list item leaves the list.** The line becomes a paragraph and
  the list splits around it, instead of the engine merging the empty item into the one above
  and resurrecting its text. An `<ol>` tail now carries `start` when a list is split, so
  numbering continues (this was also wrong for `setBlock`-style unwrapping).
- **Tables: a primitive, not a paragraph that looks like one.** `Insert → Table…` (rows,
  columns, header row) builds a real `<table>` block; `Tab` walks the cells and appends a row
  from the last one; a paragraph is left after the table so typing can continue below it. The
  document's sheet now gives tables a grid (collapsed borders, header background, cell
  padding) — before this a table rendered as unspaced lines. Tables are atomic for
  pagination, so a taller-than-page table grows its page; row-level breaks are still to come.
- **`Tab` keeps the caret on the item it nests.** The caret was restored by block offset,
  which is ambiguous for an empty item or an item at offset 0 (both add no text before the
  nested list): it landed at the end of the parent item. The move now restores an
  item-relative coordinate; measured in all three engines.
- **The list shortcut's host was too narrow.** `- ` / `1. ` only worked in a direct child
  `p`/heading, so it silently did nothing in a legacy `<div>`, inside a wrapper, or in a
  quote — the "only works sometimes" report. The host is now the innermost text-like block,
  the typed space may be a non-breaking one, and a quote keeps being a quote with the list
  inside it. A list item and a plugin-owned block are deliberately excluded.
- **Hanging indent, asserted.** `list-style-position: outside` plus the list's
  `padding-inline-start` means the marker sits in the margin and the first line, every
  wrapped line, and a line after a `<br>` all share one text column; a nested `<p>` in an
  item is that continuation line. `test/browser/editing-model.spec.js` measures the line
  boxes rather than the CSS.
- **Keep-with-next and orphans.** Headings now keep the block below them on the same page
  (the flag has been in the strategy table for two releases with nothing reading it), and a
  paragraph cut that would leave a single stranded line moves the block whole instead. Lists
  apply the same rule with `minItems`.

The whole model is written up in [`docs/EDITING-MODEL.md`](docs/EDITING-MODEL.md), with the
before/after of each layer in `lab/018-editing-model/`. Browser coverage is
`test/browser/editing-model.spec.js`; the pure half (line and item choice, orphan control,
heading policy) is in `test/unit/pagination-math.test.js`.

## v0.12.1 — 2026-11-19

The Word export was failing for everyone, and the cause was one host's file-size cap.

`pandoc.wasm` is pinned at `pandoc-wasm@1.1.0` and is **58.6 MB**. jsDelivr refuses any file
over 50 MB with `403 File size exceeded the configured limit of 50 MB`, so the first thing a
`.docx` export does — `host.bytes('pandoc')` — could not complete, for every document with the
plugin installed. The dialog said `export docx failed: HTTP 403` and named neither the file nor
the host. Nothing was wrong with the document, the plugin's bytes, or the browser.

### Fixed

- **The pandoc pin moved to unpkg** (`https://unpkg.com/pandoc-wasm@1.1.0/src/pandoc.wasm`),
  which serves the same npm artifact without the cap. The sha384 is unchanged, so the host swap
  changes nothing a document verifies. `pandoc-export` is **0.1.2**; a document updated through
  the Plugins sheet gets the new url, and one pinned to 0.1.1 keeps the dead one until it
  updates — that is what a pin is for.
- **A refused export names the address.** `runExport` formatted `error.message` only, so a
  registry failure arrived as `HTTP 403` while the failure record already carried its `url`.
  The dialog shows both now.

### Added

- **`bundleProblems()` refuses a jsDelivr pin declared over 50 MB**, offline and before a tag,
  from the manifest's own `bytes` — the check that would have stopped this release at
  `node build.mjs check` instead of at a reader's first click.
- **`verify-cdn` HEADs every third-party pin.** npm urls are still not downloaded or hashed
  (one of them is 58 MB), but "can a reader fetch this at all" is now asserted, deduplicated by
  url, with a one-byte ranged GET for hosts that refuse HEAD. Every hash in v0.12.0 matched
  while the export could not run; reachability is the fact the hashes could not express.

## v0.12.0 — 2026-11-19

Plugin versions and runtime versions stop moving together, and a failure now says what would
fix it.

### Added

- **Plugin tags.** A plugin version publishes at its own `plugin-<id>-v<version>` tag, and a
  folder under `plugins/<id>/` (`plugin.json`) is the authored description. `publishBase:
  "runtime"` keeps the two versions that shipped inside a runtime release at their old
  addresses until they next bump; everything new defaults to its own tag.
- **`dist/plugins/index.json`**, generated from the plugin tags like the runtime index is from
  the release tags. It carries every published version, its manifest url + sha384, and
  `minRuntime` — the oldest release whose `hostApi` satisfies it. `manifest.json`'s
  `pluginIndex` names it; a document written before the field falls back to the legacy
  `<cdnBase>/../registry.json`.
- **`hostApi` per release** in `dist/runtime.json` and `dist/runtime/<tag>.json`, read from
  that tag's own loader, so "which runtime would satisfy this plugin?" has an answer.
- **Remedies on failures** (`retry`, `update-runtime`, `update-plugin`, `refresh-catalog`,
  `reopen`, `open-editor-copy`, `none`). The boot card, a figure's notice and `diagnostics()`
  render the same answer; a plugin row that needs a newer host offers the release that
  provides it, and says so when no published release does.
- **A soft lane, one asset wide.** `plugins` is `critical: false`: if it cannot load, the
  document opens anyway, shows `Ready — with limitations` with the issue and its remedy, and
  the Plugins sheet is simply absent. `fragments` declares the DOM a module needs (`plugins →
  dialogs`, `toolbar → toolbar-markup/sprite/figure-tools/dialogs`, `doc-bar →
  doc-bar-markup/doc-bar-styles`), so a consumer is skipped rather than built against a hole.
  Everything else remains fail-closed.

### Changed

- The Plugins sheet reads `pluginIndex` rather than the runtime tag's catalog, so a plugin
  published after the document's runtime tag is visible and installable without moving the
  runtime. A bundle's manifest is absolute when its bytes ride a plugin tag; a legacy relative
  manifest still resolves against the index's directory.
- A plugin snapshot (`#plugin-catalog`) records `revision` (a hash of the index it was taken
  from) and `index` (the address), so staleness is about the index, not the runtime tag.
- `verify-cdn` checks every plugin version the index names, and every asset this repository
  serves inside its manifest; `purge --main` includes the index.

## v0.11.1 — 2026-11-19

A patch release with no format, runtime-contract or plugin-byte change: the two refusals that
can happen to a plugin now say what to do about them, and the README caught up with v0.11.0.

It exists because `plugins.js` is an *asset*: the wording lives in code a document pins, so the
fix cannot reach anyone without a release, and the tree was one asset ahead of its tag. A
document still pinned to `v0.11.0` keeps the old sentences until it moves.

### Fixed

- **A host-API refusal reads like advice.** The registry said `needs host API 2; this document
  provides 1`; it now says *needs a newer editor: host API 2, this one provides 1 — update
  this document's runtime (Document settings → Runtime), then reopen*. The sheet's install
  refusal says the same and adds that nothing was added. The failure **kind** is unchanged —
  `api` is the contract, the sentence is the advice.
- **A 404 on a bundle's manifest explains itself.** That is the usual way an older document
  meets a newer plugin: the sheet reads the catalog at *the tag the document pins*, so the
  plugin is not in the list at all — and if a row is reached anyway, the message now says this
  document pins `v0.10.0`, and a plugin published after that tag is not in it.

### Changed

- **README**: the Status section opens at v0.11.0 (it had been two releases back), the layout
  lists both plugin directories, and the Plugins section says what a bundle is now, what a
  host-api declaration means, and that updating the runtime is what makes a newer plugin
  appear — on the next open, because the pin moves for the file while the session keeps the
  runtime it booted with.
- **`docs/PLUGINS.md` §Versioning** gained the same paragraph from the contract's side: what a
  reader of an older document sees, and why the two refusals exist for the cases that remain.

## v0.11.0 — 2026-11-19

Citations, as a plugin — and the two generic primitives that made a plugin possible at all.

A citation is **content**, and its whole design is the answer to one question: what does a
reader see when the plugin is not there? The label is *derived but saved* (`[3]`,
`(Smith, 2020)` is ordinary text in a link), the reference list is a **block**, not a render,
the stylesheet is written into `<head>` as `<style data-plugin-style="citations">` and
travels with the file, and `#citation-store` sits beside `#figure-store` so the next
activation re-derives everything. What does not degrade is renumbering: without the plugin
the numbers are a snapshot of the last save. That is the honest boundary of "a plugin, not an
asset", and it is why the store travels.

### Added

- **`data-atomic`**: an inline element the planner may not cut inside. A page break is a
  character offset, so element boundaries were invisible to it and `Range.extractContents()`
  cloned whatever the cut landed in — two marks with the same keys, or one real half and an
  empty clone in WebKit. Measured in lab/017 across three engines: 0/240 splits for `[7]` in
  Latin prose (`wordBoundary()` protects a whitespace-free mark by accident), 3/240 for a mark
  wider than a word, 7/240 for `(Author7 2007)` in CJK.
- **`editor.insertInline(node, {removeBefore})`**, the inline twin of `insertBlock`: one
  history entry, the dirty flag, a repagination, and the typed trigger spent.
- **An `inline` contribution kind**, rendered into the Insert menu beside the figures. Same
  menu as `insert`, different destination: the host closes the menu and hands over, because
  where an inline mark goes is caret arithmetic.
- **`pagination.defineBlock()` as a capability**, `host.on("restore")` (undo and redo replace
  `#content` under a muted observer, and a plugin that derives from the document hears
  nothing otherwise), and the rule that a plugin may contribute **document-level CSS that
  survives a save**.
- **The citations plugin**: `@@` at the caret, three styles (numeric, author-date, Vancouver),
  BibTeX and CSL-JSON import through the file picker, a Zotero Web API reader, a reference
  list that can be off / cited only / whole library, and a re-import that offers changed
  references instead of overwriting them. Published as a bundle, `api: 2`.
- **`tools/publish-plugin.mjs` holds a descriptor per bundle.** `publishedBundles()` derives
  the catalog row from the manifest bytes it just wrote, and pandoc's own manifest is
  byte-identical after the refactor — checked, because a refactor that silently moves a hash
  breaks every document that pinned it.

### Changed

- **`HOST_API` 2.** A plugin that inserts inline content cannot work on a host without the
  above, and must be refused before `activate()` rather than halfway through an insertion.
- **A CSL field is not plain text.** Zotero puts HTML-like markup in CSL text fields — `<i>`,
  `<sup>*</sup>`, JATS `<Emphasis Type="Bold">` from publisher metadata — and carries entities
  (`Taylor &amp; Francis`). `plainText()` is for a label, a filter and an export;
  `richText()` is for the reference list: everything escaped, then a small allow-list of
  inline tags restored, with no attributes. Unmatched markup is closed at the end of the
  field, so one bad record cannot unstyle the reference after it.
- **A book keeps its publisher and place** (the first version printed neither, so every book
  ended at its title), a page range gets an en dash, and a name keeps its particle and suffix
  (`van der Berg, J., Jr.`).

### Fixed

- **A Zotero library is not a bibliography.** Importing one added its PDFs, its notes and every
  Zotero 7 highlight, because Zotero serialises an attachment as CSL `document` — the same type
  a real document item uses. The item JSON decides now; the CSL-JSON only supplies fields.
  `itemType=-attachment` is the one negated type the API accepts (`||` is a 400), paging
  follows `total-results`. Measured on a public library: **571 references of 848 items**, 277
  notes and 348 attachments skipped.
- **A re-import does not overwrite a cited reference.** `reconcile()` classifies every key and
  a changed one is a row with both copies and Update / Keep mine — the shape
  `File › Import comments…` already had.
- **Undo and redo relabel.** The snapshot an insert recorded was taken before the relabel ran,
  so a redo restored the pre-relabel DOM: a mark reading `smith2020a` instead of `[1]`, and no
  reference list.
- **`Insert ▸ Citation…` did nothing**, and the picker could not be dismissed when it did
  open. Opening a menu moves focus out of the document, so `content.focus()` left the caret on
  the element rather than in the text; the plugin now remembers the last caret. Escape and a
  click outside both close it.
- **The References panel was unstyled**: it borrowed `.ds-*` from the document settings
  dialog, where those names are scoped to `#doc-settings-dialog`.

### Compatibility

- A document with no `data-atomic` paginates exactly as it did: `chooseCut` is byte-identical
  to v0.9.3 over 4,000 seeded documents, which is the test.
- A plugin declaring `api: 1` still loads; nothing about the plugin contract it uses changed.
- The file format is unchanged. A document that pins the citations plugin carries
  `#citation-store`, `<style data-plugin-style>` and its marks; without them it is the same
  document it was.

### Tests and size

188 unit tests and 780 browser tests pass on all three engines (the citations spec runs in all
three; its unit half imports the **shipped** plugin file, which is how a duplicated parser was
caught `\'E` → `E`). Pagination's new relationships are asserted as properties: no cut lands
strictly inside a mark over 4,000 fuzzed documents, and the widow guard is *measured* to yield
to a snap (otherwise a three-page paragraph moves whole). Measured against `v0.10.0`:
`index.html` **+2.9 KB**, `dist/editor.html` **+3.7 KB**. The citations plugin is 55 KB and is
not in any document until it is installed.

## v0.10.0 — 2026-11-19

Comments, and the three copies a document can make of itself.

A comment is **content**: `#comment-store` and the `data-bid` block ids travel in every file
and every export, the way `#figure-store` already did. The mode decides only which chrome
exists and who may write. The record is immutable except `resolved` and an append-only
`replies`, which is what lets two files merge without a CRDT — and what makes "edit" honest:
it is a reply that says so.

### Added

- **An anchor is one range over the document's text stream**, with per-block segments
  *derived* for rendering. `quote` (40 characters) is a repair hint: exact, then a unique
  quote inside the named blocks, then a block-level marker, then **unattached** — kept,
  listed, never dropped. The class of bug this avoids is measured: endpoint pairs report
  success while pointing at different words in four of eight edits (lab/016).
- **`data-bid`** on a top-level child of `#content`, `b_` + 8 base36, assigned **only when a
  comment first needs it** — never on load, never on save. A document with no comments is
  byte-identical to one from v0.9.3, and a v0.9.3 file opens in v0.10 with nothing to migrate.
- **`#comment-store`** — the fourth JSON block. Absent means no comments; an empty array is a
  change to the file for nothing. `check` validates its schema, ids, ranges, quotes, block
  ids, and refuses `capabilities.comments: "off"` beside it, or a block id that is not a `b_`
  id or appears twice.
- **Capabilities**, authored only by an export (or by the module that wrote the first
  comment): `{"comments": "off" | "read" | "write", "edit": "copy" | "off"}`. A capability the
  document does not declare is **absent** — in `policy.target()`, in `registry.planned()`/
  `boot()`, and in the build — so a document that never uses comments does not carry the
  bundle. `"off"` is a declared no, not a truthy string.
- **`mode: "comment"`** — a review copy. The text is locked by `apply-settings` and still
  selectable; the editor, ribbon and dialogs are absent from the file rather than hidden; a
  review copy cannot edit its words and cannot become an editor unless it was exported with
  the address to fetch one.
- **One `doc-bar`**, required by `view` and `comment` (the `viewer-bar` renamed). It carries
  the folio, title, save, zoom, and — in a review copy — *Add comment*, the thread list, a
  review sentence, and *Edit a copy…* when the copy may take one.
- **The rail**: comments in a column beside the page, in the editor, a review copy and a
  viewer alike. Unresolved first, resolved kept below; hovering a highlight lights its card
  and hovering a card lights the highlight; clicking either goes to the other (a card click
  pins it, scrolls only if the words are out of view, and flashes them). The rail hides from
  the × in its header and returns from the edge tab that states the open count. The page
  stays centred: in the margin the rail is only as wide as the margin; when there is no
  margin — a zoom, a narrower window — it overlays the page instead of disappearing. The
  rail is only its cards: no panel, background, border or blur.
- **Resolving is not deleting**: a resolved comment paints no highlight and keeps its record
  in the rail, to reopen or delete.
- **Commenting**: *Add comment* in a review bar; *Insert › Comment on selection…* in the
  editor; **⌘⌥M / Ctrl+Alt+M** in every mode. The composer asks for a name at most once — the
  document's `author` (written to `#doc-settings`) in edit mode, a reviewer's name in
  `localStorage` keyed by the document otherwise, never in the file's `author`.
- **Copies**: *File › Save as… › HTML › Save a copy for someone…* offers **Editor / Review /
  Viewer**, whether comments travel, whether the copy may take an editable copy, chrome and
  storage, with the asset cost in the footer. *May take an editable copy* keeps the other
  mode's declarations (`online` + `url` + `integrity`) without its code — pins, a few KB — and
  `registry.adopt("edit")` fetches, verifies and builds them on request, then writes `mode`
  and `capabilities.edit: "off"` so a copy of the copy is not an editor. Without it the copy
  is **sealed**: the addresses are deleted. `inline` + *editable copy* says the download size
  rather than refusing the combination.
- **The file channel**: *File › Save as… › HTML › Comments only…* writes ~the store in a
  minimal document; *File › Import comments…* accepts that or a full copy, parsed with
  `DOMParser` never searched. What is unambiguous is applied (new comments, appended
  replies); every disagreement about `resolved` is **listed** with *Keep mine*, *Take
  imported* and *Keep both*, and nothing is applied until it is accepted.
- The dialog's sixth panel, **Comments**: signed-as, unresolved count, and the same thread
  list; a row closes the dialog and navigates to the comment.

### Fixed

- **`author` never round-tripped**: `registry.settings()` did not read it and `docSettings()`
  dropped it on every combine. It now survives, and the composer can sign a comment with it.
- **`selection.js` carries `{block, id, textOffset}`**: the id is preferred when resolving, so
  a saved anchor does not depend on document order, and points captured without one still
  resolve by index.
- **A non-edit mode is declared read-only**: `settingsFragment()` writes `editable: false`
  for `comment`/`view`, instead of leaving a claim the runtime had to clamp.
- **`apply-settings` repaints from the live block**, not its boot snapshot — which is what
  makes adopting the editor visible at all.
- **`session.strip()` removes every `[data-runtime="ephemeral"]` node**, the general form of
  "this node is the session's", and `problems()` names a leaked comment layer.
- **The copy and import dialogs were unstyled** after the `viewer-dialog` rename (their
  selectors moved, the rules did not), and a disabled primary button was white text on a
  transparent background; both fixed.
- **No style key is invented by a no-op save**: `capabilities` is written only when it differs,
  and `policy.apply()` no longer writes `inline` for an asset whose block it removed — the
  third shape ("carried" with nothing carried) is gone.

### Tests and size

151 unit tests and 753 browser tests (251 per engine, plus the Chromium-only clipboard and
PDF cases) pass on all three engines. New relationships asserted, not appearances: one
comment over a page break paints on each page from one anchor; resolving removes the highlight
and reopening restores it; adding, replying and resolving never move the page while opening
does; the rail yields to the page's margin and overlays it when there is none; a settings row
navigates; zoom cannot strand the rail; the copy taxonomy (sealed, pinned, adopter) and the
conflict list.

Measured against `v0.9.3`: `index.html` **+119.6 KB (21.7 %)**, `dist/editor.html`
**+20.3 %**, `dist/viewer.html` **+7.7 %**, `dist/slim.html` **+8.6 %**. The comments bundle is
59.4 KB of module plus a 6.2 KB stylesheet; it is capability-gated, but the editor declares
`write` because that is where the first comment is authored, so every editor document pays it.
That is the number to trim before a size promise.

## v0.9.3 — 2026-11-18

Fixes for the first release with fragments on by default. The browser suite failed on
the Linux runner for four reasons; two were the code.

### Fixed

- **Fragment pushes are on the 1/64 px layout grid, not whole pixels.** Page gaps had
  already moved off `Math.round`, but the pushes that place each tail on its page top
  had not. Five cuts in one paragraph put the block after it 3 px above its page content
  top, which `checkPass` reported (`block 2: starts at 4411, above page 5's top 4414`).
- **A resize pass no longer runs inside the ResizeObserver callback.** The pass changes
  margins and heights, which is itself a resize; with fragments on by default WebKit
  answered with `ResizeObserver loop completed with undelivered notifications` (a console
  error in an unrelated export test). The `resize` signal now schedules one frame later;
  the mutation path stays synchronous, because the pre-paint timing is what stops the
  un-cut paragraph flashing in the page gap.
- **The whole-block page check allows a line box of slack.** The remaining 3.39 px on the
  Linux line metrics was the difference between a merged paragraph's semantic height and
  the sum of its split block boxes, not accumulated rounding. The tail's own top stays at
  1.5 px; the downstream rule now allows 4 px, which is sub-line leading and still catches
  the page-scale error it was added for.

### Tests

- The shared fixture no longer depends on a font metric: its long block sat exactly on
  the page boundary, producing a cut on macOS and none on the Linux runner, so thirteen
  tests read an undefined `splits[0]`. `loadDoc` grows the longest block until a cut
  exists on the platform.
- A new fixture resizes a fragmented document and asserts WebKit's resize-observer warning
  is absent and the plan settles.
- Head deletion accepts a re-cut that also frees a page; the drop-page fixture truncates
  the block so it is under a page on any font; the undo test inserts text through the
  editor instead of three keystrokes typed right after a programmatic focus (the Linux
  Firefox/WebKit runs dropped one); the IME fixture is tall enough to cut anywhere.

132 unit tests and 639 browser tests (212 per engine, plus the three Chromium-only
clipboard cases) pass on all three engines. CI is green in all six jobs.

## v0.9.2 — 2026-11-18

The pagination cycle: a paragraph can cross a page boundary without becoming two
paragraphs. Fragments are **on by default** in the shipped document; the switch
stays session-only, so `pagination.setFragmenting(false)` turns them off for a
reading or editing session and a saved file never carries a fragment.

### Added

- **A page break inside a paragraph is a sibling `<span data-frag>` in the same
  `<p>`**, not a second `<p>`. `Range.extractContents()` moves the tail so
  nested inline markup (a link, an `<em>`) survives; the span is
  `display: block` and is pushed to the next page's content top with
  `margin-block-start`. N cuts are *sibling* spans, never nested, so page
  pushes do not compound. The text stream, the paragraph count and the undo
  snapshot are unchanged.
- **Fragments are on by default.** A long paragraph is cut at page boundaries
  instead of being given a page as tall as itself. `setFragmenting(false)` is the
  session escape hatch; `deps.fragment === false` turns them off at construction.
- **The planner measures the semantic document.** A fragmented block is taller
  than the text it holds, so a pass merges before it plans and reports its own
  post-conditions (`checkPass`): text conserved, one fragment per planned cut at
  the planned offset, every tail within 1.5 px of the named page content top,
  `from/to` meeting across N+1 items, no orphan page-start margin, and every
  whole block on the page the plan named — or the numbers that disagreed.
- **A block table, not a set of tags** (`DEFAULT_STRATEGIES`): `p` is lines,
  `h1–h6` are whole, `pre`/`table`/`figure`/lists are atomic, `blockquote` is
  lines only with inline children, and an inline replaced element makes a `p`
  atomic. `pagination.defineBlock(tag, spec)` is the plugin seam.
- **Export parity.** `buildStatic()` unwraps the fragments and leaves one empty
  `.page-break-inline` span; `sd-export.lua` turns it into the target's native
  break (`w:br`, `#pagebreak()`, `\newpage`), so a `.docx` keeps one paragraph
  *and* the break. Page starts become an empty `.page-break` Div.
- **Live print matches the screen measure.** `[data-frag]` and
  `[data-page-start]` become block breaks, gaps reset, sheets hide, and `#stage`
  drops its 8.5 in screen width so the printable box is the same 6.7 in measure;
  `afterprint` re-plans at the restored viewport.

### Fixed

- **Deleting in a fragmented paragraph refills the page in the same pre-paint
  pass.** A block that got shorter is merged, re-planned and re-split inside the
  MutationObserver callback, so the next lines move up from the tail instead of
  waiting for an idle reconcile (which the next keystroke cancelled). A
  deletion that frees a page drops it in that same pass.
- **Every deletion gesture that touches a seam removes exactly its range.**
  Measured in all three engines: Backspace one character *before* the seam
  deleted two, Delete at or just before it deleted two in Chromium and WebKit,
  and a selection whose range reached the seam lost an extra character. The
  editor owns collapsed and selected Backspace/Delete when the range comes
  within one character of a fragment start.
- **Copy and cut across a seam carry no page furniture.** The browser serialised
  the fragment as a line break in `text/plain` and as a `data-frag` element with
  the page push in `text/html`; pasting it back inserted a paragraph break and a
  216 px gap. The payload is rebuilt from the text coordinate with the fragments
  unwrapped, and cut removes exactly the selection.
- **Page gaps are no longer rounded to whole pixels.** Half a pixel per page
  accumulated through the flow (3 px by page 36 in a 1,000-block document); the
  fractional plan value is used, and a reused cut is no longer re-measured with
  a full line walk on every pass.
- **A pagination pass is deferred while print media matches.** The print
  stylesheet hides the page-size probes (a pass then measured a zero-height page
  and merged every fragment) and resets the page margins and fragment pushes (the
  plan could no longer satisfy its own post-conditions). Print keeps the screen
  plan's fragments and breaks; `afterprint` re-plans. `geometry()` also falls
  back to the last good measurement when the probes are hidden.
- **A late scroll correction belongs to the pass that scheduled it.** A stale
  rAF correction from an earlier pass could restore an anchor captured before
  the reader moved, resetting `scrollTop`; a new pass cancels pending
  corrections, and only a pass that re-set the selection schedules one.

### Tests and size

132 unit tests and 636 browser tests (211 per engine, plus the three Chromium-only
clipboard cases) pass; the copy/paste and
visual specs are Chromium-only (clipboard permissions, Linux baselines). The
visual baseline is generated on the CI runner and cached there, not committed:
a page screenshot is platform-specific. On a 1,000-block document a delete at
the seam costs ~12 ms in Chromium (~3 ms on a three-block document); the browser
suite asserts a generous budget so a pass that re-walks the document per
keystroke fails.

## v0.9.1 — 2026-11-18

The page gap stops being a node in the document, and the exports learn the same
vocabulary. This is the Gate 0 sweep plus the margin model; no comment or
fragment work is in it (that stays on `feat/pagination-split`, flag off).

### Added

- **The page gap is a margin on the first block of a page** (`data-page-start`),
  not a `.page-spacer` node. Every engine reported the spacer inside a
  cross-block selection as a **948 px** rect — a highlight painted across a page
  of white space — and removing it under a live caret moved the block a page and
  scrolled the viewport (**+882 / +490 / +1097 px** in Chromium / WebKit /
  Firefox). A margin is invisible to the plan (`measureH()` excludes margins)
  and to a selection. The plan's arithmetic is unchanged; only the realisation
  moved. `applyGaps()` writes a value only when it differs by more than 0.5 px,
  so a no-op pass rewrites nothing.
- **`src/layout.js` — one coordinate space.** A client rect becomes stage-local
  layout px in one place (minus the stage origin, divided by zoom); pagination,
  the page edges and the folio use it. Three origin bugs of the same shape were
  found in the lab; a property test now asserts that scrolling and zooming do
  not change a layout coordinate.
- **`pageTops` / `pageBottoms`** on every plan: the content edges a comment
  overlay — or a later fragment pass — must agree with.
- **Page breaks in pandoc exports after the margin change.** `buildStatic()`
  inserts an empty `.page-break` Div before each page start and removes the
  attribute; `sd-export.lua` converts it to the target's native break
  (`<w:br w:type="page"/>`, `#pagebreak()`, `\newpage`). The HTML reader drops
  attributes on a `<p>` and strips the `data-` prefix elsewhere, so an attribute
  could not be the only route.

### Fixed

- **The static document carries no page furniture.** `buildStatic()` removed
  chrome by id only, so a `.docx` exported from the editor carried `#sheets`'
  folios (pandoc turns them into paragraphs) and any
  `[data-runtime="ephemeral"]` node inside `#content`. The second sweep is
  `session.strip()`'s selector set — one list, three callers (save, print,
  export). The committed test `a .docx carries the document, not the session`
  asserts all four sentinels end to end; a second test asserts the number of
  Word page breaks equals the page-start blocks on screen.
- **The save path strips page geometry too.** `session.strip()` and the undo
  snapshot clear `data-page-start` and its margin; a saved document carries the
  authored blocks, and pagination recomputes the gaps on load.
- **The viewer save test parses the file instead of text-searching it.** The
  saved copy carries every inline asset's source, so a selector or a comment
  mentioning `.page-spacer` is not a page spacer — the assertions now use
  `DOMParser`.

### Tests and size

113 unit tests and 468 browser tests pass (156 per engine). Against `v0.9.0`,
`index.html` grew 13.2 KB (2.8 %), all of it the margin model and
`src/layout.js`. `dist/slim.html` gains one fetched asset (`layout.js`).

## v0.9.0 — 2026-11-18

One dialog, one honest manifest per flavour, one update path — and a boot dialog that shows the
half of boot that was silent (Phase 7's B, C and D, measured in `lab/013`–`lab/015`).

### Added

- **The release purge is one command** (`node build.mjs purge [tag]`, `--main`, `--dry-run`).
  `release` used to print a 32-path `for f in …; do curl …; done` whose list was typed out beside
  the manifest it came from; the paths are now one function (`publishedPaths()`, used by both
  commands), the purge runs four at a time, reports each path (`ok` / `throttled` / why) and
  exits non-zero if any did not settle. `--main` purges only the two mutable catalog files, which
  is usually all a release needs — an exact tag's bytes cannot go stale, and the reason to purge a
  tag is a *failed* fetch the CDN cached. Two things the endpoint teaches, recorded in the help
  and the README: it answers `{"status":"finished"}` for a path or ref that does not exist (a purge
  validates nothing — `verify-cdn` does), and it reports `throttled` per path because jsDelivr
  caches a repository's version list for up to ten minutes after a tag appears.

- **The boot dialog shows the fetch, not just the build.** `boot()` reported construction and
  said nothing during the fetch, which on a slow link is 99 % of the wait: `lab/013` measured
  4,331 ms of silence out of 4,358, with the bar flat at 0 % for all of it, while construction
  cost 27 ms. The rows now come from `registry.planned()` — every asset the document boots, not
  just the modules — and are painted from the browser's own resource timeline
  (`performance.getEntriesByType("resource")`, which jsDelivr lets us read: `timing-allow-origin:
  *`). No registry event was added: an event would be a second truth for the same fact. The bar
  models phases (fetch 0–0.6, construct 0.6–1) so the construct handler cannot walk it
  backwards. `#boot-dialog` now states invariant 16 once instead of four times.
- **One document dialog with five panels.** Document settings and the Plugins sheet were two
  windows over one file's decisions. They are now one dialog — Document, Storage, Runtime,
  Plugins, About — with one draft and one Done. The Plugins panel is a host element filled by
  `plugins.js` on first activation (order 95 > 90, reached through the optional edge), so the
  catalog is still read only when an author asks for it. The tab stops offering what the door
  would refuse, and the About panel reads its numbers and the diagnostics report from the
  registry (`registry.diagnostics()`, which the failure card's *Copy* now uses too — one
  implementation).
- **An update path, in one place.** `registry.compareUpdate()` answers "what would an update
  move?" for both callers: the failure card (applies at once — a failed boot has no toolbar)
  and the Runtime panel (drafts, because a pin is a document fact). The two had duplicated the
  plumbing *and* disagreed about what "could not read the index" means; `readable` is now a
  separate answer from `newer`. Only `mode: online` assets move, as before.
- **Plugin updates live on the plugin's row** (see `docs/PLUGINS.md` §7). The catalog's version
  is compared per plugin, the row offers *Update to x.y.z*, `enabled` survives, a same-level
  island does not re-ask, and a same-version-different-`sha384` is reported as *Bytes differ* —
  a substitution, never an upgrade. The tab label carries the count, so the Runtime panel
  *notices* and the row *acts*.
- **An optional in-file plugin catalog** (`manifest.json` → `"pluginCatalog": true`). The block
  is generated from `plugins.json`, carries the `tag` it was taken at, and `check` refuses one
  that is missing when asked for, present when not, or taken at a different tag than the
  document pins. A bundle's `manifest` stays relative, so a snapshot rides the tag the document
  pins. The Plugins panel names a stale snapshot and offers **Refresh** (one request, a
  document change). Off for this repository, on for a distribution that ships plugins.
- **`registry.planned()`** — the assets this document will boot, in manifest order — so the
  loader and the boot UI cannot disagree about the plan. `start` now reports assets and fetched
  counts beside the module list.

### Fixed

- **Every flavour's manifest describes its own body.** `buildViewer` inherited `mode: "inline"`
  for the assets it stripped, so `dist/viewer.html` declared 26 inline assets and carried 14
  blocks: **238.6 KB of claims about bytes the file does not have**, and zero `absent`
  declarations anywhere in the repository. Stripped assets are now written `absent` (what
  invariant 19 says the word is for, and what the export path already did), and `check` fails
  when an `inline` asset has no block or an `absent` one still has its block. Every
  size-by-mode reading — including the ones in `lab/014` — was measuring that lie.
- **The Plugins panel is styled by its own rules.** The `ps-*` rules were scoped to
  `[data-plugin-panel]` — which is the attribute a *plugin's panel button* carries, not the
  panel host — so the panel rendered unstyled and menu buttons inherited its grid. They are
  scoped to `[data-dd-plugins]`, and a browser test asserts two computed values that can only
  come from the panel's own rules (`lab/014`'s lesson in miniature: a scope is a claim).
- **A bundle is measured in MB.** `sizeLabel()` stopped at KB, so the 87 MB pandoc bundle read
  `85154 KB` in *Available*. It switches unit at 1 MB.
- **`catalogBlock()` no longer treats `{}` as a catalog.** A parseable block with no tables won
  over the network and showed an empty *Available* list, which reads like "nothing is
  published". It now falls through, and a snapshot from another tag says so.

### Size

Against `v0.8.2`: `index.html` grew 24.4 KB (5.5 %), `dist/editor.html` 25.4 KB (5.8 % — the
same code, plus the inline assets), `slim.html` 6.4 KB (8.1 %), `viewer.html` 6.7 KB (3.5 %).
Honest accounting: ~10 KB is the new UI (five-panel shell, about, author, plugin updates,
catalog refresh), ~6 KB is the per-asset boot rows (`slim`'s growth is almost entirely
`registry` + `boot-ui`, which are inline in every flavour), and the rest is documentation
comments in the CSS and the modules. The *dedupe* this cycle was smaller than planned: the
plumbing behind an update is ~30 lines, and the 3.4 + 6.8 KB that `lab/014` priced were UI and
recovery logic that cannot be shared, not plumbing. `check` warns about the drift (a warning by
decision); `size-baseline.json` is re-seeded at this tree.

## v0.8.2 — 2026-11-18

### Fixed

- **The Word reference document is fetchable again.** `reference.docx` was published at a
jsDelivr url that answers `403`: jsDelivr refuses a list of extensions, and `.docx` is on it.
Nothing was broken loudly — the asset is a `bin`, so it is never built with the plugin, and the
plugin wraps it in `optionalBytes()` — which is exactly why it went unnoticed from v0.7.0 to
v0.8.1: every Word export quietly fell back to pandoc's default reference document instead of
the one this repository ships. The same bytes are now published as `reference.bin`; the plugin
still writes them into the wasm FS as `reference.docx`, so the output is unchanged and correct.
`verify-cdn` found this on v0.8.1 (the bundle pass added in v0.8.1 checks plugin assets, which
`manifest.json` never listed), and `bundleProblems()` now refuses a jsDelivr pin at a blocked
extension — or at no extension at all — so the next one fails at build time, before a tag.

## v0.8.1 — 2026-11-18

### Added

- **The published plugin is discoverable.** `dist/registry.json` now carries a `bundles` section
beside `assets`: one entry per published plugin manifest, naming its path (relative to the
catalog's own directory, so an install rides the tag the *document* pins), its size, and its
own `sha384`. **Plugins → Available** lists it and installs it in one click — N asset entries
and one `plugins` entry — instead of asking an author to copy JSON out of a README. The
section is generated from the same `published()` bytes as the manifest, so the advertised hash
and the pins cannot drift apart; `check` fails when a manifest in `dist/plugins/` is not named
by the catalog, when the catalog names a bundle nothing publishes, or when a manifest's pins
no longer match the bytes beside them.

### Fixed

- **`plugins[id].api` survives an install.** The published manifest declared its host API and
both install paths dropped it, so the field existed only in the artifact. It is now written
with the pin, and a manifest that needs a newer host is refused before anything is added.

- **`verify-cdn` checks plugin bytes.** It fetched the runtime and the documents but not the
plugin assets (they are not in `manifest.json`'s table), so a release could verify green while
a first export 404'd. It now fetches each bundle manifest, checks it against the catalog's
hash, then checks every asset whose url this repository serves.

- **`release` purges `dist/registry.json`.** The catalog is fetched from the document's own tag
and from `@main`; both paths were outside the purge list, so a new release could keep offering
the previous catalog for hours.

## v0.8.0 — 2026-11-18

### Added

- **A document can name the library it lives in, and Save obeys.** `#doc-settings.cloud` is
`{id, api?}`; when it is present, the save sink PUTs the serialized document to that object
instead of downloading a file, and the JSON door treats a followed redirect as what it is —
an Access login page arriving with status 200 — rather than as a successful save. Absent or
malformed, the field means "a file", which is what every document written before it existed
is, so nothing migrates and the button keeps its old meaning on disk. The endpoint is stored
relative on purpose: a document copied to another host must not drag the old origin with it.

- **The library chooses the save policy.** A hosted document keeps its assets `online`
(`slim`), because one runtime serving many documents is the only reason to host the runtime
at all: a save that inlined everything turned a 77 kB document into 400 kB, which is five
times the storage, five times the transfer, and no shared cache. A file still gets whatever
policy its author chose — the sink decides, not the document.

- **A viewer is an export, not a mode.** File → *Save as… → HTML → Viewer (read-only)…* builds
a copy with `serialize()` pointed at `mode: "view"`, carrying the two choices that belong to a
copy rather than to a file: **show chrome** (the reader's bar) and **loading** (inline, smart or
slim). It is then downloaded, or sent to the library as a link — the same copy, two
destinations. Not a flag on the private file and not a mode flip on the stored bytes: a save in
edit mode marks the viewer's assets `absent` (`policy.js`), so a flipped copy boots into the
failure card. The copy leaves `cloud` behind, so a reader who saves it as an editor writes a
file rather than overwriting the original.

### Fixed

- **A save no longer erases the other mode's declaration.** The mode gate marked every asset the
current mode does not use as `absent`, so an edit-mode save destroyed the pin of the viewer's
assets — and an edited document could never be exported as a viewer afterwards, because there was
nothing left to fetch. `absent` is the author's word ("removed"); assets outside the mode leave
the file and keep their declaration, which is also how the build flavours already describe
themselves. An *export* asks for the other behaviour (`absentOutside`), because a copy that is
handed to a reader should not be flippable back into an editor by editing one field.

- **A copy re-opened from disk is a file.** `cloud.api` is relative, so it is only
addressable from an http(s) origin — but the field travels with the document, so a copy
downloaded from the library kept it, showed a *Copy to library* button that could only fail,
and routed ⌘S into a PUT to `file:///api/docs/<id>`. A downloaded copy could not be saved at
all, and said nothing while it did not. The sink is now derived from the document *and* the
origin: on `file://` the field still says where the document came from, and the document
behaves as the file it is.

- **"Save as… → HTML → Interactive" is a file, wherever the document lives.** It shared the
save sink, so on a hosted document it PUT to the library instead of downloading — and inherited
the library's `slim` policy, which produces a copy that needs the network to open. The export
now asks for the file destination explicitly, and keeps the author's policy.

- **A view-mode document paints only the chrome its mode builds.** `apply-settings` hid the
viewer's bar outside view mode; the reverse was missing, so a document carrying the editor's
ribbon inline and switched to view mode painted dead furniture next to its own bar.

### Changed

- **Document settings no longer offers a mode.** The control could only ever turn an editor into
a viewer, and a view-mode save drops the editing assets from the file — with no way back but an
older copy. `editable` and `toolbar` remain, because they restrict a file that is still an
editor. `mode` is still read from `#doc-settings` (every saved viewer depends on it) and still
written by the build flavours; it is simply not something this sheet can set.

## v0.7.0 — 2026-11-17

The release where a document can leave the editor: Word, a typeset PDF, Typst and Markdown,
converted by pandoc in the tab or from a command line, with the result *audited* rather than
hoped for — and with the exporter itself published as a plugin a document can install.

### Added

- **An exporter, as a plugin and as a command.** `Save as… ▸ Word (.docx)…` converts in the
  tab: the document's own `materialize()` captures its figures, one Lua filter
  (`tools/sd-export.lua`) teaches pandoc this editor's vocabulary, and a census compares the
  materialized DOM with pandoc's AST so a missing figure or a flattened list is a *failed
  export*, not a quiet one. `npm run export -- doc.html --to=docx,typ,md` is the same pipeline
  from a shell, with `--dry-run`, `--keep`, `--audit=warn`, `--on-missing=fail` (default) and
  `--engine=native|wasm`. `pandoc-wasm` is a devDependency, so the CLI needs no install; a
  pandoc 3 on `PATH` is faster and is the only engine that can hand a PDF to a typesetter.

- **A typeset PDF, and two PDFs named for what they do.** `pandoc → .typ → typst.wasm → PDF`,
  figures included: 1.5 s for a document with a figure, against a 27 MB compiler pinned as a
  `bin` asset and fetched on the first PDF. The browser's own dialog stays and is now
  `Print (standard)…` / `Print (captured figures)…` — instant, the reader's fonts, its headers
  — beside `PDF (typeset)…`, which brings the template's page, embedded fonts and captured
  figures. Same menu, three entries, no ambiguity about which one you are getting.

- **The exporter is published, and a document installs it from a manifest.** `npm run build`
  writes the plugin into `dist/cdn/plugins/pandoc-export/` and
  `dist/plugins/pandoc-export.json` — id, kind, order, size and sha384 for eight assets. Three
  are npm pins (58 MB of pandoc, 27 MB of typst, its 211 KB bundle): the hash is the promise
  and the url is only the address, the arrangement `plugins.json` already uses for nanoid.
  Installation is copy-and-paste, and it is tested that way: the spec installs from the
  published file, exports a `.docx`, and asserts every declared size and hash against the
  bytes at that url. `check` fails when the files or the manifest are stale.

- **An export of the same document twice is the same bytes.** A docx carries the clock twice —
  every zip entry's DOS timestamp and `docProps/core.xml` — and pandoc writes both from the
  wall clock: two runs differed in 4 968 of 11 733 bytes. `tools/reproducible.mjs` rewrites
  the archive instead of asking the writer; `SOURCE_DATE_EPOCH` is honoured too, which the
  browser now passes because the WASI glue is ours (`pandoc-wasm` instantiates it with
  `env = []`).

- **The look, as two artefacts.** `npm run reference` derives `tools/reference.docx` from the
  engine that will use it — a document that exercises every style, then the style bodies that
  carry the look are replaced and the page pinned in its section properties. Word styling has
  no other mechanism, and we had none: the exported docx carried no `pgSz` at all. It carries
  Letter, 0.9 in, Georgia 11 pt, Title 26 pt, captions centred 9.5 pt. `tools/sd-template.typ`
  states the same page, written without pandoc's new `conf` module so an upgrade cannot
  quietly change it.

- **`host.use("materialize")` — a plugin's one way in.** The editor owns figure capture and
  chrome removal, and a plugin could not reach the result. It can now ask for the captured
  document, with the host's progress dialog and abort, and gets `{html, files, problems}`
  rather than an exception — whether a placeholder is fatal is the caller's contract. A
  plugin may be an exporter; it may not become the export menu.

- **An export contribution may return `bytes`, and `extras`.** A `.docx` is a zip: as a string
  it would be a lie. A `.typ` or `.md` names its figures, so those travel beside it and the
  host downloads each one — which is what "one document" means for a text format.

- **`bin` is fetched only when `host.bytes()` asks.** `buildPlugin()` used to fetch and
  construct every online asset of a bundle, so a plugin carrying a compiler paid for it on
  load. That one rule is why a 58 MB engine could be a plugin at all.

- **`npm run demo`** writes a document with the exporter installed, so any of this can be
  clicked through by hand.

### Fixed

- **The browser's .docx contained the Typst template.** The plugin attached the look per
  *document* rather than per *writer*, so `--template sd-template.typ` reached pandoc for docx
  too — and the docx writer writes whatever template it is given into `word/document.xml`.
  Word offered its text-recovery converter. The file was a valid zip with a media part and a
  part called `document.xml`, so the old test passed; a container is not a document. The test
  now inflates `word/document.xml` and asserts `<w:document`, `<w:pgSz` and no `typst`.

- **A refusal was a console line.** A declined export (`figure has no captured source`) wrote
  to the console and nothing else — "I clicked and nothing happened". It is now a host-owned
  dialog, marked `data-plugin-ui` so a save drops it.

- **A static export carried the viewer bar.** `buildStatic()` removed the editor's chrome by
  id and `#viewer-bar` was never on the list, so exporting `index.html` — which holds every
  mode's chrome — printed a reader's bar into the document (1 034 words of it, per the audit).

- **A CSS comment that named `<script>` swallowed the document.** A note in
  `viewer-bar-styles.css` quoted the tag inside `/* … */`; a browser is untroubled and pandoc
  treats everything after an unclosed `<script` as script text, so the export became two
  paragraphs of CSS. Reworded, and `tools/export.mjs` refuses a materialized document whose
  `<script`/`</script>` counts disagree.

- **The dev server served `.wasm` as `application/octet-stream`**, so
  `WebAssembly.instantiateStreaming` refused a 200 response. It now sends
  `application/wasm` (and `.mjs`), which is the least a server that exists to be fetched from
  can do.

### Size

index 412.7 → 419.3 KB · editor 400.3 → 406.9 KB · viewer 182.8 → 183.4 KB ·
slim 77.1 → 77.6 KB. Nothing here is in a viewer: the exporter is `requiredBy: ["edit"]`,
and `slim.html` fetches it rather than inlining it. The loader's two `kind !== "bin"` guards
are the only cost every flavour pays, because the thing that verifies hashes cannot be a thing
that might fail to arrive.

## v0.6.2 — 2026-11-17

### Fixed

- **A block painted its own source when its id was shared.** An asset block is found by its
  id (`script[id="<assetId>"]`), and `viewer-bar-markup` gives its root the same id as the
  `viewer-bar` script. `#viewer-bar { display: flex }` matched the `<script>` as well as the
  bar, outranked the UA sheet's `script { display: none }`, and painted the module below the
  toolbar — provenance header first, so it read as a stray `/*@compiled-from …*/` note — in
  `index.html`, in every viewer file, and in every copy either one saved. The viewer bar's
  sheet is now qualified `header#viewer-bar`, and `page-styles.css` states the general rule
  (`script, style { display: none !important }`) so no stylesheet can make text of a block.

### Size

index 411.2 → 412.7 KB · editor 399.6 → 400.3 KB · viewer 181.4 → 182.8 KB · slim unchanged
(the viewer's bar sheet is `mode: online`, so a viewer pays for the qualifiers; an editor
pays only for the one general rule).

## v0.6.1 — 2026-11-17

### Fixed

- **`index.html` painted two bars.** The source document carries every mode's chrome — a
  flavour carries only its own — so opening it directly showed the viewer bar under the
  ribbon. `apply-settings` now hides chrome the document's mode does not own, which also
  covers a hand-edited copy that kept a block it will never run.
- **`[hidden]` lost to `#viewer-bar { display: flex }`** as well as to the button rule fixed in
  v0.6.0. One rule now covers the bar and its children: an element-selector `display` always
  outranks the UA sheet's `[hidden] { display: none }`.

### Size

editor 399.3 → 399.7 KB · viewer unchanged · no new assets.

## v0.6.0 — 2026-11-17

The release where a reader, not only a broken document, can move a file forward — and where
the two save paths stop being two.

### Added

- **"Check for updates…" in Document settings.** The failure card repairs a document that
  cannot boot; this does the same move on purpose. It reads the release index (the authored
  `catalog`, or the tag's moving sibling), finds `latest`, and offers it as a *draft*: nothing
  is written until **Done**, failure is total (no index, no offer, no change), and the note
  says which window keeps which runtime. Only `mode: online` module assets move — inline
  hashes still describe bytes the file has, and a plugin's bytes stay its author's. A dev
  base has no moving sibling, so the button says so instead of offering a press that can
  only fail.
- **A reader can hide the bar while reading.** Session-only: the bar collapses to a restore
  button (never a dead end), and a saved copy carries the bar back, because `session.strip()`
  removes the attribute from the clone. `#doc-settings`'s `toolbar` is the document's answer;
  this is the reader's, and it does not travel.
- **`docs/MANIFEST.md`** — the counterpart to `docs/PLUGINS.md`: every field of the three JSON
  blocks, who writes it, what is authored vs derived vs preserved, the compatibility shims,
  and the one caveat about tag trees.

### Changed

- **One save list, two savers.** `src/session.js` owns what a document must not carry out of
  the session that rendered it; `toolbar.serialize()` and the viewer bar both call it, and
  `validate()` checks the output against the same rules. It had already drifted: the viewer
  dropped the boot phase and open dialogs, the editor kept them, so the same document differed
  by which flavour saved it.
- **A plugin a figure needs cannot be saved as `absent`.** `policy.target()` clamps the
  override, and the sheet stops offering the choice; before, Document settings could produce
  a file the Plugins sheet refused to produce, with the same broken figure at the end.
- **A plugin's row in the sheet uses its label** (`Plugin · Whiteboard`) when the file declares
  one, instead of the asset id.
- **Figures are not tab stops.** `tabindex="-1"` on every figure: a `contenteditable="false"`
  subtree inside an editable region is focusable in Firefox, so Tab used to walk into each
  figure. The caption stays reachable.

### Removed

- **The `toolbar` contribution kind.** A plugin could declare one, which forced a boot build
  and rendered nothing. `UI_KINDS` and the catalog validator both refuse it now.
- **`dist/cdn/doc-settings.js`** — a stale copy of an asset that no longer exists.

### Fixed

- **`hidden` did nothing inside the viewer bar.** `#viewer-bar button { display: inline-flex }`
  beat the UA sheet's `[hidden] { display: none }`, so anything hidden in the bar still
  painted. One rule states the intent.
- **A view-mode copy of `index.html` could not boot offline.** The bar is `mode: online`, so a
  view copy fetched it from the pinned tag — correct for a released tree, a fixture bug for a
  tree that is ahead of its tag. The test builds a self-contained copy instead, which also
  removed a hidden dependency on jsDelivr.

### Size

editor 388.8 → 399.3 KB · slim 76.7 → 77.1 KB · viewer 174.2 → 180.8 KB. The session list
(3.2 KB, one copy instead of two) and the bar's reading control are the additions; the editor
still leaves out 11.2 KB of view-only chrome.

## v0.5.1 — 2026-11-17

A patch that trims what an editor carries and makes the release gate tell the truth. No
document behaviour changes; a viewer keeps its bar.

### Changed

- **The viewer bar is offloaded in an editing document, not carried.** Its three assets are
  `mode: online`, and `dist/editor.html` is now the canonical document *restricted to the mode
  it runs*: an asset only a viewer builds leaves the file, with `url` + `integrity` kept, so an
  editor pays nothing for chrome it never shows — **9.5 KB lighter**. `dist/editor.html` is
  therefore no longer byte-identical to `index.html`: `index.html` is the source of every
  asset and a flavour is a mode. A document switched to view mode fetches the bar from its pin.
- **`toolbar` is not clamped by mode.** The settings sheet used to force `toolbar: false` (and
  disable the control) in view mode, on the assumption that a viewer has no chrome. It has one
  now, so switching a document to view keeps the setting instead of silently stripping the bar
  from the copy you save. The row reads "Show chrome".

### Fixed

- **`verify-cdn` judged the working tree.** It compared HEAD's `manifest.json` against the
  tag's bytes, so the nightly job went red the moment `main` moved ahead of a release, for
  reasons that had nothing to do with the CDN. It now verifies what the *tag* published — the
  tag's own manifest, the tag's own documents.

### Added

- **`node build.mjs release <x.y.z>`** (and `--dry-run`): refuses a dirty tree, a taken tag, a
  version that is not newer, or a missing CHANGELOG section; bumps `cdnBase` and
  `package.json`; runs combine → build → catalog → `report --baseline` → check; then prints the
  tag, the push, the jsDelivr purges a brand-new tag needs, `verify-cdn --tag`, and the
  post-tag catalog commit.
- **`check` warns when `dist/cdn` differs from the tag it pins** — the state in which
  `dist/slim.html` cannot boot until you release, or `build --base` for a dev copy. A warning,
  not a failure: being ahead of the tag is what work in progress looks like.

### Size

editor 398.1 → 388.6 KB (−9.5 KB: chrome an editor never builds). slim and viewer unchanged;
a viewer still carries the bar inline, which is what keeps it offline.

## v0.5.0 — 2026-11-17

A read-only document now has chrome of its own: a folio that knows the page, a save, and
settings a reader can act on — and, because of it, a repaired viewer can keep its repair.

### Added

- **The viewer bar** — `viewer-bar-markup`, `viewer-bar-styles`, `viewer-bar`
  (`requiredBy: ["view"]`). The editor's minimal silhouette in 34 px: folio, centred title,
  *Save a copy*, and a settings popover with mode, pages, pinned runtime and zoom. It carries
  its own ~3 KB of CSS because `toolbar-styles.css` is edit-only and 30.5 KB, and a viewer must
  not pay that to show two buttons.
- **A real current page.** `pagination.pageAt()` answers which sheet covers the viewport's
  centre (not its top: a tall figure can fill the top while the reader is still above), and
  `pagination.syncFolio()` writes every `[data-folio]` on a rAF-throttled scroll tick. The
  editor's minimal bar shows a live `p. 3 / 12` for the first time — it had been static markup —
  and a viewer's bar reads the same element.
- **Save from a viewer**, which is the reason for the bar: 6a's repair card asks whether a
  `[data-save]` exists before promising "save the file to keep this update", so a viewer with a
  Save button is a viewer that can keep a repair. A viewer's save is a download — a read-only
  document cannot write the file it came from.

### Changed

- **The save policy has one row per capability** — Base view, Editor, Viewer — instead of folding
  everything non-base into "Editor". An editing document is therefore offered the Viewer row,
  absent by default: the bar is chrome it never builds, and the author can now see and price it.
- **`settings.toolbar` means "show chrome"**, not "show the editor toolbar":
  `authored.toolbar ?? (mode !== "view")`, and `buildViewer()` authors `true`. A viewer saved
  before this release never authored it, so it keeps its chrome-less look.
- **A figure is selectable only in edit mode.** `#figure-tools` is an edit-only fragment, so the
  outline a viewer used to draw promised actions that could not exist (lab/010, measured).

### Fixed

- **The save dialog's estimate subtracted a mode-driven `absent` twice.** Adding an asset a
  document does not build (the viewer bar in an editor) exposed it: the dialog now prices from
  "everything present in the file". *Keep inline* also means "nothing is fetched" rather than
  "every row is inline" — an absent row is a removal, not an offload.

### Size

editor 383.6 → 398.1 KB, viewer 161.4 → 174.2 KB, slim 75.4 → 76.7 KB. The bar is 7.9 KB of
markup, CSS and JS. An editing document carries it without building it, because `dist/editor.html`
is byte-identical to `index.html` and `index.html` is the canonical document — the author can drop
it with the Viewer row. A slim document pays 1.4 KB now, and fetches the bar (three files,
8.1 KB) only if it is saved as a viewer.

## v0.4.0 — 2026-11-17

A document whose pin no longer resolves can repair itself. The failure card offers the newest
release, re-pins what the document actually fetches, and retries — the reader's content never
leaves the screen.

### Added

- **Recovery in the failure card.** When boot fails with `integrity` or `http`, the card reads
  the runtime catalog and offers the release it names. Applying it fetches that release's
  manifest, rewrites `url`/`integrity`/`bytes` for the assets this document *fetches*, leaves
  `mode`, inline blocks and plugin pins untouched, and retries. A failed attempt restores the
  document's own pin. Nothing reaches disk until the reader saves, and a view-mode document —
  which cannot save — is told the repair lasts for this session.
- **`catalog` in `#asset-manifest`** (authored in `manifest.json`): where to hear about newer
  releases. Defaults to the base's moving sibling (`@main`), because a tag can only describe
  itself.
- **`build --base=<url> --out=<dir>`** builds the three flavours re-pointed at another base
  with `integrity`, `bytes` and every `mode` untouched — a hash never moves, only the address.
  It is what a development loop needs: `--base=http://127.0.0.1:8080/dist/cdn` plus
  `npm run dev` makes `slim.html` fetch the tree you are editing, before any tag exists.
  The flag refuses to write into `dist/`, because a committed document is a *release pair*:
  its base is a tag and its hashes are that tag's bytes. `check` now enforces the same rule
  from the other side — a `cdnBase` that is not `@vX.Y.Z` fails the gate.
- **A runtime catalog** (`dist/runtime.json` + `dist/runtime/<tag>.json`, `npm run catalog`),
  generated from the tags themselves: for every release, the `id`/`kind`/`bytes`/`sha384`/`url`
  of each reusable asset. This is what a document diffs against to find a newer runtime, so it
  needs no 381 KB `editor.html` fetch and no HTML parsing in the trust path. Reading it from
  tags rather than the working tree is what keeps an entry from advertising bytes its tag
  never shipped. `check` fails on a stale or hand-edited entry, and on a file that describes
  no tag.

## v0.3.1 — 2026-11-17

### Fixed

- **A figure no longer ends the document.** A figure is `contenteditable="false"`, so with
  nothing below it the browser had nowhere to put the caret and the reader could not type
  under the last figure. `editor.insertBlock()` now leaves a text block after every atomic
  block it inserts, reusing the paragraph already there when the figure lands mid-document.

### Changed

- **`cdnBase` moves to `v0.3.1`.** Every flavour now pins that tag, so `dist/slim.html` and
  `dist/viewer.html` fetch the bytes this release contains. Documents saved before this tag
  are unaffected: a file keeps the pin it was saved with, and `v0.3.0` keeps serving v0.3.0.

## v0.3.0 — 2026-11-17

Documents can carry plugins: code a document pins, loads on demand, verifies before it runs,
and extends the editor with — and a catalog so an author can find one.

### Added

- **Plugins.** A document pins a bundle of assets (`url` + `sha384` each) plus a `plugins[id]`
  record, and builds it through `require()` when something needs it. Boot never builds a
  plugin, so a missing, damaged or switched-off plugin cannot stop a document opening.
- **The host contract.** `activate(host)` receives `api`, `plugin`, `text()`/`bytes()` for its
  own assets, `use()` for capabilities this document actually built (`figures`, `editor`,
  `status`), `track()` for cleanup the host guarantees, `settings()` and `manifest()`.
- **Contributions.** `insert`, `export`, `panel` and `command` are declared in the manifest and
  rendered by the host, which also performs the effect: inserting goes through the store, the
  editor and the dirty flag; export builds the Blob. A plugin extends the surface; it never
  occupies the chrome or the content.
- **The plugins sheet** (gear) — enable/remove, "used by N figures", the pinned assets, a
  catalog, and *Add from URL*. Installing pins `url` + `sha384`; inlining stays the save
  policy's decision.
- **A catalog**: `plugins.json` is authored, `dist/registry.json` is published at the tag, and
  the sheet reads `<cdnBase>/../registry.json` — so any saved document can ask what this
  runtime proposes. A document may also carry the catalog in `#plugin-catalog` and work
  entirely offline.
- **`bin` assets**, so a plugin can carry WebAssembly: base64 inline, `.wasm` by reference,
  sizes and hashes over the decoded bytes.
- **`__figureBytes(name)`** inside an island: a sealed island asks for its figure's declared
  assets by name and receives the verified bytes over `postMessage` — the sandbox keeps its
  no-network property and can still run a runtime.
- **Island profiles are enforced**, not advisory: `sealed` (no network, no storage, no parent,
  CSP including `'wasm-unsafe-eval'`), `sandboxed` (may fetch, no parent), `trusted`
  (`allow-same-origin` — author-confirmed once, reader-badged *runs unsandboxed*).
- `docs/PLUGINS.md`: the contract, in full.

### Changed

- **`policy` no longer decides a plugin by figure count.** A plugin's presence is its
  `enabled` switch; an installed plugin that contributes menus and is used by no figure still
  travels.
- **Labels come from the manifest** (`boot-ui` no longer carries a label map), and `retry()`
  re-scans figures, since a mounted figure is stale after a graph rebuild.
- `node build.mjs dev` sends `Access-Control-Allow-Origin: *`, so a `file://` document can be
  tested against local bytes (measured: a relative url is not portable, an absolute one is).

### Format

`schema: 1`, still preliminary. Additive: a `bin` asset kind, a `plugins` block in
`#asset-manifest`, `label`/`category`/`plugin` on asset entries, `island`/`assets`/`plugin` on
figure store entries, and `#plugin-catalog`. `#doc-settings` is unchanged.

### Size

index.html 293 → 372 KB (+27 %), slim 44 → 65 KB (+48 %). The plugin contract is
infrastructure: every document carries the loader that can run one.

## v0.2.0 — 2026-11-17

The document gains a settings sheet, and its own behaviour becomes editable without
hand-editing JSON.

### Added

- **Document settings** (gear in the toolbar, `Mod+,`): mode, content lock, toolbar,
  the size threshold, the storage preset and per-capability rows (inline / CDN /
  absent), and the load timeout. Behaviour applies on next open; storage applies
  when you save. Clicking the size readout opens the same sheet at Size & loading.
- **Chrome preference** is part of the file: `settings.ui` remembers ribbon vs
  minimal, restored at boot before first paint.
- The gear menu replaces the standalone keyboard-shortcuts button; it carries
  *Document settings…* and *Keyboard shortcuts*, and no Save.

### Changed

- **`timeoutMs` moved from `#asset-manifest` to `#doc-settings`.** A timeout is
  behaviour, not an asset. Documents saved before this keep their timeout: the loader
  falls back to the manifest's copy, then to 8000 ms.
- **The keyboard-shortcuts button folded into the gear menu**, in both bars.
- **The dirty dot is honest**: toggling the chrome no longer marks the file dirty, and
  neither does opening the settings sheet and pressing Done without changes. A plain
  save no longer invents `policy: "inline"` — a document that never chose a policy
  stores nothing, because inline is the default.

### Format

`schema: 1`, still preliminary. Two additive fields (`settings.ui`, `settings.timeoutMs`)
and one subtraction: `policy` is only written when it differs from the default.

## v0.1.0 — 2026-11-17

The first published runtime. `manifest.json.cdnBase` points at
`…/standalone-doc@v0.1.0/dist/cdn`, so a document saved by this version pins an
immutable tag and verifies every asset by SHA-384 before running it.

### What works

- **One file, self-saving.** `dist/editor.html` contains the editor, the content and
  every asset inline. It opens from `file://`, edits, and saves back to one file.
- **Two other flavours**, built from the same source: `dist/slim.html` (infrastructure
  inline, everything else fetched from the tag) and `dist/viewer.html` (view mode, the
  editing capability absent rather than offloaded).
- **A loader with a contract.** `boot()` reads the document's `#asset-manifest`, loads
  in parallel, verifies each hash, then constructs in manifest order. Failures are
  reported per kind (`offline`, `unreachable`, `http`, `timeout`, `integrity`,
  `import`, `missing`, `construct`) and fail closed: no partial boot, no "open anyway".
- **Document settings.** `#doc-settings` carries `mode` (`edit` / `view`), whether the
  content is editable, whether chrome shows, and the size threshold. The loader applies
  it; a hand-edited document cannot claim to be editable when the file says otherwise.
- **Document dependencies declared, not discovered.** Each asset declares the modes
  that need it, an optional back-edge is explicit (`deps.optional`), and the build
  audits the graph: a construction dependency must exist in every mode its dependent
  exists in.
- **Save policies.** `inline` (default), `smart` (body inline, authoring online) and
  `slim` (everything but the loader online), applied per asset. A save over the
  document's own threshold asks once, per capability, with measured sizes; "keep
  inline" is remembered until the file doubles.
- **Chrome as fragments.** The sprite, toolbar, figure tools and edit-only dialogs are
  `kind="html"` assets: markup that can be inline, fetched and hash-verified, or absent.
- **One global.** `StandaloneDoc`. Everything else arrives through the manifest.

### Format

`schema: 1`. **Preliminary.** Fields are added as phases land and there is no migration
contract yet; a document saved by this version opens in later ones, but a later document
may use fields this version does not know. `schema` becomes meaningful when the editor
is stable enough to promise migrations.

### Verifying a release

```sh
node build.mjs check                       # the tree agrees with itself
node build.mjs verify-cdn --tag=v0.1.0     # every published byte matches its hash
```

The second command is also a nightly job (`.github/workflows/cdn.yml`).

### Not in this release

- The plugin manager, and plugin discovery via a registry. A figure cannot yet require
  a plugin; when it can, the plugin's URL and hash will be pinned in the document that
  uses it.
- The `update-runtime` flow: a document can be re-saved with a newer pin, but nothing
  offers it.
- A settings panel: `#doc-settings` is edited by hand today.
- Public authoring docs for plugins and the manifest (`docs/`).
