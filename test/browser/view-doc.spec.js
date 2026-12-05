import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { injectPlugin } from "../../tools/inject-plugin.mjs";

/* The same view, assembled without Studio, opened from disk.
 *
 * A Studio view is one URL served by a process. The `marimo-doc` CLI does the provider's
 * assembly step with no Studio and no notebook, which is what makes a *standalone* copy:
 *
 *   node build.mjs view              → the reader page, with two markers
 *   marimo-doc build --view … --out …  → the assembled document, one file
 *
 * What this asserts is the half a served page cannot prove:
 *
 *   - it opens from `file://` at all: no sibling module, no sibling image, one file;
 *   - the prose paginates with the runtime this repository ships;
 *   - a block with a capture shows the capture and says so, quietly, in place of a session
 *     it does not have; a block without one states that plainly;
 *   - the document states its own typography (a host page's reset cannot reach here, but the
 *     scale is what makes it a document);
 *   - the editing layer ships *inline* and serializes the body it was built from — the round
 *     trip that a save writes back.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE = path.join(ROOT, "demo/marimo");
const VIEW_SRC = path.join(SOURCE, "studio/analysis/report");

const hasPython = (() => {
  const probe = spawnSync("python3", ["--version"], { encoding: "utf8" });
  return probe.status === 0;
})();

const built = new Map();

function build(mode = "view", project = "shared") {
  /* One assembly per (mode, project) for the whole file: `build.mjs view` verifies the tree,
     and three tests asking for the same draft should not pay for it three times. */
  const key = `${mode}:${project}`;
  if (built.has(key)) return built.get(key);
  const out = assemble(mode, project);
  built.set(key, out);
  return out;
}

function assemble(mode = "view", project = "shared") {
  /* Three browser projects run in parallel and share a working tree: a fixture directory per
     (mode, project) is what keeps one engine's assembly out of another's. */
  const TMP = path.join(ROOT, `.test-tmp/view-doc-${mode}-${project}`);
  const TEMPLATE = path.join(ROOT, `.test-tmp/view-doc-template-${mode}-${project}`);
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(path.join(TMP, "view"), { recursive: true });

  const template = spawnSync("node", ["build.mjs", "view", `--mode=${mode}`, `--out=${path.relative(ROOT, TEMPLATE)}`], { cwd: ROOT, encoding: "utf8" });
  expect(template.status, template.stderr).toBe(0);

  for (const file of ["doc.json", "body.html", "library.html"]) {
    fs.copyFileSync(path.join(VIEW_SRC, file), path.join(TMP, "view", file));
  }
  fs.copyFileSync(path.join(TEMPLATE, "viewer-template.html"), path.join(TMP, "view", "runtime.html"));
  fs.copyFileSync(path.join(TEMPLATE, "viewer-template.json"), path.join(TMP, "view", "viewer-template.json"));
  fs.cpSync(path.join(VIEW_SRC, "assets"), path.join(TMP, "view", "assets"), { recursive: true });

  const built = spawnSync("python3", [
    "integrations/marimo/marimo_doc/cli.py", "build",
    "--view", path.relative(ROOT, path.join(TMP, "view")),
    "--out", path.relative(ROOT, path.join(TMP, "out")),
  ], { cwd: ROOT, encoding: "utf8" });
  expect(built.status, built.stderr).toBe(0);

  const page = path.join(TMP, "out/index.html");
  expect(fs.existsSync(page)).toBe(true);
  return path.join(TMP, "out");
}

test.describe("a view assembled without Studio", () => {
  test.skip(!hasPython, "the provider's assembly step runs on python3");
  test.describe.configure({ mode: "serial" });

  let out;
  test.beforeAll(() => { out = build("view", test.info().project.name); });

  test("it is one file, opened from disk", async ({ page }) => {
    const files = fs.readdirSync(out);
    expect(files).toEqual(["index.html"]);
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    /* No sibling can be loaded by a `file://` page, so nothing may point at one. */
    expect(html).not.toMatch(/<script[^>]*src="\.\//);
    expect(html).not.toMatch(/<img[^>]*\ssrc="assets\//);
    expect(html).toContain("data:image/png;base64,");

    const problems = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => ["ready", "failed"].includes(globalThis.StandaloneDoc?.state), null, { timeout: 20_000 });
    expect(problems).toEqual([]);
    expect(await page.evaluate(() => globalThis.StandaloneDoc.state)).toBe("ready");
  });

  test("the prose paginates and the typography is the document's", async ({ page }) => {
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 20_000 });
    await page.waitForTimeout(1200);
    const state = await page.evaluate(() => {
      const pagination = globalThis.StandaloneDoc.modules.pagination;
      const content = document.getElementById("content");
      const h1 = content.querySelector("h1");
      const body = parseFloat(getComputedStyle(document.body).fontSize);
      return {
        pages: pagination.diagnostics().pages,
        sheets: document.querySelectorAll("#sheets > .sheet, #sheets > *").length,
        heading: h1?.textContent?.trim() ?? "",
        h1: Math.round((parseFloat(getComputedStyle(h1).fontSize) / body) * 100) / 100,
        weight: Number(getComputedStyle(h1).fontWeight),
        slots: content.querySelectorAll("[data-marimo-slot]").length,
        shells: document.querySelectorAll("#app-shell").length,
      };
    });
    expect(state.shells).toBe(1);
    expect(state.heading).toBe("Regional orders");
    expect(state.h1).toBe(2);
    expect(state.weight).toBe(700);
    expect(state.slots).toBeGreaterThan(8);
    expect(state.pages).toBeGreaterThan(1);
  });

  test("a block says what it is: a capture with no notebook, or a session it does not have", async ({ page }) => {
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 20_000 });
    /* The hosts module waits for a session to say something before calling it absent. */
    await page.waitForFunction(
      () => [...document.querySelectorAll("[data-marimo-slot]")].every((slot) => slot.getAttribute("data-marimo-state") === "unavailable"),
      null,
      { timeout: 15_000 },
    );
    const state = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll("#content > [data-marimo-slot]")];
      const captures = [...document.querySelectorAll("[data-marimo-snapshot]")];
      return {
        captures: captures.length,
        visible: captures.filter((img) => img.getBoundingClientRect().height > 0).length,
        fallback: blocks.filter((slot) => slot.getAttribute("data-marimo-fallback") === "snapshot").length,
        tones: [...new Set([...document.querySelectorAll("[data-marimo-notice]")].map((notice) => notice.getAttribute("data-marimo-tone")))],
        /* The block's caption, not the inline placeholder: both are muted fallbacks. */
        caption: document.querySelector("#content > [data-marimo-slot] [data-marimo-notice]")?.textContent?.trim() ?? "",
        inline: document.querySelector("p [data-marimo-fallback='inline']")?.textContent?.trim() ?? "",
      };
    });
    expect(state.captures).toBeGreaterThan(6);
    expect(state.visible).toBe(state.captures);
    expect(state.fallback).toBe(state.captures);
    expect(state.caption).toContain("Captured result");
    /* A number missing from a sentence is a placeholder, not a paragraph. */
    expect(state.inline).toBe("—");
    expect(state.tones.every((tone) => tone === "fallback")).toBe(true);
  });

  test("the editing layer serializes the body it was built from — one serializer", async ({ page }) => {
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 20_000 });
    const round = await page.evaluate(() => {
      const original = globalThis.DocEdit.body().content;
      const serialized = globalThis.DocEdit.serialize();
      return {
        same: serialized.trim() === String(original).trim(),
        slots: (serialized.match(/data-marimo-slot=/g) || []).length,
        snapshots: (serialized.match(/data-marimo-snapshot/g) || []).length,
        hosts: (serialized.match(/data-marimo-host/g) || []).length,
        states: (serialized.match(/data-marimo-state|data-marimo-live|data-marimo-fallback/g) || []).length,
        pageBreaks: (serialized.match(/data-page-start|data-frag/g) || []).length,
        lines: serialized.trim().split("\n").length,
      };
    });
    /* The body is the page's #content: the round trip is the file, not a projection of it. */
    expect(round.same).toBe(true);
    expect(round.slots).toBeGreaterThan(8);
    expect(round.snapshots).toBeGreaterThan(6);
    expect(round.hosts).toBe(0);
    expect(round.states).toBe(0);
    expect(round.pageBreaks).toBe(0);
    expect(round.lines).toBeGreaterThan(20);
  });

  test("a save keeps what the editor can author, not just paragraphs", async ({ page }) => {
    /* The old body was a four-kind block list, so a list, a table, a link and a bold run
       were silently dropped on save. `session.strip()` is the page's own serializer, so
       what it removes is session state — never the author's markup. */
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 20_000 });
    const saved = await page.evaluate(() => {
      const content = document.getElementById("content");
      const list = document.createElement("ul");
      list.innerHTML = "<li>one</li><li>two</li>";
      const table = document.createElement("table");
      table.innerHTML = "<tbody><tr><td>cell</td></tr></tbody>";
      const rich = document.createElement("p");
      rich.innerHTML = 'A <b>bold</b> claim and a <a href="https://example.com">link</a>.';
      content.append(list, table, rich);
      return globalThis.DocEdit.serialize();
    });
    expect(saved).toContain("<ul><li>one</li><li>two</li></ul>");
    expect(saved).toContain("<table><tbody><tr><td>cell</td></tr></tbody></table>");
    expect(saved).toContain('<b>bold</b>');
    expect(saved).toContain('<a href="https://example.com">link</a>');
  });
});

test.describe("the same view as a draft and a review", () => {
  test.skip(!hasPython, "the provider's assembly step runs on python3");
  test.describe.configure({ mode: "serial" });

  test("a draft is the real editor over live results", async ({ page }) => {
    /* `--mode=edit` is the editor flavour with markers: the author gets the toolbar, undo and
       the block model, and the notebook results stay where the body put them. The prose layer
       is *not* shipped — one editing surface, never two. */
    const out = build("edit", test.info().project.name);
    const problems = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 25_000 });

    const state = await page.evaluate(() => {
      const content = document.getElementById("content");
      const slot = content.querySelector("[data-marimo-slot]");
      return {
        mode: document.documentElement.dataset.mode,
        title: document.title,
        editable: content.getAttribute("contenteditable"),
        modules: Object.keys(globalThis.StandaloneDoc.modules).sort(),
        editor: Boolean(globalThis.StandaloneDoc.modules.editor),
        toolbar: Boolean(globalThis.StandaloneDoc.modules.toolbar),
        proseLayer: document.documentElement.dataset.docEdit ?? null,
        hostInSlot: Boolean(slot?.querySelector("[data-marimo-host]")),
        slotEditable: slot?.getAttribute("contenteditable") ?? null,
        slots: content.querySelectorAll("[data-marimo-slot]").length,
        hosts: content.querySelectorAll("[data-marimo-host]").length,
      };
    });
    expect(problems).toEqual([]);
    expect(state.mode).toBe("edit");
    /* The file's own title survives boot: the toolbar's input is a placeholder, not a claim. */
    expect(state.title).toBe("Regional orders — quarterly review");
    expect(state.editable).toBe("true");
    expect(state.editor).toBe(true);
    expect(state.toolbar).toBe(true);
    expect(state.proseLayer).toBeNull();
    expect(state.hostInSlot).toBe(true);
    expect(state.slotEditable).toBe("false");

    /* Undo across a host, in the editor, on a page a provider assembled. */
    const identity = await page.evaluate(() => {
      globalThis.__host = document.querySelector("[data-marimo-slot] [data-marimo-host]");
      const target = document.querySelector("#content > p");
      target.focus();
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.execCommand("insertText", false, " edited");
      return Boolean(globalThis.__host);
    });
    expect(identity).toBe(true);
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => {
      const undo = globalThis.StandaloneDoc.modules.editor.history.undo();
      const host = document.querySelector("[data-marimo-slot] [data-marimo-host]");
      return { undo, same: host === globalThis.__host, connected: Boolean(host?.isConnected), copies: document.querySelectorAll("[data-marimo-host]").length };
    });
    expect(after.undo).toBe(true);
    expect(after.same).toBe(true);
    expect(after.connected).toBe(true);
    /* One host per slot, the same count as before the undo: nothing was re-created. */
    expect(state.hosts).toBe(state.slots);
    expect(after.copies).toBe(state.hosts);
  });

  test("a draft's Save writes the body, not the page", async ({ page }) => {
    /* The page is a build artifact. Save is a capability the page provides (`body`), and the
       editor's own button reaches it: what is written is `body.html`, never the HTML page. A
       document that provides no such writer saves exactly as it always has. */
    const out = build("edit", test.info().project.name);
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 25_000 });

    expect(await page.evaluate(() => globalThis.StandaloneDoc.can("body"))).toBe(true);
    await page.evaluate(() => {
      globalThis.__written = null;
      globalThis.showSaveFilePicker = async (options) => {
        globalThis.__picker = options;
        return {
          createWritable: async () => ({ write: async (text) => { globalThis.__written = text; }, close: async () => {} }),
          queryPermission: async () => "granted",
        };
      };
    });
    await page.locator("[data-save]:visible").first().click();
    await page.waitForFunction(() => globalThis.__written !== null, null, { timeout: 10_000 });
    const saved = await page.evaluate(() => ({
      text: globalThis.__written,
      name: globalThis.__picker?.suggestedName ?? "",
      accept: Object.keys(globalThis.__picker?.types?.[0]?.accept ?? {}).join(","),
    }));
    /* A body is a fragment of HTML, not a document and not JSON. */
    expect(saved.name).toBe("body.html");
    expect(saved.accept).toBe("text/html");
    expect(/^\s*<!doctype|<html/i.test(saved.text)).toBe(false);
    expect(saved.text).not.toMatch(/^\s*\{/);
    expect(saved.text).toContain("<h1>Regional orders</h1>");
    expect(saved.text).toMatch(/A quarterly review/);
    expect((saved.text.match(/data-marimo-slot=/g) || []).length).toBeGreaterThan(8);
    expect(saved.text).not.toMatch(/data-marimo-host|data-marimo-state|data-marimo-fallback/);
  });

  test("an exported copy carries the body, and none of the session", async ({ page }) => {
    /* "Save as… → HTML" runs `toolbar.save({to: "file"})` — the page, which is the right
       artifact for a copy. It must not be a dead end: the body it was built from travels in
       `#doc-data`, and no host or slot condition does. */
    const out = build("edit", test.info().project.name);
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 25_000 });
    const copy = await page.evaluate(() => {
      const bytes = "<!doctype html>\n" + globalThis.StandaloneDoc.modules.session
        .strip(document.documentElement.cloneNode(true)).outerHTML;
      const doc = new DOMParser().parseFromString(bytes, "text/html");
      return {
        body: Boolean(doc.getElementById("doc-data")),
        slots: doc.querySelectorAll("[data-marimo-slot]").length,
        hosts: doc.querySelectorAll("[data-marimo-host]").length,
        live: doc.querySelectorAll("[data-marimo-live]").length,
        guards: doc.querySelectorAll("[data-marimo-slot][contenteditable]").length,
      };
    });
    expect(copy.body).toBe(true);
    expect(copy.slots).toBeGreaterThan(8);
    expect(copy.hosts).toBe(0);
    expect(copy.live).toBe(0);
    expect(copy.guards).toBe(0);
  });

  test("the notebook plugin places a catalogued result, and returns it", async ({ page }) => {
    /* The library is a catalog, so the plugin can place a result the body does not name.
       The page is the draft flavour: `hosts` and `editor` are both here, and the plugin is
       the same bytes the demo serves. No Studio: a `file://` page has no session, but the
       move is the gesture under test — the host element, not its rendering. */
    const out = build("edit", test.info().project.name);
    const file = path.join(out, "index-plugin.html");
    fs.writeFileSync(file, injectPlugin(fs.readFileSync(path.join(out, "index.html"), "utf8")));

    const problems = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    await page.goto("file://" + file);
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 25_000 });

    const before = await page.evaluate(() => {
      globalThis.__chart = document.querySelector('#marimo-library marimo-cell[name="chart"]');
      globalThis.StandaloneDoc.modules.plugins.openPanel("marimo", "hosts");
      const body = document.querySelector("dialog[data-plugin-ui] .pp-body");
      return {
        chartParked: Boolean(globalThis.__chart),
        rows: body?.querySelectorAll("[data-mp-rows] tr").length ?? 0,
        blockSlots: document.querySelectorAll("#content > [data-marimo-slot]").length,
        available: [...(body?.querySelectorAll("[data-mp-place]") || [])].map((button) => button.getAttribute("data-mp-place")),
      };
    });
    expect(before.chartParked).toBe(true);
    expect(before.available).toContain("cell:chart");
    expect(before.rows).toBeGreaterThan(8);

    await page.locator('[data-mp-place="cell:chart"]').click();
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-marimo-slot="cell:chart"] [data-marimo-host]')),
      null,
      { timeout: 10_000 },
    );
    const placed = await page.evaluate(() => ({
      same: document.querySelector('[data-marimo-slot="cell:chart"] [data-marimo-host]') === globalThis.__chart,
      slots: document.querySelectorAll("#content > [data-marimo-slot]").length,
      available: globalThis.StandaloneDoc.modules.hosts.available().map((row) => row.key),
    }));
    expect(placed.same).toBe(true);
    expect(placed.slots).toBe(before.blockSlots + 1);
    expect(placed.available).not.toContain("cell:chart");

    const removed = await page.evaluate(() => {
      globalThis.StandaloneDoc.modules.editor.removeBlock(
        document.querySelector('[data-marimo-slot="cell:chart"]'),
      );
      return {
        gone: !document.querySelector('[data-marimo-slot="cell:chart"]'),
        parked: document.querySelector('#marimo-library marimo-cell[name="chart"]') === globalThis.__chart,
        available: globalThis.StandaloneDoc.modules.hosts.available().map((row) => row.key),
      };
    });
    expect(removed.gone).toBe(true);
    expect(removed.parked).toBe(true);
    expect(removed.available).toContain("cell:chart");
    expect(problems).toEqual([]);
  });

  test("a result is a content unit: Insert, select and Remove, block or inline", async ({ page }) => {
    /* The Insert menu is a live menu: its rows are asked for when it opens, because which
       results are available is a fact about the page. A `value:` slot can be a block or an
       inline unit; both are selected by the figure tools and removed through the editor,
       which parks the host rather than re-creating it. */
    const out = build("edit", test.info().project.name);
    const file = path.join(out, "index-menu.html");
    fs.writeFileSync(file, injectPlugin(fs.readFileSync(path.join(out, "index.html"), "utf8")));

    await page.goto("file://" + file);
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 25_000 });

    /* Unplace one inline value first: the menu lists only what the page does not already
       show, and the removal has to leave the sentence intact. */
    await page.evaluate(() => globalThis.StandaloneDoc.modules.plugins.openPanel("marimo", "hosts"));
    await page.locator('[data-mp-action="remove-inline"][data-mp-key="value:summary.orders"]:visible').first().click();
    await page.waitForFunction(
      () => !document.querySelector('[data-marimo-slot="value:summary.orders"]'),
      null,
      { timeout: 10_000 },
    );
    const afterRemove = await page.evaluate(() => ({
      available: globalThis.StandaloneDoc.modules.hosts.available().map((row) => row.key),
      paragraph: document.querySelector("#content > p")?.textContent ?? "",
    }));
    expect(afterRemove.available).toContain("value:summary.orders");
    expect(afterRemove.paragraph).toContain("A quarterly review");
    await page.locator("dialog[data-plugin-ui] button").filter({ hasText: "Close" }).first().click();

    const openNotebookResults = async () => {
      await page.locator("#app-toolbar [data-menu]:visible").filter({ hasText: "Insert" }).first().click();
      await page.locator("[data-submenu-trigger]:visible").filter({ hasText: "Notebook results" }).first().click();
    };

    await openNotebookResults();
    const choices = await page.evaluate(() => [...document.querySelectorAll("[data-plugin-menu-run]")]
      .filter((button) => button.offsetParent)
      .map((button) => button.dataset.pluginChoice));
    expect(choices).toContain("cell:chart");
    expect(choices).toContain("block:value:summary.orders");
    expect(choices).toContain("inline:value:summary.orders");

    await page.locator('[data-plugin-choice="cell:chart"]:visible').click();
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-marimo-slot="cell:chart"] [data-marimo-host]')),
      null,
      { timeout: 10_000 },
    );

    /* The interior belongs to the result; only the frame selects. Test that on the chart,
       whose centre is large enough to be an interior. */
    const chartSlot = page.locator('[data-marimo-slot="cell:chart"]').first();
    /* The file:// host has no session, so give it a frame tall enough to have an interior. */
    await chartSlot.evaluate((el) => { el.style.minHeight = "200px"; });
    await chartSlot.scrollIntoViewIfNeeded();
    const chartBox = await chartSlot.boundingBox();
    await page.mouse.click(chartBox.x + chartBox.width / 2, chartBox.y + chartBox.height / 2);
    expect(await chartSlot.getAttribute("data-selected")).toBeNull();
    await page.mouse.click(chartBox.x + 2, chartBox.y + 2);
    await page.waitForFunction(
      () => document.querySelector('[data-marimo-slot="cell:chart"]')?.hasAttribute("data-selected"),
      null,
      { timeout: 10_000 },
    );
    await expect(page.locator("#figure-tools")).toHaveAttribute("data-unit", "host");
    await page.mouse.click(10, 10);

    /* A value as a block: the same frame gesture, then the figure tools' Remove. */
    await openNotebookResults();
    await page.locator('[data-plugin-choice="block:value:summary.orders"]:visible').click();
    const blockValue = page.locator('div[data-marimo-slot="value:summary.orders"]').first();
    await blockValue.waitFor({ state: "visible", timeout: 10_000 });
    await blockValue.evaluate((el) => { el.style.minHeight = "120px"; });
    await blockValue.scrollIntoViewIfNeeded();
    const valueBox = await blockValue.boundingBox();
    await page.mouse.click(valueBox.x + 2, valueBox.y + 2);
    await page.waitForFunction(
      () => document.querySelector('div[data-marimo-slot="value:summary.orders"]')?.hasAttribute("data-selected"),
      null,
      { timeout: 10_000 },
    );
    await expect(page.locator("#figure-tools")).toBeVisible();
    await expect(page.locator("#figure-tools")).toHaveAttribute("data-unit", "host");
    await page.locator("#figure-tools [data-figure-remove]").click();
    await page.waitForFunction(
      () => !document.querySelector('div[data-marimo-slot="value:summary.orders"]'),
      null,
      { timeout: 10_000 },
    );

    /* The same value inline: place the caret in the first sentence, insert, select, remove. */
    await page.evaluate(() => {
      const paragraph = document.querySelector("#content > p");
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await openNotebookResults();
    await page.locator('[data-plugin-choice="inline:value:summary.orders"]:visible').click();
    const inlineValue = page.locator('span[data-marimo-slot="value:summary.orders"]').first();
    await inlineValue.waitFor({ state: "visible", timeout: 10_000 });
    /* Inline is too small for a frame: Alt-click is its selection gesture. */
    await inlineValue.click({ modifiers: ["Alt"] });
    await page.waitForFunction(
      () => document.querySelector('span[data-marimo-slot="value:summary.orders"]')?.hasAttribute("data-selected"),
      null,
      { timeout: 10_000 },
    );
    await expect(page.locator("#figure-tools")).toHaveAttribute("data-unit", "host");
    await page.locator("#figure-tools [data-figure-remove]").click();
    await page.waitForFunction(
      () => !document.querySelector('span[data-marimo-slot="value:summary.orders"]'),
      null,
      { timeout: 10_000 },
    );
    const availableAfter = await page.evaluate(() => globalThis.StandaloneDoc.modules.hosts.available().map((row) => row.key));
    expect(availableAfter).toContain("value:summary.orders");
  });

  test("a review is comments over live results", async ({ page }) => {
    const out = build("comment", test.info().project.name);
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 25_000 });
    const state = await page.evaluate(() => {
      const slot = document.querySelector("#content > [data-marimo-slot]");
      return {
        mode: document.documentElement.dataset.mode,
        editable: document.getElementById("content").getAttribute("contenteditable"),
        comments: Boolean(globalThis.StandaloneDoc.modules.comments),
        layer: Boolean(document.getElementById("comment-layer")),
        proseLayer: document.documentElement.dataset.docEdit ?? null,
        hostInSlot: Boolean(slot?.querySelector("[data-marimo-host]")),
        slotEditable: slot?.getAttribute("contenteditable") ?? null,
      };
    });
    expect(state.mode).toBe("comment");
    expect(state.editable).toBe("false");
    expect(state.comments).toBe(true);
    expect(state.layer).toBe(true);
    expect(state.proseLayer).toBeNull();
    expect(state.hostInSlot).toBe(true);
    expect(state.slotEditable).toBe("false");
  });
});
