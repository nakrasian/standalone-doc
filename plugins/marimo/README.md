# Notebook hosts (plugin)

A panel for a document whose blocks are marimo notebook results. It shows, per block, the
host key the document placed, which host answers it, what the session reports, and the
diagnostic a build would report — the three failures an author actually hits.

| | |
|---|---|
| contribution | `panel: hosts` (Notebook results), `command: rescan` |
| capability | `hosts` — `scan`, `usage`, `diagnostics`, `libraryMarkup` |
| host api | `4` |
| island | `sealed` (the panel is document-level chrome; it mounts no content) |

## What it cannot do, and why

**It cannot add a result.** Studio parses the view's source, records a projection site per
host, and refuses a host that page code invents (`projection-site-not-found`, "This section
is unavailable."). Adding one is an edit to the view's source plus a rebuild. The panel
therefore declares no `insert` contribution — the same reason `#library` is authored markup
and not a palette.

It also cannot reorder, resize or delete a block: in a read-only view there is no editor,
and in an editor the blocks are ordinary document blocks.

## What it is for

- *"Why is this block empty?"* — `missing` with `projection-cell-not-found` means the
  notebook renamed or removed the cell the host names.
- *"Why does this block say no-host-in-library?"* — the block's key has no host in
  `#marimo-library`; the library and the body disagree.
- *"Why is nothing here at all?"* — every block `unavailable`: the page was opened without
  the notebook (a `file://` reader, or a copy served outside Studio).

See [`docs/HOSTS.md`](../../docs/HOSTS.md) for the document half of the contract.

## Publishing

The bundle rides the runtime tag while it is new (`publishBase: "runtime"`). To publish it
on its own tag instead, follow `docs/PLUGINS.md` §6: drop `publishBase`, bump `version`,
`node build.mjs build && node build.mjs check`, then tag `plugin-marimo-v<version>`.

It is omitted from `dist/plugins/index.json` until a tag ships those bytes — an index entry
may only claim bytes a tag shipped, which is why `check` tells you when a bundle exists but
nobody can discover it.
