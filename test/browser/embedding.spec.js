import { test, expect } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* The document states its own typography, because it is designed to be embedded.
 *
 * A Studio view serves this file inside another application, and that application ships a
 * CSS reset in a cascade layer — `h1..h6 { font-size: inherit; font-weight: inherit }`,
 * `ul, ol { list-style: none }`, `a { text-decoration: inherit }`. A layered author rule
 * beats the UA sheet, so a document that relied on the UA's defaults would lose its
 * heading hierarchy, its list markers and its links the moment it was hosted. That is a
 * rendering bug with a specific shape: it only appears where the document is *used*, not
 * where it is tested.
 *
 * The fixture is the reset itself, not a browser quirk: it is the same rule set
 * `demo/marimo` hits when Studio serves its view.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fileUrl = "file://" + path.join(ROOT, "index.html");

/* This is Tailwind's preflight, abridged to the rules that matter to a document: the
   typography a page resets on the assumption that a framework will put it back. */
const PREFLIGHT = `
@layer base {
  h1, h2, h3, h4, h5, h6 { font-size: inherit; font-weight: inherit; }
  ul, ol, menu { list-style: none; margin: 0; padding: 0; }
  a { color: inherit; text-decoration: inherit; }
  blockquote, p, pre { margin: 0; }
  img, svg, video { display: block; vertical-align: middle; }
}`;

async function load(page) {
  const problems = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  await page.goto(fileUrl);
  await page.waitForFunction(
    () => ["ready", "failed"].includes(globalThis.StandaloneDoc?.state),
    null,
    { timeout: 15_000 },
  );
  expect(await page.evaluate(() => globalThis.StandaloneDoc.state), problems.join(" | ")).toBe("ready");
  return problems;
}

/** Insert a tiny document and, optionally, a host page's reset *after* the document's CSS. */
async function fixture(page, { reset = false } = {}) {
  return page.evaluate(({ preflight, reset }) => {
    if (reset) {
      const style = document.createElement("style");
      style.id = "host-page-reset";
      style.textContent = preflight;
      document.head.append(style);
    }
    const content = document.getElementById("content");
    content.innerHTML = [
      "<h1>A first-level heading</h1>",
      "<h2>A second-level heading</h2>",
      "<p>Body text with <a href=\"https://example.com\">a link</a> in it.</p>",
      "<ul><li>One</li><li>Two</li></ul>",
    ].join("");
    globalThis.StandaloneDoc.modules.pagination.refresh();
    const body = parseFloat(getComputedStyle(document.body).fontSize);
    const read = (selector) => {
      const node = content.querySelector(selector);
      const cs = getComputedStyle(node);
      return {
        size: Math.round((parseFloat(cs.fontSize) / body) * 100) / 100,
        weight: Number(cs.fontWeight),
      };
    };
    const link = content.querySelector("a");
    const list = content.querySelector("ul");
    return {
      h1: read("h1"),
      h2: read("h2"),
      marker: getComputedStyle(list).listStyleType,
      markerVisible: getComputedStyle(list.firstElementChild).display === "list-item",
      link: {
        decoration: getComputedStyle(link).textDecorationLine,
        color: getComputedStyle(link).color,
        bodyColor: getComputedStyle(content.querySelector("p")).color,
      },
    };
  }, { preflight: PREFLIGHT, reset });
}

const EXPECT = {
  h1: { size: 2, weight: 700 },
  h2: { size: 1.5, weight: 700 },
  marker: "disc",
  markerVisible: true,
};

test("a host page's CSS reset cannot flatten the document's typography", async ({ page }) => {
  await load(page);
  const reset = await fixture(page, { reset: true });
  expect(reset.h1).toEqual(EXPECT.h1);
  expect(reset.h2).toEqual(EXPECT.h2);
  expect(reset.marker).toBe(EXPECT.marker);
  expect(reset.markerVisible).toBe(EXPECT.markerVisible);
  /* A link has to look like a link: the reset inherits the text colour and decoration. */
  expect(reset.link.decoration).toContain("underline");
  expect(reset.link.color).not.toBe(reset.link.bodyColor);
});

test("the same document, with no host reset, renders the same", async ({ page }) => {
  /* The point of stating the scale is that both cases agree; a rule that only rescued the
     reset case would be a second rendering, not a stated one. */
  await load(page);
  const plain = await fixture(page, { reset: false });
  expect(plain.h1).toEqual(EXPECT.h1);
  expect(plain.h2).toEqual(EXPECT.h2);
  expect(plain.marker).toBe(EXPECT.marker);
});
