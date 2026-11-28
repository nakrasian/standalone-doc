# Regional orders — a document with live results

This view is a StandaloneHtml document. Its prose is authored here, in `doc.json`; its
results are computed by `analysis.py` and named, never pasted.

## Editing rules

- **The body is `doc.json`.** Blocks are `{type: "heading" | "prose" | "host"}`, in reading
  order. `text` is plain text (no Markdown) and is escaped when the page is assembled.
- **A host block names a result, never contains one.** `{"type": "host", "slot": "cell:region_control"}`
  or `output:chart` or `value:summary.orders`. The matching empty element must exist in
  `library.html`; a slot with no host renders `no-host-in-library` in place.
- **`library.html` is authoritative for sites.** Studio parses it to find projection sites and
  stamps each host's identity at build time. Adding a result means adding a host here and
  rebuilding — a host the page invents is rejected by the notebook's runtime.
- **Never restyle `runtime.html`.** It is `dist/viewer.html`, copied by the demo generator.
  Rebuild with `npm run build` and copy it again.
- **Calculations stay in the notebook.** If a number needs a new shape, change the cell, then
  add its slot here.

## What this demonstrates

- one host per block, moved out of the library once on load (`src/hosts.js`);
- a result that changes height re-plans the pages, with no reload;
- a control in the document drives the session: the headline, chart, table and inline value
  all read one cell graph;
- a page that opens without a notebook says so block by block, and still reads and prints.
