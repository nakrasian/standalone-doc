# Notebook hosts (plugin)

A **live Insert-menu submenu** plus a management panel for a document whose hidden library is
a **catalog** of the notebook's results.

- **Insert → Notebook results** lists the results no block uses. Picking a `cell:`/`output:`
  result inserts a block; a `value:` result can be a **block** or an **inline** slot at the
  caret.
- **settings menu (gear) → Notebook results** reports state and manages what is placed:
  remove a block or an inline value, move a block up/down, re-claim hosts.
- A placed result is also a **content unit** in the editor: click its **frame** (the outer
  few pixels; the interior and its controls still drive the notebook) to select it, and the
  figure tools show **Remove**. An inline value is selected with **Alt-click**. The selection
  is shared with figures; size controls are hidden because the notebook owns the result's
  size.

| | |
|---|---|
| contribution | `menu: results` (Notebook results in Insert), `panel: hosts`, `command: rescan` |
| capability | `hosts` — `scan`, `usage`, `diagnostics`, `available`, `libraryMarkup` |
| editor capability | `insertBlock`, `insertInline`, `moveBlock`, `removeBlock`, `removeInline` |
| host api | `4` |
| island | `sealed` (the panel is document-level chrome; it mounts no content) |

## Why a catalog makes placement possible

Studio records a projection site for every host in the built page. A host the page invents
has no site and is refused (`projection-site-not-found`, "This section is unavailable.").
So the library is not a palette of *new* results: it is one parked host per result the
notebook **already has**, written at build time. Placing one chooses among those, which is
why it needs no rebuild. Adding a result the notebook does not have is still an edit to the
notebook plus `marimo-doc sync` and a rebuild.

A `cell:` or `output:` key is a block; a `value:` key is an inline span inside a sentence.
The menu knows the difference: a block goes through `insertBlock`, a value through
`insertInline` at the caret. The panel's Remove on a value row calls `removeInline`, so the
sentence survives and the host returns to the library.

## What it is for

- *"What can I add here?"* — the "Available in the library" list.
- *"Why is this block empty?"* — `missing` with `projection-cell-not-found` means the
  notebook renamed or removed the cell the host names.
- *"Why does this block say no-host-in-library?"* — the block's key has no host in
  `#marimo-library`; the body and the catalog disagree.
- *"Why is nothing here at all?"* — every block `unavailable`: the page was opened without
  the notebook (a `file://` reader, or a copy served outside Studio).

See [`docs/HOSTS.md`](../../docs/HOSTS.md) for the document half of the contract.

## Publishing

The bundle rides the runtime tag while it is new (`publishBase: "runtime"`). To publish it
on its own tag instead, follow `docs/PLUGINS.md` §6: drop `publishBase`, bump `version`,
`node build.mjs build && node build.mjs check`, then tag `plugin-marimo-v<version>`.
