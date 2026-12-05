# The marimo demo — a document with a catalog of live results

A StandaloneHtml document whose blocks are marimo notebook results. The prose is authored in
the view project; the controls, stats, charts, tables, callout and accordion are computed by
`analysis.py` and *named*, never pasted. Paginated, styled, printable — and, in a draft, a
catalog of results you can place.

```sh
npm run demo:marimo                 # edit flavour, trusted, disposable temp copy
npm run demo:marimo -- --open       # the same, and open a browser
npm run demo:marimo -- --keep       # keep the temp project for debugging
npm run demo:marimo -- --prepare-only   # build the temp page + sync, then stop

node demo/marimo/check.mjs          # drives the served document end to end
node demo/marimo/check.mjs --shots  # the same, with screenshots
node demo/marimo/snapshot.mjs       # capture each block to …/report/assets/
```

The demo is a **real Studio runtime**, but it does not run in this tree:

1. it copies the notebook and the view into `.test-tmp/demo-marimo-<pid>/`;
2. it builds the edit-flavour page and injects the **Notebook results** plugin;
3. `marimo-doc sync` writes the hidden **catalog** — one host per showable cell;
4. `marimo run` serves the view on a private port;
5. this process serves the public port, proxies Studio, and owns `POST /__demo/body`.

Saving writes `body.html` **in the temp copy**; the page reloads into the rebuilt view.
Ctrl-C kills Studio and removes the temp copy. `demo/marimo` is never touched — "clean
state" is the absence of a directory, not a cleanup command.

| | |
|---|---|
| ![reader, page 1](shots/01-document.png) | ![reader, page 2](shots/02-chart-and-table.png) |
| ![draft](shots/edit-mode.png) | ![review](shots/comment-mode.png) |
| ![offline](shots/05-offline.png) | ![offline page 2](shots/06-offline-chart.png) |

The last row is `marimo-doc build` — the same document assembled without Studio and opened
from disk: every block shows its capture, and the prose still reads.

## The catalog, and placing a result

The view's `library.html` is not "one host per block"; it is **one host per showable cell**
(plus the body's outputs and inline values). A host no block claims stays parked, live and
invisible. That makes placement an authoring action rather than a rebuild:

- **Insert → Notebook results** lists the results no block uses — the charts and tables,
  plus the interactive lab: `pulse`, `pulse_count`, `feedback`, `feedback_summary`,
  `region_filter`, `filtered_orders` — and any `value:` result as a block or inline;
- picking a block result inserts it; the page's runtime moves the parked host into it;
- a `value:` result can be a **block** or an **inline** slot at the caret;
- a placed block is a **content unit**: click its **frame** (the outer few pixels; the
  interior and its widgets stay interactive) to select it, then use the figure tools'
  **Remove** — the host returns to the library. An inline value is selected with
  **Alt-click**; the sentence survives;
- **settings menu (gear) → Notebook results** is the management panel: it reports state,
  removes a placed result (including an inline value) and moves blocks up/down.

A placed result is a normal document block: it paginates, prints, and is saved with the body.
The one thing the panel cannot do is invent a result the notebook does not have. That is a
cell in `analysis.py`, `marimo-doc sync`, and a reload.

## The three flavours

`npm run demo:marimo -- --mode=…` rebuilds the page from the same body with a different
StandaloneHtml flavour, and the provider changes what it ships to match:

| mode | the page | what you can do | the save |
|---|---|---|---|
| `view` | reader: no editor, no toolbar | read; controls drive the session; *Edit prose* edits text | **Save body.html** |
| `edit` (demo default) | the real editor (toolbar, undo, styles) | write, place results, reorder blocks | the editor's Save reaches the same body writer: **body.html** |
| `comment` | review mode (comment layer, read-only prose) | annotate; results stay live | comments go with the review |

The plugin's placement controls need the `editor` capability, so they are offered in a draft.
Only one editing surface is ever shipped; a notebook result is `contenteditable="false"` in
all three, because a keystroke inside a widget would be overwritten by the next update.

## Saving: the route, and the source

The page is a **build artifact**. `body.html` is the source — the page's own `#content` — and
the page provides a `body` writer that Save reaches in every flavour, so no button writes the
artifact.

In the demo, `doc.json` names a write route:

```json
{"schema": 2, "title": "Regional orders — quarterly review", "edit": true, "save": {"url": "/__demo/body"}}
```

`doc-edit.js` POSTs the serialized body there; the demo's server writes the temp view's
`body.html` (atomically) and answers `{"ok": true, "reload": true}`. The page reloads, Studio
rebuilds on the next request, and the placement is there — no sync, no notebook restart.

| where | button | writes |
|---|---|---|
| demo (`edit`) | the toolbar's **Save** (⌘S) | `body.html` via `POST /__demo/body`, then reload |
| a served view with no route | *Edit prose* → **Save body.html** | `body.html` via the file picker |
| a framed / offline page | Save | downloads `body.html` (the picker is blocked) |
| any flavour | *File → Save as… → HTML* | a **copy** of the page — with the body inside it |
| — | `marimo-doc build --view … --out …` | a standalone one-file HTML, from `body.html` |

A copy carries `<script id="doc-data">` — the body it was built from — so an exported document
is not a dead end: it can be re-assembled, and a reader without a notebook still gets the
captures. It carries no host and no slot state.

The body is the page's `#content`, serialized by the page's own `session.strip()` +
`figures.prepareClone()`. That is why a list, a table, a link, a bold run and a figure survive
a save. A placement is just a slot in that body; the catalog already holds its host.

**You do not rerun the notebook to see a body change.** Studio rebuilds the *view* on the next
request, so Reload is enough; `analysis.py` is untouched by a prose or placement edit. The
notebook only needs restarting when *it* changes. `marimo-doc sync` is for the notebook's
names, not for the body.

`body.html` is one block per line, so a diff is the sentence (or slot) you typed and nothing
else.

## What to look at

1. **It is one document.** Sheets, a folio, `8.5×11` page geometry, print rules — the runtime
   that produces every file of this kind. Nothing about a live result changes a page's shape.
2. **The prose is the author's.** `body.html` is the body: headings, paragraphs, and a slot
   per result — literally the page's `#content` at build time.
3. **The catalog is the notebook's.** Every showable cell is parked; the body places eleven of
   them, three more wait in the panel.
4. **Every result is a notebook cell.** A text input, a dropdown and a slider; rows of
   `mo.stat`; a rendered heading; two SVG charts; marimo's own interactive tables; a callout
   whose kind is computed; an accordion. Change a control and every block that reads it moves.
   The catalog's interactive lab adds a **counter button**, a **form** (note + urgent), a
   **multiselect** and a **filtered table** — insert them and use them.
5. **It repaginates.** The table and the captures change a block's height, and the planner
   re-cuts the pages with no reload.
6. **Undo keeps the result.** In a draft, typing beside a host then undoing leaves the *same*
   host node — the snapshot keeps the slot and drops the tenant (`test/browser/hosts.spec.js`).

## Layout

```
demo/marimo/
  analysis.py                            the notebook: 17 showable results, no dependencies
  pyproject.toml                         this project (marimo-doc from ../../integrations)
  studio/analysis/report/                the view (authored files)
    body.html                            the page's #content — prose, headings, slots
    doc.json                             title, "edit": true
    library.html                         the catalog (generated by sync)
    hosts.json                           the notebook's names (generated by sync)
    assets/*.png                         one capture per block
    AGENTS.md                            the editing rules an agent follows
    runtime.html                         generated: the page template for the chosen mode
    viewer-template.json                 generated: its descriptor
  check.mjs, snapshot.mjs, shots/         the harness and its evidence
tools/
  demo-marimo.mjs                        the disposable launcher
  demo-server.mjs                        proxy + POST /__demo/body
  inject-plugin.mjs                      put plugins/marimo into the built page
```

`npm run demo:marimo` then

1. copies the notebook and the authored view into `.test-tmp/…`;
2. asks this repository for the edit-flavour page (`node build.mjs view --mode=edit`) and
   injects `plugins/marimo` as an inline, pinned plugin;
3. runs `marimo-doc sync`, which writes `hosts.json` and the catalog `library.html`;
4. starts `marimo run` in trusted mode (the page is top-level, so the save POST is same-origin);
5. waits for the first build, then starts the proxy/save server on the public port.

Studio builds the view on the first request and stamps each host's site id; the page's own
runtime (`src/hosts.js`) moves each placed host into its slot, watches its size, and states any
failure in place. A parked host resolves too — that is why placing it needs no build.

## If a widget says “Error Forbidden” / a tab is out of date

Studio's view runtime treats a value update from an **out-of-date view client** as a
`409 Conflict`. Two causes:

- a second tab has the same demo open (the demo is one interactive view);
- the tab was open across a rebuild — a save, or a restart of the demo.

The page shows a **“This tab is out of date”** banner when it sees the 409. Close the other
tabs and use the tab the demo printed, or reload it. The proxy forwards the public
`Host`/`Origin` rather than rewriting them to Studio's private port; rewriting made every
widget update look stale, which is why it used to fail even with one tab.

## Things worth knowing

- **A result is a name.** `cell:<name>` (a whole cell), `output:<variable>` (one value), or
  `value:<selector>` (a scalar, inline with `{{value:…}}` in prose). The notebook defines what
  a name means; `hosts.json` records it.
- **Placing a known result is a body edit.** The catalog gives the block a host that already
  exists. A *new* cell in `analysis.py` still needs `marimo-doc sync` and a reload.
- **A renamed cell is caught, not hidden.** `sync` names the block that still points at it; if
  you build without syncing, the block renders `missing` in place.
- **No notebook, no lie.** `marimo-doc build --view … --out …` assembles the same page without
  Studio; from disk every block shows its capture, with one caption, and the prose still reads.
- **One serializer.** A save is `session.strip()` over the page, so what reaches `body.html` is
  exactly what was on the page: a list, a table, a link, a figure — and the slot as an empty
  placeholder with its capture.
- **The page states its own typography**, because Studio's runtime ships a CSS reset that
  flattens headings and strips list markers (`test/browser/embedding.spec.js`).
