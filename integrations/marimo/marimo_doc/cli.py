"""`marimo-doc` — the view provider's command line.

    marimo-doc sync     --target analysis.py [--view report] [--template PATH] [--inspect JSON]
    marimo-doc build    --view studio/analysis/report --out build/
    marimo-doc validate --view studio/analysis/report [--target analysis.py]

`sync` is the standard step: read the notebook's vocabulary, write `hosts.json`, regenerate
`library.html` from the body (keeping attributes such as `accept`), and report every block
that names something the notebook does not have. Run it after editing the notebook or the
body; it is idempotent, and it never touches `doc.json`.

`build` assembles the page without Studio, which is what makes a standalone copy — and what
lets a test open the real document from `file://` with no Python in the loop.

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


def project_files(view: Path) -> dict:
    """The three files a view is made of, read once."""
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
    body = read_json(view / "doc.json")
    library = (view / "library.html").read_text("utf-8") if (view / "library.html").is_file() else ""
    return {"page": page, "body": body, "library": library}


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
        body, library_source = files["body"], files["library"]
        keys = assemble.slot_keys(body)
        existing = assemble.parse_library(library_source)

        # The vocabulary is the notebook's, written once and shared by every view.
        (view / "hosts.json").write_text(json.dumps(vocabulary, indent=2) + "\n", "utf-8")

        # The library is the body's: exactly the keys it names, in reading order, with the
        # attributes an author already set (accept, and anything else) preserved.
        regenerated = assemble.render_library(keys, existing)
        if regenerated != library_source:
            (view / "library.html").write_text(regenerated, "utf-8")

        # Validate against the library as it is *now*: regenerating it is the sync's job, so
        # what can still be wrong is a target the notebook does not have, or a capture the
        # body promises and the project lacks.
        captures = {path.name for path in (view / "assets").glob("*")} if (view / "assets").is_dir() else set()
        for problem in assemble.validate(body, assemble.parse_library(regenerated), captures=captures):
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

        removed = sorted(set(existing) - set(keys))
        added = sorted(set(keys) - set(existing))
        print(f"{view.name}: {len(keys)} block{'s' if len(keys) != 1 else ''} "
              f"({len(keys) - len(added)} already hosted, {len(added)} added, {len(removed)} dropped)")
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
        print("marimo-doc: every block names something the notebook has")
    return 0


# ------------------------------------------------------------------ build


def cmd_build(args) -> int:
    view = Path(args.view)
    out = Path(args.out)
    files = project_files(view)
    body = files["body"]
    # `--read-only` / `--editable` override what the body asks for.
    editable = bool(body.get("edit", False)) if args.read_only is None else not args.read_only
    assets = view / "assets"
    captures = {path.name for path in assets.glob("*")} if assets.is_dir() else set()
    # A standalone copy is one file: a browser refuses a sibling module or image from a
    # `file://` page. `--split` keeps them as files, for a directory that is served.
    standalone = not args.split
    asset_bytes = {}
    if standalone and assets.is_dir():
        asset_bytes = {path.name: path.read_bytes() for path in assets.iterdir() if path.is_file()}
    page = assemble.assemble(
        files["page"], body, files["library"],
        title=args.title or body.get("title"),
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
    problems = assemble.validate(body, assemble.parse_library(files["library"]), captures=captures)
    if problems:
        for problem in problems:
            print(f"  ! {problem['slot']}: {problem['message']}", file=sys.stderr)
        return 1
    kind = "one file" if standalone else "a directory"
    print(f"marimo-doc: wrote {out}/index.html ({len(page):,} bytes, {len(body.get('blocks', []))} blocks, {kind})")
    return 0


# ------------------------------------------------------------------ validate


def cmd_validate(args) -> int:
    view = Path(args.view)
    files = project_files(view)
    hosts = assemble.parse_library(files["library"])
    captures = {path.name for path in (view / "assets").glob("*")} if (view / "assets").is_dir() else set()
    problems = assemble.validate(files["body"], hosts, captures=captures)
    if (view / "hosts.json").is_file() and args.target:
        vocabulary = vocab.from_inspect(inspect_notebook(Path(args.target), args.inspect), args.target)
        problems += vocab.unknown_slots(assemble.slot_keys(files["body"]), vocabulary)
    elif not (view / "hosts.json").is_file():
        print(f"  · {view}/hosts.json is missing — run `marimo-doc sync` to record the notebook's vocabulary",
              file=sys.stderr)
    for problem in problems:
        print(f"  ! {problem['slot']}: {problem['message']}", file=sys.stderr)
    if problems:
        return 1
    print("marimo-doc: the body, the library and the captures agree")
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

    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    raise SystemExit(main())
