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

## 3. What a provider must do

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

## 4. What this document does not do

- **insert a result** — a rebuild (see the rule above). A provider's `create()` writes one
  host per `context.output_cells`; the plugin's panel reports what exists, it cannot add;
- **talk to the notebook** — Studio's runtime does that. This side only moves nodes and
  reports state;
- **repeat a result** — one host per cell or output target (`duplicate-cell-host`,
  `duplicate-output-host`). Values may repeat; a chart may not, so a running header that
  repeats a chart needs a snapshot, not a second host.

## 5. Where the code lives

| file | role |
|---|---|
| `src/hosts.js` | the runtime above; capability `hosts` (`scan`, `usage`, `diagnostics`, `libraryMarkup`) |
| `src/editor.js` | snapshot drops the tenant, restore re-attaches it, a slot is authored |
| `src/session.js` | the save rules and their checks |
| `src/page-styles.css` | shell, library, slot, notice, snapshot |
| `plugins/marimo/` | the panel: what each block names, and what the session says about it |
| `test/browser/hosts.spec.js` | the five promises, in three engines |
