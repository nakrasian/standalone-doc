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
const TMP = path.join(ROOT, ".test-tmp/view-doc");
const SOURCE = path.join(ROOT, "demo/marimo");
const TEMPLATE = path.join(ROOT, ".test-tmp/view-doc-template");

const hasPython = (() => {
  const probe = spawnSync("python3", ["--version"], { encoding: "utf8" });
  return probe.status === 0;
})();

function build() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(path.join(TMP, "view"), { recursive: true });

  const template = spawnSync("node", ["build.mjs", "view", `--out=${path.relative(ROOT, TEMPLATE)}`], { cwd: ROOT, encoding: "utf8" });
  expect(template.status, template.stderr).toBe(0);

  for (const file of ["doc.json", "library.html"]) {
    fs.copyFileSync(path.join(SOURCE, file), path.join(TMP, "view", file));
  }
  fs.copyFileSync(path.join(TEMPLATE, "viewer-template.html"), path.join(TMP, "view", "runtime.html"));
  fs.copyFileSync(path.join(TEMPLATE, "viewer-template.json"), path.join(TMP, "view", "viewer-template.json"));
  fs.cpSync(path.join(SOURCE, "assets"), path.join(TMP, "view", "assets"), { recursive: true });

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
  test.beforeAll(() => { out = build(); });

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
