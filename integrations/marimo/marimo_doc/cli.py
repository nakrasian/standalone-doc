"""`marimo-doc` — the view provider's command line.

    marimo-doc sync     --target analysis.py [--view report] [--template PATH] [--inspect JSON]
    marimo-doc build    --view studio/analysis/report --out build/
    marimo-doc validate --view studio/analysis/report [--target analysis.py]
    marimo-doc migrate  --view studio/analysis/report

`sync` is the standard step: read the notebook's vocabulary, write `hosts.json`, regenerate
`library.html` from the body (keeping attributes such as `accept`), and report every slot
that names something the notebook does not have. Run it after editing the notebook or the
body; it is idempotent, and it never touches `body.html` or `doc.json`.

`build` assembles the page without Studio, which is what makes a standalone copy — and what
lets a test open the real document from `file://` with no Python in the loop.

`migrate` turns a schema 1 `doc.json` (a block list) into `body.html` + metadata. One
serializer is the point: the page writes `#content`, and the page is the only writer.

Only `sync` needs Studio, and only as a subprocess: everything here imports the standard
library. (`--inspect` takes the JSON instead, for an environment without it.)
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path, PurePosixPath

if __package__ in (None, ""):  # `python3 marimo_doc/cli.py` works as well as `-m`
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from marimo_doc import assemble, vocab  # noqa: E402


# ------------------------------------------------------------------ paths


def views_folder(target: Path) -> Path:
    return target.parent / "studio" / target.stem


def find_views(target: Path, names: list[str] | None = None) -> list[Path]:
    root = views_folder(target)
    if not root.is_dir():
        raise SystemExit(f"marimo-doc: no views folder at {root} — create the view with `marimo-studio view create`")
    if names:
        found = [root / name for name in names]
        for path in found:
            if not (path / "view.toml").is_file():
                raise SystemExit(f"marimo-doc: {path} is not a view (no view.toml)")
        return found
    return sorted(path for path in root.iterdir() if (path / "view.toml").is_file())


def read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text("utf-8"))
    except FileNotFoundError:
        raise SystemExit(f"marimo-doc: {path} is missing") from None
    except json.JSONDecodeError as error:
        raise SystemExit(f"marimo-doc: {path} is not JSON: {error}") from error


def read_body(view: Path) -> dict:
    """The body a view is authored in: `body.html` content plus `doc.json` metadata.

    Schema 1 (`doc.json` with a block list) is still read — a view written before the
    content model changed opens, and `marimo-doc migrate` rewrites it — but schema 2 is
    the page's own `#content`, and the page's own serializer is the only writer.
    """
    meta = read_json(view / assemble.META) if (view / assemble.META).is_file() else {}
    content_path = view / assemble.BODY
    if content_path.is_file():
        content = content_path.read_text("utf-8")
    elif "blocks" in meta:
        captures = {path.name for path in (view / "assets").glob("*")} if (view / "assets").is_dir() else set()
        content = assemble.render_content(meta, captures)
    else:
        raise SystemExit(
            f"marimo-doc: {view}/{assemble.BODY} is missing — write the content fragment, or "
            "run `marimo-doc migrate` if this view still has a doc.json block list"
        )
    return {"meta": meta, "content": content}


def project_files(view: Path) -> dict:
    """The files a view is made of, read once."""
    runtime = view / "runtime.html"
    descriptor = view / "viewer-template.json"
    if not runtime.is_file():
        raise SystemExit(
            f"marimo-doc: {view}/runtime.html is missing — run `node build.mjs view --out=<dir>` "
            "and copy viewer-template.html (and its .json) into the view, or pass --template"
        )
    page = assemble.load_template(
        runtime.read_text("utf-8"),
        descriptor.read_text("utf-8") if descriptor.is_file() else None,
    )
    body = read_body(view)
    library = (view / "library.html").read_text("utf-8") if (view / "library.html").is_file() else ""
    return {"page": page, "meta": body["meta"], "content": body["content"], "library": library}


# ------------------------------------------------------------------ sync


def inspect_notebook(target: Path, inspect_json: str | None) -> dict:
    if inspect_json:
        return read_json(Path(inspect_json))
    exe = shutil.which("marimo-studio")
    if not exe:
        raise SystemExit(
            "marimo-doc: marimo-studio is not on PATH (run this through `uv run`, or pass "
            "--inspect <json> from `marimo-studio notebook inspect --json`)"
        )
    result = subprocess.run(
        [exe, "notebook", "inspect", "--target", str(target), "--json"],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        sys.stderr.write(result.stderr)
        raise SystemExit(f"marimo-doc: `notebook inspect` failed with {result.returncode}")
    return json.loads(result.stdout)


def cmd_sync(args) -> int:
    target = Path(args.target)
    views = find_views(target, args.view)
    payload = inspect_notebook(target, args.inspect)
    vocabulary = vocab.from_inspect(payload, str(target))

    problems: list[dict] = []
    cells_without_names = vocab.unnamed_cells(vocabulary)

    for view in views:
        files = project_files(view)
        content, library_source = files["content"], files["library"]
        keys = assemble.slot_keys(content)
        # The hidden library is a *catalog*: every showable cell the notebook has, not only
        # the ones this body names. A host in it is a build-time projection site, so a block
        # can name it later without a rebuild; the body's keys come first so the reading
        # order of a fresh page matches the document. `--minimal` restores the old exact
        # library for a view that wants to run nothing it does not show.
        catalog = [] if args.minimal else vocab.catalog_keys(vocabulary)
        library_keys = keys + [key for key in catalog if key not in keys]
        existing = assemble.parse_library(library_source)

        # The vocabulary is the notebook's, written once and shared by every view.
        (view / "hosts.json").write_text(json.dumps(vocabulary, indent=2) + "\n", "utf-8")

        # The library is the catalog plus the body's keys, in body order, with the
        # attributes an author already set (accept, and anything else) preserved.
        regenerated = assemble.render_library(library_keys, existing)
        if regenerated != library_source:
            (view / "library.html").write_text(regenerated, "utf-8")

        # Validate against the library as it is *now*: regenerating it is the sync's job, so
        # what can still be wrong is a target the notebook does not have, or a capture the
        # body promises and the project lacks.
        captures = {path.name for path in (view / "assets").glob("*")} if (view / "assets").is_dir() else set()
        for problem in assemble.validate(content, assemble.parse_library(regenerated), captures=captures):
            problem["view"] = view.name
            problems.append(problem)
        for problem in vocab.unknown_slots(keys, vocabulary):
            problem["view"] = view.name
            problems.append(problem)

        if args.template:
            source = Path(args.template)
            shutil.copyfile(source, view / "runtime.html")
            descriptor = source.with_suffix(".json")
            if descriptor.is_file():
                shutil.copyfile(descriptor, view / "viewer-template.json")

        removed = sorted(set(existing) - set(library_keys))
        added = sorted(set(library_keys) - set(existing))
        print(f"{view.name}: {len(keys)} slot{'s' if len(keys) != 1 else ''} "
              f"({len(catalog)} catalogued, {len(keys)} placed, "
              f"{len(added)} added, {len(removed)} dropped)")
        for key in added:
            print(f"  + {key}")
        for key in removed:
            print(f"  - {key}")

    for problem in problems:
        print(f"  ! [{problem['view']}] {problem['slot']}: {problem['message']}"
              + (f" — did you mean {', '.join(problem['suggest'])}?" if problem.get("suggest") else ""),
              file=sys.stderr)
    for cell in cells_without_names:
        print(f"  · cell #{cell['index']} has no name ({', '.join(cell['defines'][:3]) or 'no definitions'}); "
              f"no block can name it — `marimo-studio notebook bind <alias> --cell {cell['index']}`",
              file=sys.stderr)

    if problems and not args.allow_missing:
        print(f"marimo-doc: {len(problems)} problem{'s' if len(problems) != 1 else ''} — "
              "fix the body/library, or pass --allow-missing", file=sys.stderr)
        return 1
    if not problems:
        print("marimo-doc: every slot names something the notebook has")
    return 0


# ------------------------------------------------------------------ build


def cmd_build(args) -> int:
    view = Path(args.view)
    out = Path(args.out)
    files = project_files(view)
    meta, content = files["meta"], files["content"]
    # `--read-only` / `--editable` override what the body asks for.
    editable = bool(meta.get("edit", False)) if args.read_only is None else not args.read_only
    assets = view / "assets"
    captures = {path.name for path in assets.glob("*")} if assets.is_dir() else set()
    # A standalone copy is one file: a browser refuses a sibling module or image from a
    # `file://` page. `--split` keeps them as files, for a directory that is served.
    standalone = not args.split
    asset_bytes = {}
    if standalone and assets.is_dir():
        asset_bytes = {path.name: path.read_bytes() for path in assets.iterdir() if path.is_file()}
    page = assemble.assemble(
        files["page"], meta, content, files["library"],
        title=args.title or meta.get("title"),
        editable=editable, captures=captures,
        edit_source=(Path(__file__).parent / "doc-edit.js").read_text("utf-8") if (standalone and editable) else None,
        asset_bytes=asset_bytes or None,
    )
    out.mkdir(parents=True, exist_ok=True)
    (out / "index.html").write_text(page, "utf-8")
    if not standalone:
        shutil.copyfile(Path(__file__).parent / "doc-edit.js", out / "doc-edit.js")
        if assets.is_dir():
            shutil.copytree(assets, out / "assets", dirs_exist_ok=True)
    problems = assemble.validate(content, assemble.parse_library(files["library"]), captures=captures)
    if problems:
        for problem in problems:
            print(f"  ! {problem['slot']}: {problem['message']}", file=sys.stderr)
        return 1
    kind = "one file" if standalone else "a directory"
    print(f"marimo-doc: wrote {out}/index.html ({len(page):,} bytes, {len(assemble.slot_keys(content))} slots, {kind})")
    return 0


# ------------------------------------------------------------------ validate


def cmd_validate(args) -> int:
    view = Path(args.view)
    files = project_files(view)
    hosts = assemble.parse_library(files["library"])
    captures = {path.name for path in (view / "assets").glob("*")} if (view / "assets").is_dir() else set()
    problems = assemble.validate(files["content"], hosts, captures=captures)
    keys = assemble.slot_keys(files["content"])
    if (view / "hosts.json").is_file() and args.target:
        vocabulary = vocab.from_inspect(inspect_notebook(Path(args.target), args.inspect), args.target)
        problems += vocab.unknown_slots(keys, vocabulary)
    elif not (view / "hosts.json").is_file():
        print(f"  · {view}/hosts.json is missing — run `marimo-doc sync` to record the notebook's vocabulary",
              file=sys.stderr)
    for problem in problems:
        print(f"  ! {problem['slot']}: {problem['message']}", file=sys.stderr)
    if problems:
        return 1
    print("marimo-doc: the body, the library and the captures agree")
    return 0


# ------------------------------------------------------------------ migrate


def cmd_migrate(args) -> int:
    """A schema 1 block list becomes `body.html` + metadata, once."""
    view = Path(args.view)
    meta = read_json(view / assemble.META)
    if (view / assemble.BODY).is_file() and not args.force:
        print(f"marimo-doc: {view}/{assemble.BODY} already exists — pass --force to rewrite it")
        return 0
    if "blocks" not in meta:
        print(f"marimo-doc: {view}/{assemble.META} has no blocks to migrate")
        return 0
    assets = view / "assets"
    captures = {path.name for path in assets.glob("*")} if assets.is_dir() else set()
    content = assemble.migrate(meta, captures)
    (view / assemble.BODY).write_text(content, "utf-8")
    kept = {key: value for key, value in meta.items() if key != "blocks"}
    kept["schema"] = 2
    (view / assemble.META).write_text(json.dumps(kept, indent=2, ensure_ascii=False) + "\n", "utf-8")
    print(f"marimo-doc: wrote {view}/{assemble.BODY} ({len(assemble.slot_keys(content))} slots) "
          f"and {view}/{assemble.META} (schema 2)")
    return 0


# ------------------------------------------------------------------ entry


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="marimo-doc", description="A marimo view whose page is a StandaloneHtml document.")
    sub = parser.add_subparsers(dest="command", required=True)

    sync = sub.add_parser("sync", help="record the notebook's vocabulary and regenerate the host library")
    sync.add_argument("--target", required=True, help="the notebook")
    sync.add_argument("--view", action="append", help="view name (repeatable); default: every view")
    sync.add_argument("--template", help="copy this viewer-template.html (and .json) into the view")
    sync.add_argument("--inspect", help="read `notebook inspect --json` from this file instead of running it")
    sync.add_argument("--allow-missing", action="store_true", help="report unknown targets but exit 0")
    sync.add_argument("--minimal", action="store_true",
                      help="park only the hosts body.html names, not the notebook's whole catalog")
    sync.set_defaults(run=cmd_sync)

    build = sub.add_parser("build", help="assemble the page without Studio (a standalone copy)")
    build.add_argument("--view", required=True)
    build.add_argument("--out", required=True)
    build.add_argument("--title", help="override the body's title")
    build.add_argument("--split", action="store_true", help="keep doc-edit.js and assets/ as files (a served copy), instead of one standalone file")
    build.add_argument("--read-only", dest="read_only", action="store_true", default=None,
                       help="do not ship the editing layer, whatever doc.json says")
    build.add_argument("--editable", dest="read_only", action="store_false",
                       help="ship the editing layer even if doc.json does not ask for it")
    build.set_defaults(run=cmd_build)
    validate = sub.add_parser("validate", help="check a view project against itself, and optionally the notebook")
    validate.add_argument("--view", required=True)
    validate.add_argument("--target", help="also check every block against the notebook's vocabulary")
    validate.add_argument("--inspect", help="read `notebook inspect --json` from this file")
    validate.set_defaults(run=cmd_validate)

    migrate = sub.add_parser("migrate", help="turn a schema 1 doc.json block list into body.html + metadata")
    migrate.add_argument("--view", required=True)
    migrate.add_argument("--force", action="store_true", help="rewrite body.html if it already exists")
    migrate.set_defaults(run=cmd_migrate)

    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    raise SystemExit(main())
