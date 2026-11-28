"""marimo-doc — a Studio view provider whose page is a StandaloneHtml document.

Two halves, deliberately separate:

* `assemble` and `vocab` are pure standard library. They own the page's shape (markers,
  body, library) and the notebook's vocabulary, so they can run in a test, in CI, or in
  `marimo-doc build` with no Studio and no notebook.
* `provider` is the Studio-facing object, and imports `marimo_studio`.

The package therefore imports without `marimo_studio` installed; the provider is resolved
lazily, because an entry point asks for it by name and nothing else should pay for it.
"""

from __future__ import annotations

__all__ = ["provider"]

__version__ = "0.1.0"


def __getattr__(name: str):
    if name == "provider":
        from .provider import provider as instance

        return instance
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
