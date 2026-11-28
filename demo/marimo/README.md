# The marimo demo — a document with live results

A StandaloneHtml document whose blocks are marimo notebook results. The prose is authored in
the view project; the controls, stats, chart, table, callout and accordion are computed by
`analysis.py` and *named*, never pasted. Paginated, styled, printable — and editable in three
different ways, depending on what the page is for.

```sh
npm run demo:marimo                  # the reader: prose + live results, no editor
npm run demo:marimo -- --trusted     # the same, top-level, so "Save doc.json" works
npm run demo:marimo -- --mode=edit   # a draft: the real editor over live results
npm run demo:marimo -- --mode=comment  # a review: comment mode over live results

node demo/marimo/check.mjs --shots   # asserts whichever flavour is being served
node demo/marimo/snapshot.mjs        # capture each block to …/report/assets/
```

The demo is a **real project**, not a generated one — saving from the page writes
`doc.json` in this tree, so the edit survives a restart and shows up in `git diff`.

| | |
|---|---|
| ![reader, page 1](shots/01-document.png) | ![reader, page 2](shots/02-chart-and-table.png) |
| ![draft](shots/edit-mode.png) | ![review](shots/comment-mode.png) |
| ![offline](shots/05-offline.png) | ![offline page 2](shots/06-offline-chart.png) |

The last row is `marimo-doc build` — the same document assembled without Studio and opened
from disk: every block shows its capture, and the prose still reads.

## The three flavours

`npm run demo:marimo -- --mode=…` rebuilds the page from the same body with a different
StandaloneHtml flavour, and the provider changes what it ships to match:

| mode | the page | what you can do | the save |
|---|---|---|---|
| `view` (default) | reader: no editor, no toolbar | read; controls drive the session; *Edit prose* edits text | **Save doc.json** — the body, via the file picker |
| `edit` | the real editor (toolbar, undo, styles) | write: type, format, undo — results stay live and paginate around you | the editor's own Save writes a copy of the *document*; prose lives in `doc.json` |
| `comment` | review mode (comment layer, read-only prose) | annotate; results stay live | comments go with the review, not the page |

Only one editing surface is ever shipped. A view has the prose layer; a draft has the
editor; a review has comments. A notebook result is `contenteditable="false"` in all three,
because a keystroke inside a widget would be overwritten by the next update.

## Saving: what each button writes

The page is a **build artifact**. `doc.json` is the source, and the page provides a `body`
writer that Save reaches in every flavour — so no button writes the artifact.

| where | button | writes |
|---|---|---|
| reader (`view`) | *Edit prose* → **Save doc.json** | `doc.json` via the file picker |
| draft (`edit`) | the toolbar's **Save** (⌘S) | `doc.json`, via the same writer |
| review (`comment`) | the bar's **Save body** | `doc.json` |
| any flavour | *File → Save as… → HTML* | a **copy** of the page — with the body inside it |
| — | `marimo-doc build --view … --out …` | a standalone one-file HTML, from `doc.json` |
| — | `marimo studio view export` | a static site, from the notebook's prepared states |

A copy carries `<script id="doc-data">` — the body it was built from — so an exported document
is not a dead end: it can be re-assembled, and a reader without a notebook still gets the
captures. It carries no host and no slot state.

**You do not rerun the notebook to see a body change.** `marimo run` rebuilds the *view* on
the next request, so Reload is enough; `analysis.py` is untouched by a prose edit. The
notebook only needs restarting when *it* changes. `marimo-doc sync` is for the notebook's
names, not for the body.

In Studio's default framed view the picker is blocked, so Save **downloads `doc.json`** and
the footer says so. To write in place:

```sh
npm run demo:marimo -- --trusted
```

Then *Edit prose* (or the toolbar's Save) → save over
`demo/marimo/studio/analysis/report/doc.json` → the footer reports what the server now serves:

| footer | meaning |
|---|---|
| *Saved — the served page already has this body. Reload to read it.* | you overwrote the view's `doc.json`; Studio rebuilt |
| *Saved, but the served page still has the OLD body — save over the view's doc.json, not a copy.* | the picker wrote somewhere else; nothing will change on reload |
| *This frame blocks the file picker — downloaded doc.json instead* | framed mode; restart with `--trusted` |

A saved file is canonical JSON (`JSON.stringify(body, null, 2)`), so a diff is the sentence you
typed and nothing else.

## What to look at

1. **It is one document.** Sheets, a folio, `8.5×11` page geometry, print rules — the runtime
   that produces every file of this kind. Nothing about a live result changes a page's shape.
2. **The prose is the author's.** `doc.json` is the body: headings, paragraphs, and a slot per
   result. The provider assembles it into `#content` at build time.
3. **Every result is a notebook cell.** A text input, a dropdown and a slider; a row of
   `mo.stat`; a rendered heading; an SVG chart; marimo's own interactive table; a callout
   whose kind is computed; an accordion. Change a control and every block that reads it moves.
4. **It repaginates.** The table and the captures change a block's height, and the planner
   re-cuts the pages with no reload.
5. **Undo keeps the result.** In a draft, typing beside a host then undoing leaves the *same*
   host node — the snapshot keeps the slot and drops the tenant (`test/browser/hosts.spec.js`).

## Layout

```
demo/marimo/
  analysis.py                            the notebook: 9 showable results, no dependencies
  pyproject.toml                         this project (marimo-doc from ../../integrations)
  studio/analysis/report/                the view
    doc.json                             the body — prose, headings, slots, "edit": true
    library.html                         one empty host per slot (generated by sync)
    hosts.json                           the notebook's names (generated by sync)
    assets/*.png                         one capture per block
    AGENTS.md                            the editing rules an agent follows
    runtime.html                         generated: the page template for the chosen mode
    viewer-template.json                 generated: its descriptor
  check.mjs, snapshot.mjs, shots/         the harness and its evidence
```

`npm run demo:marimo` then

1. asks this repository for the page: `node build.mjs view --mode=<mode>`;
2. drops it into the view as `runtime.html` (generated, gitignored);
3. runs `marimo-doc sync`, which reads the notebook and regenerates `library.html` and
   `hosts.json` from the body;
4. starts `marimo run` with the provider installed from `integrations/marimo` by entry point.

Studio builds the view on the first request and stamps each host's site id; the page's own
runtime (`src/hosts.js`) moves each host into its slot once, watches its size, and states any
failure in place.

## Things worth knowing

- **A result is a name.** `cell:<name>` (a whole cell), `output:<variable>` (one value), or
  `value:<selector>` (a scalar, inline with `{{value:…}}` in prose). The notebook defines what
  a name means; `hosts.json` records it.
- **Adding a result is a rebuild.** Edit `analysis.py`, add its slot to `doc.json`, run
  `marimo-doc sync`, run the demo again. A host the page invents has no site and is refused.
- **A renamed cell is caught, not hidden.** `sync` names the block that still points at it; if
  you build without syncing, the block renders `missing` in place.
- **No notebook, no lie.** `marimo-doc build --view … --out …` assembles the same page without
  Studio; from disk every block shows its capture, with one caption, and the prose still reads.
- **The page states its own typography**, because Studio's runtime ships a CSS reset that
  flattens headings and strips list markers (`test/browser/embedding.spec.js`).
