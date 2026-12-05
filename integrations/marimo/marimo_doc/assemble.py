"""Assembling a view's page — the half that needs no Studio and no notebook.

A view project is three files:

    body.html       the document's content: prose, headings, and one slot per result
    doc.json        the body's metadata: title, and whether prose is editable
    library.html    one empty host per result, parked inside `#app-shell`
    runtime.html    the shipped reader page, from `node build.mjs view`

`body.html` is the page's `#content`, verbatim — so the page's own save (`session.strip()`)
is the only serializer, and everything the editor can author (lists, tables, links, figures)
survives a round trip. `doc.json` is metadata an author rarely touches.

`assemble()` puts them together into one document. It is deliberately a pure function of
those strings — no Studio import, no notebook, no filesystem — because it is also
what `marimo-doc build` runs to produce a standalone copy, and what a test can call to
prove the round trip.

The template's contract is two marker comments (`viewer-template.json` names them):

    <article id="content"><!-- @doc:content --></article>
    <div id="marimo-library" hidden><!-- @doc:library --></div>

Patching by marker rather than by element boundary is the point: the reader page's starter
body may change, and a provider that copied it would silently publish yesterday's demo.
"""

from __future__ import annotations

import base64
import html
import json
import re
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import PurePosixPath

CONTENT_MARKER = "<!-- @doc:content -->"
LIBRARY_MARKER = "<!-- @doc:library -->"

BODY = PurePosixPath("body.html")
META = PurePosixPath("doc.json")

TEMPLATE_DOC = PurePosixPath("viewer-template.json")
TEMPLATE_PAGE = PurePosixPath("viewer-template.html")
EDIT_SCRIPT = PurePosixPath("doc-edit.js")
EDIT_TAG = '<script type="module" src="./doc-edit.js"></script>'

TITLE_RE = re.compile(r"<title>[\s\S]*?</title>")
SETTINGS_RE = re.compile(r'<script id="doc-settings" type="application/json">([\s\S]*?)</script>')
TOKEN_RE = re.compile(r"\{\{([a-z]+:[^{}]+)\}\}")
TAG_RE = re.compile(r"^[a-z]+$")

# The three kinds of host Studio projects into, and the attribute each one names its result
# with. `value` is an attribute on any element, which is why it has no tag of its own.
KINDS = {
    "cell": ("marimo-cell", "name"),
    "output": ("marimo-output", "value"),
    "value": ("span", "mo-value"),
}


class TemplateError(ValueError):
    """The page handed to the provider is not a view template this code understands."""


class DocError(ValueError):
    """`doc.json` says something the page cannot be assembled from."""


def escape(value: object) -> str:
    """Escape for HTML text or a double-quoted attribute — and nothing more.

    A DOM serializer writes an apostrophe literally (`'`), so escaping it here would
    make the authored file differ from the page's own output on the first save. Only
    `&`, `<`, `>` and the attribute delimiter need escaping.
    """
    text = html.escape(str(value if value is not None else ""), quote=False)
    return text.replace('"', "&quot;")


# ------------------------------------------------------------------ keys and hosts


def key_parts(key: str) -> tuple[str, str]:
    """`cell:region_control` → ("cell", "region_control"). Raises on an unknown kind."""
    kind, _, value = key.partition(":")
    if not value or kind not in KINDS:
        raise DocError(f"{key!r} is not a host key (cell:, output:, value:)")
    return kind, value


def default_host(key: str) -> "Host":
    kind, value = key_parts(key)
    tag, attribute = KINDS[kind]
    return Host(key=key, tag=tag, attrs={attribute: value})


def slug(key: str) -> str:
    """A filename-safe name for a key: `value:summary.orders` → `value-summary.orders`."""
    kind, value = key_parts(key)
    safe = re.sub(r"[^A-Za-z0-9_.-]+", "-", value).strip("-")
    return f"{kind}-{safe}"


@dataclass
class Host:
    key: str
    tag: str
    attrs: dict = field(default_factory=dict)

    def markup(self) -> str:
        attributes = "".join(f' {name}="{escape(value)}"' for name, value in self.attrs.items())
        return f"<{self.tag}{attributes}></{self.tag}>"


class _HostParser(HTMLParser):
    """Collects the hosts of a library file. Comments, whitespace and wrappers are ignored."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.hosts: list[Host] = []

    def handle_starttag(self, tag, attrs):
        attributes = {name: value or "" for name, value in attrs}
        if tag == "marimo-cell" and "name" in attributes:
            key = f"cell:{attributes['name']}"
        elif tag == "marimo-output" and "value" in attributes:
            key = f"output:{attributes['value']}"
        elif "mo-value" in attributes:
            key = f"value:{attributes['mo-value']}"
        else:
            return
        kept = {name: value for name, value in attributes.items() if not name.startswith("data-marimo-")}
        self.hosts.append(Host(key=key, tag=tag, attrs=kept))

    handle_startendtag = handle_starttag


def parse_library(source: str) -> dict[str, Host]:
    parser = _HostParser()
    parser.feed(source)
    parser.close()
    hosts: dict[str, Host] = {}
    for host in parser.hosts:
        hosts.setdefault(host.key, host)
    return hosts


def render_library(keys: list[str], existing: dict[str, Host] | None = None) -> str:
    """The hidden library for `keys`, in the given order, keeping any attributes already there.

    `keys` is the *catalog* plus the body's slots: every result the notebook can show, so a
    block can name one later without a rebuild. Keeping existing attributes matters:
    `accept="image/png"` is a build-time decision about a *host*, and a regenerate that
    dropped it would turn a still image back into a live widget.
    """
    existing = existing or {}
    lines = [
        "<!-- Generated by `marimo-doc sync` from the notebook's catalog. One empty host per",
        "     result a block may show; Studio parses this file to find its projection sites. -->",
    ]
    for key in keys:
        host = existing.get(key) or default_host(key)
        lines.append(host.markup())
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------------ the body


def render_prose(text: object) -> str:
    """Plain text, with `{{key}}` becoming an inline slot: a value in a sentence."""
    escaped = escape(text)
    return TOKEN_RE.sub(lambda match: f'<span data-marimo-slot="{match.group(1)}"></span>', escaped)


def render_block(block: dict, captures: set[str] | None = None) -> str:
    kind = block.get("type")
    if kind == "heading":
        level = int(block.get("level") or 2)
        level = min(max(level, 1), 6)
        return f"<h{level}>{escape(block.get('text'))}</h{level}>"
    if kind == "prose":
        return f"<p>{render_prose(block.get('text'))}</p>"
    if kind == "quote":
        return f"<blockquote><p>{render_prose(block.get('text'))}</p></blockquote>"
    if kind == "host":
        key = escape(block.get("slot"))
        key_parts(block.get("slot") or "")
        # A capture, when one exists, is the reader-without-a-notebook fallback: visible
        # until the live host replaces it, and what print keeps. `snapshot` is an explicit
        # path; the convention is `assets/<kind>-<target>.png`, which is where the capture
        # tool writes, so adding one is adding a file rather than editing the body.
        snapshot = block.get("snapshot")
        if snapshot is None and captures:
            name = f"{slug(block.get('slot'))}.png"
            if name in captures:
                snapshot = f"assets/{name}"
        fallback = f'<img data-marimo-snapshot="" src="{escape(snapshot)}" alt="">' if snapshot else ""
        return f'<div data-marimo-slot="{key}">{fallback}</div>'
    raise DocError(f"a schema 1 block: unknown type {kind!r}")


def render_content(body: dict, captures: set[str] | None = None) -> str:
    """The schema 1 block list as `body.html`: one top-level block per line.

    A newline between top-level blocks is a text node the planner ignores (`content.children`),
    and it is what makes the file reviewable in a diff. The page's serializer writes the same
    shape, so a save does not churn whitespace.
    """
    blocks = [render_block(block, captures) for block in body.get("blocks", [])]
    return "\n".join(blocks) + ("\n" if blocks else "")


class _ContentParser(HTMLParser):
    """What the build can learn from authored content without a DOM: slots and captures."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.keys: list[str] = []
        self.snapshots: list[str] = []

    def handle_starttag(self, tag, attrs):
        attributes = {name: value or "" for name, value in attrs}
        key = attributes.get("data-marimo-slot")
        if key and key not in self.keys:
            self.keys.append(key)
        if "data-marimo-snapshot" in attributes:
            source = attributes.get("src")
            if source:
                self.snapshots.append(source)

    handle_startendtag = handle_starttag


def parse_content(content: str) -> _ContentParser:
    parser = _ContentParser()
    parser.feed(content)
    parser.close()
    return parser


def slot_keys(content: str) -> list[str]:
    """Every slot the body names, once, in reading order."""
    return parse_content(content).keys


def slot_keys_from_blocks(body: dict) -> list[str]:
    """The schema 1 form: a host block names a slot, and prose may carry `{{value:x}}`."""
    keys: list[str] = []
    for block in body.get("blocks", []):
        if block.get("type") == "host":
            key = block.get("slot") or ""
            if key not in keys:
                keys.append(key)
            continue
        for match in TOKEN_RE.finditer(str(block.get("text") or "")):
            if match.group(1) not in keys:
                keys.append(match.group(1))
    return keys


# Kept for a caller written against the schema 1 name.
slot_keys_from_body = slot_keys_from_blocks


def migrate(body: dict, captures: set[str] | None = None) -> str:
    """A schema 1 block list as `body.html`: the same content the page would render."""
    return render_content(body, captures)



# ------------------------------------------------------------------ the page


def load_template(page: str, descriptor: str | None = None) -> str:
    if CONTENT_MARKER not in page or LIBRARY_MARKER not in page:
        raise TemplateError(
            "runtime.html carries no @doc:content / @doc:library markers — rebuild it with "
            "`node build.mjs view --out=<dir>` and copy viewer-template.html"
        )
    if descriptor:
        try:
            meta = json.loads(descriptor)
        except json.JSONDecodeError as error:
            raise TemplateError(f"viewer-template.json is not JSON: {error}") from error
        if meta.get("contentMarker") and meta["contentMarker"] != CONTENT_MARKER:
            raise TemplateError(
                f"the template was written for marker {meta['contentMarker']!r}; this provider "
                f"speaks {CONTENT_MARKER!r}"
            )
        if meta.get("schema", 1) != 1:
            raise TemplateError(f"viewer-template.json schema {meta.get('schema')} is not 1")
    return page


def page_mode(page: str) -> str:
    """The template's flavour: `view`, `edit`, `comment`.

    It decides which editing surface a document gets. A *view* has no editor, so prose is
    edited by the page's own layer and saved to `body.html`; a *draft* has the real editor,
    where the document's own save is a copy of the document; a *review* is read-only for
    prose and writable only for comments.
    """
    match = SETTINGS_RE.search(page)
    if not match:
        return "edit"
    try:
        return json.loads(match.group(1)).get("mode") or "edit"
    except json.JSONDecodeError:
        return "edit"


def assemble(page: str, meta: dict, content: str, library: str, *, title: str | None = None,
             editable: bool | None = None, captures: set[str] | None = None,
             edit_source: str | None = None, asset_bytes: dict[str, bytes] | None = None) -> str:
    """The published document: the template with the body's content and the library written in.

    `content` is the page's `#content` as authored (`body.html`), inserted verbatim — the page
    writes the same string back, so there is one serializer and nothing is re-interpreted.

    `edit_source` and `asset_bytes` make a *standalone* copy: a browser refuses a module or
    an image referenced from a `file://` page in some engines, and a document that a reader
    opens from disk has to be one file. Served, both are left as siblings the page loads
    (measured in lab/020: a published subresource is served).
    """
    title = title or meta.get("title") or "Document"
    # `editable` is what the author asked for: this document comes from a body, so its Save
    # writes the body. The *prose bar* is a reader's affordance — a draft has the editor and a
    # review has comments — but the body writer ships either way, because Save must never
    # write the artifact.
    editable = bool(meta.get("edit", False)) if editable is None else bool(editable)
    prose_bar = editable and page_mode(page) == "view"

    page = page.replace(CONTENT_MARKER, content, 1)
    page = page.replace(LIBRARY_MARKER, library, 1)
    page = TITLE_RE.sub(lambda _m: f"<title>{escape(title)}</title>", page, count=1)
    if editable:
        payload = {key: value for key, value in meta.items() if key != "blocks"}
        payload.update({"schema": 2, "title": title, "content": content})
        if data_body := _data_script(payload):
            # In `<head>`: a module script defers, the body block is inert, and the marker
            # contract stays two comments. `#doc-data` is what the writer compares against —
            # it carries the body, so a save is a body edit and not a rebuild of the page.
            page = TITLE_RE.sub(lambda m: m.group(0) + data_body + edit_tag(edit_source), page, count=1)
        if prose_bar:
            page = page.replace("<html", '<html data-doc-edit="on"', 1)

    if asset_bytes:
        # A one-file copy inlines the capture, and keeps where it came from: the page's writer
        # restores the authored path on save, so a copy does not turn a capture into a
        # megabyte of base64 in the source.
        for name, data in asset_bytes.items():
            page = page.replace(
                f'src="assets/{name}"',
                f'src="{data_url(name, data)}" data-doc-src="assets/{name}"',
            )
    return page


def edit_tag(source: str | None) -> str:
    if source is None:
        return EDIT_TAG
    if "</script" in source.lower():
        raise DocError("doc-edit.js contains '</script' and cannot be inlined")
    return f'<script type="module">{source}</script>'


def data_url(name: str, data: bytes) -> str:
    suffix = PurePosixPath(name).suffix.lower()
    mime = {".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}.get(suffix)
    if not mime:
        raise DocError(f"assets/{name}: a capture has to be an image")
    return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"


def _data_script(body: dict) -> str:
    payload = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    # A `</script>` inside a string would end the block early; `\/` is legal JSON and inert.
    payload = payload.replace("</", "<\\/")
    return f'<script id="doc-data" type="application/json">{payload}</script>'


def slots_in_content(content: str) -> list[str]:
    return slot_keys(content)


def validate(content: str, library_hosts: dict[str, Host], *, captures: set[str] | None = None) -> list[dict]:
    """Self-consistency the build can prove without the notebook.

    A slot with no host renders `no-host-in-library` in place — Studio cannot warn about it,
    because a host that does not exist has no site to report. A capture the body promises
    and the project does not have is the same kind of silence.
    """
    found: list[dict] = []
    captures = captures or set()
    parsed = parse_content(content)
    for key in parsed.keys:
        try:
            key_parts(key)
        except DocError as error:
            found.append({"code": "doc-slot-invalid", "message": str(error), "slot": key})
            continue
        if key not in library_hosts:
            found.append({
                "code": "doc-slot-without-host",
                "message": f"{key} has no host in library.html — run `marimo-doc sync`",
                "slot": key,
            })
    for source in parsed.snapshots:
        if PurePosixPath(source).name not in captures:
            found.append({
                "code": "doc-capture-missing",
                "message": f"{source} is named by a block but is not in assets/",
                "slot": None,
            })
    return found
