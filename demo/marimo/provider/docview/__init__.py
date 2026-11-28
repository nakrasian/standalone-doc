"""The demo's view provider: a StandaloneHtml viewer page with the author's prose in it.

This is the shape `lab/020-viewer-artifact` measured, cut down to what a demo needs:

  doc.json       the body — headings, prose, and the notebook result each block shows
  library.html   one empty host per result, parked inside `#app-shell`
  runtime.html   the shipped StandaloneHtml *viewer* document, unchanged (a build input)

`build()` assembles one page: the template's `#content` becomes the prose and slots, its
`#marimo-library` becomes the hosts, and Studio stamps site identity on the way through the
build snapshot. Nothing is fetched, so the page is one document and reads like any other
StandaloneHtml file — with a live notebook behind it.

Run it with `npm run demo:marimo` (tools/demo-marimo.mjs writes the view project).
"""

from __future__ import annotations

import html
import json
import re
from pathlib import PurePosixPath

from marimo_studio.view_providers import (
    BuildInput,
    BuildRequest,
    BuildResult,
    InspectionRequest,
    ProjectInspection,
    ProviderAvailability,
    ProviderInfo,
    ProviderStarter,
    SourceDocument,
    StarterContext,
    StarterPlan,
    html_sites,
)

DOC = PurePosixPath("doc.json")
LIBRARY = PurePosixPath("library.html")
TEMPLATE = PurePosixPath("runtime.html")
ENTRY = PurePosixPath("index.html")
AGENTS = PurePosixPath("AGENTS.md")

# The template's starter body and its empty host library. Both are exact, unique strings in
# the shipped viewer document (build.mjs writes them), so patching cannot hit the runtime's
# own source: the runtime's HTML strings are escaped inside JSON and script text.
CONTENT_RE = re.compile(r'(<article id="content"[^>]*>)[\s\S]*?(</article>)')
LIBRARY_RE = re.compile(r'(<div id="marimo-library"[^>]*>)[\s\S]*?(</div>)')
TITLE_RE = re.compile(r"<title>[\s\S]*?</title>")

AGENTS_SOURCE = """# Notebook doc — a view whose page is a StandaloneHtml document

- `doc.json` is the body: headings, prose, and `{"type": "host", "slot": "cell:<name>"}` for a
  notebook result. Order is reading order.
- `library.html` holds one empty host per result. Every slot in the body must have a host
  here, or the block renders `no-host-in-library`.
- `runtime.html` is the shipped StandaloneHtml viewer, copied by `npm run demo:marimo`. Do not
  edit it: rebuild with `npm run build` and copy it again.
- Calculations belong in the notebook, prose belongs here. A new result means a new host in
  `library.html`, which is a rebuild — Studio rejects a host the page invents.
"""

STARTER_DOC = {
    "schema": 1,
    "title": "Notebook doc",
    "byline": "",
    "blocks": [
        {"type": "heading", "level": 1, "text": "Notebook doc"},
        {"type": "prose", "text": "Prose lives here; results come from the notebook."},
        {"type": "host", "slot": "cell:region_control"},
        {"type": "host", "slot": "output:chart"},
    ],
}

STARTER_LIBRARY = """<!-- One host per result a block may show. Studio finds them by parsing this file. -->
<marimo-cell name="region_control"></marimo-cell>
<marimo-output value="chart"></marimo-output>
"""


def _escape(value: object) -> str:
    return html.escape(str(value or ""), quote=True)


# `{{value:summary.orders}}` inside prose is an *inline* host: a sentence reads "the total
# is 730 orders" rather than breaking around the number. A span slot is the same contract as
# a block slot — a host moves into it — without a block's height or page-break behaviour.
TOKEN_RE = re.compile(r"\{\{([a-z]+:[^{}]+)\}\}")


def render_prose(text: object) -> str:
    escaped = _escape(text)
    return TOKEN_RE.sub(
        lambda m: f'<span data-marimo-slot="{m.group(1)}"></span>',
        escaped,
    )


def render_block(block: dict) -> str:
    kind = block.get("type")
    if kind == "heading":
        level = int(block.get("level") or 2)
        level = min(max(level, 1), 6)
        return f"<h{level}>{_escape(block.get('text'))}</h{level}>"
    if kind == "prose":
        return f"<p>{render_prose(block.get('text'))}</p>"
    if kind == "quote":
        return f"<blockquote><p>{_escape(block.get('text'))}</p></blockquote>"
    if kind == "host":
        slot = _escape(block.get("slot"))
        # The snapshot, when the author captured one, is the reader-without-a-notebook
        # fallback: it shows until the live host replaces it, and print keeps it.
        snapshot = block.get("snapshot")
        fallback = f'<img data-marimo-snapshot src="{_escape(snapshot)}" alt="">' if snapshot else ""
        return f'<div data-marimo-slot="{slot}">{fallback}</div>'
    raise ValueError(f"doc.json: unknown block type {kind!r}")


def render_content(body: dict) -> str:
    # One element per block, no whitespace text nodes between them: `#content`'s children are
    # the document's blocks, and a leading text node is the kind of thing that only shows up
    # as a stray space in a reader's copy.
    return "".join(render_block(block) for block in body.get("blocks", []))


class DocProvider:
    info = ProviderInfo(
        title="Notebook doc",
        summary="A StandaloneHtml page: authored prose, live notebook results.",
    )
    starter = ProviderStarter(
        key="default",
        title="Notebook doc",
        summary="Prose in doc.json, one host per output cell, the viewer as the page.",
        documents=(DOC, LIBRARY, AGENTS),
    )

    def availability(self) -> ProviderAvailability:
        return ProviderAvailability(True)

    def starters(self) -> tuple[ProviderStarter, ...]:
        return (self.starter,)

    def create(self, starter: ProviderStarter, context: StarterContext) -> StarterPlan:
        cells = context.output_cells
        hosts = "\n".join(
            f'<marimo-cell name="{_escape(item.target)}"></marimo-cell>' for item in cells
        )
        body = {
            **STARTER_DOC,
            "title": context.title or STARTER_DOC["title"],
            "blocks": [
                {"type": "heading", "level": 1, "text": context.title or "Notebook doc"},
                *({"type": "host", "slot": f"cell:{item.target}"} for item in cells),
            ],
        }
        files = {
            DOC: (json.dumps(body, indent=2) + "\n").encode(),
            LIBRARY: (hosts + "\n").encode(),
            AGENTS: AGENTS_SOURCE.encode(),
        }
        return StarterPlan(files=files, cell_targets=cells)

    def inspect(self, request: InspectionRequest) -> ProjectInspection:
        root = request.project.root
        sites, diagnostics = html_sites(LIBRARY, (root / LIBRARY).read_bytes())
        return ProjectInspection(
            documents=(
                SourceDocument(DOC, "json", "edit"),
                SourceDocument(LIBRARY, "html", "edit"),
            ),
            inputs=(
                BuildInput(DOC, "file"),
                BuildInput(LIBRARY, "file"),
                # The template is read by the build, so editing `npm run build`'s output is
                # a reason to rebuild — but it is not copied into the artifact: only the
                # assembled page ships.
                BuildInput(TEMPLATE, "file"),
            ),
            sites=sites,
            diagnostics=diagnostics,
        )

    def build(self, request: BuildRequest) -> BuildResult:
        root = request.project.root
        body = json.loads((root / DOC).read_text("utf-8"))
        hosts = (root / LIBRARY).read_text("utf-8").strip()
        page = (root / TEMPLATE).read_text("utf-8")

        page, content_hits = CONTENT_RE.subn(
            lambda m: m.group(1) + render_content(body) + m.group(2),
            page,
            count=1,
        )
        page, library_hits = LIBRARY_RE.subn(
            lambda m: m.group(1) + "\n" + hosts + "\n    " + m.group(2),
            page,
            count=1,
        )
        if content_hits != 1 or library_hits != 1:
            raise ValueError(
                "runtime.html is not a StandaloneHtml viewer with #content and "
                "#marimo-library: rebuild it with `npm run build` and copy it again"
            )

        title = body.get("title") or "Notebook doc"
        page = TITLE_RE.sub(lambda _m: f"<title>{_escape(title)}</title>", page, count=1)

        (request.staging_root / ENTRY).write_text(page, encoding="utf-8")
        return BuildResult(ENTRY)


provider = DocProvider()
