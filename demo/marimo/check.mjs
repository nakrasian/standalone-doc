#!/usr/bin/env node
/* demo/marimo/check.mjs — drive the demo document and assert what it promises.
 *
 *   npm run demo:marimo            (in one shell)
 *   node demo/marimo/check.mjs     (in another, with --shots for screenshots)
 *
 * The page is served by Studio inside an opaque-origin frame by default, so everything here
 * looks for the frame that holds `#app-shell` rather than assuming the top-level document.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {chromium} from "@playwright/test";

const base = (process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "http://127.0.0.1:8149/report/");
const shots = process.argv.includes("--shots");
const results = [];
const check = (name, pass, detail = "") => results.push({name, pass: Boolean(pass), detail});

const browser = await chromium.launch();
/* Tall enough for one whole sheet (8.5×11in at 96dpi ≈ 1056px) plus the reader's bar:
   a screenshot of "page 1" that is cut by the window is not a screenshot of page 1. */
const page = await browser.newPage({viewport: {width: 1100, height: 1180}});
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

const settled = () => frame.evaluate((expected) => {
  const slots = [...document.querySelectorAll("[data-marimo-slot]")];
  return slots.every((slot) => slot.getAttribute("data-marimo-state") === "live")
    && (expected === undefined || Number(document.querySelector("[mo-value='summary.orders']")?.marimoValue) === expected);
}, undefined);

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
    editable: document.getElementById("content")?.getAttribute("contenteditable"),
    hosts: [...document.querySelectorAll("marimo-cell, marimo-output, [mo-value]")].map((host) => ({
      key: host.getAttribute("name") || host.getAttribute("value") || host.getAttribute("mo-value"),
      state: host.dataset.state || null,
      moved: Boolean(host.closest("[data-marimo-slot]")),
    })),
    blocks: slots.map((slot) => ({
      key: slot.getAttribute("data-marimo-slot"),
      state: slot.getAttribute("data-marimo-state"),
      notices: slot.querySelectorAll("[data-marimo-notice]").length,
      snapshot: slot.querySelectorAll("[data-marimo-snapshot]").length,
    })),
    pages: pagination?.pageCount?.() ?? document.querySelectorAll("#sheets > *").length,
    heading: document.querySelector("#content > h1")?.textContent?.trim() ?? "",
    firstParagraph: document.querySelector("#content > p")?.textContent?.trim() ?? "",
    inline: {
      orders: document.querySelector("[mo-value='summary.orders']")?.marimoValue ?? null,
      share: document.querySelector("[mo-value='summary.share_label']")?.marimoValue ?? null,
      inSentence: Boolean(document.querySelector("p [data-marimo-slot='value:summary.orders'] [mo-value='summary.orders']")),
      sentence: document.querySelector("p [data-marimo-slot='value:summary.orders']")?.closest("p")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
    },
    /* A rendered result, measured by what it is: text for the ones that are prose-shaped,
       and a length for the ones whose internals are a widget's business. */
    rendered: Object.fromEntries(["period_control", "region_control", "target_control", "kpis", "headline", "table", "verdict", "method"].map((name) => [
      name,
      {
        length: document.querySelector(`marimo-cell[name='${name}']`)?.innerHTML.length ?? 0,
        text: document.querySelector(`marimo-cell[name='${name}']`)?.textContent?.replace(/\s+/g, " ").trim().slice(0, 60) ?? "",
      },
    ])),
    docData: Boolean(document.getElementById("doc-data")),
    edit: document.documentElement.dataset.docEdit ?? null,
    modules: Object.keys(globalThis.StandaloneDoc.modules).sort(),
    commentLayer: Boolean(document.getElementById("comment-layer")),
    slotEditable: document.querySelector("#content > [data-marimo-slot]")?.getAttribute("contenteditable") ?? null,
    settings: JSON.parse(document.getElementById("doc-settings").textContent).mode,
  };
});

check("it is a document of a known flavour", ["view", "edit", "comment"].includes(doc.mode), `mode=${doc.mode}`);
check("the shell is there", doc.shell);
check("the title comes from doc.json", /quarterly review/i.test(doc.title), doc.title);
check("every result is live", doc.hosts.length >= 9 && doc.hosts.every((host) => host.state === "ready"),
  doc.hosts.map((host) => `${host.key}=${host.state}`).join(" "));
check("every result was moved into a block", doc.hosts.every((host) => host.moved));
check("every block is live, with no notice", doc.blocks.length === doc.hosts.length && doc.blocks.every((block) => block.state === "live" && block.notices === 0),
  doc.blocks.map((block) => `${block.key}=${block.state}`).join(" "));
check("the prose is the author's", doc.heading === "Regional orders" && doc.firstParagraph.startsWith("A quarterly review"),
  `${doc.heading} · ${doc.firstParagraph.slice(0, 40)}…`);
check("it paginates", doc.pages > 2, `${doc.pages} pages`);
check("the inline totals are the notebook's", Number(doc.inline.orders) === 730 && doc.inline.share !== null,
  `${doc.inline.orders} · ${doc.inline.share}`);
check("an inline value is in its sentence", doc.inline.inSentence && /total is 730 orders/.test(doc.inline.sentence),
  doc.inline.sentence.slice(0, 56));
/* A result is not text, in any mode: the caret may not enter one. */
check("a result is never editable", doc.slotEditable === "false", `slot contenteditable=${doc.slotEditable}`);
check("the template's flavour is the document's mode", doc.settings === doc.mode, `settings=${doc.settings} mode=${doc.mode}`);

/* The notebook's UI survived the move: every result rendered something, and the shapes
   that are not text — a callout, an accordion, a table — are present as their own content.
   `document.querySelectorAll` sees light DOM only, so a locator is what proves a widget. */
const rendered = Object.entries(doc.rendered);
check("every result rendered something", rendered.every(([, info]) => info.length > 40),
  rendered.map(([name, info]) => `${name}:${info.length}`).join(" "));
const widgetCounts = {
  dropdown: await frame.locator("marimo-dropdown select").count(),
  text: await frame.locator("marimo-cell[name='period_control'] input").count(),
  slider: await frame.locator("marimo-cell[name='target_control'] [role=slider]").count(),
  table: await frame.locator("marimo-cell[name='table'] table, marimo-cell[name='table'] [role=grid]").count(),
};
check("the controls are controls", Object.values(widgetCounts).every((count) => count > 0),
  Object.entries(widgetCounts).map(([name, count]) => `${name}:${count}`).join(" "));
/* A renderer's internals live in its own shadow root, so the assertion goes through a
   locator (which pierces) rather than through `textContent` (which does not). */
const calloutText = await frame.locator("marimo-cell[name='verdict']").getByText(/the target/).first().textContent().catch(() => "");
const accordionText = await frame.locator("marimo-cell[name='method']").getByText(/Where do these numbers come from/).first().textContent().catch(() => "");
check("the callout and the accordion are their own content", Boolean(calloutText) && Boolean(accordionText),
  `${calloutText} · ${accordionText.slice(0, 40)}`);

/* One editing surface, chosen by the flavour:
     view    — the prose layer and the body it would rewrite
     edit    — the real editor: toolbar, undo, headings; no second bar
     comment — comments, and prose that is not yours to change */
if (doc.mode === "view") {
  check("a view ships the prose layer and its body", doc.edit === "on" && doc.docData, `data-doc-edit=${doc.edit}`);
  check("a view is not editable until you say so", doc.editable === "false", `contenteditable=${doc.editable}`);
} else if (doc.mode === "edit") {
  check("a draft is the real editor", doc.modules.includes("editor") && doc.modules.includes("toolbar")
    && doc.editable === "true", `modules=${doc.modules.length}, contenteditable=${doc.editable}`);
  /* No second bar — but the body travels, because the editor's Save writes it. */
  check("a draft carries its body and no second bar", doc.edit === null && doc.docData,
    `data-doc-edit=${doc.edit} doc-data=${doc.docData}`);
} else {
  check("a review is comments over live results", doc.modules.includes("comments") && Boolean(doc.commentLayer)
    && doc.editable === "false", `modules=${doc.modules.length}, contenteditable=${doc.editable}`);
  check("a review carries its body and no prose bar", doc.edit === null && doc.docData,
    `data-doc-edit=${doc.edit} doc-data=${doc.docData}`);
}

async function shoot(name, sheetIndex = 0) {
  await frame.evaluate((index) => {
    const sheets = [...document.querySelectorAll(".sheet")];
    const sheet = sheets[Math.min(index, sheets.length - 1)];
    if (sheet) sheet.scrollIntoView({block: "start"});
  }, sheetIndex);
  await page.waitForTimeout(350);
  await page.screenshot({path: `demo/marimo/shots/${name}.png`});
}

if (shots) {
  /* A numbered set is the reader's document; the other flavours get one picture each, so a
     later run of a different mode cannot overwrite them. */
  if (doc.mode === "view") {
    await shoot("01-document", 0);
    await shoot("02-chart-and-table", 1);
    await shoot("03-controls-and-verdict", 2);
    await shoot("04-last-page", 99);
  } else {
    await shoot(`${doc.mode}-mode`, 0);
  }
}

/* ---- a control in the document drives the session ---- */

async function selectRegion(value, expected) {
  await frame.locator("marimo-dropdown select").first().selectOption(value);
  /* A rerun passes through `stale`; wait for the value the control implies, not for a
     liveness state that was true before the click. */
  await frame.waitForFunction((want) => Number(document.querySelector("[mo-value='summary.orders']")?.marimoValue) === want,
    expected, {timeout: 20_000}).catch(() => {});
}

await selectRegion("East", 885);
const east = await frame.evaluate(() => ({
  orders: Number(document.querySelector("[mo-value='summary.orders']")?.marimoValue),
  headline: document.querySelector("marimo-cell[name='headline']")?.textContent?.trim() ?? "",
  chart: document.querySelector("marimo-output[value='chart'] svg rect[fill='#2f6fed']")?.getAttribute("x") ?? null,
  blocks: [...document.querySelectorAll("[data-marimo-slot]")].map((slot) => slot.getAttribute("data-marimo-state")),
  copies: document.querySelectorAll("marimo-cell[name='headline']").length,
}));
check("the inline value follows the control", east.orders === 885, String(east.orders));
check("the headline follows", /East/.test(east.headline) && /885/.test(east.headline), east.headline);
check("the chart follows", east.chart !== null && east.chart !== "0", `blue bar x=${east.chart}`);
check("no block was re-created by the update", east.copies === 1 && east.blocks.every((state) => state === "live"),
  `${east.copies} headline host(s), ${east.blocks.join(",")}`);

/* A text input is a cell too: the headline reads the period, so typing moves it. */
const periodInput = frame.locator("marimo-cell[name='period_control'] input").first();
if (await periodInput.count()) {
  /* marimo's text input commits on blur/Enter, not on every keystroke: fill alone leaves
     the notebook believing the old value. */
  await periodInput.click();
  await periodInput.fill("Q4");
  await periodInput.press("Tab");
  await frame.waitForFunction(() => /Q4/.test(document.querySelector("marimo-cell[name='headline']")?.textContent || ""), null, {timeout: 15_000}).catch(() => {});
  const headline = await frame.evaluate(() => document.querySelector("marimo-cell[name='headline']")?.textContent?.trim() ?? "");
  check("a text input drives the page", /Q4/.test(headline), headline);
}

/* A slider that crosses the target flips the callout's kind — a computed block, not a
   styled one. */
const slider = frame.locator("marimo-cell[name='target_control'] input[type=range]").first();
if (await slider.count()) {
  await slider.fill("900").catch(async () => {
    await slider.evaluate((node) => {
      node.value = "900";
      node.dispatchEvent(new Event("input", {bubbles: true}));
      node.dispatchEvent(new Event("change", {bubbles: true}));
    });
  });
  await page.waitForTimeout(1400);
  const verdict = await frame.evaluate(() => document.querySelector("marimo-cell[name='verdict']")?.textContent?.trim() ?? "");
  check("the slider changes the verdict", /short of the target/.test(verdict), verdict.slice(0, 60));
}

/* ---- the write path (a view's) ---- */
if (doc.mode === "view") {

const roundTrip = await frame.evaluate(() => {
  if (!globalThis.DocEdit) return null;
  const original = globalThis.DocEdit.body();
  const serialized = globalThis.DocEdit.serialize();
  const hostFields = (blocks) => blocks.filter((block) => block.type === "host")
    .map((block) => Object.keys(block).sort().join(","));
  return {
    blocks: serialized.length,
    sameCount: serialized.length === original.blocks.length,
    sameTypes: serialized.map((block) => block.type).join(",") === original.blocks.map((block) => block.type).join(","),
    sameText: serialized.filter((block) => block.type !== "host").every((block, index) => {
      const before = original.blocks.filter((item) => item.type !== "host")[index];
      return block.text === before.text;
    }),
    sameHostFields: hostFields(serialized).join("|") === hostFields(original.blocks).join("|"),
    firstParagraph: serialized.find((block) => block.type === "prose")?.text?.slice(0, 30),
  };
});
check("the page serializes back to its body", roundTrip && roundTrip.sameCount && roundTrip.sameTypes && roundTrip.sameText && roundTrip.sameHostFields,
  roundTrip ? `${roundTrip.blocks} blocks, first: ${roundTrip.firstParagraph}…` : "no DocEdit");

const edited = await frame.evaluate(() => {
  globalThis.DocEdit.setEditing(true);
  const first = document.querySelector("#content > p");
  first.focus();
  const range = document.createRange();
  range.selectNodeContents(first);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  document.execCommand("insertText", false, " EDITED.");
  const blocks = globalThis.DocEdit.serialize();
  globalThis.DocEdit.setEditing(false);
  return blocks.find((block) => block.type === "prose")?.text?.slice(-24) ?? "";
});
check("an edit lands in the serialized body", /EDITED\.$/.test(edited), edited);

}

/* ---- save: the body, whichever flavour owns the button ---- */
/* The picker is replaced by a recorder, but a framed view cannot open one at all: then the
   page *downloads* doc.json. Both are the same promise — the bytes are the body, never the
   page — so the check accepts either and reads what actually moved. */
async function bodySave(selector) {
  const files = [];
  const onDownload = (download) => {
    const target = path.join(os.tmpdir(), `marimo-check-${process.pid}-${files.length}-${download.suggestedFilename()}`);
    files.push({name: download.suggestedFilename(), read: download.saveAs(target).then(() => fs.readFileSync(target, "utf8"))});
  };
  page.on("download", onDownload);
  await frame.evaluate(() => {
    globalThis.__written = null;
    window.showSaveFilePicker = async () => ({
      createWritable: async () => ({ write: async (text) => { globalThis.__written = text; }, close: async () => {} }),
      queryPermission: async () => "granted",
    });
  });
  const button = frame.locator(selector).first();
  if (!(await button.count())) return {missing: true};
  await button.click();
  await frame.waitForFunction(() => globalThis.__written !== null, null, {timeout: 8_000}).catch(() => {});
  await page.waitForTimeout(800);
  page.off("download", onDownload);

  const inPage = await frame.evaluate(() => globalThis.__written);
  const text = inPage ?? (files.length ? await files[0].read : null);
  let parsed = null;
  try { parsed = JSON.parse(text || ""); } catch {}
  return {
    wrote: Boolean(text),
    isJson: Boolean(parsed && parsed.schema),
    blocks: parsed?.blocks?.length ?? 0,
    title: parsed?.title ?? "",
    firstProse: parsed?.blocks?.find((block) => block.type === "prose")?.text?.slice(0, 32) ?? "",
    downloads: files.map((file) => file.name),
    html: /^\s*<!doctype|<html/i.test(text || ""),
  };
}

/* A reader's Save is behind "Edit prose"; the editor's is on the toolbar. */
if (doc.mode === "view") await frame.locator("[data-doc-edit-toggle]").click();
const saved = await bodySave(doc.mode === "view" ? "[data-doc-edit-save]" : "[data-save]:visible");
check(`${doc.mode === "view" ? "a view's prose bar" : `a ${doc.mode}'s Save button`} writes the body, not the page`,
  saved.wrote && saved.isJson && saved.blocks === 29 && /^A quarterly review/.test(saved.firstProse) && !saved.html,
  `${saved.blocks} blocks, title "${saved.title}", downloads ${saved.downloads.join(",") || "none"}`);

/* An exported copy is not a dead end: it carries the body it was built from, and none of the
   session's stamps. This is the pipeline "Save as… → HTML" runs (`session.strip`). */
const exported = await frame.evaluate(() => {
  const bytes = "<!doctype html>\n" + globalThis.StandaloneDoc.modules.session
    .strip(document.documentElement.cloneNode(true)).outerHTML;
  const parsed = new DOMParser().parseFromString(bytes, "text/html");
  return {
    body: Boolean(parsed.getElementById("doc-data")),
    slots: parsed.querySelectorAll("[data-marimo-slot]").length,
    hosts: parsed.querySelectorAll("[data-marimo-host]").length,
    live: parsed.querySelectorAll("[data-marimo-live]").length,
    notices: parsed.querySelectorAll("[data-marimo-notice]").length,
  };
});
check("an exported copy carries the body, not the session",
  exported.body && exported.slots > 8 && exported.hosts === 0 && exported.live === 0,
  `body=${exported.body} slots=${exported.slots} hosts=${exported.hosts} notices=${exported.notices}`);

/* ---- the editor's own promise, in a draft: undo keeps the notebook result ---- */
if (doc.mode === "edit") {
  const identity = await frame.evaluate(() => {
    globalThis.__host = document.querySelector("#content > [data-marimo-slot] [data-marimo-host]");
    const target = document.querySelector("#content > p");
    target.focus();
    const range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return Boolean(globalThis.__host);
  });
  check("the draft has a host to keep", identity);
  await page.keyboard.type(" typed in the draft");
  await page.waitForTimeout(700);
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForTimeout(900);
  const afterUndo = await frame.evaluate(() => {
    const host = document.querySelector("#content > [data-marimo-slot] [data-marimo-host]");
    return {
      same: host === globalThis.__host,
      connected: Boolean(host?.isConnected),
      state: host?.getAttribute("data-state"),
      copies: document.querySelectorAll("marimo-cell, marimo-output, [mo-value]").length,
    };
  });
  check("undo in a draft keeps the same host", afterUndo.same && afterUndo.connected && afterUndo.ready !== false && afterUndo.copies === 11,
    `same=${afterUndo.same} copies=${afterUndo.copies} state=${afterUndo.state}`);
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
