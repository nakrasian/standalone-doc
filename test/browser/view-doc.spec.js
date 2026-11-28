import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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

  for (const file of ["doc.json", "library.html"]) {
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
    expect(html).not.toMatch(/<img[^>]*src="assets\//);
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

  test("the editing layer serializes the body it was built from", async ({ page }) => {
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 20_000 });
    const round = await page.evaluate(() => {
      const original = globalThis.DocEdit.body();
      const blocks = globalThis.DocEdit.serialize();
      return {
        types: blocks.map((block) => block.type).join(","),
        sameTypes: blocks.map((block) => block.type).join(",") === original.blocks.map((block) => block.type).join(","),
        sameHosts: blocks.filter((block) => block.type === "host").map((block) => block.slot).join(",")
          === original.blocks.filter((block) => block.type === "host").map((block) => block.slot).join(","),
        firstProse: blocks.find((block) => block.type === "prose")?.text ?? "",
        originalProse: original.blocks.find((block) => block.type === "prose")?.text ?? "",
        inline: blocks.find((block) => /summary\.orders/.test(block.text || ""))?.text?.includes("{{value:summary.orders}}") ?? false,
      };
    });
    expect(round.sameTypes).toBe(true);
    expect(round.sameHosts).toBe(true);
    expect(round.firstProse).toBe(round.originalProse);
    expect(round.inline).toBe(true);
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
       editor's own button reaches it: what is written is `doc.json`, never the HTML. A
       document that provides no such writer saves exactly as it always has. */
    const out = build("edit", test.info().project.name);
    await page.goto("file://" + path.join(out, "index.html"));
    await page.waitForFunction(() => globalThis.StandaloneDoc?.state === "ready", null, { timeout: 25_000 });

    expect(await page.evaluate(() => globalThis.StandaloneDoc.can("body"))).toBe(true);
    await page.evaluate(() => {
      globalThis.__written = null;
      globalThis.showSaveFilePicker = async () => ({
        createWritable: async () => ({ write: async (text) => { globalThis.__written = text; }, close: async () => {} }),
        queryPermission: async () => "granted",
      });
    });
    await page.locator("[data-save]:visible").first().click();
    await page.waitForFunction(() => globalThis.__written !== null, null, { timeout: 10_000 });
    const saved = await page.evaluate(() => {
      const text = globalThis.__written;
      let parsed = null;
      try { parsed = JSON.parse(text); } catch {}
      return {
        isJson: Boolean(parsed && parsed.schema),
        blocks: parsed?.blocks?.length ?? 0,
        title: parsed?.title ?? "",
        prose: parsed?.blocks?.find((block) => block.type === "prose")?.text?.slice(0, 30) ?? "",
        html: /^\s*<!doctype|<html/i.test(text),
        hosts: (parsed?.blocks || []).filter((block) => block.type === "host").length,
      };
    });
    expect(saved.isJson).toBe(true);
    expect(saved.html).toBe(false);
    expect(saved.blocks).toBeGreaterThan(20);
    expect(saved.hosts).toBeGreaterThan(8);
    expect(saved.title).toBe("Regional orders — quarterly review");
    expect(saved.prose.startsWith("A quarterly review")).toBe(true);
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
