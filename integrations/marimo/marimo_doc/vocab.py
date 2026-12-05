"""The notebook's projectable vocabulary — what `hosts.json` records, and what a body is
checked against.

A provider never sees the notebook: `create()` is called once, `inspect()` and `build()` get
the view project and nothing else. So the one thing that can answer "does this block still
name a real result?" is a file in the project that was written when someone last looked at
the notebook. That file is `hosts.json`, and `marimo-doc sync` writes it from
`marimo-studio notebook inspect --json`.

It is a *vocabulary*, not a copy of the notebook: names, not values. A renamed cell is caught
before the build; a new cell is listed as available and never inserted; a removed one is a
diagnostic on the block that still names it.
"""

from __future__ import annotations

import difflib
import re

SCHEMA = 1

# A value selector's root: `summary.orders` → `summary`, `rows[0]` → `rows`.
ROOT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*")


def from_inspect(payload: dict, notebook: str | None = None) -> dict:
    """`marimo-studio notebook inspect --json` → the vocabulary a view can name."""
    cells = []
    for cell in payload.get("cells", []):
        config = cell.get("config") or {}
        name = cell.get("name") or None
        cells.append({
            "name": name,
            "runtime_id": cell.get("runtime_id"),
            "index": cell.get("index"),
            "kind": "markdown" if cell.get("markdown") is not None else "code",
            "disabled": bool(config.get("disabled")),
            "defines": list(cell.get("definitions") or []),
            "shows": bool(cell.get("may_display_output")) or bool(cell.get("has_output_expression")),
        })
    variables: list[str] = []
    for cell in cells:
        for name in cell["defines"]:
            if name not in variables:
                variables.append(name)
    return {
        "schema": SCHEMA,
        "notebook": notebook,
        "cells": cells,
        "variables": sorted(variables),
    }


def cell_names(vocabulary: dict) -> list[str]:
    return [cell["name"] for cell in vocabulary.get("cells", []) if cell.get("name")]


def showable_cells(vocabulary: dict) -> list[str]:
    """Named code cells a reader can see — the rows of the hidden catalog.

    A markdown cell is prose, a disabled cell never runs, and a cell that shows nothing
    has no host to offer. Everything else can be placed in a document, whether or not the
    body names it today.
    """
    return [
        cell["name"]
        for cell in vocabulary.get("cells", [])
        if cell.get("name")
        and cell.get("kind") == "code"
        and cell.get("shows")
        and not cell.get("disabled")
    ]


def catalog_keys(vocabulary: dict) -> list[str]:
    """The hidden library's full contents: one `cell:` host per showable cell.

    Outputs and values are deliberately not catalogued: a cell host already carries the
    whole rendering, and a `value:` host is an inline span rather than a block. A body may
    still name them; `sync` unions the body's keys with this list.
    """
    return [f"cell:{name}" for name in showable_cells(vocabulary)]


def unknown_slots(keys: list[str], vocabulary: dict) -> list[dict]:
    """Slots whose target the notebook does not define, with the nearest name for each."""
    names = cell_names(vocabulary)
    variables = vocabulary.get("variables") or []
    found = []
    for key in keys:
        kind, _, value = key.partition(":")
        if kind == "cell":
            if value in names:
                continue
            found.append(_problem(key, f"no cell named {value!r}", difflib.get_close_matches(value, names, n=1)))
        elif kind == "output":
            root = ROOT_RE.match(value)
            if root and root.group(0) in variables:
                continue
            found.append(_problem(key, f"no variable {value!r} in the notebook", difflib.get_close_matches(value, variables, n=1)))
        elif kind == "value":
            root = ROOT_RE.match(value)
            if root and root.group(0) in variables:
                continue
            found.append(_problem(key, f"no variable {root.group(0) if root else value!r}", difflib.get_close_matches(value, variables, n=1)))
    return found


def _problem(key: str, message: str, suggestions: list[str]) -> dict:
    return {
        "code": "doc-target-unknown",
        "slot": key,
        "message": message,
        "suggest": suggestions,
    }


def unnamed_cells(vocabulary: dict) -> list[dict]:
    """Cells a block cannot name yet, because they have no name and no alias.

    Unnamed cells are still showable by index in Studio, but a document key is a *name*:
    `cell:` with a runtime id is a key that changes whenever the cell's code changes.
    """
    return [
        {"index": cell.get("index"), "runtime_id": cell.get("runtime_id"),
         "defines": cell.get("defines") or []}
        for cell in vocabulary.get("cells", [])
        if not cell.get("name") and cell.get("shows")
    ]
