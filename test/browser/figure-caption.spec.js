import { test, expect } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* Captions are optional.
 *
 *   - an imported figure arrives without one: no invented caption strip to delete
 *   - the switch in #figure-tools adds one and hides it again *reversibly* — the text
 *     survives being switched off, so the toggle is not a delete
 *   - an empty caption is not content: neither a save nor a static export carries it
 *   - a caption the *caller* supplied (a plugin's insert contribution) is still shown
 *
 * The last point is the one that keeps plugins honest: `insertHTML({caption})` means
 * "this figure has a caption", and the switch then hides it like any other. */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fileUrl = (name = "index.html") => "file://" + path.join(ROOT, name);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function load(page) {
  await page.goto(fileUrl());
  await page.waitForFunction(
    () => ["ready", "failed"].includes(globalThis.StandaloneDoc?.state),
    null,
    { timeout: 15_000 },
  );
}

/** Insert one image figure and select it, so `#figure-tools` is positioned and live. */
async function insertImage(page, name = "gel.png") {
  return page.evaluate(async ({filename, dataUrl}) => {
    const figures = StandaloneDoc.modules.figures;
    const bytes = await (await fetch(dataUrl)).blob();
    const file = new File([bytes], filename, { type: "image/png" });
    const [figure] = await figures.insertFiles([file], { kindHint: "image" });
    figures.select(figure);
    return figure.dataset.figureId;
  }, {filename: name, dataUrl: PNG});
}

test("an imported figure arrives without a caption", async ({ page }) => {
  const problems = [];
  page.on("console", (msg) => { if (msg.type() === "error") problems.push(msg.text()); });
  page.on("pageerror", (err) => problems.push(err.message));
  await load(page);
  const id = await insertImage(page);

  const state = await page.evaluate((figureId) => {
    const figure = document.querySelector(`figure[data-figure-id="${figureId}"]`);
    const button = document.querySelector("#figure-tools [data-figure-caption]");
    return {
      captions: figure.querySelectorAll("figcaption").length,
      hasCaptionMarker: figure.hasAttribute("data-caption"),
      pressed: button && button.getAttribute("aria-pressed"),
    };
  }, id);

  expect(state).toEqual({ captions: 0, hasCaptionMarker: false, pressed: "false" });
  expect(problems).toEqual([]);
});

test("the switch adds a caption, and hides it without losing its text", async ({ page }) => {
  await load(page);
  const id = await insertImage(page);
  const figure = page.locator(`figure[data-figure-id="${id}"]`);
  const button = page.locator("#figure-tools [data-figure-caption]");

  /* On: the caption exists, empty, and the caret is already in it. */
  await button.click();
  expect(await button.getAttribute("aria-pressed")).toBe("true");
  expect(await figure.locator("figcaption").count()).toBe(1);
  expect(await page.evaluate(() => document.activeElement?.localName)).toBe("figcaption");

  await page.keyboard.type("Lane 2, 1.4 kb");
  expect(await figure.locator("figcaption").textContent()).toBe("Lane 2, 1.4 kb");

  /* Off: hidden, text kept. A toggle that discarded its text would be a delete. */
  await button.click();
  expect(await button.getAttribute("aria-pressed")).toBe("false");
  expect(await figure.getAttribute("data-caption")).toBe("off");
  expect(await figure.locator("figcaption").textContent()).toBe("Lane 2, 1.4 kb");
  expect(await figure.locator("figcaption").evaluate((el) => getComputedStyle(el).display)).toBe("none");

  /* On again: the same text, visible. */
  await button.click();
  expect(await button.getAttribute("aria-pressed")).toBe("true");
  expect(await figure.getAttribute("data-caption")).toBe(null);
  expect(await figure.locator("figcaption").textContent()).toBe("Lane 2, 1.4 kb");
  expect(await figure.locator("figcaption").evaluate((el) => getComputedStyle(el).display)).not.toBe("none");
});

test("an empty caption is not content: neither a save nor an export carries it", async ({ page }) => {
  await load(page);
  const id = await insertImage(page);
  await page.locator("#figure-tools [data-figure-caption]").click();

  const state = await page.evaluate((figureId) => {
    const figures = StandaloneDoc.modules.figures;
    const exporter = StandaloneDoc.modules.export;
    const live = document.querySelector(`figure[data-figure-id="${figureId}"]`);
    const prepare = () => {
      /* prepareClone mutates the clone a save would write. */
      const clone = document.getElementById("content").cloneNode(true);
      figures.prepareClone(clone);
      return clone.querySelector(`figure[data-figure-id="${figureId}"]`);
    };
    /* Empty (the switch was never typed into): not content, so no save carries it. */
    const empty = prepare();

    /* Off with text in it is the author's choice, and a save has to keep it — that is
       what makes the switch reversible across a reopen. */
    live.querySelector("figcaption").textContent = "Lane 2";
    live.setAttribute("data-caption", "off");
    const saved = prepare();

    /* A switched-off caption must not reach the static copy: a hidden <figcaption> is
       still visible to pandoc's reader, so leaving it in exports the caption the
       author switched off. */
    const html = exporter.buildStatic([]);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const exported = doc.querySelector(`figure[data-figure-id="${figureId}"]`);
    return {
      emptyCaptions: empty.querySelectorAll("figcaption").length,
      emptyMarker: empty.hasAttribute("data-caption"),
      savedCaptions: saved.querySelectorAll("figcaption").length,
      savedText: saved.querySelector("figcaption")?.textContent,
      savedMarker: saved.getAttribute("data-caption"),
      exportedCaptions: exported.querySelectorAll("figcaption").length,
      exportedMarker: exported.hasAttribute("data-caption"),
      alt: exported.querySelector(".figure-frame img").getAttribute("alt"),
    };
  }, id);

  expect(state).toEqual({
    emptyCaptions: 0,
    emptyMarker: false,
    savedCaptions: 1,
    savedText: "Lane 2",
    savedMarker: "off",
    exportedCaptions: 0,
    exportedMarker: false,
    /* The source's name is the only description left, and an empty alt would
       describe the image as decorative. */
    alt: "gel",
  });
});

test("a caption the caller supplied is shown, and the switch hides it", async ({ page }) => {
  await load(page);
  const result = await page.evaluate(() => {
    const figures = StandaloneDoc.modules.figures;
    /* What a reader sees: the caption is in the DOM and the figure does not hide it. */
    const shown = (el) => Boolean(el.querySelector("figcaption"))
      && el.getAttribute("data-caption") !== "off";
    const figure = figures.insertHTML("<!doctype html><p>board</p>", {caption: "Board"});
    figures.select(figure);
    const before = {text: figure.querySelector("figcaption")?.textContent, shown: shown(figure)};
    figures.toggleCaption(figure);
    const after = {marker: figure.getAttribute("data-caption"), shown: shown(figure)};
    return {before, after};
  });

  expect(result.before).toEqual({ text: "Board", shown: true });
  expect(result.after).toEqual({ marker: "off", shown: false });
});
