#!/usr/bin/env node
/* demo/marimo/check.mjs — drive the demo document and assert what it promises.
 *
 *   npm run demo:marimo            (in one shell)
 *   node demo/marimo/check.mjs     (in another)
 *   node demo/marimo/check.mjs --shots
 *
 * The page is served by Studio inside an opaque-origin frame by default, so everything here
 * looks for the frame that holds `#app-shell` rather than assuming the top-level document.
 */
import {chromium} from "@playwright/test";

const base = (process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "http://127.0.0.1:8149/report/");
const shots = process.argv.includes("--shots");
const results = [];
const check = (name, pass, detail = "") => results.push({name, pass: Boolean(pass), detail});

const browser = await chromium.launch();
const page = await browser.newPage({viewport: {width: 1100, height: 950}});
const response = await page.goto(base, {waitUntil: "domcontentloaded"});
check("the view answers", response?.status() === 200, `HTTP ${response?.status()}`);

/* Studio's state is on the wrapper's <html> in framed mode, and on the view in trusted mode. */
await page.waitForFunction(
  () => document.documentElement.dataset.marimoStudioState === "ready" || [...document.querySelectorAll("iframe")].length > 0,
  null,
  {timeout: 30_000},
).catch(() => {});

let frame = null;
for (let attempt = 0; attempt < 60 && !frame; attempt += 1) {
  for (const candidate of page.frames()) {
    if (await candidate.locator("#app-shell").count().catch(() => 0)) { frame = candidate; break; }
  }
  if (!frame) await page.waitForTimeout(250);
}
check("the document mounts", Boolean(frame));
if (!frame) { report(); process.exit(1); }

await frame.waitForFunction(
  () => [...document.querySelectorAll("[data-marimo-slot]")].every((slot) => ["live", "missing", "error", "unavailable"].includes(slot.getAttribute("data-marimo-state") || "")),
  null,
  {timeout: 30_000},
).catch(() => {});

const doc = await frame.evaluate(() => {
  const pagination = globalThis.StandaloneDoc?.modules?.pagination;
  const slots = [...document.querySelectorAll("[data-marimo-slot]")];
  return {
    title: document.title,
    mode: document.documentElement.dataset.mode,
    shell: Boolean(document.getElementById("app-shell")),
    hosts: [...document.querySelectorAll("marimo-cell, marimo-output, [mo-value]")].map((host) => ({
      key: host.getAttribute("name") || host.getAttribute("value") || host.getAttribute("mo-value"),
      state: host.dataset.state || null,
      moved: Boolean(host.closest("[data-marimo-slot]")),
      site: Boolean(host.getAttribute("data-marimo-studio-site")),
    })),
    slots: slots.map((slot) => ({
      key: slot.getAttribute("data-marimo-slot"),
      state: slot.getAttribute("data-marimo-state"),
      notices: slot.querySelectorAll("[data-marimo-notice]").length,
    })),
    pages: pagination?.pageCount?.() ?? document.querySelectorAll("#sheets > *").length,
    heading: document.querySelector("#content > h1")?.textContent?.trim() ?? "",
    firstParagraph: document.querySelector("#content > p")?.textContent?.trim() ?? "",
    editable: document.getElementById("content")?.getAttribute("contenteditable"),
    inline: document.querySelector("[mo-value='summary.orders']")?.marimoValue
      ?? document.querySelector("[mo-value='summary.orders']")?.textContent ?? null,
    /* An inline value host sits *in* a sentence: the slot is a span inside a paragraph. */
    inlineInParagraph: Boolean(document.querySelector("p [data-marimo-slot='value:summary.orders'] [mo-value='summary.orders']")),
    inlineSentence: document.querySelector("p [data-marimo-slot='value:summary.orders']")?.closest("p")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
  };
});

check("it is the viewer flavour", doc.mode === "view", `mode=${doc.mode}`);
check("the shell is there", doc.shell);
check("the title comes from doc.json", /operations review/i.test(doc.title), doc.title);
check("every result is live", doc.hosts.length >= 5 && doc.hosts.every((host) => host.state === "ready"),
  doc.hosts.map((host) => `${host.key}=${host.state}`).join(" "));
check("every result was moved into a block", doc.hosts.every((host) => host.moved));
check("every block is live, with no notice", doc.slots.length === doc.hosts.length && doc.slots.every((slot) => slot.state === "live" && slot.notices === 0),
  doc.slots.map((slot) => `${slot.key}=${slot.state}`).join(" "));
check("the prose is the author's", doc.heading === "Regional orders" && doc.firstParagraph.startsWith("A quarterly review"),
  `${doc.heading} · ${doc.firstParagraph.slice(0, 40)}…`);
check("it paginates", doc.pages > 1, `${doc.pages} pages`);
check("the inline value is the notebook's", Number(doc.inline) === 730, String(doc.inline));
check("the inline value is in its sentence", doc.inlineInParagraph && /total is 730 orders/.test(doc.inlineSentence),
  doc.inlineSentence.slice(0, 60));
check("it is not editable", doc.editable !== "true", `contenteditable=${doc.editable}`);

/* The sheets scroll inside #viewport, so "the whole document" is one sheet at a time. */
async function shoot(name, sheetIndex = 0) {
  await frame.evaluate((index) => {
    const viewport = document.getElementById("viewport");
    const sheets = [...document.querySelectorAll(".sheet")];
    const sheet = sheets[Math.min(index, sheets.length - 1)];
    if (viewport) viewport.scrollTop = sheet ? sheet.offsetTop : 0;
  }, sheetIndex);
  await page.waitForTimeout(350);
  await page.screenshot({path: `demo/marimo/shots/${name}.png`});
}

if (shots) {
  await shoot("01-document", 0);
  await shoot("02-chart-and-table", 1);
  await shoot("03-last-page", 99);
  await frame.evaluate(() => { document.getElementById("viewport").scrollTop = 0; });
}

/* A control in the document drives the session, and every dependent block follows. */
const control = frame.locator("marimo-dropdown select").first();
check("the control renders", (await control.count()) > 0);
if (await control.count()) {
  await control.selectOption("East").catch(() => {});
  /* A control change reruns the cells behind every block, so the blocks pass through
     `stale`/`pending` on the way to the new value. Wait for the document to settle again —
     a block that never does is the failure this asserts. */
  await frame.waitForFunction(
    () => Number(document.querySelector("[mo-value='summary.orders']")?.marimoValue) === 885
      && [...document.querySelectorAll("[data-marimo-slot]")].every((slot) => slot.getAttribute("data-marimo-state") === "live"),
    null,
    {timeout: 20_000},
  ).catch(() => {});
  const after = await frame.evaluate(() => ({
    inline: Number(document.querySelector("[mo-value='summary.orders']")?.marimoValue),
    headline: document.querySelector("marimo-cell[name='headline']")?.textContent?.trim() ?? "",
    chart: document.querySelector("marimo-output[value='chart'] svg rect[fill='#2f6fed']")?.getAttribute("x") ?? null,
    blocks: [...document.querySelectorAll("[data-marimo-slot]")].map((slot) => slot.getAttribute("data-marimo-state")),
    copies: document.querySelectorAll("marimo-cell[name='headline']").length,
  }));
  check("the inline value follows the control", after.inline === 885, String(after.inline));
  check("the headline follows", /East/.test(after.headline) && /885/.test(after.headline), after.headline);
  check("the chart follows", after.chart !== null && after.chart !== "0", `blue bar x=${after.chart}`);
  check("no block was re-created by the update", after.copies === 1 && after.blocks.every((state) => state === "live"),
    `${after.copies} headline host(s), ${after.blocks.join(",")}`);
  if (shots) await shoot("04-east", 0);
}

function report() {
  const width = Math.max(...results.map((row) => row.name.length));
  for (const row of results) {
    console.log(`${row.pass ? "PASS" : "FAIL"}  ${row.name.padEnd(width)}  ${row.detail}`);
  }
  const failed = results.filter((row) => !row.pass).length;
  console.log(`\n${results.length - failed}/${results.length} pass`);
  if (failed) process.exitCode = 1;
}

report();
await browser.close();
