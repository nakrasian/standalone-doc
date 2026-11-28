# Notebook projection hosts

A document can hold its own prose and, beside it, live results computed by a marimo
notebook. The notebook runs in [marimo Studio](https://marimo-team.github.io/marimo-studio/how-studio-works);
this document is the *view*, and this page is the contract between the two.

Two rules decide everything below, and both come from the other side:

- **A host is a build-time site.** Studio parses the view's source files, records one
  projection site per host, and stamps `data-marimo-studio-site` into the build snapshot.
  A host that page code invents has no site and is refused at runtime
  (`projection-site-not-found`, "This section is unavailable."). Adding a result is an
  edit to the view's source and a rebuild — never a toolbar action.
- **A host is moved, never re-created.** Studio resolves a host by its site id, so a clone
  *appears* to work and then stacks duplicate output on the next update. Everything in
  `src/hosts.js` follows from this: one move, one node, no `remove()`.

`lab/020-viewer-artifact/` measured both against `marimo-studio 0.4.1`.

---

## 1. What a view's page carries

```html
<div id="app-shell">
  <main id="viewport">
    <div id="stage">
      <div id="sheets" data-generated aria-hidden="true"></div>
      <article id="content" contenteditable="true">
        <p>Prose the reader came for.</p>
        <div data-marimo-slot="cell:summary"></div>
        <p>More prose.</p>
      </article>
    </div>
  </main>

  <!-- Every host a slot may show, parked and empty. Studio finds hosts by parsing the
       document, so they must be here. -->
  <div id="marimo-library" hidden>
    <marimo-cell name="summary"></marimo-cell>
    <marimo-output value="chart"></marimo-output>
    <span mo-value="metrics.total"></span>
  </div>
</div>
```

| element | contract |
|---|---|
| `#app-shell` | required by Studio; every host must be inside it. This document styles it `display: contents`, so the wrapper takes no box and the page's geometry is unchanged |
| `#library` (id `marimo-library`) | inside the shell, outside `#content`, hidden. Hosts wait here. Its children are the document's results |
| `[data-marimo-slot="<key>"]` | a block of the document. It receives the one host for `<key>`, and states what happened to it |

Keys are Studio's vocabulary: `cell:<name>` (a whole cell, aliases included),
`output:<variable>` (`<marimo-output value=…>`, optionally `accept="image/svg+xml image/png"`
for a still image), and `value:<selector>` (`mo-value`, scalars and Arrow tables).

A slot is an ordinary block to the planner: `div`/`figure` are `ATOMIC`, so a host is
never cut in half, and one taller than a page keeps a page of its own. A slot also
survives normalization (`authored` includes `data-marimo-slot`), because unwrapping it
would lift the host out of the element its claim is recorded against.

## 2. What the runtime does (`src/hosts.js`)

1. **claims** each slot once — the host moves from the library into the slot, and the
   library keeps an empty `<template data-marimo-placeholder="<key>">` in its place;
2. **watches size** with one `ResizeObserver` — a resolved result changes height when its
   content arrives, when a control is used, and when a table is paged, and every one of
   those is a page plan that no longer describes the document;
3. **states the condition in the block** — `pending` (`connecting`, `loading`, `stale`),
   `live` (`ready`), `missing` (the target is gone from the notebook), `error` (with the
   host's `data-marimo-diagnostic-code`), or `unavailable` (nothing answered: a page with
   no kernel). The notice is `data-runtime="ephemeral"`, so a save never carries it;
4. **survives undo** — `editor`'s snapshot keeps the slot and drops the host, and
   `restore()` parks every host in the library before replacing `#content` and re-claims
   the restored slots with the same nodes (`test/browser/hosts.spec.js`);
5. **saves the authored file** — `session.strip()` removes `[data-marimo-host]`, restores
   the placeholder templates into `#marimo-library`, and drops the slot's condition, so
   what is written is the empty host Studio stamps at build. `session.problems()` refuses
   a resolved host, a leftover site id, or a slot condition.

Print and `file://` need nothing extra: a live host is real DOM, so it prints as it
renders, and a slot may carry an authored fallback — `<img data-marimo-snapshot>` inside
it — which stays visible until the live host replaces it.

## 3. The provider package

`integrations/marimo/` is one: `marimo-doc/doc`, with a CLI. It owns the three files a view is
made of, and it is split so that only the Studio-facing part needs Studio:

| module | imports | job |
|---|---|---|
| `marimo_doc.assemble` | standard library | markers, `doc.json` → HTML, library generation, captures, the one-file form |
| `marimo_doc.vocab` | standard library | `notebook inspect --json` → `hosts.json`, and which blocks name something that is not there |
| `marimo_doc.cli` | standard library | `sync`, `build`, `validate` |
| `marimo_doc.provider` | `marimo_studio` | `create` / `inspect` / `build` for Studio |

```sh
npm run view -- --out=.test-tmp/view      # the reader page, with two markers
marimo-doc sync --target analysis.py      # hosts.json + library.html + every unknown slot
marimo-doc build --view studio/a/report --out build/    # assembled, no Studio, one file
```

**The template contract.** `node build.mjs view` writes the reader flavour with

```html
<article id="content"><!-- @doc:content --></article>
<div id="marimo-library" hidden><!-- @doc:library --></div>
```

and a `viewer-template.json` naming the markers and hashing the page. The provider patches
the markers; it never copies an element boundary. `marimo-doc build` also inlines the editing
layer and the captures, because a `file://` page cannot load a sibling module or image — a
standalone copy is one file.

**Captures.** `assets/<kind>-<target>.png` is the slot's authored fallback when the file
exists: visible until the live host resolves, kept when there is no notebook at all (with a
muted caption, not an error), and what print uses.

## 4. What a provider must do

- publish one page with one `<head>`, one `<body>`, one `#app-shell` — Studio validates
  this;
- report every authored host in `inspect()`'s `sites` (`html_sites(path, bytes)` for HTML),
  and keep `data-marimo-studio-site` on it in the built page (Studio stamps it in the
  build snapshot; the provider's only job is not to lose it);
- declare every file it publishes as a build input: a sibling is served when it is a
  build input, and 404s otherwise (the stock HTML provider copies `index.html` and what it
  references; a custom provider's `copy_inputs` publishes what `inspect()` declared).

The entry document may be *generated* by `build()`, and hosts may live in a **different**
source file than the entry — measured in `lab/020`, and the reason the doc source can stay
small (`doc.json` + `library.html` + `runtime.js`).

## 5. Three flavours, one body

`node build.mjs view --mode=view|edit|comment` writes the same document three ways; the view
project holds whichever one its `view.toml` is served with, as `runtime.html`.

| mode | page | editing surface | save |
|---|---|---|---|
| `view` | reader (no editor) | prose layer (`doc-edit.js`) | **Save doc.json** — the body |
| `edit` | the real editor | toolbar, undo, styles; results stay live | **the editor's Save** — the body |
| `comment` | review mode (a read-only build) | comments; prose read-only | **Save body** — the body |

The page is an artifact, so no Save writes it: the page provides a `body` capability
(`{save, serialize, body}`) that `toolbar.save()` and the review bar ask for first, and
`doc-edit.js` implements. `to: "file"` (Save as… → HTML) still writes the page, because a copy
is a copy — and it carries `#doc-data`, so an exported document knows the body it came from.

One surface at a time, on purpose: `assemble()` ships the prose layer only for a `view`
template, and every flavour marks a slot `contenteditable="false"`, so the caret cannot enter
a notebook result. Undo in a draft re-attaches the same host — `test/browser/view-doc.spec.js`
asserts it on an assembled page, not just on `index.html`.

## 6. Editing prose (the write path)

A body with `"edit": true` ships `doc-edit.js` and a `#doc-data` block. The author edits
prose and headings only — a result is `contenteditable=false`, because a keystroke inside a
widget would be overwritten by the next update — and saves the body it was built from through
the File System Access API, with a download fallback where the picker is blocked (Studio's
framed view raises `SecurityError`; trusted mode does not). The save writes `doc.json`, a
build input; Studio rebuilds on the next request, so the page says *reload to see it*.

`DocEdit.serialize()` is a pure function of `#content` and is what the file gets: host blocks
keep the fields the editor does not touch, matched by slot key.

## 7. What this document does not do

- **insert a result** — a rebuild (see the rule above). A provider's `create()` writes one
  host per `context.output_cells`; the plugin's panel reports what exists, it cannot add;
- **talk to the notebook** — Studio's runtime does that. This side only moves nodes and
  reports state;
- **repeat a result** — one host per cell or output target (`duplicate-cell-host`,
  `duplicate-output-host`). Values may repeat; a chart may not, so a running header that
  repeats a chart needs a snapshot, not a second host.

## 8. Where the code lives

| file | role |
|---|---|
| `src/hosts.js` | the runtime above; capability `hosts` (`scan`, `usage`, `diagnostics`, `libraryMarkup`) |
| `src/editor.js` | snapshot drops the tenant, restore re-attaches it, a slot is authored |
| `src/session.js` | the save rules and their checks |
| `src/page-styles.css` | shell, library, slot, notice, snapshot |
| `plugins/marimo/` | the panel: what each block names, and what the session says about it |
| `integrations/marimo/` | the provider package, its CLI, and the editing layer |
| `tools/demo-marimo.mjs`, `demo/marimo/` | the end-to-end demo: notebook, body, captures, checks |
| `test/browser/hosts.spec.js` | the page's promises (move, resize, undo, save, failure, capture) |
| `test/browser/view-doc.spec.js` | the assembled document from `file://`, and the serializer |
