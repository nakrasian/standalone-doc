# /// script
# requires-python = ">=3.10"
# dependencies = []
#
# [tool.marimo-studio]
# default = "report"
# ///
"""The demo notebook: a quarterly review a document places, cell by cell.

Every cell exists to be *shown* by `doc.json` beside it, and between them they cover the
kinds of thing a report actually needs:

    period_control    a text input          → <marimo-cell name="period_control">
    region_control    a dropdown            → <marimo-cell name="region_control">
    target_control    a slider              → <marimo-cell name="target_control">
    kpis              a row of mo.stat      → <marimo-cell name="kpis">
    headline          a rendered heading    → <marimo-cell name="headline">
    chart             one value (SVG)       → <marimo-output value="chart">
    table             mo.ui.table           → <marimo-cell name="table">
    verdict           a mo.callout          → <marimo-cell name="verdict">
    method            a mo.accordion        → <marimo-cell name="method">
    summary.orders    two scalars, inline   → {{value:summary.orders}} · {{value:summary.share}}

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
    """One source of numbers, so the chart, the table and the prose cannot disagree."""
    counts = {"North": 730, "South": 512, "East": 885, "West": 604}
    quarter = "Q3"
    quarter_total = sum(counts.values())
    return counts, quarter, quarter_total


@app.cell
def period_control(mo, quarter):
    period = mo.ui.text(value=quarter, label="Period", full_width=False)
    period
    return (period,)


@app.cell
def region_control(mo):
    region = mo.ui.dropdown(
        ["North", "South", "East", "West"],
        value="North",
        label="Region",
    )
    region
    return (region,)


@app.cell
def target_control(mo, counts):
    target = mo.ui.slider(
        start=300, stop=900, step=25, value=700, label="Target orders", show_value=True
    )
    target
    return (target,)


@app.cell
def kpis(mo, counts, region, target, quarter_total):
    """A row of stats: the widest thing a report puts at the top."""
    region_orders = counts[region.value]
    mo.hstack(
        [
            mo.stat(value=f"{region_orders:,}", label=f"{region.value} orders"),
            mo.stat(value=f"{region_orders - target.value:+,}", label="vs target"),
            mo.stat(value=f"{region_orders / quarter_total:.0%}", label="share of quarter"),
        ],
        widths="equal",
        gap=1,
    )
    return


@app.cell
def headline(mo, period, region, counts):
    headline = mo.md(
        f"### {period.value} · {region.value} — {counts[region.value]} orders"
    )
    headline
    return (headline,)


@app.cell
def chart(mo, counts, region):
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
def table(mo, counts, region, quarter_total):
    """marimo's own table: sortable, searchable, and the one cell here that is a widget."""
    table = mo.ui.table(
        [
            {
                "Region": name,
                "Orders": value,
                "Share": f"{value / quarter_total:.0%}",
                "Selected": "←" if name == region.value else "",
            }
            for name, value in counts.items()
        ],
        selection=None,
        pagination=False,
        label="Orders by region",
    )
    table
    return (table,)


@app.cell
def verdict(mo, region, counts, target):
    actual = counts[region.value]
    if actual >= target.value:
        verdict = mo.callout(
            mo.md(f"**{region.value}** is **{actual - target.value}** over the target."),
            kind="success",
        )
    else:
        verdict = mo.callout(
            mo.md(f"**{region.value}** is **{target.value - actual}** short of the target."),
            kind="warn",
        )
    verdict
    return (verdict,)


@app.cell
def method(mo):
    method = mo.accordion(
        {
            "Where do these numbers come from?": mo.md(
                "One dictionary in the `orders` cell. The chart, the table, the stats, the "
                "verdict and the sentence in the document all read it."
            ),
            "Why does the document look like that?": mo.md(
                "The page is a StandaloneHtml document. Its prose, its order and its page "
                "geometry are the document's; the results are the notebook's."
            ),
        }
    )
    method
    return (method,)


@app.cell
def summary(region, counts, target, quarter_total):
    share = counts[region.value] / quarter_total
    summary = {
        "region": region.value,
        "orders": counts[region.value],
        "share": round(share, 3),
        # A value host writes text, so a sentence that wants "27%" gets a formatted string:
        # the document does not do arithmetic on a result, it places one.
        "share_label": f"{share:.0%}",
        "gap": counts[region.value] - target.value,
    }
    return (summary,)


if __name__ == "__main__":
    app.run()
