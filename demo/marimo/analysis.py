# /// script
# requires-python = ">=3.10"
# dependencies = []
#
# [tool.marimo-studio]
# default = "report"
# ///
"""The demo notebook: five results a document places, and nothing else.

Every cell here exists to be *shown* by `doc.json` in the view beside it:

    region_control   a control              → <marimo-cell name="region_control">
    headline         a rendered heading     → <marimo-cell name="headline">
    chart            one value              → <marimo-output value="chart">
    rows             a table of numbers     → <marimo-output value="rows">
    summary.orders   a scalar in a sentence → <span mo-value="summary.orders">

The counts live in one cell, so the chart, the table and the inline total cannot disagree.
No dependencies beyond marimo, so `npm run demo:marimo` starts in seconds.
"""

import marimo

__generated_with = "0.25.2"
app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo

    return (mo,)


@app.cell
def orders():
    """One source of numbers for every result below."""
    counts = {"North": 730, "South": 512, "East": 885, "West": 604}
    return (counts,)


@app.cell
def region_control(mo):
    region = mo.ui.dropdown(
        ["North", "South", "East", "West"],
        value="North",
        label="Region",
    )
    # A cell projects its *last expression*: `return (region,)` alone gives a host that
    # reports ready and stays empty.
    region
    return (region,)


@app.cell
def headline(mo, region, counts):
    headline = mo.md(f"### {region.value} — {counts[region.value]} orders")
    headline
    return (headline,)


@app.cell
def chart(mo, region, counts):
    peak = max(counts.values())
    bars = "".join(
        f'<rect x="{index * 34}" y="{120 - round(value / peak * 100)}" width="24" '
        f'height="{round(value / peak * 100)}" rx="3" '
        f'fill="{"#2f6fed" if name == region.value else "#c9d8f2"}"></rect>'
        for index, (name, value) in enumerate(counts.items())
    )
    chart = mo.Html(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 140" width="300" '
        f'height="280" role="img" aria-label="Orders by region">{bars}</svg>'
    )
    chart
    return (chart,)


@app.cell
def rows(mo, region, counts):
    total = sum(counts.values())
    rows = mo.md(
        "| Region | Orders | Share |\n|---|---|---|\n"
        + "\n".join(
            f"| {name} | {value} | {value / total:.0%} |"
            + (" **←**" if name == region.value else "")
            for name, value in counts.items()
        )
    )
    rows
    return (rows,)


@app.cell
def summary(region, counts):
    summary = {
        "region": region.value,
        "orders": counts[region.value],
        "share": round(counts[region.value] / sum(counts.values()), 3),
    }
    return (summary,)


if __name__ == "__main__":
    app.run()
