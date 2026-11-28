# The marimo demo — a document with live results

A StandaloneHtml document whose blocks are marimo notebook results. The prose is authored in
the view project; the numbers, the chart and the table are computed by `analysis.py` and
named, never pasted. Paginated, styled and saved as any other document of this kind.

```sh
npm run build          # once, if dist/viewer.html is missing
npm run demo:marimo    # writes .test-tmp/marimo-demo/, serves the view, prints the URL
```

Then open the URL it prints (`http://127.0.0.1:8149/report/` by default). To check it
without reading:

```sh
node demo/marimo/check.mjs --shots     # 18 assertions + screenshots
```

| | |
|---|---|
| ![page 1](shots/01-document.png) | ![page 2](shots/02-chart-and-table.png) |

## What to look at

1. **It is one document.** Two sheets, a folio, the reader's bar, `8.5×11` page geometry — the
   same runtime that produces any other file of this kind. Nothing about a live result
   changes the shape of a page.
2. **The prose is the author's.** `doc.json` is the body: headings, paragraphs, and a slot
   per result. The provider assembles it into `#content` at build time.
3. **Every result is a notebook cell.** Pick a different region in the control: the headline,
   the chart, the table and the inline total all move together, because they are four views
   of one session.
4. **It repaginates.** Changing a result changes a block's height, and the planner re-cuts
   the pages with no reload.
5. **A control is a block.** The dropdown you just used is a cell host: it was moved out of
   the library into its block once, on load, and it still drives the kernel afterwards.
6. **Nothing is a screenshot.** The chart is the notebook's SVG, the table is the notebook's
   markdown, the total is a `mo-value` host inside a sentence.

## How it is put together

```
demo/marimo/
  analysis.py            the notebook: one control, a headline, a chart, a table, a total
  doc.json               the body — prose, headings, and {"type": "host", "slot": "…"}
  library.html           one empty host per result, parked inside #app-shell
  provider/              the view provider (`docview/doc`), installed by entry point
  check.mjs              drives the served view and asserts the promises above
  AGENTS.md              the editing rules an agent follows
```

`npm run demo:marimo` copies those into `.test-tmp/marimo-demo/`, adds
`dist/viewer.html` as the page template, and starts

```
uvx --with marimo-studio --with marimo==0.25.2 --with-editable ./provider \
  marimo run analysis.py --no-token --headless --port 8149
```

The provider's `build()` reads `doc.json`, `library.html` and the template, and writes one
page: the template's `#content` becomes the body, its `#marimo-library` becomes the hosts.
Studio stamps each host's site id on the way through the build snapshot, and the page's own
runtime (`src/hosts.js`) moves each host into its slot once, watches its size, and states any
failure in place.

## Things worth knowing

- **A result is a name.** `cell:<name>` (a whole cell), `output:<variable>` (one value), or
  `value:<selector>` (a scalar, inline with `{{value:…}}` in prose). The notebook is the only
  place a name is defined.
- **Adding a result is a rebuild.** Edit `analysis.py`, add its host to `library.html`, run
  the demo again. A host the page invents has no site and is refused — that is Studio's rule,
  not this document's.
- **A renamed cell is caught, not hidden.** Rename `chart` in the notebook and the block says
  `missing` in place, and `marimo-studio view inspect` reports `projection-cell-not-found`
  with the line in `library.html`.
- **No notebook, no lie.** Open the assembled page from disk: every block says it needs a
  running notebook, and the prose still reads and still prints.
- **Framed vs trusted.** Studio serves a view inside an opaque-origin frame by default. This
  demo only reads, so that is enough; a page that *writes* (a save picker, a draft) needs
  `MARIMO_STUDIO_TRUSTED_SERVER_RUNTIME=1`, which the demo does not set.
- **The page states its own typography.** Studio's runtime ships a CSS reset in a cascade
  layer that flattens headings and strips list markers; `src/page-styles.css` states the
  scale explicitly so the document looks the same hosted, saved and printed
  (`test/browser/embedding.spec.js`).
